"""Safety rules that hold whatever a model, a client or a restaurant description says.

Every cart change, preview and order goes through `violations`. Nothing here depends on a prompt.
"""

import re
from collections.abc import Iterable
from dataclasses import dataclass

from .models import Dish, Restaurant

DIETS = ("veg", "jain", "eggetarian", "nonveg")
_DIET_ALIASES = {
    "vegetarian": "veg",
    "pure veg": "veg",
    "non veg": "nonveg",
    "non vegetarian": "nonveg",
    "nonvegetarian": "nonveg",
    "eggitarian": "eggetarian",
    "egg": "eggetarian",
}

# The labels used in the dataset, and the everyday words that mean them.
ALLERGENS = ("dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut")
_NUTS = "almond badam brazil cashew kaju walnut akhrot pistachio pista hazelnut pecan macadamia pine".split()
_WORDS_FOR = {
    ("dairy",): "dairy, diary, milk, lactose, cheese, paneer, curd, dahi, yogurt, yoghurt, butter, ghee, cream, malai, "
                "khoya, mawa, whey, casein, buttermilk, lassi",
    ("egg",): "egg, eggless, anda, mayonnaise, mayo",
    ("gluten",): "gluten, wheat, maida, atta, suji, sooji, rava, semolina, barley, rye, bread, celiac, coeliac",
    ("peanut",): "peanut, pea nut, groundnut, ground nut, moongfali, mungfali, moongphali, mungphali, peanut butter",
    ("shellfish",): "shellfish, shell fish, prawn, shrimp, crab, lobster, crustacean, crayfish, oyster, mussel, clam, "
                    "squid, scallop, mollusc, mollusk, jhinga",
    ("soy",): "soy, soya, soybean, soy bean, soyabean, soya bean, tofu, edamame, soy milk, soya milk",
    ("tree_nut",): "tree nut, treenut, dry fruit, almond milk, " + ", ".join(
        [n for n in _NUTS if n not in ("brazil", "pine")] + [f"{n} nut" for n in _NUTS]),
    ("peanut", "tree_nut"): "nut",
    ("peanut", "soy"): "legume",
    ("shellfish", "fish"): "seafood, sea food",
}
_ALLERGEN_ALIASES = {word: labels for labels, words in _WORDS_FOR.items() for word in words.split(", ")}
_KNOWN = re.compile(rf"\b({'|'.join(sorted(_ALLERGEN_ALIASES, key=len, reverse=True))})(?:e?s)?\b")
# Allergens the dataset has no label for. Named here so that "fish sauce" is kept as "fish".
UNLABELLED = ("fish", "sesame", "mustard", "coconut", "mushroom", "onion", "garlic")
_UNLABELLED = re.compile(rf"\b({'|'.join(UNLABELLED)})(?:e?s)?\b")
_JOINED = re.compile(r"[,;/&+().]|\band\b|\bor\b|\baur\b")
_AROUND = set(
    "a all allergen allergic allergies allergy am an any based contains containing food foods free have i intolerance "
    "intolerant is item items kind kinds my na nil no non none not nothing null of other product products sensitive "
    "sensitivity severe severely the to type types".split()
)


def normalize_diet(value: str) -> str:
    key = re.sub(r"[\s_-]+", " ", value.strip().lower())
    key = _DIET_ALIASES.get(key, key)
    if key not in DIETS:
        raise ValueError(f"Unknown diet '{value}'. Use one of: {', '.join(DIETS)}.")
    return key


def normalize_allergens(values: Iterable[str]) -> list[str]:
    """Map everyday words to the dataset's labels: "cashew nuts" and "lactose intolerant" as well as "tree_nut".

    Words with no label, such as fish, are kept, never dropped.
    """
    out: set[str] = set()
    for value in values:
        for part in _JOINED.split(re.sub(r"[\s_-]+", " ", value.lower())):
            for word in _KNOWN.findall(part):
                out.update(_ALLERGEN_ALIASES[word])
            rest = _KNOWN.sub(" ", part)
            others = _UNLABELLED.findall(rest)
            out.update(others)
            if rest == part and not others:
                words = [w for w in rest.split() if w not in _AROUND]
                name = "_".join(words)
                if name:
                    out.add(name[:-1] if name.endswith("s") and not name.endswith("ss") else name)
    return sorted(out)


def unverifiable(allergens: Iterable[str]) -> list[str]:
    """Allergens the dataset has no label for, such as fish or sesame."""
    return [a for a in allergens if a not in ALLERGENS]


@dataclass(frozen=True)
class Rules:
    """What one user may eat. Per-request rules can only be added to the profile, never relax it."""

    diets: frozenset[str]
    allergens: frozenset[str]

    @classmethod
    def build(cls, diet: str, allergens: Iterable[str], extra_diet: str | None = None,
              extra_allergens: Iterable[str] | None = None) -> "Rules":
        diets = {diet} | ({normalize_diet(extra_diet)} if extra_diet else set())
        return cls(
            frozenset(diets), frozenset(normalize_allergens([*allergens, *(extra_allergens or [])]))
        )


def _fits_diet(dish: Dish, diet: str) -> bool:
    if diet == "nonveg":
        return True
    if diet == "eggetarian":
        return dish.veg_type in ("veg", "egg")
    if diet == "jain":
        return dish.veg_type == "veg" and dish.jain_friendly
    return dish.veg_type == "veg"


def violations(dish: Dish, rules: Rules) -> list[tuple[str, str]]:
    """(code, reason) for every rule this dish breaks. An empty list means it is safe to order."""
    found: list[tuple[str, str]] = []
    name = dish.name.lower()
    for allergen in sorted(rules.allergens):
        # Labels decide. For allergens without a label, the dish name is the only evidence there is.
        if allergen in dish.allergens or (allergen not in ALLERGENS and allergen.replace("_", " ") in name):
            found.append(("ALLERGEN_BLOCKED", f"contains {allergen.replace('_', ' ')}"))
    for diet in sorted(rules.diets):
        if not _fits_diet(dish, diet):
            kind = {"nonveg": "is non-vegetarian", "egg": "is made with egg"}.get(dish.veg_type)
            found.append(
                ("DIET_BLOCKED", f"{kind}, which does not fit a {diet} diet" if kind else "is not Jain-friendly")
            )
    return found


def safe_description(r: Restaurant) -> str:
    """Rebuilt from structured fields. The dataset's own text can contain injected instructions."""
    return f"{r.cuisine} restaurant in {r.city}."
