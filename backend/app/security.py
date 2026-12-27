"""Passwords, sessions and bearer tokens."""

import hashlib
import secrets
import threading
from datetime import timedelta

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from fastapi import Depends, HTTPException, Request
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from .db import get_db, utcnow
from .models import AuthToken, LoginAttempt, User

SESSION_COOKIE = "twiggy_session"
_hasher = PasswordHasher()
_DUMMY_HASH = _hasher.hash("not-a-real-password")
# Each hash takes 64 MB, so a burst of logins could otherwise use up the memory of a small server.
_hashing = threading.BoundedSemaphore(4)

LOGIN_WINDOW = timedelta(minutes=15)
PER_ACCOUNT, PER_ADDRESS = 10, 100  # failed logins from one network address: to one account, and in total


def hash_password(password: str) -> str:
    with _hashing:
        return _hasher.hash(password)


def verify_password(password: str, stored: str | None) -> bool:
    """Always does the hashing work, so response time does not reveal which emails exist."""
    try:
        with _hashing:
            return _hasher.verify(stored or _DUMMY_HASH, password) and stored is not None
    except (VerifyMismatchError, InvalidHashError):
        return False


def _digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def count_login(db: Session, request: Request, email: str) -> list[LoginAttempt]:
    """Refuses a login after too many failed ones, and returns the records of this one for `forgive`.

    Written down first and counted second, so parallel guesses cannot all slip under the limit. Counted per network
    address, so guessing from elsewhere never locks the owner out.
    """
    address = request.headers.get("x-real-ip") or (request.client.host if request.client else "")  # Vercel sets it
    tries = [LoginAttempt(key=_digest(f"{email} {address}")), LoginAttempt(key=_digest(address))]
    db.execute(delete(LoginAttempt).where(LoginAttempt.at < utcnow() - LOGIN_WINDOW))
    db.add_all(tries)
    db.commit()
    for row, limit in zip(tries, (PER_ACCOUNT, PER_ADDRESS), strict=True):
        if db.scalar(select(func.count()).where(LoginAttempt.key == row.key)) > limit:
            db.execute(delete(LoginAttempt).where(LoginAttempt.id.in_([t.id for t in tries])))
            db.commit()
            raise HTTPException(429, "Too many failed logins. Please wait 15 minutes and try again.")
    return tries


def forgive(db: Session, tries: list[LoginAttempt]) -> None:
    """The password was right: forget the earlier typos for this account."""
    account, address = tries
    db.execute(delete(LoginAttempt).where((LoginAttempt.key == account.key) | (LoginAttempt.id == address.id)))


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


def current_token(request: Request, db: Session = Depends(get_db)) -> AuthToken:
    raw = raw_token(request)
    row = find_token(db, raw) if raw else None
    if row is None:
        raise HTTPException(401, "Please log in.")
    return row


def current_user(token: AuthToken = Depends(current_token), db: Session = Depends(get_db)) -> User:
    user = db.get(User, token.user_id)
    if user is None:
        raise HTTPException(401, "Please log in.")
    return user


def user_with(*kinds: str):
    """The current user, but only for these kinds of token. A token given to an assistant can order food. It cannot
    change allergies, or create further tokens that would go on working after it is disconnected."""

    def check(token: AuthToken = Depends(current_token), user: User = Depends(current_user)) -> User:
        if token.kind not in kinds:
            raise HTTPException(403, "Please do this in the Twiggy web app.")
        return user

    return check
