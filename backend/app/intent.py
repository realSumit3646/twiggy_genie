"""Reads the user's own words in code: agreement, spending limits, stated allergies and diet.

These decide what is allowed to happen, so they are plain rules that can be tested, not a model's opinion.
"""

import re

from .guardrails import _ALLERGEN_ALIASES, _KNOWN, UNLABELLED, normalize_allergens

# --- Agreement -------------------------------------------------------------------------------------

_YES_PHRASES = (
    "go ahead",
    "go for it",
    "do it",
    "place it",
    "place the order",
    "place order",
    "place my order",
    "order it",
    "order this",
    "order now",
    "sounds good",
    "looks good",
    "all good",
    "order kar do",
    "order kardo",
    "kar do",
    "kar dijiye",
    "kar dena",
    "theek hai",
    "thik hai",
    "theek h",
    "thik h",
    "mangwa do",
    "manga do",
    "bhej do",
    "ठीक है",
    "कर दो",
    "मंगवा दो",
)
_YES_WORDS = {
    "yes",
    "yeah",
    "yep",
    "yup",
    "ya",
    "yess",
    "y",
    "sure",
    "ok",
    "okay",
    "okie",
    "k",
    "confirm",
    "confirmed",
    "proceed",
    "perfect",
    "correct",
    "absolutely",
    "definitely",
    "haan",
    "han",
    "haa",
    "ha",
    "haanji",
    "ji",
    "bilkul",
    "kardo",
    "sahi",
    "हाँ",
    "हां",
    "जी",
    "बिल्कुल",
    "👍",
    "✅",
}
_FILLER = {
    "please",
    "pls",
    "plz",
    "thanks",
    "thank",
    "you",
    "it",
    "the",
    "this",
    "that",
    "order",
    "my",
    "now",
    "i",
    "we",
    "is",
    "for",
    "me",
    "genie",
    "bhai",
    "yaar",
    "and",
    "great",
    "good",
    "cool",
    "fine",
    "am",
    "want",
    "to",
    "again",
    "hai",
    "h",
    "isko",
    "ise",
    "abhi",
    "of",
    "course",
    "all",
    "a",
    "with",
    "both",
    "still",
    "really",
}


def _words(text: str) -> list[str]:
    return re.findall(r"[\w']+|👍|✅", text.lower().replace("’", "'"))


def is_affirmative(text: str) -> bool:
    """True only for a plain yes. Any other content ("yes but make it two", a question) is not a yes."""
    if "?" in text:
        return False
    body = " ".join(re.findall(r"[^\s.,!;:]+", text.lower().replace("👍", " 👍 ").replace("✅", " ✅ ")))
    agreed = False
    for phrase in _YES_PHRASES:
        body, n = re.subn(rf"(?<!\S){re.escape(phrase)}(?!\S)", " ", body)
        agreed = agreed or n > 0
    rest = body.split()
    agreed = agreed or any(w in _YES_WORDS for w in rest)
    return agreed and all(w in _YES_WORDS or w in _FILLER for w in rest)


_PREVIEW = re.compile(
    r"\b(?:(?:show|give) me (?:the |my )?(?:order )?preview|order preview|(?:preview|review) (?:the |my |this )?order|"
    r"check ?out|(?:place|confirm) (?:the |my |this )?order|order kar ?do)\b",
    re.IGNORECASE,
)


def wants_preview(text: str) -> bool:
    """True when the whole message asks to go on to the order: "checkout", "review my order", "place the order"."""
    rest, found = _PREVIEW.subn(" ", text)
    return found > 0 and all(w in _FILLER or w in _YES_WORDS for w in _words(rest))


_NO_WORDS = {"no", "nope", "nah", "nahi", "nahin", "mat", "stop", "wait", "cancel", "नहीं", "मत"}


def is_negative(text: str) -> bool:
    words = _words(text)
    return bool(words) and len(words) <= 5 and any(w in _NO_WORDS for w in words)


# --- Spending limit --------------------------------------------------------------------------------

_SMALL = {w: n for n, w in enumerate(
    "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen "
    "eighteen nineteen".split())}
_SMALL |= {w: 10 * n for n, w in enumerate("twenty thirty forty fifty sixty seventy eighty ninety".split(), 2)}
_SMALL |= {"ek": 1, "do": 2, "teen": 3, "char": 4, "chaar": 4, "paanch": 5, "panch": 5, "chhe": 6, "saat": 7,
           "aath": 8, "nau": 9, "dedh": 1.5, "dhai": 2.5}
_SCALE = {"hundred": 100, "sau": 100, "thousand": 1000, "hazaar": 1000, "hazar": 1000}
_NUMBER_WORD = "|".join(sorted([*_SMALL, *_SCALE], key=len, reverse=True))
_SPELLED = re.compile(
    rf"\b(?:a\s+)?(?:(?:{_NUMBER_WORD})[\s-]+(?:and\s+)?)*(?:{'|'.join(_SCALE)})\b"
    rf"(?:[\s-]+(?:and\s+)?(?:{_NUMBER_WORD})\b)*",
    re.IGNORECASE,
)


def _in_digits(text: str) -> str:
    """ "three hundred" becomes "300" and "do hazaar" becomes "2000"."""

    def value(match: re.Match) -> str:
        total = part = 0
        for word in re.findall(r"[a-z]+", match[0].lower()):
            if word in _SCALE:
                part = (part or 1) * _SCALE[word]
                if _SCALE[word] == 1000:
                    total, part = total + part, 0
            else:
                part += _SMALL.get(word, 0)
        return str(int(total + part))

    return _SPELLED.sub(value, text)


_AMOUNT = r"(?:rs\.?|inr|₹|rupees)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k\b)?"
_NOT_TIME = (
    r"(?!\s*(?:-\s*)?(?:min|mins|minute|minutes|hr|hrs|hour|hours|km|kms|people|persons|log\b|baje|am\b|pm\b|%))"
)
_LIMIT_PATTERNS = [
    re.compile(
        r"(?:under|below|within|less than|not more than|no more than|upto|up to|at most|max(?:imum)?(?: of)?|"
        r"budget(?: is| of| to|:)?|limit(?: is| of| to|:)?|cheaper than|"
        r"(?:only|just) have|have (?:only|just)|"
        r"n[o'’]?t (?:to )?(?:exceed|cross|go (?:over|above|beyond)|spend (?:more than|over|above)|be (?:over|above))"
        r")\s*"
        + _AMOUNT + _NOT_TIME,
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:i|we) have\s*" + _AMOUNT + _NOT_TIME + r"\s*(?:rs\b|rupees|rupaye|bucks)", re.IGNORECASE,
    ),
    re.compile(
        _AMOUNT + _NOT_TIME + r"\s*(?:rs|rupees|rupaye|rupay|₹|bucks)?\s*"
        r"(?:se kam|ke andar|ke under|tak\b|max\b|or less|or below|and below|ke neeche|"
        r"se neeche|limit\b|ka budget|"
        r"se (?:zyada|zyaada|jyada|upar) (?:ka |ki |ke )?(?:nahi|nahin|na|mat)\b)",
        re.IGNORECASE,
    ),
]
# "Actually make it 500" is only about money when a limit was already mentioned, and "make it 60 idlis" never is.
_CORRECTION = re.compile(
    r"(?:make (?:it|that)|(?:change|raise|increase|lower|reduce) (?:it |that )?to|actually|sorry|let'?s say)\W+"
    + _AMOUNT + _NOT_TIME
    + r"(?=\s*(?:rs\b|rupees|rupaye|bucks|max|total|only|instead|please|per\b|each\b|now|[^\w\s]|$))",
    re.IGNORECASE,
)
_SET_ASIDE = re.compile(r"\b(?:ignore|forget|remove|drop)\b\s*(?:the|my|that)?\s*$", re.IGNORECASE)
_EACH = re.compile(
    r"\s*(?:rs\b\.?|rupees|rupaye|bucks)?\s*(?:/-)?\s*"
    r"(?:per (?:person|head|plate|guest)|each\b|apiece|a (?:head|person)\b|/ ?(?:person|head))",
    re.IGNORECASE,
)
_PEOPLE = re.compile(
    rf"\bfor\s+(\d+|{_NUMBER_WORD})\b|"
    rf"\b(\d+|{_NUMBER_WORD})\s+(?:people|persons?|friends|guests|of us|log\b|logon|adults)",
    re.IGNORECASE,
)
_LIFT = re.compile(
    r"(?:no (?:price |budget |spending )?limit|(?:price|budget|cost|limit) (?:does ?n[o']?t matter|is not an issue|"
    r"no issue|is no issue)|ignore (?:the |my )?(?:₹?\d+ )?(?:budget|limit|price)|"
    r"(?:over|above) (?:the |my )?(?:budget|limit) is "
    r"(?:ok|okay|fine)|ok(?:ay)? to go (?:over|above)|remove (?:the |my )?(?:budget|limit)|(?:koi|kuch) limit nahi|"
    r"paise ki (?:koi )?tension nahi)",
    re.IGNORECASE,
)


def _rupees(amount: str, thousands: str | None) -> int:
    return int(float(amount.replace(",", "")) * (1000 if thousands else 1))


def _last_limit(text: str, current: int | None = None) -> tuple[int, int, int] | None:
    """(rupees, start, end) of the last limit in the text, so that a correction wins."""
    found: list[tuple[int, int, int]] = []
    for pattern in [*_LIMIT_PATTERNS, _CORRECTION]:
        for m in pattern.finditer(text):
            # A regex can shorten "300 minutes" to "30"; only accept whole numbers.
            if m.end(1) < len(text) and text[m.end(1)].isdigit() or _SET_ASIDE.search(text[: m.start()]):
                continue
            value = _rupees(m[1], m[2])
            if pattern is _CORRECTION and (value < 50 or not (current or any(f[1] < m.start() for f in found))):
                continue
            if value >= 20:
                found.append((value, *m.span()))
    return max(found, key=lambda f: f[1], default=None)


def split_limit(text: str) -> tuple[int | None, str]:
    """(the most the user is willing to pay in rupees, the text without it). "under 30 minutes" is not a price."""
    digits = _in_digits(text)
    if (last := _last_limit(digits)) is None:
        return None, text
    amount, start, end = last
    return amount, f"{digits[:start]} {digits[end:]}"


def parse_limit(text: str, current: int | None = None) -> int | None:
    """The limit for the whole order: "300 each for 4 people" is 1200. `current` is a limit given earlier.

    None for "300 each" without a number of people, because the total is then unknown.
    """
    text = _in_digits(text)
    if (last := _last_limit(text, current)) is None:
        return None
    amount, _, end = last
    if not _EACH.match(text, end):
        return amount
    people = [int(n) if n.isdigit() else int(_SMALL.get(n, 0)) for n in
              ((a or b).lower() for a, b in _PEOPLE.findall(text))]
    return next((amount * n for n in people if 0 < n <= 50), None)


def rupee_numbers(text: str) -> set[int]:
    """Every number in a text, as in "1.5k", "1,500" or "fifteen hundred"."""
    return {_rupees(n, k) for n, k in re.findall(r"(\d[\d,]*(?:\.\d+)?)\s*(k\b)?", _in_digits(text), re.IGNORECASE)}


def lifts_limit(text: str) -> bool:
    return bool(_LIFT.search(text))


# --- Allergies and diet ----------------------------------------------------------------------------

# "no paneer" is usually a taste, not a dairy allergy, so foods like that only count after "allergic to".
_TASTE_WORDS = set(
    "paneer cheese butter ghee curd dahi yogurt yoghurt cream malai khoya mawa buttermilk lassi mayonnaise mayo bread "
    "atta suji sooji rava tofu eggless".split()
)
_AVOIDABLE = (set(_ALLERGEN_ALIASES) | set(UNLABELLED)) - _TASTE_WORDS
_AVOID = "|".join(w.replace(" ", "[ _-]?") for w in sorted(_AVOIDABLE, key=len, reverse=True))
_AVOID_PATTERNS = [
    re.compile(
        r"\b(?:no|without|avoid|avoiding|bina|except|skip|zero|minus|exclude|excluding|not containing|"
        r"(?:do not|don'?t) (?:want|include|add|put|have|eat))\s+(?:any\s+|the\s+)?"
        rf"((?:{_AVOID})(?:e?s)?)\b", re.IGNORECASE
    ),
    re.compile(rf"\b((?:{_AVOID})(?:e?s)?)[ -]?free\b", re.IGNORECASE),
    re.compile(r"\b(egg)[ -]?less\b", re.IGNORECASE),
    re.compile(
        rf"\b((?:{_AVOID})(?:e?s)?)\s+(?:nahi|nahin|mat|allergy|allergies|se allergy|ki allergy|allergic|"
        r"intoleran(?:t|ce))\b", re.IGNORECASE,
    ),
]
_BEFORE_FREE = re.compile(rf"((?:{_AVOID})(?:e?s)?)\s*(?:,|and|or|&)\s*$", re.IGNORECASE)
_MORE_AVOID = re.compile(rf"^\s*(?:,|and|or|aur|ya|&)\s*(?:no\s+)?((?:{_AVOID})(?:e?s)?)\b", re.IGNORECASE)
_ALLERGIC_TO = re.compile(r"(?<!not )\ballerg(?:ic|y|ies) (?:to|of|from)\s+([a-z ,&-]+)", re.IGNORECASE)
_CLAUSE_END = re.compile(
    r"\b(?:but|so|please|pls|i|i'm|im|and i|and also|find|get|order|give|show|want|under|below|with|that|which|then|"
    r"she|he|they|we|my|in|for|from|also)\b",
    re.IGNORECASE,
)
_CLEARED = re.compile(
    rf"\b(?:not allergic to|no longer allergic to|i can (?:eat|have))\s+((?:{_AVOID})(?:e?s)?)\b", re.IGNORECASE
)


def split_allergens(text: str) -> tuple[list[str], str]:
    """(allergens the text asks to avoid, in the dataset's labels, and the text without those words)."""
    found: list[str] = []
    spans: list[tuple[int, int]] = []
    for pattern in _AVOID_PATTERNS:
        for m in pattern.finditer(text):
            found.append(m.group(1))
            start, end = m.span()
            while more := _MORE_AVOID.match(text[end:]):  # "no peanuts or dairy"
                found.append(more.group(1))
                end += more.end()
            if text[start:end].lower().endswith("free") and (first := _BEFORE_FREE.search(text[:start])):
                found.append(first.group(1))  # "gluten and dairy free"
                start = first.start()
            spans.append((start, end))
    for m in _ALLERGIC_TO.finditer(text):
        clause = _CLAUSE_END.split(m.group(1))[0]
        spans.append((m.start(), m.start(1) + len(clause)))
        for part in re.split(r",|&|\band\b|\bor\b", clause):
            if 0 < len(part.split()) <= 2 or _KNOWN.search(part.lower()):
                found.append(part)
    rest, done = "", 0
    for start, end in sorted(spans):  # matches can overlap, as in "no peanut allergy"
        rest += text[done:start] + " "
        done = max(done, end)
    return normalize_allergens(found), rest + text[done:]


def stated_allergens(text: str) -> list[str]:
    """Allergens the user asked to avoid in this message, in the dataset's labels."""
    return split_allergens(text)[0]


def cleared_allergens(text: str) -> list[str]:
    return normalize_allergens(m.group(1) for m in _CLEARED.finditer(text))


_JAIN = re.compile(r"\b(?<!not )(?<!non-)(?<!non )jain\b", re.IGNORECASE)
_VEG = re.compile(
    r"\b(?:i'?m|i am|im|we are|we're|main|mai|hum)\s+(?:a\s+|an\s+|pure\s+|strictly\s+|strict\s+)*(?:veg|vegetarian)\b"
    r"|\bpure veg\b|\b(?<!non )(?<!non-)(?<!not )vegetarian\b(?! friend)",
    re.IGNORECASE,
)
_NONVEG = re.compile(r"\bnon[ -]?veg|\bnot (?:a )?(?:veg|vegetarian)\b", re.IGNORECASE)


def stated_diet(text: str) -> str | None:
    """A stricter diet stated in this message ("jain" or "veg"), or None."""
    if _JAIN.search(text):
        return "jain"
    if _VEG.search(text) and not _NONVEG.search(text):
        return "veg"
    return None


_HINGLISH = {
    "haan",
    "han",
    "kar",
    "karo",
    "kardo",
    "hai",
    "hain",
    "mujhe",
    "chahiye",
    "kuch",
    "aur",
    "nahi",
    "bhai",
    "yaar",
    "mangwa",
    "bhej",
    "khana",
    "achha",
    "accha",
    "theek",
    "thik",
    "mera",
    "meri",
    "ke",
    "ka",
    "ki",
    "se",
    "wala",
    "jaldi",
    "bhook",
    "teekha",
    "meetha",
    "kya",
    "batao",
    "dikhao",
    "bilkul",
    "ji",
    "andar",
}


def is_hinglish(text: str) -> bool:
    words = _words(text)
    hits = sum(w in _HINGLISH for w in words)
    return bool(re.search(r"[\u0900-\u097f]", text)) or hits >= 2 or (hits == 1 and len(words) <= 3)
