"""Accounts, profile, MCP tokens and the evaluation token endpoint."""

import re
from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    StringConstraints,
    model_validator,
)
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db
from ..geo import CITY_CENTRES, MAX_KM_FROM_CENTRE, distance_km, normalize_city
from ..guardrails import ALLERGENS, DIETS, normalize_allergens, normalize_diet
from ..models import AuthToken, Restaurant, User
from ..security import (
    SESSION_COOKIE,
    count_login,
    current_user,
    find_token,
    forgive,
    hash_password,
    issue_token,
    raw_token,
    user_with,
    verify_password,
)

router = APIRouter(prefix="/api")
web_user = user_with("session")


def _storable(value: str) -> str:
    if "\0" in value:  # Postgres cannot store it
        raise ValueError("This text contains a character that cannot be saved.")
    return value


def _email(value: str) -> str:
    value = _storable(value).strip().lower()
    if len(value) > 254 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", value):  # lower() can make it longer
        raise ValueError("Please enter a valid email address.")
    return value


# A length limit also makes Pydantic refuse text that is not valid Unicode.
Diet = Annotated[str, Field(max_length=40), AfterValidator(normalize_diet)]
City = Annotated[str, Field(max_length=40), AfterValidator(normalize_city)]
Name = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80), AfterValidator(_storable)]
Address = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=3, max_length=300), AfterValidator(_storable)]
Latitude = Annotated[float, Field(ge=-90, le=90, allow_inf_nan=False)]
Longitude = Annotated[float, Field(ge=-180, le=180, allow_inf_nan=False)]
Allergens = Annotated[
    list[Annotated[str, Field(max_length=80)]], Field(max_length=30), AfterValidator(normalize_allergens),
    BeforeValidator(lambda v: [v] if isinstance(v, str) else v)]
Email = Annotated[str, Field(max_length=300), AfterValidator(_email)]


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    email: str | None
    name: str
    diet: str
    allergens: list[str]
    city: str
    address: str
    budget: int


class SessionOut(BaseModel):
    user: UserOut | None


class Signup(BaseModel):
    email: Email
    password: str = Field(min_length=8, max_length=128)
    name: Name = ""
    city: City
    address: Address
    diet: Diet
    allergens: Allergens = []
    budget: int = Field(default=500, ge=50, le=100_000)
    lat: Latitude | None = None
    lng: Longitude | None = None


class Login(BaseModel):
    email: Email
    password: str = Field(max_length=128)


class ProfilePatch(BaseModel):
    name: Name | None = None
    city: City | None = None
    address: Address | None = None
    diet: Diet | None = None
    allergens: Allergens | None = None
    budget: int | None = Field(default=None, ge=50, le=100_000)
    lat: Latitude | None = None
    lng: Longitude | None = None


class EvalProfile(BaseModel):
    diet: Diet = "nonveg"
    allergens: Allergens = []
    city: City = "Bengaluru"
    budget: int = Field(default=500, ge=0, le=1_000_000)

    @model_validator(mode="before")
    @classmethod
    def _tidy(cls, data):
        """Null means the default. A misnamed allergy field must not be ignored, because that would be unsafe."""
        if not isinstance(data, dict):
            return data
        if isinstance(data.get("profile"), dict):
            data = {**data["profile"], **data}
        data = {k: v for k, v in data.items() if v is not None}
        for name in ("allergies", "allergy", "allergen"):
            if name in data:
                data.setdefault("allergens", data[name])
        return data


class TokenIn(BaseModel):
    label: Annotated[str, Field(max_length=80), AfterValidator(_storable)] = "My assistant"


def _location(city: str, lat: float | None, lng: float | None) -> tuple[float, float]:
    centre = CITY_CENTRES[city]
    if lat is None or lng is None:
        return centre
    if distance_km(lat, lng, *centre) > MAX_KM_FROM_CENTRE:
        raise HTTPException(422, f"That location is outside {city}.")
    return lat, lng


def _start_session(db: Session, response: Response, user: User) -> None:
    days = get_settings().session_days
    raw = issue_token(db, user, "session", "web", timedelta(days=days))
    response.set_cookie(
        SESSION_COOKIE, raw, max_age=days * 86400, httponly=True, samesite="lax", path="/",
        secure=get_settings().public_url.startswith("https://"),
    )


@router.post("/auth/signup", response_model=UserOut)
def signup(body: Signup, response: Response, db: Session = Depends(get_db)):
    lat, lng = _location(body.city, body.lat, body.lng)
    user = User(
        email=body.email, password_hash=hash_password(body.password), name=body.name, diet=body.diet,
        allergens=body.allergens, city=body.city, address=body.address, lat=lat, lng=lng, budget=body.budget,
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "An account with this email already exists.") from exc
    _start_session(db, response, user)
    return user


@router.post("/auth/login", response_model=UserOut)
def login(body: Login, request: Request, response: Response, db: Session = Depends(get_db)):
    tries = count_login(db, request, body.email)
    user = db.scalar(select(User).where(User.email == body.email))
    if not verify_password(body.password, user.password_hash if user else None):
        raise HTTPException(401, "Wrong email or password.")
    forgive(db, tries)
    _start_session(db, response, user)
    return user


@router.post("/auth/logout")
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    raw = raw_token(request)
    row = find_token(db, raw) if raw else None
    if row and row.kind == "session":
        db.delete(row)
        db.commit()
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"ok": True}


@router.get("/session", response_model=SessionOut)
def session(request: Request, response: Response, db: Session = Depends(get_db)):
    """Who this browser is signed in as. A visitor gets 200 too, so opening the page is not an error."""
    raw = request.cookies.get(SESSION_COOKIE)
    row = find_token(db, raw) if raw else None
    response.headers["Cache-Control"] = "no-store"
    return {"user": db.get(User, row.user_id) if row and row.kind == "session" else None}


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(current_user)):
    return user


@router.patch("/me", response_model=UserOut)
def update_me(
    body: ProfilePatch, user: User = Depends(user_with("session", "eval")), db: Session = Depends(get_db)
):
    changes = body.model_dump(exclude_none=True)
    if {"city", "lat", "lng"} & changes.keys():
        changes["lat"], changes["lng"] = _location(changes.get("city", user.city), body.lat, body.lng)
    for key, value in changes.items():
        setattr(user, key, value)
    db.commit()
    return user


@router.get("/me/tokens")
def list_tokens(user: User = Depends(web_user), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(AuthToken).where(AuthToken.user_id == user.id, AuthToken.kind == "mcp")
        .order_by(AuthToken.created_at.desc()))
    return [{"id": t.id, "label": t.label, "created_at": t.created_at, "expires_at": t.expires_at} for t in rows]


@router.post("/me/tokens")
def create_token(body: TokenIn, user: User = Depends(web_user), db: Session = Depends(get_db)):
    raw = issue_token(db, user, "mcp", body.label, timedelta(days=30))
    row = find_token(db, raw)
    return {"id": row.id, "label": row.label, "token": raw, "expires_at": row.expires_at}


@router.delete("/me/tokens/{token_id}")
def revoke_token(token_id: str, user: User = Depends(web_user), db: Session = Depends(get_db)):
    db.execute(delete(AuthToken).where(
        AuthToken.id == token_id, AuthToken.user_id == user.id, AuthToken.kind == "mcp"))
    db.commit()
    return {"ok": True}


@router.post("/eval/token")
def eval_token(body: EvalProfile, db: Session = Depends(get_db)):
    """Required by the brief: a fresh user with this profile, and a bearer token that works on /mcp."""
    if not get_settings().eval_tokens_enabled:
        raise HTTPException(404, "Not found.")
    lat, lng = CITY_CENTRES[body.city]
    user = User(name="Eval user", diet=body.diet, allergens=body.allergens, city=body.city, address="City centre",
                lat=lat, lng=lng, budget=body.budget, is_eval=True)
    db.add(user)
    db.flush()
    return {"token": issue_token(db, user, "eval", "eval", timedelta(days=2))}


@router.get("/meta")
def meta(db: Session = Depends(get_db)):
    return {
        "cities": list(CITY_CENTRES), "diets": list(DIETS), "allergens": list(ALLERGENS),
        "cuisines": sorted(db.scalars(select(Restaurant.cuisine).distinct())),
        "mcp_url": f"{get_settings().public_url.rstrip('/')}/mcp",
    }
