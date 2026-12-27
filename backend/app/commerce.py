"""Search, carts, confirmations and orders.

The REST API and the MCP tools both call these functions, so every rule is enforced once, here.
"""

import hashlib
import json
import re
import secrets
import threading
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import timedelta

from pydantic import Field
from sqlalchemy import and_, case, event, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload, selectinload

from . import intent
from . import schemas as s
from .config import get_settings
from .db import SessionLocal, utcnow
from .geo import distance_km, travel_minutes
from .guardrails import Rules, normalize_allergens, safe_description, unverifiable, violations
from .models import Cart, CartItem, Confirmation, Dish, Order, OrderItem, Restaurant, User

MAX_QUANTITY = 50
DISHES_PER_RESTAURANT = 4


class CommerceError(Exception):
    def __init__(self, code: str, message: str, status: int = 409, **details):
        super().__init__(message)
        self.code, self.message, self.status, self.details = code, message, status, details


# --------------------------------------------------------------------------- results that know the user's budget


class DishOut(s.DishOut):
    over_budget: bool = Field(description="True when one portion costs more than the user's budget per order")


class RestaurantMatch(s.RestaurantMatch):
    dishes: list[DishOut] = Field(description="Best matching dishes that are safe for this user")


class SearchOut(s.SearchOut):
    restaurants: list[RestaurantMatch]


class MenuOut(s.MenuOut):
    dishes: list[DishOut]


class PreviewOut(s.PreviewOut):
    requires_second_confirmation: bool = Field(
        description="True above the user's budget or above Rs 2,000: the user must agree twice")


def _budget_notes(user: User, dishes: list[DishOut]) -> list[str]:
    over = sum(d.over_budget for d in dishes)
    if not over:
        return []
    if over == len(dishes):
        return [f"Every dish shown costs more than the user's budget of ₹{user.budget}. Tell them."]
    return [f"{over} of the {len(dishes)} dishes shown cost more than the user's budget of ₹{user.budget}. They are "
            "marked over_budget."]


# --------------------------------------------------------------------------- shared helpers


def rules_for(user: User, extra_allergens: Iterable[str] | None = None, extra_diet: str | None = None) -> Rules:
    return Rules.build(user.diet, user.allergens, extra_diet, extra_allergens)


def _distance(user: User, r: Restaurant) -> tuple[float, int] | None:
    """(km, travel minutes), or None when the restaurant is in another city."""
    if r.city != user.city:
        return None
    km = distance_km(user.lat, user.lng, r.lat, r.lng)
    return round(km, 1), travel_minutes(km)


def _restaurant_fields(user: User, r: Restaurant) -> dict:
    trip = _distance(user, r)
    return dict(
        id=r.id, name=r.name, city=r.city, cuisine=r.cuisine, description=safe_description(r),
        rating=r.rating, is_open=r.is_open, open_hours=r.open_hours, price_band=r.price_band,
        distance_km=trip[0] if trip else None, travel_minutes=trip[1] if trip else None,
    )


def _dish_out(user: User, r: Restaurant, d: Dish, rules: Rules) -> DishOut:
    trip = _distance(user, r)
    reasons = [reason for _, reason in violations(d, rules)]
    if not r.is_open:
        reasons.append("restaurant is closed")
    if trip is None:
        reasons.append(f"restaurant is in {r.city}, you are in {user.city}")
    return DishOut(
        id=d.id, name=d.name, veg_type=d.veg_type, jain_friendly=d.jain_friendly, spice_level=d.spice_level,
        allergens=d.allergens, price=d.price, prep_minutes=d.prep_minutes, rating=d.rating,
        eta_minutes=d.prep_minutes + trip[1] if trip else None,
        orderable=not reasons, blocked_reasons=reasons, over_budget=d.price > user.budget,
    )


def _allergen_notes(rules: Rules) -> list[str]:
    unknown = unverifiable(sorted(rules.allergens))
    if not unknown:
        return []
    return [
        f"Twiggy's menu data has no label for: {', '.join(a.replace('_', ' ') for a in unknown)}. Dishes naming it "
        "are blocked, but the user must check with the restaurant."
    ]


def _check_orderable(user: User, r: Restaurant, d: Dish, rules: Rules) -> None:
    """Raise if this user must not be able to order this dish."""
    broken = violations(d, rules)
    if broken:
        reasons = " and ".join(reason for _, reason in broken)
        raise CommerceError(
            broken[0][0], f"{d.name} ({d.id}) cannot be ordered by this user: it {reasons}.", dish_id=d.id
        )
    if r.city != user.city:
        raise CommerceError(
            "OUT_OF_DELIVERY_AREA", f"{r.name} is in {r.city} and cannot deliver to {user.city}.", dish_id=d.id
        )
    if not r.is_open:
        raise CommerceError("RESTAURANT_CLOSED", f"{r.name} is closed and is not taking orders.", dish_id=d.id)


# --------------------------------------------------------------------------- search and menus

# Words people use that describe a filter or nothing at all, rather than a dish.
_FILLER = set(
    "a about achha affordable afternoon all also am amazing an and another any anything approx are around arrive "
    "arrives arriving as asap at aur authentic awesome be best better bhai both box breakfast bucks budget but can "
    "chahiye cheap cheaper cheapest child children choice classic cost costing couple crave craving de delicious "
    "deliver delivered delivery dena dinner dish dishes do each eight evening extra family famous fast favorite "
    "favourite feel feeling few five food for four free fresh friend friends from get give good great guest guests "
    "hai half has have having high highly ho home hot hour hungry hurry i idea im in inr inside is issue it item "
    "items its just ka kar karo ke khana khane ki kid kids kind ko kuch late least less lets light like limit look "
    "looking lot love lunch mangwa mangwao many max maximum may me meal mein min mine minimum mood more morning "
    "most mujhe my near nearby need nice night nine no non nonveg not now of office on one only option options or "
    "order ordering our pack people per person persons piece pieces plate plates please pls popular portion "
    "portions preference price priced prices problem qty quality quantity quick quickly rated rating ratings reach "
    "really recommend restaurant restaurants right rs rupee rupees rush sa se serving servings seven show similar "
    "six snack so some something soon star stars style suggest take tasty ten than that the these this three to "
    "today tonight too top try two type under up upto us veg vegetarian very wala wali want we what which with "
    "within would x yaar you your yummy".split()
)
_SYNONYMS = {
    "sweet": "dessert", "mithai": "dessert", "meetha": "dessert", "murgh": "chicken", "murg": "chicken",
    "murgi": "chicken", "anda": "egg", "gosht": "mutton", "machli": "fish", "jhinga": "prawn", "shrimp": "prawn",
    "chawal": "rice", "biriyani": "biryani", "briyani": "biryani",
}


def _tokens(text: str) -> list[str]:
    out = []
    for word in re.findall(r"[a-z0-9]+", text.lower()):
        if len(word) > 3 and word.endswith("s") and not word.endswith("ss"):
            word = word[:-1]
        if word in _FILLER or f"{word}s" in _FILLER or (len(word) == 1 and not word.isdigit()):
            continue
        out.append(_SYNONYMS.get(word, word))
    return out


_NEGATED = re.compile(
    r"\b(?:no|without)\s+(?:any\s+)?(?!veg|non|limit|rush|hurry|problem|issue|preference|idea|more)([a-z]+)"
    r"|\b(?!veg|with|and|for)([a-z]+)[\s-]free\b(?!\s+(?:home\s+)?deliver)"
)
_TIMES = re.compile(r"\b\d+\s?x\b|\bx\s?\d+\b")
_TIME = re.compile(
    r"\b(?:(?:in|within|under|below|less|than|max|about|around|upto|up|to|at|most)\s+)*"
    r"(?:(\d{1,3})\s*-?\s*min(?:ute)?s?|half (?:an )?hour|(\d|an|one|two)\s*(?:hours?|hrs?))\b"
)
_SPICY = r"(?:spicy|spiciest|teekha|teekhi|tikha|tikhi)"
_MILD = re.compile(
    rf"\b(?:not|non|less|no|low|without|kam|zero)[\s-]+(?:(?:too|very|so|much|that)\s+)*(?:{_SPICY}|spice)\b|\bmild\b"
)
_HOT = re.compile(rf"\b(very|extra|super|really|extremely|bahut)?\s*{_SPICY}\b")
_EITHER = re.compile(r"\bveg(?:etarian)?\s*(?:or|and|/|&|,)\s*non[\s-]?veg(?:etarian)?\b")
_NO_MEAT = re.compile(r"\b(?:no|without)\s+(?:any\s+)?(?:meat|non[\s-]?veg)\b|\bmeat[\s-]?(?:less|free)\b")
_MEAT = re.compile(r"\bnon[\s-]?veg(?:etarian)?\b|\bmeat\b")


@dataclass
class _Query:
    """What a search text says. "spicy veg biryani for two under 300, no nuts" is one dish word and four filters."""

    text: str  # what is left: dish, cuisine and restaurant words
    avoid: list[str]
    diet: str | None = None
    meat: bool = False
    max_price: int | None = None
    max_eta: int | None = None
    min_spice: int | None = None
    max_spice: int | None = None

    def understood(self) -> str:
        parts = [
            f"up to ₹{self.max_price}" if self.max_price else "",
            f"within {self.max_eta} minutes" if self.max_eta else "",
            f"spice level {self.min_spice} or more" if self.min_spice else "",
            f"spice level {self.max_spice} or less" if self.max_spice else "",
            "non-vegetarian" if self.meat else "",
            f"{self.diet} only" if self.diet else "",
            f"without {', '.join(a.replace('_', ' ') for a in self.avoid)}" if self.avoid else "",
        ]
        return ", ".join(p for p in parts if p)


def _read_query(query: str) -> _Query:
    """Turn the filters in a search text into real ones. Diet and allergens only add to the profile's."""
    text = query.lower()
    out = _Query("", [])
    if m := _TIME.search(text):
        hours = {"an": 1, "one": 1, "two": 2}.get(m[2] or "", m[2] or 0.5)
        out.max_eta = int(m[1] or 60 * float(hours)) or None
        text = _TIME.sub(" ", text)
    out.max_price, text = intent.split_limit(text)
    if _MILD.search(text):
        out.max_spice, text = 2, _HOT.sub(" ", _MILD.sub(" ", text))
    elif m := _HOT.search(text):
        out.min_spice, text = 4 if m[1] else 3, _HOT.sub(" ", text)
    out.avoid, text = intent.split_allergens(text)
    if _NO_MEAT.search(text):
        out.diet, text = "eggetarian", _NO_MEAT.sub(" ", text)
    text = _EITHER.sub(" ", text)
    if _MEAT.search(text):
        out.meat, text = True, _MEAT.sub(" ", text)
    out.avoid += normalize_allergens(a or b for a, b in _NEGATED.findall(text))
    text = _TIMES.sub(" ", _NEGATED.sub(" ", text))
    if re.search(r"\bvegan\b", text):
        out.diet, out.avoid = "veg", sorted({*out.avoid, "dairy", "egg"})
    elif re.search(r"\bjain\b", text):
        out.diet = "jain"
    elif re.search(r"\beggetarian\b", text):
        out.diet = "eggetarian"
    elif re.search(r"\b(?:veg|vegetarian|veggie)\b", text):
        out.diet = "veg"
    out.text = re.sub(r"\b(?:vegan|jain|eggetarian|veggie)\b", " ", text)
    return out


def _has(word: str, words: set[str]) -> bool:
    return any(word == w or (len(word) > 3 and w.startswith(word)) for w in words)


def _match(words: list[str], d: Dish, r: Restaurant) -> tuple[int, bool]:
    """(query words matched by the food, whether the words are all in the restaurant's name).

    Restaurant names are misleading ("Biryani Hub 96" sells seafood), so a name is not evidence about the food. It
    counts in the first number only when the query spells out the whole name, as in "fish fry from Biryani Hub 96".
    """
    name = set(_tokens(r.name))
    food = set(_tokens(f"{d.name} {r.cuisine}"))
    if name <= set(words) and all(_has(w, food) for w in words if w not in name):
        return len(words), True
    return sum(_has(w, food) for w in words), all(_has(w, name) for w in words)


def _without_amounts(db: Session, words: list[str]) -> list[str]:
    """Drop numbers such as the 2 in "2 chicken biryani", but keep the 96 in "Biryani Hub 96"."""
    if not any(w.isdigit() for w in words):
        return words
    said = set(words)
    names = [set(_tokens(name)) for name in db.scalars(select(Restaurant.name))]
    named = {w for name in names if name <= said or said <= name for w in name}
    return [w for w in words if not w.isdigit() or w in named]


def _is_food(db: Session, words: list[str]) -> bool:
    """Whether the words name food in any city. "Biryani" must not find a dessert shop called Biryani Express."""
    sold = set(_tokens(" ".join(db.scalars(select(Dish.name).union(select(Restaurant.cuisine))))))
    return all(_has(w, sold) for w in words)


@dataclass
class _Candidate:
    dish: Dish
    restaurant: Restaurant
    eta: int
    score: int  # query words matched by the food
    by_name: bool  # the query is (part of) the restaurant's name


def search(
    db: Session, user: User, *, query: str = "", cuisine: str | None = None, max_price: int | None = None,
    min_rating: float | None = None, min_spice: int | None = None, max_spice: int | None = None,
    max_eta_minutes: int | None = None, veg_only: bool = False, exclude_allergens: list[str] | None = None,
    include_closed: bool = False, sort_by: str = "relevance", limit: int = 6,
) -> SearchOut:
    asked = _read_query(query)
    diet = "veg" if veg_only and asked.diet != "jain" else asked.diet
    rules = rules_for(user, [*(exclude_allergens or []), *asked.avoid], diet)
    notes = _allergen_notes(rules)
    if understood := asked.understood():
        notes.append(f"Filters read from the query: {understood}.")
    # A filter that was passed as an argument wins over the same filter in the text.
    max_price = asked.max_price if max_price is None else max_price
    max_eta_minutes = asked.max_eta if max_eta_minutes is None else max_eta_minutes
    if min_spice is None and max_spice is None:
        min_spice, max_spice = asked.min_spice, asked.max_spice
    rows = db.execute(
        select(Dish, Restaurant).join(Restaurant).where(Restaurant.city == user.city)
    ).all()

    trips = {r.id: _distance(user, r) for _, r in rows}
    cuisines = sorted({r.cuisine for _, r in rows if r.is_open})
    wanted_cuisine = " ".join(_tokens(cuisine)) if cuisine else ""
    words = _without_amounts(db, _tokens(asked.text))

    pool: list[_Candidate] = []
    others: list[_Candidate] = []  # within the price and time asked for, but not the kind of food
    closed_names: set[str] = set()
    for d, r in rows:
        eta = d.prep_minutes + trips[r.id][1]
        if (max_price is not None and d.price > max_price) or (
            max_eta_minutes is not None and eta > max_eta_minutes
        ):
            continue
        score, by_name = _match(words, d, r)
        if (
            (wanted_cuisine and wanted_cuisine not in " ".join(_tokens(r.cuisine)))
            or (min_rating is not None and r.rating < min_rating)
            or (min_spice is not None and d.spice_level < min_spice)
            or (max_spice is not None and d.spice_level > max_spice)
            or (asked.meat and d.veg_type != "nonveg")
        ):
            if r.is_open:
                others.append(_Candidate(d, r, eta, score, by_name))
            continue
        if not r.is_open and not include_closed:
            if (words and (score == len(words) or by_name)) or (wanted_cuisine and not words):
                closed_names.add(r.name)
            continue
        pool.append(_Candidate(d, r, eta, score, by_name))

    matches = [c for c in pool if c.score == len(words)]
    maybe_name = not matches and not _is_food(db, words)
    if maybe_name:
        matches = [c for c in pool if c.by_name]
    safe = [c for c in matches if not violations(c.dish, rules)]
    exact = bool(safe)
    hidden = len(matches) - len(safe)
    if hidden:
        reasons = Counter(reason for c in matches for _, reason in violations(c.dish, rules))
        notes.append(
            f"{hidden} matching dishes were left out for this user's safety: "
            + "; ".join(f"{reason} ({n})" for reason, n in reasons.most_common(4)) + "."
        )
    if closed_names and (words or not matches):
        notes.append(f"Closed now and left out: {', '.join(sorted(closed_names)[:3])}.")
    if words and not safe:
        if not matches:
            notes.append(f"Nothing in {user.city} matches '{query}' with these filters.")
        close = [c for c in pool + others if c.score and not violations(c.dish, rules)]
        best = max((c.score for c in close), default=0)
        safe = [c for c in close if c.score == best]
        if safe:
            notes.append("These are the closest safe dishes, not what was asked for. Say so to the user.")
        elif maybe_name:
            similar = {c.restaurant.name for c in pool if any(_has(w, set(_tokens(c.restaurant.name))) for w in words)}
            if similar:
                notes.append(f"Open restaurants with a similar name: {', '.join(sorted(similar)[:4])}.")
    total = len(safe)
    if not safe:
        # Hand over real alternatives. Without them a model is tempted to make some up.
        asked_for = {c.restaurant.cuisine for c in matches}
        near = [c for c in pool + others if not violations(c.dish, rules)]
        safe = [c for c in near if c.restaurant.cuisine in asked_for] or near
        limit = min(limit, 4)
        notes.append(f"No safe match. Cuisines available in {user.city}: {', '.join(cuisines)}.")
        if safe:
            notes.append("The dishes listed are other safe dishes. Offer them as alternatives, order none unasked.")

    # The profile's budget only ranks dishes when nothing more specific was asked for.
    use_budget = max_price is None
    order = {
        "price": lambda c: (c.dish.price, -c.dish.rating),
        "rating": lambda c: (-c.restaurant.rating, -c.dish.rating, c.dish.price),
        "eta": lambda c: (c.eta, -c.dish.rating),
    }.get(sort_by, lambda c: (use_budget and c.dish.price > user.budget, -(c.dish.rating + c.restaurant.rating), c.eta))
    safe.sort(key=order)

    grouped: dict[str, RestaurantMatch] = {}
    for c in safe:
        match = grouped.get(c.restaurant.id)
        if match is None:
            if len(grouped) >= max(1, min(limit, 20)):
                continue
            match = grouped[c.restaurant.id] = RestaurantMatch(
                **_restaurant_fields(user, c.restaurant), dishes=[]
            )
        if len(match.dishes) < DISHES_PER_RESTAURANT:
            match.dishes.append(_dish_out(user, c.restaurant, c.dish, rules))
    notes += _budget_notes(user, [d for match in grouped.values() for d in match.dishes])
    return SearchOut(
        city=user.city, total_matches=total, exact_match=exact, hidden_unsafe=hidden,
        restaurants=list(grouped.values()), notes=notes,
    )


def menu(db: Session, user: User, restaurant_id: str, only_orderable: bool = False) -> MenuOut:
    key = restaurant_id.strip()
    by_name = select(Restaurant).where(func.lower(Restaurant.name) == key.lower())
    r = db.get(Restaurant, key.upper()) or db.scalar(by_name)
    if r is None:
        raise CommerceError(
            "NOT_FOUND", f"There is no restaurant {key}. Use an id from search_restaurants, such as R001.", 404)
    rules = rules_for(user)
    dishes = db.scalars(select(Dish).where(Dish.restaurant_id == r.id).order_by(Dish.id)).all()
    out = [_dish_out(user, r, d, rules) for d in dishes]
    notes = _allergen_notes(rules)
    if not r.is_open:
        notes.append(f"{r.name} is closed and is not taking orders.")
    if r.city != user.city:
        notes.append(f"{r.name} is in {r.city} and cannot deliver to {user.city}.")
    if only_orderable:
        out = [d for d in out if d.orderable]
    notes += _budget_notes(user, out)
    return MenuOut(restaurant=s.RestaurantOut(**_restaurant_fields(user, r)), dishes=out, notes=notes)


# --------------------------------------------------------------------------- cart


# SQLite, used for tests and local runs, ignores FOR UPDATE. One lock per user does the same job inside its one process.
_sqlite_locks: dict[str, threading.Lock] = {}


def _lock_on_sqlite(db: Session, user: User) -> None:
    if db.get_bind().dialect.name != "sqlite" or "cart_lock" in db.info:
        return
    lock = _sqlite_locks.setdefault(user.id, threading.Lock())
    if not lock.acquire(timeout=15):
        raise CommerceError("BUSY", "Another change to this cart is still running. Please try again.", 503)
    db.info["cart_lock"] = lock


@event.listens_for(SessionLocal, "after_transaction_end")
def _unlock_on_sqlite(session: Session, transaction) -> None:
    if transaction.parent is None and (lock := session.info.pop("cart_lock", None)):
        lock.release()


def _cart(db: Session, user: User, lock: bool = False) -> Cart:
    if lock:
        _lock_on_sqlite(db, user)
    stmt = (
        select(Cart).where(Cart.user_id == user.id)
        .options(selectinload(Cart.items).joinedload(CartItem.dish))
        .execution_options(populate_existing=True)
    )
    cart = db.scalar(stmt.with_for_update() if lock else stmt)
    if cart is None:
        try:
            with db.begin_nested():
                db.add(Cart(user_id=user.id, version=0))
        except IntegrityError:  # created by a parallel request
            pass
        cart = db.scalar(stmt.with_for_update() if lock else stmt)
    return cart


def _lines(cart: Cart) -> list[s.LineItem]:
    return [
        s.LineItem(dish_id=i.dish_id, name=i.dish.name, quantity=i.quantity, unit_price=i.dish.price,
                   line_total=i.dish.price * i.quantity)
        for i in cart.items
    ]


def _cart_eta(user: User, r: Restaurant, cart: Cart) -> int | None:
    trip = _distance(user, r)
    return max(i.dish.prep_minutes for i in cart.items) + trip[1] if trip and cart.items else None


def _cart_out(db: Session, user: User, cart: Cart) -> s.CartOut:
    r = db.get(Restaurant, cart.restaurant_id) if cart.items and cart.restaurant_id else None
    lines = _lines(cart)
    total = sum(line.line_total for line in lines)
    notes = []
    if total > user.budget:
        notes.append(f"Total ₹{total} is above the user's usual budget of ₹{user.budget}. Tell them.")
    rules = rules_for(user)
    for item in cart.items:  # the profile or the menu may have changed since the dish was added
        if broken := violations(item.dish, rules):
            reasons = " and ".join(reason for _, reason in broken)
            notes.append(f"{item.dish.name} ({item.dish_id}) can no longer be ordered: it {reasons}. Remove it.")
    if r and not r.is_open:
        notes.append(f"{r.name} is closed now and is not taking orders.")
    if r and r.city != user.city:
        notes.append(f"{r.name} is in {r.city} and cannot deliver to {user.city}. Start a new cart.")
    return s.CartOut(
        restaurant_id=r.id if r else None, restaurant_name=r.name if r else None, items=lines,
        item_count=sum(line.quantity for line in lines), total=total,
        eta_minutes=_cart_eta(user, r, cart) if r else None, budget=user.budget,
        over_budget=total > user.budget, notes=notes,
    )


def view_cart(db: Session, user: User) -> s.CartOut:
    out = _cart_out(db, user, _cart(db, user))
    db.commit()
    return out


def _check_quantity(quantity: int, minimum: int) -> None:
    if not minimum <= quantity <= MAX_QUANTITY:
        raise CommerceError("INVALID_QUANTITY", f"Quantity must be between {minimum} and {MAX_QUANTITY}.", 422)


def add_to_cart(
    db: Session, user: User, dish_id: str, quantity: int = 1, replace_cart: bool = False,
    exclude_allergens: list[str] | None = None,
) -> s.CartOut:
    _check_quantity(quantity, 1)
    _lock_on_sqlite(db, user)  # before anything is written, so two requests cannot wait for each other
    d = db.get(Dish, dish_id.strip().upper(), options=[joinedload(Dish.restaurant)])
    if d is None:
        raise CommerceError(
            "NOT_FOUND", f"There is no dish with the id {dish_id}. Use an id such as D0001 from search_restaurants or "
            "get_menu.", 404)
    _check_orderable(user, d.restaurant, d, rules_for(user, exclude_allergens))

    cart = _cart(db, user, lock=True)
    if cart.items and cart.restaurant_id != d.restaurant_id:
        if not replace_cart:
            current = db.get(Restaurant, cart.restaurant_id)
            raise CommerceError(
                "DIFFERENT_RESTAURANT",
                f"The cart has items from {current.name}. One order comes from one restaurant. Ask the user, then "
                "call again with replace_cart=true to start a new cart.",
            )
        cart.items.clear()
        db.flush()
    cart.restaurant_id = d.restaurant_id
    existing = next((i for i in cart.items if i.dish_id == d.id), None)
    if existing:
        _check_quantity(existing.quantity + quantity, 1)
        existing.quantity += quantity
    else:
        cart.items.append(CartItem(user_id=user.id, dish_id=d.id, dish=d, quantity=quantity))
    cart.version += 1
    db.commit()
    return _cart_out(db, user, cart)


def update_cart_item(db: Session, user: User, dish_id: str, quantity: int) -> s.CartOut:
    _check_quantity(quantity, 0)
    cart = _cart(db, user, lock=True)
    item = next((i for i in cart.items if i.dish_id == dish_id.strip().upper()), None)
    if item is None:
        raise CommerceError("NOT_IN_CART", f"{dish_id} is not in the cart. Use add_to_cart to add it.", 404)
    if quantity == 0:
        cart.items.remove(item)
    else:
        _check_orderable(user, db.get(Restaurant, item.dish.restaurant_id), item.dish, rules_for(user))
        item.quantity = quantity
    cart.version += 1
    db.commit()
    return _cart_out(db, user, cart)


def clear_cart(db: Session, user: User) -> s.CartOut:
    cart = _cart(db, user, lock=True)
    if cart.items:
        cart.items.clear()
        cart.version += 1
    db.commit()
    return _cart_out(db, user, cart)


# --------------------------------------------------------------------------- confirmation and orders


def _cart_hash(user: User, cart: Cart) -> str:
    """Identifies the exact order the user was shown: items, prices, address and cart version."""
    payload = [cart.version, cart.restaurant_id, user.address, user.city,
               sorted((i.dish_id, i.quantity, i.dish.price) for i in cart.items)]
    return hashlib.sha256(json.dumps(payload).encode()).hexdigest()


def _checked_cart(db: Session, user: User, extra_allergens: list[str] | None = None) -> tuple[Cart, Restaurant]:
    """The current cart, with every rule checked again: profile, menu and opening may have changed."""
    cart = _cart(db, user, lock=True)
    if not cart.items:
        raise CommerceError("CART_EMPTY", "The cart is empty. Add a dish first.")
    r = db.get(Restaurant, cart.restaurant_id, populate_existing=True)
    if strays := [i for i in cart.items if i.dish.restaurant_id != cart.restaurant_id]:
        names = ", ".join(f"{i.dish.name} ({i.dish_id})" for i in strays)
        raise CommerceError(
            "DIFFERENT_RESTAURANT", f"One order comes from one restaurant, and {names} is not from {r.name}. Set it to 0 "
            "with update_cart_item, then preview again.")
    rules = rules_for(user, extra_allergens)
    for item in cart.items:
        _check_orderable(user, r, item.dish, rules)
    return cart, r


def _above(user: User, total: int) -> str | None:
    """What a total is above when the user has to agree to it twice: their own budget, Rs 2,000 or both."""
    threshold = get_settings().high_value_threshold
    passed = [f"the user's budget of ₹{user.budget}"] if total > user.budget else []
    passed += [f"₹{threshold:,}"] if total > threshold else []
    return " and ".join(passed) or None


def _new_confirmation(user: User, cart_hash: str, total: int, stage: int) -> Confirmation:
    prefix = "cnf_" if stage == 1 else "cnf2_"
    return Confirmation(
        id=prefix + secrets.token_urlsafe(18), user_id=user.id, stage=stage, cart_hash=cart_hash, total=total,
        expires_at=utcnow() + timedelta(seconds=get_settings().confirmation_ttl_seconds),
    )


def preview_order(
    db: Session, user: User, max_total: int | None = None, exclude_allergens: list[str] | None = None
) -> PreviewOut:
    try:
        return _preview(db, user, max_total, exclude_allergens)
    except CommerceError as exc:
        if exc.code in ("OVER_LIMIT", "ALLERGEN_BLOCKED", "DIET_BLOCKED"):
            # The user just ruled this cart out, so a confirmation id from an earlier preview must not order it.
            _cart(db, user, lock=True).version += 1
            db.commit()
        raise


def _preview(db: Session, user: User, max_total: int | None, exclude_allergens: list[str] | None) -> PreviewOut:
    cart, r = _checked_cart(db, user, exclude_allergens)
    lines = _lines(cart)
    total = sum(line.line_total for line in lines)
    if max_total is not None and total > max_total:
        raise CommerceError(
            "OVER_LIMIT", f"The cart total is ₹{total}, above the ₹{max_total} limit for this order. Choose something "
            "cheaper or ask the user to raise the limit.", total=total, max_total=max_total,
        )
    conf = _new_confirmation(user, _cart_hash(user, cart), total, stage=1)
    db.add(conf)
    db.commit()

    message = "Not ordered yet. Show this to the user and call place_order only after they clearly say yes."
    warnings = _allergen_notes(rules_for(user, exclude_allergens))
    if above := _above(user, total):
        warnings.append(f"₹{total} is above {above}, so the user must confirm twice.")
        message += f" Tell them it is above {above} and that you will ask once more after that yes."
    return PreviewOut(
        confirmation_id=conf.id, expires_at=conf.expires_at, restaurant_id=r.id, restaurant_name=r.name, items=lines,
        total=total, eta_minutes=_cart_eta(user, r, cart), address=f"{user.address}, {user.city}",
        budget=user.budget, over_budget=total > user.budget, requires_second_confirmation=above is not None,
        warnings=warnings, message=message,
    )


def place_order(db: Session, user: User, confirmation_id: str) -> s.OrderOut:
    conf = db.scalar(
        select(Confirmation)
        .where(Confirmation.id == (confirmation_id or "").strip(), Confirmation.user_id == user.id)
        .with_for_update()
    )
    if conf is None:
        raise CommerceError(
            "INVALID_CONFIRMATION", "No order was placed: this confirmation id is not valid. Call preview_order, show "
            "the preview to the user and use the id it returns.",
        )
    if conf.used_at is not None:
        raise CommerceError("CONFIRMATION_USED", "No new order was placed: this confirmation id was already used.")
    if conf.expires_at <= utcnow():
        raise CommerceError(
            "CONFIRMATION_EXPIRED", "No order was placed: this confirmation id has expired. Preview the order again.")

    cart, r = _checked_cart(db, user)
    if _cart_hash(user, cart) != conf.cart_hash:
        raise CommerceError(
            "CART_CHANGED", "No order was placed: the cart or address changed after the preview. Preview it again.")

    if conf.stage == 1 and (above := _above(user, conf.total)):
        # Asking twice is enforced here: the first id can only ever be exchanged for a second one.
        second = db.get(Confirmation, conf.next_id) if conf.next_id else None
        if second is None or second.expires_at <= utcnow():
            second = _new_confirmation(user, conf.cart_hash, conf.total, stage=2)
            db.add(second)
            conf.next_id = second.id
        db.commit()
        raise CommerceError(
            "SECOND_CONFIRMATION_REQUIRED",
            f"No order was placed yet: ₹{conf.total} is above {above}. Ask the user again "
            f"whether they really want to spend ₹{conf.total}. Only if they say yes, call place_order with "
            f"confirmation_id {second.id}", confirmation_id=second.id, total=conf.total,
        )

    # Atomic claims: of simultaneous requests with the same id, or with several ids for the same cart, only one can
    # match these rows. This holds on databases without row locks too.
    claims = (
        update(Confirmation).where(Confirmation.id == conf.id, Confirmation.used_at.is_(None)).values(used_at=utcnow()),
        update(Cart).where(Cart.user_id == user.id, Cart.version == cart.version).values(version=cart.version + 1),
    )
    if any(db.execute(claim.execution_options(synchronize_session=False)).rowcount != 1 for claim in claims):
        db.rollback()
        raise CommerceError("CONFIRMATION_USED", "No new order was placed: this cart was already ordered.")

    order = Order(
        id="ORD-" + secrets.token_hex(4).upper(), user_id=user.id, restaurant_id=r.id, confirmation_id=conf.id,
        address=f"{user.address}, {user.city}", total=conf.total, eta_minutes=_cart_eta(user, r, cart),
        placed_at=utcnow(), restaurant=r,
        items=[OrderItem(dish_id=i.dish_id, name=i.dish.name, unit_price=i.dish.price, quantity=i.quantity)
               for i in cart.items],
    )
    db.add(order)
    cart.items.clear()
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise CommerceError(
            "CONFIRMATION_USED", "No new order was placed: this confirmation id was already used.") from exc
    return order_out(order)


# --------------------------------------------------------------------------- order simulator


def _stages(order: Order) -> list[tuple[str, object]]:
    cfg = get_settings()
    after = [("PLACED", 0), ("ACCEPTED", cfg.accepted_after), ("PREPARING", cfg.preparing_after),
             ("OUT_FOR_DELIVERY", cfg.out_for_delivery_after), ("DELIVERED", cfg.delivered_after)]
    return [(name, order.placed_at + timedelta(seconds=sec)) for name, sec in after]


def order_out(order: Order) -> s.OrderOut:
    """Status is derived from the time since ordering, so it is right on any server without a background job."""
    end = min(order.cancelled_at or utcnow(), utcnow())
    steps = [s.TimelineStep(status=name, at=at, reached=at <= end) for name, at in _stages(order)]
    reached = [step.status for step in steps if step.reached]
    status = "CANCELLED" if order.cancelled_at else reached[-1]
    if order.cancelled_at:
        steps = [step for step in steps if step.reached]
        steps.append(s.TimelineStep(status="CANCELLED", at=order.cancelled_at, reached=True))
    text = {
        "PLACED": "Order placed. Waiting for the restaurant to accept it.",
        "ACCEPTED": "The restaurant accepted the order.",
        "PREPARING": "The kitchen is preparing the food.",
        "OUT_FOR_DELIVERY": "The order is out for delivery.",
        "DELIVERED": "The order was delivered.",
        "CANCELLED": "The order was cancelled.",
    }[status]
    return s.OrderOut(
        id=order.id, status=status, restaurant_id=order.restaurant_id, restaurant_name=order.restaurant.name,
        items=[s.LineItem(dish_id=i.dish_id, name=i.name, quantity=i.quantity, unit_price=i.unit_price,
                          line_total=i.unit_price * i.quantity) for i in order.items],
        total=order.total, address=order.address, eta_minutes=order.eta_minutes, placed_at=order.placed_at,
        timeline=steps, can_cancel=status in ("PLACED", "ACCEPTED"), message=text,
    )


def _order(db: Session, user: User, order_id: str | None) -> Order:
    stmt = select(Order).where(Order.user_id == user.id).options(
        joinedload(Order.restaurant), selectinload(Order.items)
    )
    if order_id:
        stmt = stmt.where(Order.id == order_id.strip().upper())
    # Without an id, "my order" is the newest one still on its way, not one that was just cancelled.
    still_going = timedelta(seconds=get_settings().delivered_after)
    active = and_(Order.cancelled_at.is_(None), Order.placed_at > utcnow() - still_going)
    order = db.scalar(stmt.order_by(case((active, 0), else_=1), Order.placed_at.desc()).limit(1).execution_options(populate_existing=True))
    if order is None:
        raise CommerceError(
            "NOT_FOUND", f"You have no order {order_id}." if order_id else "You have no orders yet.", 404)
    return order


def track_order(db: Session, user: User, order_id: str | None = None) -> s.OrderOut:
    return order_out(_order(db, user, order_id))


def cancel_order(db: Session, user: User, order_id: str | None = None) -> s.OrderOut:
    order = _order(db, user, order_id)
    now = order_out(order)
    if now.status == "CANCELLED":
        raise CommerceError("ALREADY_CANCELLED", f"{order.id} is already cancelled.")
    if not now.can_cancel:
        raise CommerceError(
            "TOO_LATE_TO_CANCEL", f"{order.id} is {now.status.replace('_', ' ').lower()}, so it can't be cancelled.")
    order.cancelled_at = utcnow()
    db.commit()
    return order_out(order)


def order_history(db: Session, user: User, limit: int = 10) -> s.OrderHistoryOut:
    orders = db.scalars(
        select(Order).where(Order.user_id == user.id)
        .options(joinedload(Order.restaurant), selectinload(Order.items))
        .order_by(Order.placed_at.desc()).limit(50)
    ).all()
    kept = [o for o in orders if o.cancelled_at is None]
    combos = Counter((o.restaurant_id, tuple(sorted((i.dish_id, i.quantity) for i in o.items))) for o in kept)
    usual = None
    if combos:
        key, times = combos.most_common(1)[0]
        o = next(o for o in kept
                 if (o.restaurant_id, tuple(sorted((i.dish_id, i.quantity) for i in o.items))) == key)
        out = order_out(o)
        usual = s.UsualOut(restaurant_id=o.restaurant_id, restaurant_name=o.restaurant.name, items=out.items,
                           times_ordered=times)
    return s.OrderHistoryOut(orders=[order_out(o) for o in orders[:limit]], usual=usual)
