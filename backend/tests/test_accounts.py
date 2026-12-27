"""Sign up, log in, sessions and tokens."""

import uuid

import httpx2
import pytest

from backend.app.db import SessionLocal
from backend.app.models import AuthToken, User

from .conftest import mcp_status


@pytest.fixture
def web(base_url):
    with httpx2.Client(base_url=base_url, timeout=30) as client:
        yield client


def new_account(**changes) -> dict:
    return {"email": f"{uuid.uuid4().hex}@example.com", "password": "correct horse", "name": "Asha", "city": "Pune",
            "address": "12 MG Road", "diet": "veg", "allergens": ["Peanuts"], "budget": 400} | changes


def test_signup_login_logout(web):
    account = new_account()
    signed_up = web.post("/api/auth/signup", json=account)
    assert signed_up.status_code == 200 and signed_up.json()["allergens"] == ["peanut"]
    cookie = signed_up.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=lax" in cookie
    assert "password" not in signed_up.text
    assert web.get("/api/me").json()["city"] == "Pune"
    web.post("/api/auth/logout")
    web.cookies.clear()
    assert web.get("/api/me").status_code == 401
    assert web.post("/api/auth/login", json=account | {"password": "wrong"}).status_code == 401
    assert web.post("/api/auth/login", json={k: account[k] for k in ("email", "password")}).status_code == 200


def test_signup_checks_its_input(web):
    account = new_account()
    assert web.post("/api/auth/signup", json=account).status_code == 200
    assert web.post("/api/auth/signup", json=account).status_code == 409
    for bad in ({"password": "short"}, {"diet": "keto"}, {"city": "Paris"}, {"email": "nope"}, {"budget": -5}):
        assert web.post("/api/auth/signup", json=new_account(**bad)).status_code == 422, bad


def test_secrets_are_stored_hashed_and_sessions_do_not_work_on_mcp(web):
    account = new_account()
    web.post("/api/auth/signup", json=account)
    session = web.cookies["twiggy_session"]
    token = web.post("/api/me/tokens", json={"label": "Cursor"}).json()
    with SessionLocal() as db:
        user = db.query(User).filter_by(email=account["email"]).one()
        assert user.password_hash.startswith("$argon2id$")
        stored = {t.token_hash for t in db.query(AuthToken).filter_by(user_id=user.id)}
        assert not stored & {session, token["token"]}
    assert mcp_status(f"Bearer {session}") == 401
    assert mcp_status(f"Bearer {token['token']}") != 401
    assert "token" not in web.get("/api/me/tokens").json()[0]
    web.delete(f"/api/me/tokens/{token['id']}")
    assert mcp_status(f"Bearer {token['token']}") == 401


def test_eval_token_contract(web):
    r = web.post("/api/eval/token", json={"diet": "jain", "allergens": ["nuts"], "city": "mumbai", "budget": 500})
    assert set(r.json()) == {"token"}
    me = web.get("/api/me", headers={"Authorization": f"Bearer {r.json()['token']}"}).json()
    assert (me["diet"], me["allergens"], me["city"], me["budget"]) == ("jain", ["peanut", "tree_nut"], "Mumbai", 500)
    assert web.post("/api/eval/token", json={"diet": "veg", "allergens": None, "city": "Delhi"}).status_code == 200
    assert web.post("/api/eval/token", json={"diet": "veg", "city": "Paris"}).status_code == 422


@pytest.mark.parametrize("extra", [
    {"allergens": "peanut"}, {"allergies": ["peanut"]}, {"allergens": ["peanut allergy"]},
    {"profile": {"diet": "veg", "allergens": ["peanut"], "city": "Delhi"}},
])
def test_an_allergy_is_never_dropped_because_of_how_it_was_sent(web, extra):
    token = web.post("/api/eval/token", json={"diet": "veg", "city": "Delhi", "budget": 500} | extra).json()["token"]
    me = web.get("/api/me", headers={"Authorization": f"Bearer {token}"}).json()
    assert (me["diet"], me["allergens"], me["city"]) == ("veg", ["peanut"], "Delhi")


def test_pages_need_a_login(web):
    for path in ("/api/cart", "/api/orders", "/api/restaurants", "/api/me/tokens"):
        assert web.get(path).status_code == 401
