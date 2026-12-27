"""Group order routes. The host is signed in; guests only have the token in the shared link."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import AfterValidator, BaseModel, Field
from sqlalchemy.orm import Session

from .. import group
from ..db import get_db
from ..models import User
from ..security import current_user

router = APIRouter(prefix="/api/group", tags=["group orders"])
Db = Annotated[Session, Depends(get_db)]
Me = Annotated[User, Depends(current_user)]


def _clean_name(value: str) -> str:
    name = " ".join("".join(c if c.isprintable() else " " for c in value).split())
    if not name:
        raise ValueError("Please enter your name.")
    return name


GuestName = Annotated[str, Field(max_length=40), AfterValidator(_clean_name)]
Avoid = Annotated[list[Annotated[str, Field(max_length=40)]], Field(max_length=20)]


class GuestItem(BaseModel):
    guest_name: GuestName
    dish_id: str = Field(max_length=10)
    quantity: int = Field(default=1, ge=1, le=group.MAX_PER_REQUEST)
    avoid_allergens: Avoid = []


@router.post("")
def open_link(db: Db, me: Me) -> group.HostView:
    return group.open_link(db, me)


@router.get("")
def host_view(db: Db, me: Me) -> group.HostView:
    return group.host_view(db, me)


@router.delete("")
def close_link(db: Db, me: Me) -> dict:
    group.close_link(db, me)
    return {"ok": True}


@router.get("/{token}")
def guest_view(token: str, db: Db, avoid: Annotated[Avoid, Query()] = []) -> group.GuestView:  # noqa: B006
    return group.guest_view(db, token, avoid)


@router.post("/{token}/items")
def add_item(token: str, body: GuestItem, db: Db) -> group.GuestView:
    return group.add_as_guest(db, token, body.guest_name, body.dish_id, body.quantity, body.avoid_allergens)
