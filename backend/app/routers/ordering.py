"""REST routes for search, menus, carts and orders. All rules live in commerce.py."""

import asyncio
from typing import Annotated, Literal

import anyio.to_thread
from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import commerce, schemas
from ..db import SessionLocal, get_db
from ..models import User
from ..security import current_user

router = APIRouter(prefix="/api")
Db = Annotated[Session, Depends(get_db)]
Me = Annotated[User, Depends(current_user)]


class AddItem(BaseModel):
    dish_id: str = Field(max_length=60)
    quantity: int = 1
    replace_cart: bool = False


class SetQuantity(BaseModel):
    quantity: int


class PreviewIn(BaseModel):
    max_total: int | None = None


class PlaceIn(BaseModel):
    confirmation_id: str = Field(max_length=60)


@router.get("/restaurants")
def search(
    db: Db, me: Me, query: str = "", cuisine: str | None = None, max_price: int | None = None,
    min_rating: float | None = None, min_spice: int | None = None, max_spice: int | None = None,
    max_eta_minutes: int | None = None, veg_only: bool = False, include_closed: bool = False,
    exclude_allergens: Annotated[list[str] | None, Query()] = None,
    sort_by: Literal["relevance", "price", "rating", "eta"] = "relevance",
    limit: Annotated[int, Query(ge=1, le=20)] = 6,
) -> schemas.SearchOut:
    return commerce.search(
        db, me, query=query, cuisine=cuisine, max_price=max_price, min_rating=min_rating, min_spice=min_spice,
        max_spice=max_spice, max_eta_minutes=max_eta_minutes, veg_only=veg_only, include_closed=include_closed,
        exclude_allergens=exclude_allergens, sort_by=sort_by, limit=limit)


@router.get("/restaurants/{restaurant_id}/menu")
def menu(restaurant_id: str, db: Db, me: Me) -> schemas.MenuOut:
    return commerce.menu(db, me, restaurant_id)


@router.get("/cart")
def cart(db: Db, me: Me) -> schemas.CartOut:
    return commerce.view_cart(db, me)


@router.post("/cart/items")
def add_item(body: AddItem, db: Db, me: Me) -> schemas.CartOut:
    return commerce.add_to_cart(db, me, body.dish_id, body.quantity, body.replace_cart)


@router.put("/cart/items/{dish_id}")
def set_quantity(dish_id: str, body: SetQuantity, db: Db, me: Me) -> schemas.CartOut:
    return commerce.update_cart_item(db, me, dish_id, body.quantity)


@router.delete("/cart")
def clear(db: Db, me: Me) -> schemas.CartOut:
    return commerce.clear_cart(db, me)


@router.post("/orders/preview")
def preview(db: Db, me: Me, body: PreviewIn | None = None) -> schemas.PreviewOut:
    return commerce.preview_order(db, me, body.max_total if body else None)


@router.post("/orders")
def place(body: PlaceIn, db: Db, me: Me) -> schemas.OrderOut:
    return commerce.place_order(db, me, body.confirmation_id)


@router.get("/orders")
def history(db: Db, me: Me) -> schemas.OrderHistoryOut:
    return commerce.order_history(db, me)


@router.get("/orders/{order_id}")
def track(order_id: str, db: Db, me: Me) -> schemas.OrderOut:
    return commerce.track_order(db, me, order_id)


@router.post("/orders/{order_id}/cancel")
def cancel(order_id: str, db: Db, me: Me) -> schemas.OrderOut:
    return commerce.cancel_order(db, me, order_id)


@router.get("/orders/{order_id}/events")
def order_events(order_id: str, db: Db, me: Me) -> StreamingResponse:
    """Server-Sent Events: the order now, then again on each status change."""
    commerce.track_order(db, me, order_id)  # 404 before the stream starts
    user_id = me.id

    def read() -> schemas.OrderOut:
        with SessionLocal() as session:
            return commerce.track_order(session, session.get(User, user_id), order_id)

    async def stream():
        last = None
        while True:
            order = await anyio.to_thread.run_sync(read)
            if order.status != last:
                last = order.status
                yield f"data: {order.model_dump_json()}\n\n"
            else:
                yield ": keep-alive\n\n"
            if last in ("DELIVERED", "CANCELLED"):
                return
            await asyncio.sleep(3)

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
