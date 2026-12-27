"""What tokens may do, limits on guessing and chatting, odd input, and response headers."""

import httpx2
import pytest

from .conftest import mcp_status
from .test_accounts import new_account


@pytest.fixture
def web(base_url):
    with httpx2.Client(base_url=base_url, timeout=30) as client:
        yield client


@pytest.fixture
def member(web):
    """A browser signed in to a new account."""
    web.account = new_account()
    web.post("/api/auth/signup", json=web.account).raise_for_status()
    return web


def test_an_assistant_token_orders_food_but_does_not_manage_the_account(member, base_url):
    token = member.post("/api/me/tokens", json={"label": "Cursor"}).json()
    assert mcp_status(f"Bearer {token['token']}") == 200
    with httpx2.Client(base_url=base_url, headers={"Authorization": f"Bearer {token['token']}"}) as assistant:
        assert assistant.get("/api/cart").status_code == 200
        refused = assistant.post("/api/me/tokens", json={"label": "a second one"})
        assert refused.status_code == 403 and refused.json()["error"]["code"] == "FORBIDDEN"
        assert assistant.get("/api/me/tokens").status_code == 403
        assert assistant.delete(f"/api/me/tokens/{token['id']}").status_code == 403
        assert assistant.patch("/api/me", json={"allergens": []}).status_code == 403
    assert member.get("/api/me").json()["allergens"] == ["peanut"]
    assert len(member.get("/api/me/tokens").json()) == 1


def test_an_evaluation_token_may_change_its_profile_but_not_make_tokens(person):
    who = person()
    assert who.http.patch("/api/me", json={"budget": 700}).json()["budget"] == 700
    assert who.http.post("/api/me/tokens", json={}).status_code == 403
