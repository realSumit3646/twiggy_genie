"""Group orders: friends add dishes to the host's cart from a shared link.

A link can do one thing, which is add dishes from one restaurant to one cart. Every addition goes through
commerce.add_to_cart as the host, so the host's diet and allergies always apply and any earlier confirmation id stops
working. The host still previews and confirms the order themselves.
"""

import hashlib
import logging
import secrets
from collections import defaultdict
from datetime import datetime, timedelta

from pydantic import BaseModel, Field
from sqlalchemy import event, select
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.orm import Session, selectinload

from . import commerce, schemas
from .config import get_settings
from .db import Base, SessionLocal, engine, utcnow
from .guardrails import Rules, unverifiable, violations
from .models import Cart, Dish, GroupItem, GroupLink, LoginAttempt, User

LINK_LIFETIME = timedelta(hours=3)
MAX_PER_REQUEST = 10
log = logging.getLogger("group")


class Share(BaseModel):
    name: str
    quantity: int


class GuestDish(BaseModel):
    id: str
    name: str
    veg_type: str
    spice_level: int
    allergens: list[str]
    price: int


class SharedLine(BaseModel):
    dish_id: str
    name: str
    quantity: int
    unit_price: int
    line_total: int
    host_quantity: int = Field(description="How many the host added")
    added_by: list[Share] = Field(description="How many each friend added")


class GuestView(BaseModel):
    """Everything a guest can see. No distance or delivery time, because those hint at where the host lives."""

    host_name: str
    restaurant_name: str
    cuisine: str
    expires_at: datetime
    dishes: list[GuestDish]
    items: list[SharedLine]
    total: int
    notes: list[str] = []


class HostView(BaseModel):
    active: bool
    link_id: str | None = None
    url: str | None = Field(default=None, description="Only returned when the link is created")
    expires_at: datetime | None = None
    items: list[SharedLine] = []
    cart: schemas.CartOut


def create_tables() -> None:
    """Adds the tables that a database set up by an earlier version does not have yet."""
    try:
        Base.metadata.create_all(engine, tables=[t.__table__ for t in (GroupLink, GroupItem, LoginAttempt)])
    except DBAPIError as exc:  # another instance is creating them at the same moment
        log.warning("Newer tables were not created here: %s", exc)


# --------------------------------------------------------------------------- keeping links honest


@event.listens_for(SessionLocal, "before_flush")
def _follow_the_cart(session: Session, _context, _instances) -> None:
    """Runs inside every transaction that changes a cart.

    An emptied cart (ordered, cleared or switched to another restaurant) ends its link for good, so an old link can
    never reach a later cart. When a quantity goes down, what friends are shown to have added goes down with it.
    """
    for cart in [obj for obj in session.dirty if isinstance(obj, Cart)]:
        link = session.scalar(select(GroupLink).where(GroupLink.host_id == cart.user_id))
        if link is None:
            continue
        if not cart.items:
            session.delete(link)
            continue
        held = {i.dish_id: i.quantity for i in cart.items}
        for row in session.scalars(select(GroupItem).where(GroupItem.link_id == link.id).order_by(GroupItem.id)):
            kept = min(row.quantity, held.get(row.dish_id, 0))
            held[row.dish_id] = held.get(row.dish_id, 0) - kept
            if kept == 0:
                session.delete(row)
            elif kept != row.quantity:
                row.quantity = kept


# --------------------------------------------------------------------------- shared helpers


def _digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _is_live(link: GroupLink, cart: Cart | schemas.CartOut) -> bool:
    return link.expires_at > utcnow() and bool(cart.items) and cart.restaurant_id == link.restaurant_id


def _shared_lines(db: Session, link: GroupLink, cart: schemas.CartOut) -> list[SharedLine]:
    added: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for row in db.scalars(select(GroupItem).where(GroupItem.link_id == link.id).order_by(GroupItem.id)):
        added[row.dish_id][row.guest_name] += row.quantity
    return [
        SharedLine(
            **line.model_dump(), host_quantity=max(0, line.quantity - sum(added[line.dish_id].values())),
            added_by=[Share(name=name, quantity=quantity) for name, quantity in added[line.dish_id].items()],
        )
        for line in cart.items
    ]


# --------------------------------------------------------------------------- host


def host_view(db: Session, host: User, url: str | None = None) -> HostView:
    cart = commerce.view_cart(db, host)
    link = db.scalar(select(GroupLink).where(GroupLink.host_id == host.id))
    if link is None or not _is_live(link, cart):
        return HostView(active=False, cart=cart)
    return HostView(active=True, link_id=link.id, url=url, expires_at=link.expires_at,
                    items=_shared_lines(db, link, cart), cart=cart)


def open_link(db: Session, host: User) -> HostView:
    """Create the host's link, or replace its token. Who added what is kept; the previous address stops working."""
    cart = commerce.view_cart(db, host)
    if not cart.items:
        raise commerce.CommerceError("CART_EMPTY", "Add a dish first, then invite friends to the same restaurant.")
    token = secrets.token_urlsafe(24)
    link = db.scalar(select(GroupLink).where(GroupLink.host_id == host.id))
    if link is None:
        link = GroupLink(host_id=host.id, restaurant_id=cart.restaurant_id)
        db.add(link)
    link.token_hash, link.expires_at = _digest(token), utcnow() + LINK_LIFETIME
    db.commit()
    return host_view(db, host, url=f"{get_settings().public_url.rstrip('/')}/?group={token}")


def close_link(db: Session, host: User) -> None:
    link = db.scalar(select(GroupLink).where(GroupLink.host_id == host.id))
    if link is not None:
        db.delete(link)
        db.commit()


# --------------------------------------------------------------------------- guests


def _ended() -> commerce.CommerceError:
    return commerce.CommerceError(
        "GROUP_ORDER_ENDED", "This group order has ended, or the link is incomplete. Ask your friend for a new link.",
        404,
    )


def _find(db: Session, token: str, lock_cart: bool = False) -> tuple[GroupLink, User]:
    """The link and its host. With `lock_cart`, the host cannot order or empty the cart until this request is done."""
    by_token = (
        select(GroupLink).where(GroupLink.token_hash == _digest(token)).execution_options(populate_existing=True)
    )
    link, cart = db.scalar(by_token), None
    if link is not None:
        by_host = (
            select(Cart).where(Cart.user_id == link.host_id).options(selectinload(Cart.items))
            .execution_options(populate_existing=True)
        )
        cart = db.scalar(by_host.with_for_update() if lock_cart else by_host)
        if lock_cart:  # the link may have ended while waiting for the lock
            link = db.scalar(by_token)
    if link is None or cart is None or not _is_live(link, cart):
        raise _ended()
    return link, db.get(User, link.host_id)


def guest_view(db: Session, token: str, avoid_allergens: list[str] | None = None) -> GuestView:
    return _view(db, *_find(db, token), avoid_allergens)


def _view(db: Session, link: GroupLink, host: User, avoid_allergens: list[str] | None) -> GuestView:
    cart = commerce.view_cart(db, host)
    if not _is_live(link, cart):
        raise _ended()
    menu = commerce.menu(db, host, link.restaurant_id, only_orderable=True)
    rules = Rules.build("nonveg", avoid_allergens or [])
    unknown = ", ".join(a.replace("_", " ") for a in unverifiable(sorted(rules.allergens)))
    return GuestView(
        host_name=(host.name.split() or ["Your friend"])[0], restaurant_name=menu.restaurant.name,
        cuisine=menu.restaurant.cuisine, expires_at=link.expires_at,
        dishes=[
            GuestDish(id=d.id, name=d.name, veg_type=d.veg_type, spice_level=d.spice_level, allergens=d.allergens,
                      price=d.price)
            for d in sorted(menu.dishes, key=lambda d: (d.name, d.price)) if not violations(d, rules)
        ],
        items=_shared_lines(db, link, cart), total=cart.total,
        notes=[f"The menu has no label for {unknown}, so please check with the restaurant."] if unknown else [],
    )


def add_as_guest(
    db: Session, token: str, guest_name: str, dish_id: str, quantity: int, avoid_allergens: list[str] | None = None
) -> GuestView:
    link, host = _find(db, token, lock_cart=True)
    # Every refusal reads the same, so a guest cannot learn the host's diet or allergies from it.
    unavailable = commerce.CommerceError(
        "NOT_AVAILABLE", "That dish isn't available for this group order. Please choose another.")
    dish = db.get(Dish, dish_id.strip().upper())
    if dish is None or dish.restaurant_id != link.restaurant_id:
        raise unavailable
    if own := violations(dish, Rules.build("nonveg", avoid_allergens or [])):
        reasons = " and ".join(reason for _, reason in own)
        raise commerce.CommerceError("ALLERGEN_BLOCKED", f"{dish.name} {reasons}, which you asked to avoid.")

    # Recorded in the same transaction as the cart change: add_to_cart commits both or neither.
    db.add(GroupItem(link_id=link.id, guest_name=guest_name, dish_id=dish.id, quantity=quantity))
    try:
        commerce.add_to_cart(db, host, dish.id, quantity, replace_cart=False, exclude_allergens=avoid_allergens)
    except commerce.CommerceError as exc:
        db.rollback()
        if exc.code == "INVALID_QUANTITY":
            raise commerce.CommerceError(
                "INVALID_QUANTITY", f"An order can hold at most {commerce.MAX_QUANTITY} of one dish.", 422) from exc
        raise unavailable from exc
    except IntegrityError as exc:  # the host stopped sharing at this very moment
        db.rollback()
        raise _ended() from exc
    # The dish is in the cart by now, so say so even if the host stopped sharing a moment later.
    return _view(db, link, host, avoid_allergens)
