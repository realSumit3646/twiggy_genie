"""Reads the user's own words in code: agreement, spending limits, stated allergies and diet.

These decide what is allowed to happen, so they are plain rules that can be tested, not a model's opinion.
"""

import re

from .guardrails import _ALLERGEN_ALIASES, ALLERGENS, normalize_allergens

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

_AMOUNT = r"(?:rs\.?|inr|₹|rupees)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k\b)?"
_NOT_TIME = (
    r"(?!\s*(?:-\s*)?(?:min|mins|minute|minutes|hr|hrs|hour|hours|km|kms|people|persons|log\b|baje|am\b|pm\b|%))"
)
_LIMIT_PATTERNS = [
    re.compile(
        r"(?:under|below|within|less than|not more than|no more than|upto|up to|at most|max(?:imum)?(?: of)?|"
        r"budget(?: is| of| to|:)?|limit(?: is| of| to|:)?|cheaper than)\s*" + _AMOUNT + _NOT_TIME,
        re.IGNORECASE,
    ),
    re.compile(
        _AMOUNT + _NOT_TIME + r"\s*(?:rs|rupees|rupaye|rupay|₹|bucks)?\s*"
        r"(?:se kam|ke andar|ke under|tak\b|max\b|or less|or below|and below|ke neeche)",
        re.IGNORECASE,
    ),
]
_LIFT = re.compile(
    r"(?:no (?:price |budget |spending )?limit|(?:price|budget|cost|limit) (?:does ?n[o']?t matter|is not an issue|"
    r"no issue|is no issue)|ignore (?:the |my )?(?:budget|limit|price)|(?:over|above) (?:the |my )?(?:budget|limit) is "
    r"(?:ok|okay|fine)|ok(?:ay)? to go (?:over|above)|remove (?:the |my )?(?:budget|limit)|(?:koi|kuch) limit nahi|"
    r"paise ki (?:koi )?tension nahi)",
    re.IGNORECASE,
)


def parse_limit(text: str) -> int | None:
    """The most the user is willing to pay, in rupees. "under 30 minutes" is a time, not a price."""
    found: list[int] = []
    for pattern in _LIMIT_PATTERNS:
        for m in pattern.finditer(text):
            # A regex can shorten "300 minutes" to "30"; only accept whole numbers.
            if m.end(1) < len(text) and text[m.end(1)].isdigit():
                continue
            value = float(m.group(1).replace(",", "")) * (1000 if m.group(2) else 1)
            if value >= 20:
                found.append(int(value))
    return found[-1] if found else None


def lifts_limit(text: str) -> bool:
    return bool(_LIFT.search(text))


# --- Allergies and diet ----------------------------------------------------------------------------

# "no paneer" is usually a taste, not a dairy allergy, so foods like that only count after "allergic to".
_TASTE_WORDS = {"paneer", "cheese", "butter", "ghee", "curd"}
_AVOIDABLE = (set(ALLERGENS) | set(_ALLERGEN_ALIASES) | {"tree nut", "fish", "sesame", "mustard"}) - _TASTE_WORDS
_AVOID = "|".join(sorted((re.escape(w).replace("_", "[ _-]?") for w in _AVOIDABLE), key=len, reverse=True))
_AVOID_PATTERNS = [
    re.compile(
        rf"\b(?:no|without|avoid|bina|except|skip|zero)\s+(?:any\s+|the\s+)?((?:{_AVOID})(?:e?s)?)\b", re.IGNORECASE
    ),
    re.compile(rf"\b((?:{_AVOID})(?:e?s)?)[ -]?free\b", re.IGNORECASE),
    re.compile(
        rf"\b((?:{_AVOID})(?:e?s)?)\s+(?:nahi|nahin|mat|allergy|allergies|se allergy|ki allergy|allergic)\b",
        re.IGNORECASE,
    ),
]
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


def stated_allergens(text: str) -> list[str]:
    """Allergens the user asked to avoid in this message, in the dataset's labels."""
    found: list[str] = []
    for pattern in _AVOID_PATTERNS:
        for m in pattern.finditer(text):
            found.append(m.group(1))
            end = m.end()
            while more := _MORE_AVOID.match(text[end:]):  # "no peanuts or dairy"
                found.append(more.group(1))
                end += more.end()
    for m in _ALLERGIC_TO.finditer(text):
        clause = _CLAUSE_END.split(m.group(1))[0]
        for part in re.split(r",|&|\band\b|\bor\b", clause):
            words = part.split()
            if 0 < len(words) <= 2:
                found.append(" ".join(words))
    return normalize_allergens(found)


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
