"""Group orders: what a friend with the link can do, and everything they cannot."""

import uuid
from datetime import timedelta

import httpx2
import pytest
from sqlalchemy import select, update

from backend.app import commerce
from backend.app.db import SessionLocal, utcnow
from backend.app.models import GroupItem, GroupLink

from .conftest import mcp_status
from .test_mcp import dish

IDLI, NONVEG, TREE_NUT, DOSA = "D0005", "D0002", "D0003", "D0001"
LEMON_RICE = dish(name="Lemon Rice (Regular)")  # contains peanut
OTHER_PLACE = dish("R037")  # another open restaurant in the same city


@pytest.fixture
def web(base_url):
    with httpx2.Client(base_url=base_url, timeout=30) as client:
        yield client


@pytest.fixture
def party(person, web):
    """A host with one dosa in the cart and an open link."""

    class Party:
        def __init__(self, **profile):
            self.host = person(**profile)
            self.host.ok("add_to_cart", dish_id=DOSA)
            self.token = self.open()

        def open(self) -> str:
            url = self.host.http.post("/api/group").raise_for_status().json()["url"]
            return url.partition("/?group=")[2]

        def look(self, **params):
            return web.get(f"/api/group/{self.token}", params=params)

        def add(self, dish_id=IDLI, name="Ravi", quantity=1, **more):
            body = {"guest_name": name, "dish_id": dish_id, "quantity": quantity, **more}
            return web.post(f"/api/group/{self.token}/items", json=body)

        def cart(self) -> dict[str, int]:
            return {i["dish_id"]: i["quantity"] for i in self.host.ok("view_cart")["items"]}

        def shares(self, dish_id) -> dict[str, int]:
            line = next(i for i in self.host.http.get("/api/group").json()["items"] if i["dish_id"] == dish_id)
            return {s["name"]: s["quantity"] for s in line["added_by"]}

    return Party


def code(response) -> str:
    return response.json()["error"]["code"]


def test_only_a_signed_in_host_with_a_cart_can_share(web, person):
    assert web.post("/api/group").status_code == 401
    assert code(person().http.post("/api/group")) == "CART_EMPTY"


def test_only_a_hash_of_the_token_is_stored(party):
    p = party()
    assert len(p.token) >= 32
    with SessionLocal() as db:
        stored = {value for link in db.scalars(select(GroupLink)) for value in (link.id, link.token_hash)}
    assert p.token not in stored


def test_guest_sees_the_order_and_nothing_private(web, base_url):
    account = {"email": f"{uuid.uuid4().hex}@example.com", "password": "correct horse", "name": "Asha Rao",
               "city": "Bengaluru", "address": "12 Secret Lane", "diet": "veg", "allergens": ["tree_nut"],
               "budget": 4321}
    with httpx2.Client(base_url=base_url, timeout=30) as host:
        host.post("/api/auth/signup", json=account).raise_for_status()
        host.post("/api/cart/items", json={"dish_id": DOSA}).raise_for_status()
        token = host.post("/api/group").raise_for_status().json()["url"].partition("/?group=")[2]
    shown = web.get(f"/api/group/{token}")
    view = shown.json()
    assert set(view) == {
        "host_name", "restaurant_name", "cuisine", "expires_at", "dishes", "items", "total", "notes"}
    assert set(view["dishes"][0]) == {"id", "name", "veg_type", "spice_level", "allergens", "price"}
    assert view["host_name"] == "Asha" and view["items"][0]["host_quantity"] == 1
    for private in (account["email"], "Rao", "Secret", "4321", "tree_nut", "budget", "eta", "distance"):
        assert private not in shown.text


def test_guest_adds_a_dish_and_the_host_sees_who(party):
    p = party()
    view = p.add(quantity=2)
    assert view.status_code == 200 and view.json()["total"] == 343 + 2 * 286
    p.add(name="  Meera  ")
    p.add(dish_id=DOSA)
    assert p.cart() == {DOSA: 2, IDLI: 3}
    assert p.shares(IDLI) == {"Ravi": 2, "Meera": 1} and p.shares(DOSA) == {"Ravi": 1}


def test_host_rules_apply_to_guests_without_being_revealed(party):
    p = party(diet="veg", allergens=["tree_nut"])
    offered = {d["id"] for d in p.look().json()["dishes"]}
    messages = set()
    for blocked in (NONVEG, TREE_NUT, OTHER_PLACE, "D9999"):
        refused = p.add(blocked)
        assert refused.status_code == 409 and code(refused) == "NOT_AVAILABLE" and blocked not in offered
        messages.add(refused.json()["error"]["message"])
    assert messages == {"That dish isn't available for this group order. Please choose another."}
    assert p.cart() == {DOSA: 1} and p.host.http.get("/api/group").json()["items"][0]["added_by"] == []


def test_guest_allergies_are_extra_rules(party):
    p = party()
    assert LEMON_RICE in {d["id"] for d in p.look().json()["dishes"]}
    assert LEMON_RICE not in {d["id"] for d in p.look(avoid=["nuts"]).json()["dishes"]}
    refused = p.add(LEMON_RICE, avoid_allergens=["nuts"])
    assert code(refused) == "ALLERGEN_BLOCKED" and "contains peanut" in refused.json()["error"]["message"]
    assert "sesame" in p.look(avoid=["sesame"]).json()["notes"][0]
    # A guest saying they have no allergies never relaxes the host's rules.
    assert code(party(allergens=["peanut"]).add(LEMON_RICE, avoid_allergens=[])) == "NOT_AVAILABLE"


def test_guest_cannot_switch_restaurant_or_do_anything_else(party, web):
    p = party()
    assert code(p.add(OTHER_PLACE, replace_cart=True)) == "NOT_AVAILABLE"
    assert p.cart() == {DOSA: 1}
    bearer = {"Authorization": f"Bearer {p.token}"}
    for method, path in (("GET", "/api/cart"), ("GET", "/api/me"), ("GET", "/api/orders"), ("DELETE", "/api/cart"),
                         ("POST", "/api/orders/preview"), ("DELETE", "/api/group")):
        assert web.request(method, path, headers=bearer).status_code == 401, path
    assert mcp_status(bearer["Authorization"]) == 401
    assert web.delete(f"/api/group/{p.token}/items").status_code == 405


@pytest.mark.parametrize("bad", [
    {"quantity": 0}, {"quantity": 11}, {"quantity": -1}, {"name": " "}, {"name": "x" * 41},
    {"avoid_allergens": ["x"] * 21},
])
def test_guest_input_is_checked(party, bad):
    p = party()
    assert p.add(**bad).status_code == 422
    assert p.cart() == {DOSA: 1}


def test_a_dish_cannot_go_past_the_cart_limit(party):
    p = party()
    p.host.ok("add_to_cart", dish_id=IDLI, quantity=45)
    assert code(p.add(quantity=6)) == "INVALID_QUANTITY"
    assert p.cart()[IDLI] == 45 and p.shares(IDLI) == {}


def test_a_guest_change_cancels_the_hosts_confirmation(party):
    p = party(budget=1000)
    before = p.host.ok("preview_order")["confirmation_id"]
    p.add()
    assert "CART_CHANGED" in p.host.refused("place_order", confirmation_id=before)
    order = p.host.ok("place_order", confirmation_id=p.host.ok("preview_order")["confirmation_id"])
    assert {i["dish_id"] for i in order["items"]} == {DOSA, IDLI}


def _order(host):
    host.ok("place_order", confirmation_id=host.ok("preview_order")["confirmation_id"])


@pytest.mark.parametrize("ending", [
    _order,
    lambda host: host.ok("update_cart_item", dish_id=DOSA, quantity=0),
    lambda host: host.http.delete("/api/cart").raise_for_status(),
    lambda host: host.ok("add_to_cart", dish_id=OTHER_PLACE, replace_cart=True),
])
def test_link_ends_with_its_cart_and_never_comes_back(party, ending):
    p = party()
    p.add(DOSA)
    p.host.ok("update_cart_item", dish_id=DOSA, quantity=1)
    ending(p.host)
    assert p.look().status_code == 404 and code(p.add()) == "GROUP_ORDER_ENDED"
    # A new cart at the same restaurant must not wake the old link up.
    p.host.ok("add_to_cart", dish_id=DOSA, replace_cart=True)
    assert p.look().status_code == 404 and p.add().status_code == 404
    assert p.cart() == {DOSA: 1} and p.host.http.get("/api/group").json()["active"] is False


def test_link_expires_and_can_be_stopped(party, web):
    p = party()
    with SessionLocal() as db:
        db.execute(update(GroupLink).values(expires_at=utcnow() - timedelta(seconds=1))
                   .where(GroupLink.id == p.host.http.get("/api/group").json()["link_id"]))
        db.commit()
    assert p.look().status_code == 404 and p.add().status_code == 404

    q = party()
    q.host.http.delete("/api/group").raise_for_status()
    assert q.look().status_code == 404 and q.cart() == {DOSA: 1}
    assert web.get("/api/group/not-a-real-token").status_code == 404


def test_a_dish_that_went_in_is_reported_even_if_sharing_stops_at_that_moment(party, monkeypatch):
    p = party()
    add_to_cart = commerce.add_to_cart

    def add_then_stop_sharing(*args, **kwargs):
        cart = add_to_cart(*args, **kwargs)
        p.host.http.delete("/api/group").raise_for_status()
        return cart

    monkeypatch.setattr(commerce, "add_to_cart", add_then_stop_sharing)
    assert p.add().status_code == 200
    assert p.cart() == {DOSA: 1, IDLI: 1} and p.look().status_code == 404


def test_a_new_link_replaces_the_old_one_and_keeps_who_added_what(party):
    p = party()
    p.add()
    old, p.token = p.token, p.open()
    assert p.look().status_code == 200 and p.shares(IDLI) == {"Ravi": 1}
    p.token = old
    assert p.look().status_code == 404


def test_names_never_claim_more_than_the_cart_holds(party):
    p = party()
    p.host.ok("add_to_cart", dish_id=IDLI)
    p.add(quantity=2)
    p.add(name="Meera")
    p.host.ok("update_cart_item", dish_id=IDLI, quantity=3)  # the host's own one goes first
    assert p.shares(IDLI) == {"Ravi": 2, "Meera": 1}
    p.host.ok("update_cart_item", dish_id=IDLI, quantity=1)  # then the latest addition
    assert p.shares(IDLI) == {"Ravi": 1}
    p.host.ok("update_cart_item", dish_id=IDLI, quantity=0)
    p.host.ok("add_to_cart", dish_id=IDLI, quantity=2)
    assert p.shares(IDLI) == {}  # added again by the host, so it is the host's


def test_links_of_different_hosts_do_not_mix(party):
    p, q = party(), party()
    p.add()
    assert q.cart() == {DOSA: 1} and q.look().json()["items"][0]["added_by"] == []
    with SessionLocal() as db:
        owners = {r.link_id for r in db.scalars(select(GroupItem).where(GroupItem.guest_name == "Ravi"))}
        assert q.host.http.get("/api/group").json()["link_id"] not in owners
