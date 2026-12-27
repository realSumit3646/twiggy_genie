"""What tokens may do, limits on guessing and chatting, odd input, and response headers.

On Postgres several test processes share one database, so a test changes only the rows of its own user.
"""

import json
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import httpx2
import pytest
from sqlalchemy import create_engine, inspect, update
from sqlalchemy.exc import DataError

from backend.app import commerce, group
from backend.app.config import get_settings
from backend.app.db import Base, SessionLocal, utcnow
from backend.app.models import AuthToken, LoginAttempt
from backend.app.security import _digest

from .conftest import MCP_URL, in_process, mcp_status, on_server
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


@pytest.fixture
def log_in(member):
    """log_in(password, address) returns the status. Each test gets its own network addresses."""
    network = uuid.uuid4().hex

    def go(password="correct horse", address="home", email=None):
        return member.post("/api/auth/login", json={"email": email or member.account["email"], "password": password},
                           headers={"X-Real-IP": f"{network} {address}"}).status_code

    def wait(address, minutes):
        keys = [_digest(f"{network} {address}"), _digest(f"{member.account['email']} {network} {address}")]
        with SessionLocal() as db:
            tries = update(LoginAttempt).where(LoginAttempt.key.in_(keys))
            assert db.execute(tries.values(at=utcnow() - timedelta(minutes=minutes))).rowcount == 20
            db.commit()

    go.wait = wait
    return go


def test_guessing_is_stopped_without_locking_the_owner_out(log_in):
    assert [log_in("a guess", "thief") for _ in range(12)] == [401] * 10 + [429] * 2
    assert log_in(address="thief") == 429  # even the right password, or the limit would confirm a guess
    assert log_in(address="home") == 200
    log_in.wait("thief", 14)
    assert log_in(address="thief") == 429
    log_in.wait("thief", 16)
    assert log_in(address="thief") == 200


def test_parallel_guesses_do_not_slip_under_the_limit(log_in):
    with ThreadPoolExecutor(20) as pool:
        results = list(pool.map(lambda _: log_in("a guess", "thief"), range(30)))
    assert results.count(401) <= 10 and results.count(429) >= 20


def test_typos_are_forgotten_after_a_login_and_one_address_cannot_try_many_accounts(log_in, monkeypatch):
    for _ in range(4):
        assert [log_in("typo") for _ in range(4)] == [401] * 4 and log_in() == 200
    monkeypatch.setattr("backend.app.security.PER_ADDRESS", 20)
    results = [log_in("a guess", "thief", f"{n}@example.com") for n in range(22)]
    assert results == [401] * 20 + [429] * 2


def test_newer_tables_are_added_to_a_database_that_is_already_seeded(monkeypatch, tmp_path):
    older = create_engine(f"sqlite:///{(tmp_path / 'older.db').as_posix()}")
    Base.metadata.create_all(older, tables=[t for name, t in Base.metadata.tables.items() if name != "login_attempts"])
    assert "login_attempts" not in inspect(older).get_table_names()
    monkeypatch.setattr(group, "engine", older)
    group.create_tables()
    assert "login_attempts" in inspect(older).get_table_names()
    older.dispose()


def change_tokens(http, kind, **values):
    mine = (AuthToken.user_id == http.get("/api/me").json()["id"]) & (AuthToken.kind == kind)
    with SessionLocal() as db:
        assert db.execute(update(AuthToken).where(mine).values(**values)).rowcount
        db.commit()


def test_a_flood_of_chat_messages_is_slowed_down(person, monkeypatch):
    async def reply(self):
        self.say("Hello.")

    monkeypatch.setattr("backend.app.agent.Turn._converse", reply)
    monkeypatch.setattr("backend.app.routers.chat.MAX_TURNS", 2)
    who, body = person(), {"message": "Hello"}
    assert [who.http.post("/api/chat", json=body).status_code for _ in range(3)] == [200, 200, 429]
    assert "Your cart is safe" in who.http.post("/api/chat", json=body).json()["error"]["message"]
    assert person().http.post("/api/chat", json=body).status_code == 200  # nobody else is slowed down
    change_tokens(who.http, "agent", created_at=utcnow() - timedelta(minutes=6))
    assert who.http.post("/api/chat", json=body).status_code == 200


def test_the_session_route_answers_visitors_without_an_error(member, base_url):
    def seen(cookie):
        response = httpx2.get(f"{base_url}/api/session", headers={"Cookie": f"twiggy_session={cookie}"})
        assert response.status_code == 200
        return response.json()["user"]

    assert httpx2.get(f"{base_url}/api/session").json() == {"user": None}
    cookie, assistant = member.cookies["twiggy_session"], member.post("/api/me/tokens", json={}).json()["token"]
    assert seen(cookie) == member.get("/api/me").json()
    assert seen(assistant) is None and seen("made-up") is None
    member.post("/api/auth/logout")
    assert seen(cookie) is None
    member.post("/api/auth/login", json={k: member.account[k] for k in ("email", "password")})
    cookie = member.cookies["twiggy_session"]
    assert seen(cookie)
    change_tokens(member, "session", expires_at=utcnow())
    assert seen(cookie) is None


def send(http, method, path, body):
    """httpx refuses to send NaN and broken Unicode, but other clients do not."""
    return http.request(method, path, content=json.dumps(body), headers={"Content-Type": "application/json"})


ODD = [
    {"lat": float("inf"), "lng": 77.5}, {"lat": float("nan"), "lng": 77.5}, {"lat": 12.9, "lng": float("-inf")},
    {"lat": 91, "lng": 77.5}, {"city": "\ud800"}, {"diet": "\ud800"}, {"address": "     "}, {"address": "12 MG\0 Road"},
    {"name": "   "}, {"name": "A\0"},
]


@pytest.mark.parametrize("odd", [*ODD, {"email": "\u0130" * 240 + "@example.com"}, {"email": "a\0b@example.com"}])
def test_odd_input_is_refused_at_sign_up(web, odd):
    assert send(web, "POST", "/api/auth/signup", new_account(**odd)).status_code == 422


@pytest.mark.parametrize("odd", ODD)
def test_odd_input_is_refused_in_the_profile(member, odd):
    before = member.get("/api/me").json()
    assert send(member, "PATCH", "/api/me", odd).status_code == 422
    assert member.get("/api/me").json() == before


def test_an_email_is_tidied_before_it_is_compared(member):
    email = f"  {member.account['email'].upper()} "
    assert member.post("/api/auth/signup", json=new_account(email=email)).status_code == 409
    assert member.post("/api/auth/login", json={"email": email, "password": "correct horse"}).status_code == 200


def test_errors_have_one_shape_and_say_nothing_about_the_inside(member, monkeypatch):
    unreadable = member.post("/api/auth/login", content=b'"\xff"', headers={"Content-Type": "application/json"})
    for status, response in (
        (400, unreadable), (404, member.get("/%00")), (405, member.post("/api/health")),
        (422, send(member, "POST", "/api/cart/items", {"dish_id": "\ud800"})),
        (422, send(member, "POST", "/api/eval/token", {"city": "\ud800"})),
    ):
        assert response.status_code == status and response.json()["error"]["message"], response.text

    def refuse(*_args):
        raise DataError("INSERT ...", {}, ValueError("PostgreSQL text fields cannot contain NUL (0x00) bytes"))

    monkeypatch.setattr(commerce, "view_cart", refuse)
    refused = member.get("/api/cart")
    assert refused.status_code == 422 and "INSERT" not in refused.text and "PostgreSQL" not in refused.text


def test_other_websites_reach_only_mcp_and_the_evaluation_token(web):
    ask = {"Origin": "https://inspector.example", "Access-Control-Request-Method": "POST"}
    wanted = "authorization,content-type,mcp-protocol-version,mcp-session-id,last-event-id"
    full = ask | {"Access-Control-Request-Headers": wanted}

    async def call_mcp():
        async with in_process({"Origin": "https://inspector.example"}) as http:
            return (await http.options(MCP_URL, headers=full),
                    await http.post(MCP_URL, json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"}),
                    await http.get("http://localhost:8000/.well-known/oauth-protected-resource/mcp"))

    preflight, no_token, metadata = on_server(call_mcp())
    assert no_token.status_code == 401 and "WWW-Authenticate" in no_token.headers["access-control-expose-headers"]
    assert no_token.headers["www-authenticate"] and metadata.status_code == 200
    assert no_token.headers["access-control-allow-origin"] == metadata.headers["access-control-allow-origin"] == "*"
    for allowed in (preflight, web.options("/api/eval/token", headers=full)):
        assert allowed.status_code == 200 and allowed.headers["access-control-allow-origin"] == "*"
        assert set(wanted.split(",")) <= set(allowed.headers["access-control-allow-headers"].lower().split(", "))
        assert "access-control-allow-credentials" not in allowed.headers
    token = web.post("/api/eval/token", json={}, headers={"Origin": "https://inspector.example"})
    assert "Mcp-Session-Id" in token.headers["access-control-expose-headers"]
    for path in ("/api/auth/login", "/api/cart/items", "/api/chat"):
        refused = web.options(path, headers=ask | {"Access-Control-Request-Headers": "content-type"})
        assert refused.status_code == 405 and "access-control-allow-origin" not in refused.headers
    login = {"email": "a@b.co", "password": "x"}
    guess = web.post("/api/auth/login", json=login, headers={"Origin": "https://a.example"})
    assert guess.status_code == 401 and "access-control-allow-origin" not in guess.headers


@pytest.fixture
def built(monkeypatch, tmp_path):
    """A small build of the web app."""
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("<!doctype html>" + "<p>Twiggy</p>" * 200)
    (tmp_path / "assets/app-1a2b.js").write_text("console.log('dosa');" * 200)
    (tmp_path / "assets/dosa-1a2b.webp").write_bytes(b"picture" * 400)
    monkeypatch.setattr("backend.app.main.DIST", tmp_path.resolve())


def test_every_response_has_the_security_headers(web, built, monkeypatch):
    for path in ("/", "/assets/app-1a2b.js", "/api/meta", "/api/me", "/api/nope"):
        headers = web.get(path).headers
        assert headers["x-content-type-options"] == "nosniff" and headers["referrer-policy"]
        assert "frame-ancestors 'none'" in headers["content-security-policy"]
        assert "script-src 'self';" in headers["content-security-policy"]
        assert "strict-transport-security" not in headers
    monkeypatch.setattr(get_settings(), "public_url", "https://twiggy.example")
    assert "max-age" in web.get("/").headers["strict-transport-security"]


def test_hashed_files_are_kept_by_the_browser_and_the_page_is_not(web, built):
    assert "immutable" in web.get("/assets/app-1a2b.js").headers["cache-control"]
    assert web.get("/").headers["cache-control"] == "no-cache"
    missing = web.get("/assets/old-9z.js")
    assert missing.status_code == 404 and "immutable" not in missing.headers.get("cache-control", "")


def test_text_is_compressed_but_streams_and_pictures_are_not(web, built, person):
    for path in ("/", "/assets/app-1a2b.js"):
        assert web.get(path).headers["content-encoding"] == "gzip"
    assert "content-encoding" not in web.get("/assets/dosa-1a2b.webp").headers
    who = person()
    assert who.http.get("/api/restaurants").headers["content-encoding"] == "gzip"
    who.ok("add_to_cart", dish_id="D0001")
    order = who.ok("place_order", confirmation_id=who.ok("preview_order")["confirmation_id"])
    with who.http.stream("GET", f"/api/orders/{order['id']}/events") as events:
        assert "content-encoding" not in events.headers
        assert next(events.iter_lines()).startswith("data: ")
