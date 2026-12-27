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


def split_limit(text: str) -> tuple[int | None, str]:
    """(the most the user is willing to pay in rupees, the text without it). "under 30 minutes" is not a price."""
    found: list[tuple[int, int, int]] = []
    for pattern in _LIMIT_PATTERNS:
        for m in pattern.finditer(text):
            # A regex can shorten "300 minutes" to "30"; only accept whole numbers.
            if m.end(1) < len(text) and text[m.end(1)].isdigit():
                continue
            value = float(m.group(1).replace(",", "")) * (1000 if m.group(2) else 1)
            if value >= 20:
                found.append((int(value), *m.span()))
    if not found:
        return None, text
    amount, start, end = found[-1]
    return amount, f"{text[:start]} {text[end:]}"


def parse_limit(text: str) -> int | None:
    return split_limit(text)[0]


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
