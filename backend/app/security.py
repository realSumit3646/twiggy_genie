"""Passwords, sessions and bearer tokens."""

import hashlib
import secrets
from datetime import timedelta

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from fastapi import Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import get_db, utcnow
from .models import AuthToken, User

SESSION_COOKIE = "twiggy_session"
_hasher = PasswordHasher()
_DUMMY_HASH = _hasher.hash("not-a-real-password")


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, stored: str | None) -> bool:
    """Always does the hashing work, so response time does not reveal which emails exist."""
    try:
        return _hasher.verify(stored or _DUMMY_HASH, password) and stored is not None
    except (VerifyMismatchError, InvalidHashError):
        return False


def _digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def issue_token(db: Session, user: User, kind: str, label: str = "", ttl: timedelta = timedelta(days=30)) -> str:
    raw = f"twg_{secrets.token_urlsafe(32)}"
    db.add(AuthToken(user_id=user.id, token_hash=_digest(raw), kind=kind, label=label, expires_at=utcnow() + ttl))
    db.commit()
    return raw


def find_token(db: Session, raw: str) -> AuthToken | None:
    row = db.scalar(select(AuthToken).where(AuthToken.token_hash == _digest(raw)))
    return row if row and row.expires_at > utcnow() else None


def raw_token(request: Request) -> str | None:
    scheme, _, value = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() == "bearer" and value:
        return value.strip()
    return request.cookies.get(SESSION_COOKIE)


def current_user(request: Request, db: Session = Depends(get_db)) -> User:
    raw = raw_token(request)
    row = find_token(db, raw) if raw else None
    user = db.get(User, row.user_id) if row else None
    if user is None:
        raise HTTPException(401, "Please log in.")
    return user
