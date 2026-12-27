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

# The labels used in the dataset.
ALLERGENS = ("dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut")
_ALLERGEN_ALIASES: dict[str, tuple[str, ...]] = {
    "milk": ("dairy",),
    "lactose": ("dairy",),
    "cheese": ("dairy",),
    "paneer": ("dairy",),
    "curd": ("dairy",),
    "butter": ("dairy",),
    "ghee": ("dairy",),
    "wheat": ("gluten",),
    "maida": ("gluten",),
    "groundnut": ("peanut",),
    "moongfali": ("peanut",),
    "nut": ("peanut", "tree_nut"),
    "treenut": ("tree_nut",),
    "cashew": ("tree_nut",),
    "almond": ("tree_nut",),
    "walnut": ("tree_nut",),
    "pistachio": ("tree_nut",),
    "soya": ("soy",),
    "soybean": ("soy",),
    "prawn": ("shellfish",),
    "shrimp": ("shellfish",),
    "crab": ("shellfish",),
    "lobster": ("shellfish",),
    "crustacean": ("shellfish",),
    "seafood": ("shellfish", "fish"),
}


def normalize_diet(value: str) -> str:
    key = re.sub(r"[\s_-]+", " ", value.strip().lower())
    key = _DIET_ALIASES.get(key, key)
    if key not in DIETS:
        raise ValueError(f"Unknown diet '{value}'. Use one of: {', '.join(DIETS)}.")
    return key


def normalize_allergens(values: Iterable[str]) -> list[str]:
    """Map everyday words to the dataset's labels. Words with no label are kept, never dropped."""
    out: set[str] = set()
    for value in values:
        key = re.sub(r"[\s-]+", "_", value.strip().lower())
        if not key:
            continue
        for candidate in (key, key[:-1] if key.endswith("s") else key, key[:-2] if key.endswith("es") else key):
            if candidate in ALLERGENS:
                out.add(candidate)
                break
            if candidate in _ALLERGEN_ALIASES:
                out.update(_ALLERGEN_ALIASES[candidate])
                break
        else:
            out.add(key[:-1] if key.endswith("s") and not key.endswith("ss") else key)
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
