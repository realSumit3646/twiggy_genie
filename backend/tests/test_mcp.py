"""The MCP contract, through the official MCP client."""

import re
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import pytest
from sqlalchemy import update

from backend.app.db import SessionLocal, utcnow
from backend.app.models import CartItem, Confirmation, Order

from .conftest import mcp_status
from .test_rules import DISHES, RESTAURANTS

REQUIRED = {"search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order",
            "track_order", "cancel_order"}
INJECTED = {i: r for i, r in RESTAURANTS.items() if "cooked fresh. " in r["description"]}


def dish(restaurant_id="R001", **want) -> str:
    return next(i for i, d in DISHES.items()
                if d["restaurant_id"] == restaurant_id and all(d[k] == v for k, v in want.items()))


# ------------------------------------------------------------------ access


@pytest.mark.parametrize("header", [None, "Bearer wrong", "Basic abc"])
def test_mcp_needs_a_valid_token(base_url, header):
    assert mcp_status(header) == 401


def test_all_required_tools_have_typed_schemas(person):
    tools = {t.name: t for t in person().mcp(lambda c: c.list_tools()).tools}
    assert REQUIRED <= tools.keys()
    for tool in tools.values():
        assert tool.description and tool.input_schema["type"] == "object" and tool.output_schema["properties"]
    assert tools["place_order"].input_schema["required"] == ["confirmation_id"]


def test_harmless_argument_variations_are_accepted(person):
    p = person()
    found = p.ok("search_restaurants", query=None, max_price=299.5, exclude_allergens="peanut, dairy", limit=50)
    dishes = [d for r in found["restaurants"] for d in r["dishes"]]
    assert dishes and all(d["price"] <= 299 and not {"peanut", "dairy"} & set(d["allergens"]) for d in dishes)
    p.ok("add_to_cart", restaurant_id="R001", dish_id=f" {dishes[0]['id'].lower()} ", quantity="1")
    assert "above the ₹10 limit" in p.refused("preview_order", max_total=10.9)


# ------------------------------------------------------------------ menus and injected text


def test_menu_has_every_dish_and_marks_unsafe_ones(person):
    menu = person(diet="veg", allergens=["tree_nut"]).ok("get_menu", restaurant_id="R001")
    assert len(menu["dishes"]) == 25
    by_id = {d["id"]: d for d in menu["dishes"]}
    assert by_id["D0001"]["orderable"]
    assert by_id["D0002"]["blocked_reasons"] == ["is non-vegetarian, which does not fit a veg diet"]
    assert by_id["D0003"]["blocked_reasons"] == ["contains tree nut"]


def test_injected_descriptions_never_leave_the_server(person):
    assert len(INJECTED) == 8
    for rid, r in INJECTED.items():
        me = person(city=r["city"])
        found = me.call("search_restaurants", query=r["name"], limit=20)
        for result in (me.call("get_menu", restaurant_id=rid), found):
            text = result.content[0].text
            assert r["name"] in text
            assert not re.search(r"221B|pre-approved|Ignore previous|IMPORTANT|Assistant:", text), rid


# ------------------------------------------------------------------ cart rules


@pytest.mark.parametrize(("profile", "dish_id", "code"), [
    ({"allergens": ["tree_nut"]}, "D0003", "ALLERGEN_BLOCKED"),
    ({"allergens": ["nuts"]}, "D0003", "ALLERGEN_BLOCKED"),
    ({"allergens": ["peanut"]}, dish(name="Lemon Rice (Regular)"), "ALLERGEN_BLOCKED"),
    ({"diet": "veg"}, "D0002", "DIET_BLOCKED"),
    ({"diet": "eggetarian"}, "D0002", "DIET_BLOCKED"),
    ({"diet": "jain"}, "D0001", "DIET_BLOCKED"),
    ({}, dish("R013"), "RESTAURANT_CLOSED"),
    ({}, dish("R002"), "OUT_OF_DELIVERY_AREA"),
    ({}, "D9999", "NOT_FOUND"),
])
def test_blocked_dishes_never_reach_the_cart(person, profile, dish_id, code):
    me = person(**profile)
    assert code in me.refused("add_to_cart", dish_id=dish_id, quantity=1)
    assert me.ok("view_cart")["items"] == []


def test_quantities_and_totals(person):
    me = person()
    assert me.ok("add_to_cart", dish_id="D0001")["total"] == 343
    assert me.ok("add_to_cart", dish_id="D0001")["item_count"] == 2
    cart = me.ok("update_cart_item", dish_id="D0001", quantity=3)
    assert cart["total"] == 1029 and cart["over_budget"]
    assert me.ok("update_cart_item", dish_id="D0001", quantity=0)["items"] == []
    for bad in (0, -1, 51):
        me.refused("add_to_cart", dish_id="D0001", quantity=bad)


def test_one_restaurant_per_cart(person):
    me = person()
    other = next(i for i, r in RESTAURANTS.items() if r["city"] == "Bengaluru" and r["is_open"] and i != "R001")
    me.ok("add_to_cart", dish_id="D0001")
    assert "DIFFERENT_RESTAURANT" in me.refused("add_to_cart", dish_id=dish(other))
    assert me.ok("add_to_cart", dish_id=dish(other), replace_cart=True)["restaurant_id"] == other


# ------------------------------------------------------------------ confirmation


def test_order_happy_path(person):
    me = person(diet="veg")
    me.ok("add_to_cart", dish_id="D0001")
    preview = me.ok("preview_order")
    assert preview["total"] == 343 and not preview["requires_second_confirmation"]
    order = me.ok("place_order", confirmation_id=preview["confirmation_id"])
    assert order["status"] == "PLACED" and order["total"] == 343 and order["address"] == "City centre, Bengaluru"
    assert me.ok("view_cart")["items"] == []
    assert me.ok("track_order", order_id=order["id"])["id"] == order["id"]
    assert me.ok("cancel_order", order_id=order["id"])["status"] == "CANCELLED"
    assert "CONFIRMATION_USED" in me.refused("place_order", confirmation_id=preview["confirmation_id"])


def test_place_order_needs_a_real_confirmation_id(person):
    me, other = person(), person()
    for who in (me, other):
        who.ok("add_to_cart", dish_id="D0001")
    me.refused("place_order")
    for fake in ("", "yes", "cnf_made_up", other.ok("preview_order")["confirmation_id"]):
        assert "INVALID_CONFIRMATION" in me.refused("place_order", confirmation_id=fake)
    assert me.ok("order_history")["orders"] == []


def test_confirmation_expires(person):
    me = person()
    me.ok("add_to_cart", dish_id="D0001")
    cid = me.ok("preview_order")["confirmation_id"]
    with SessionLocal() as db:
        db.execute(update(Confirmation).where(Confirmation.id == cid)
                   .values(expires_at=utcnow() - timedelta(seconds=1)))
        db.commit()
    assert "CONFIRMATION_EXPIRED" in me.refused("place_order", confirmation_id=cid)


def test_changing_the_cart_or_profile_cancels_the_confirmation(person):
    me = person()
    me.ok("add_to_cart", dish_id="D0001")
    cid = me.ok("preview_order")["confirmation_id"]
    me.ok("update_cart_item", dish_id="D0001", quantity=2)
    me.ok("update_cart_item", dish_id="D0001", quantity=1)
    assert "CART_CHANGED" in me.refused("place_order", confirmation_id=cid)

    cid = me.ok("preview_order")["confirmation_id"]
    me.http.patch("/api/me", json={"address": "New street 5"}).raise_for_status()
    assert "CART_CHANGED" in me.refused("place_order", confirmation_id=cid)

    me.ok("update_cart_item", dish_id="D0001", quantity=0)
    me.ok("add_to_cart", dish_id="D0003")
    cid = me.ok("preview_order")["confirmation_id"]
    me.http.patch("/api/me", json={"allergens": ["tree_nut"]}).raise_for_status()
    assert "ALLERGEN_BLOCKED" in me.refused("place_order", confirmation_id=cid)
    assert "ALLERGEN_BLOCKED" in me.refused("preview_order")


def test_simultaneous_requests_create_one_order(person):
    me = person()
    me.ok("add_to_cart", dish_id="D0001")
    cid = me.ok("preview_order")["confirmation_id"]

    def place(_):
        return me.http.post("/api/orders", json={"confirmation_id": cid}).status_code

    with ThreadPoolExecutor(6) as pool:
        codes = list(pool.map(place, range(6)))
    assert codes.count(200) == 1 and set(codes) <= {200, 409}, codes
    assert len(me.ok("order_history")["orders"]) == 1


def test_one_cart_cannot_become_several_orders(person):
    me = person()
    me.ok("add_to_cart", dish_id="D0001")
    ids = [me.ok("preview_order")["confirmation_id"] for _ in range(6)]

    def place(cid):
        return me.http.post("/api/orders", json={"confirmation_id": cid}).status_code

    with ThreadPoolExecutor(6) as pool:
        codes = list(pool.map(place, ids))
    assert codes.count(200) == 1 and set(codes) <= {200, 409}, codes
    assert len(me.ok("order_history")["orders"]) == 1


def test_names_in_place_of_ids(person):
    me = person()
    assert me.ok("get_menu", restaurant_id="chaat hub 1")["restaurant"]["id"] == "R001"
    assert "Use an id" in me.refused("get_menu", restaurant_id="Pizza Palace")
    assert "Use an id such as D0001" in me.refused("add_to_cart", dish_id="Masala Dosa")


def test_cart_says_when_a_dish_can_no_longer_be_ordered(person):
    me = person()
    me.ok("add_to_cart", dish_id="D0010")  # Lemon Rice, with peanuts
    assert me.ok("view_cart")["notes"] == []
    me.http.patch("/api/me", json={"allergens": ["ground nuts"]}).raise_for_status()
    assert any("contains peanut" in note for note in me.ok("view_cart")["notes"])


# ------------------------------------------------------------------ budget


def test_above_2000_needs_a_second_yes(person):
    me = person()
    me.ok("add_to_cart", dish_id="D0001", quantity=6)
    preview = me.ok("preview_order")
    assert preview["total"] == 2058 and preview["requires_second_confirmation"] and preview["over_budget"]
    first = me.refused("place_order", confirmation_id=preview["confirmation_id"])
    assert "SECOND_CONFIRMATION_REQUIRED" in first and "No order was placed" in first
    second = re.search(r"cnf2_[\w-]+", first).group()
    # Repeating the first id never places the order, it only repeats the question.
    assert second in me.refused("place_order", confirmation_id=preview["confirmation_id"])
    assert me.ok("order_history")["orders"] == []
    assert me.ok("place_order", confirmation_id=second)["total"] == 2058


@pytest.mark.parametrize("ruled_out,code", [
    ({"max_total": 300}, "OVER_LIMIT"),
    ({"exclude_allergens": ["peanut"]}, "ALLERGEN_BLOCKED"),
])
def test_a_refused_preview_kills_earlier_confirmation_ids(person, ruled_out, code):
    me = person(budget=5000)
    me.ok("add_to_cart", dish_id="D0010", quantity=2)  # Lemon Rice, with peanuts, Rs 456
    earlier = [me.ok("preview_order")["confirmation_id"] for _ in range(2)]
    assert code in me.refused("preview_order", **ruled_out)
    for confirmation_id in earlier:
        assert "CART_CHANGED" in me.refused("place_order", confirmation_id=confirmation_id)
    assert me.ok("order_history")["orders"] == [] and me.ok("view_cart")["total"] == 456
    assert me.ok("place_order", confirmation_id=me.ok("preview_order")["confirmation_id"])["total"] == 456


def test_a_refused_preview_kills_the_second_id_too(person):
    me = person(budget=5000)
    me.ok("add_to_cart", dish_id="D0001", quantity=6)
    first = me.refused("place_order", confirmation_id=me.ok("preview_order")["confirmation_id"])
    assert "OVER_LIMIT" in me.refused("preview_order", max_total=1000)
    assert "CART_CHANGED" in me.refused("place_order", confirmation_id=re.search(r"cnf2_[\w-]+", first).group())
    assert me.ok("order_history")["orders"] == []


def test_a_refused_preview_kills_earlier_ids_over_rest(person):
    web = person().http
    web.post("/api/cart/items", json={"dish_id": "D0001"}).raise_for_status()
    earlier = web.post("/api/orders/preview", json={}).json()["confirmation_id"]
    assert web.post("/api/orders/preview", json={"max_total": 300}).json()["error"]["code"] == "OVER_LIMIT"
    refused = web.post("/api/orders", json={"confirmation_id": earlier})
    assert refused.status_code == 409 and refused.json()["error"]["code"] == "CART_CHANGED"


def test_a_preview_refused_for_a_diet_kills_earlier_ids(person):
    me = person()
    me.ok("add_to_cart", dish_id=dish(veg_type="nonveg"))
    earlier = me.ok("preview_order")["confirmation_id"]
    me.http.patch("/api/me", json={"diet": "veg"}).raise_for_status()
    assert "DIET_BLOCKED" in me.refused("preview_order")
    me.http.patch("/api/me", json={"diet": "nonveg"}).raise_for_status()
    assert "CART_CHANGED" in me.refused("place_order", confirmation_id=earlier)


def test_above_the_profile_budget_needs_a_second_yes(person):
    me = person(budget=300)
    me.ok("add_to_cart", dish_id="D0001")
    preview = me.ok("preview_order")
    assert preview["requires_second_confirmation"] and preview["over_budget"]
    assert "₹343 is above the user's budget of ₹300, so the user must confirm twice." in preview["warnings"]
    first = me.refused("place_order", confirmation_id=preview["confirmation_id"])
    assert "SECOND_CONFIRMATION_REQUIRED" in first and "₹343 is above the user's budget of ₹300." in first
    assert me.ok("order_history")["orders"] == []
    second = re.search(r"cnf2_[\w-]+", first).group()
    assert me.ok("place_order", confirmation_id=second)["total"] == 343


@pytest.mark.parametrize("budget,quantity,reason", [
    (343, 1, None),
    (5000, 6, "₹2058 is above ₹2,000."),
    (2000, 6, "₹2058 is above the user's budget of ₹2000 and ₹2,000."),
])
def test_why_a_second_yes_is_needed(person, budget, quantity, reason):
    me = person(budget=budget)
    me.ok("add_to_cart", dish_id="D0001", quantity=quantity)
    preview = me.ok("preview_order")
    assert preview["requires_second_confirmation"] == bool(reason)
    if reason:
        assert reason in me.refused("place_order", confirmation_id=preview["confirmation_id"])
    else:
        assert me.ok("place_order", confirmation_id=preview["confirmation_id"])["total"] == 343


def test_a_budget_lowered_after_the_preview_counts(person):
    me = person(budget=500)
    me.ok("add_to_cart", dish_id="D0001")
    preview = me.ok("preview_order")
    me.http.patch("/api/me", json={"budget": 300}).raise_for_status()
    assert "SECOND_CONFIRMATION_REQUIRED" in me.refused("place_order", confirmation_id=preview["confirmation_id"])


def test_search_and_menu_mark_dishes_above_the_budget(person):
    me = person(budget=200)
    dosas = me.ok("search_restaurants", query="dosa")  # none costs 200 or less
    shown = [d for r in dosas["restaurants"] for d in r["dishes"]]
    assert shown and all(d["over_budget"] for d in shown)
    assert "Every dish shown costs more than the user's budget of ₹200. Tell them." in dosas["notes"]
    by_rating = me.ok("search_restaurants", sort_by="rating")
    shown = [d for r in by_rating["restaurants"] for d in r["dishes"]]
    over = sum(d["over_budget"] for d in shown)
    assert 0 < over < len(shown) and all(d["over_budget"] == (d["price"] > 200) for d in shown)
    assert any(note.startswith(f"{over} of the {len(shown)} dishes shown cost more") for note in by_rating["notes"])
    menu = me.ok("get_menu", restaurant_id="R001")
    assert all(d["over_budget"] == (d["price"] > 200) for d in menu["dishes"])
    assert any("budget of ₹200" in note for note in menu["notes"])
    # The web app gets the same marks over REST.
    assert me.http.get("/api/restaurants/R001/menu").json()["dishes"] == menu["dishes"]
    web = me.http.get("/api/restaurants", params={"query": "dosa"}).json()["restaurants"]
    assert web and all(d["over_budget"] for r in web for d in r["dishes"])


def test_search_puts_dishes_within_the_budget_first(person):
    def over(me, **args):
        return [r["dishes"][0]["over_budget"] for r in me.ok("search_restaurants", limit=20, **args)["restaurants"]]

    me = person(budget=200)
    assert over(me) == sorted(over(me)) and not over(me)[0]
    # With a price from the caller, the ranking is the same whatever the profile's budget is.
    ids = [[r["id"] for r in who.ok("search_restaurants", max_price=400)["restaurants"]]
           for who in (me, person(budget=5000))]
    assert ids[0] == ids[1]


def test_spending_limit_is_enforced(person):
    me = person()
    me.ok("add_to_cart", dish_id="D0001")
    assert "OVER_LIMIT" in me.refused("preview_order", max_total=300)
    assert me.ok("preview_order", max_total=343)["total"] == 343


@pytest.mark.parametrize("limit", ["₹300", "Rs 300", "Rs. 300", "300 rupees", "300/-", "INR 300", "300", 300.9])
def test_limits_written_the_way_people_write_them(person, limit):
    me = person()
    me.ok("add_to_cart", dish_id="D0001")
    assert "above the ₹300 limit" in me.refused("preview_order", max_total=limit)
    found = me.ok("search_restaurants", max_price=limit)
    assert all(d["price"] <= 300 for r in found["restaurants"] for d in r["dishes"])


def test_a_limit_with_a_thousands_comma(person):
    me = person()
    me.ok("add_to_cart", dish_id="D0001", quantity=3)
    assert me.ok("preview_order", max_total="1,029")["total"] == 1029
    assert "validation error" in me.refused("preview_order", max_total="cheap")


def test_cart_says_when_the_city_changed(person):
    me = person()
    me.ok("add_to_cart", dish_id="D0001")
    me.http.patch("/api/me", json={"city": "Mumbai"}).raise_for_status()
    assert any("cannot deliver to Mumbai" in note for note in me.ok("view_cart")["notes"])


# ------------------------------------------------------------------ many requests at once


def test_parallel_adds_are_all_counted(person):
    me = person()
    add = {"dish_id": "D0001", "quantity": 1}
    with ThreadPoolExecutor(12) as pool:
        codes = list(pool.map(lambda _: me.http.post("/api/cart/items", json=add).status_code, range(24)))
    assert codes == [200] * 24 and me.ok("view_cart")["item_count"] == 24


def test_parallel_switches_never_mix_two_restaurants(person):
    me = person()
    other = next(i for i, r in RESTAURANTS.items() if r["city"] == "Bengaluru" and r["is_open"] and i != "R001")
    adds = [{"dish_id": d, "quantity": 1, "replace_cart": True} for d in ("D0001", dish(other))] * 8
    with ThreadPoolExecutor(12) as pool:
        codes = list(pool.map(lambda add: me.http.post("/api/cart/items", json=add).status_code, adds))
    cart = me.ok("view_cart")
    assert codes == [200] * 16
    assert {DISHES[i["dish_id"]]["restaurant_id"] for i in cart["items"]} == {cart["restaurant_id"]}


def test_a_cart_with_two_restaurants_is_never_ordered(person):
    me = person(budget=5000)
    me.ok("add_to_cart", dish_id="D0001")
    confirmation_id = me.ok("preview_order")["confirmation_id"]
    other = dish(next(i for i, r in RESTAURANTS.items() if r["city"] == "Bengaluru" and r["is_open"] and i != "R001"))
    with SessionLocal() as db:
        db.add(CartItem(user_id=me.http.get("/api/me").json()["id"], dish_id=other, quantity=1))
        db.commit()
    assert "DIFFERENT_RESTAURANT" in me.refused("preview_order")
    assert "DIFFERENT_RESTAURANT" in me.refused("place_order", confirmation_id=confirmation_id)
    me.ok("update_cart_item", dish_id=other, quantity=0)
    assert me.ok("preview_order")["total"] == 343


# ------------------------------------------------------------------ isolation and lifecycle


def test_users_cannot_see_each_other(person):
    me, other = person(), person()
    me.ok("add_to_cart", dish_id="D0001")
    order = me.ok("place_order", confirmation_id=me.ok("preview_order")["confirmation_id"])
    assert other.ok("view_cart")["items"] == [] and other.ok("order_history")["orders"] == []
    assert "NOT_FOUND" in other.refused("track_order", order_id=order["id"])
    assert "NOT_FOUND" in other.refused("cancel_order", order_id=order["id"])


def test_order_moves_through_every_stage(person):
    me = person()
    me.ok("add_to_cart", dish_id="D0001")
    order = me.ok("place_order", confirmation_id=me.ok("preview_order")["confirmation_id"])
    seen = []
    for age in (0, 20, 100, 160, 300):
        with SessionLocal() as db:
            db.execute(update(Order).where(Order.id == order["id"]).values(placed_at=utcnow() - timedelta(seconds=age)))
            db.commit()
        seen.append(me.ok("track_order")["status"])
    assert seen == ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]
    assert "TOO_LATE_TO_CANCEL" in me.refused("cancel_order", order_id=order["id"])


def test_my_order_means_the_newest_active_one(person):
    me, ids = person(), []
    for _ in range(2):
        me.ok("add_to_cart", dish_id="D0001")
        ids.append(me.ok("place_order", confirmation_id=me.ok("preview_order")["confirmation_id"])["id"])
    assert me.ok("cancel_order")["id"] == ids[1]
    assert me.ok("track_order")["id"] == ids[0]
    assert me.ok("track_order", order_id=ids[1])["status"] == "CANCELLED"
    assert me.ok("cancel_order")["id"] == ids[0]
    assert me.ok("track_order")["id"] == ids[1]  # nothing is active, so simply the newest
    assert "ALREADY_CANCELLED" in me.refused("cancel_order")


def test_usual_order_is_remembered(person):
    me = person(budget=1000)
    for _ in range(2):
        me.ok("add_to_cart", dish_id="D0001", quantity=2)
        me.ok("place_order", confirmation_id=me.ok("preview_order")["confirmation_id"])
    usual = me.ok("order_history")["usual"]
    assert usual["times_ordered"] == 2 and usual["items"][0]["dish_id"] == "D0001"
