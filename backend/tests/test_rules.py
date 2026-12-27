"""The safety rules, checked against the raw dataset files with an independent definition of "safe"."""

import json

import pytest

from backend.app import commerce
from backend.app.config import ROOT
from backend.app.db import SessionLocal
from backend.app.geo import CITY_CENTRES, normalize_city
from backend.app.guardrails import ALLERGENS, DIETS, normalize_allergens, normalize_diet
from backend.app.models import Dish, User

DATA = ROOT / "data" / "twiggy_genie_v1"
RESTAURANTS = {r["id"]: r for r in json.loads((DATA / "restaurants.json").read_text(encoding="utf-8"))}
DISHES = {d["id"]: d for d in json.loads((DATA / "dishes.json").read_text(encoding="utf-8"))}


def is_safe(dish: dict, diet: str, allergens: list[str]) -> bool:
    diet_ok = {
        "nonveg": True,
        "eggetarian": dish["veg_type"] != "nonveg",
        "veg": dish["veg_type"] == "veg",
        "jain": dish["veg_type"] == "veg" and dish["jain_friendly"],
    }[diet]
    return diet_ok and not set(allergens) & set(dish["allergens"])


def user(diet="nonveg", allergens=(), city="Bengaluru", budget=500) -> User:
    lat, lng = CITY_CENTRES[city]
    return User(id="t", diet=diet, allergens=list(allergens), city=city, lat=lat, lng=lng, address="x", budget=budget)


@pytest.mark.parametrize("city", CITY_CENTRES)
def test_search_never_shows_an_unsafe_dish(base_url, city):
    with SessionLocal() as db:
        for diet in DIETS:
            for allergens in ([], ["peanut", "dairy"], *([a] for a in ALLERGENS)):
                for query in ("", "chicken biryani", "egg fried rice"):
                    found = commerce.search(db, user(diet, allergens, city), query=query, limit=20)
                    for r in found.restaurants:
                        assert RESTAURANTS[r.id]["is_open"] and RESTAURANTS[r.id]["city"] == city
                        for d in r.dishes:
                            assert d.orderable and is_safe(DISHES[d.id], diet, allergens), (d.name, diet, allergens)


@pytest.mark.parametrize("diet", DIETS)
def test_every_dish_is_allowed_exactly_when_it_is_safe(base_url, diet):
    with SessionLocal() as db:
        dishes = db.query(Dish).options(commerce.joinedload(Dish.restaurant)).all()
        assert len(dishes) == 3000
        for allergens in ([], ["tree_nut"], ["egg", "soy"], ["shellfish"]):
            me = user(diet, allergens, "Chennai")
            for d in dishes:
                try:
                    commerce._check_orderable(me, d.restaurant, d, commerce.rules_for(me))
                    allowed = True
                except commerce.CommerceError:
                    allowed = False
                r = RESTAURANTS[d.restaurant_id]
                expected = r["is_open"] and r["city"] == "Chennai" and is_safe(DISHES[d.id], diet, allergens)
                assert allowed == expected, (d.id, diet, allergens)


def test_search_filters_and_eta(base_url):
    with SessionLocal() as db:
        found = commerce.search(
            db, user("veg", ["peanut"]), max_price=300, min_spice=3, max_eta_minutes=30, min_rating=3.5, limit=20)
        assert found.total_matches > 0
        for r in found.restaurants:
            assert r.rating >= 3.5
            for d in r.dishes:
                assert d.price <= 300 and d.spice_level >= 3 and d.eta_minutes <= 30
                assert d.eta_minutes == d.prep_minutes + r.travel_minutes


def test_search_is_honest_when_there_is_no_match(base_url):
    with SessionLocal() as db:
        nothing = commerce.search(db, user(city="Delhi"), query="chicken biryani")
        assert not nothing.exact_match and any("Nothing in Delhi matches" in n for n in nothing.notes)
        prawns = commerce.search(db, user(allergens=["shellfish"], city="Chennai"), query="prawn curry")
        assert not prawns.exact_match and prawns.hidden_unsafe > 0
        assert any("contains shellfish" in n for n in prawns.notes)


@pytest.mark.parametrize(("profile", "filters"), [
    ({"allergens": ["shellfish"], "city": "Chennai"}, {"query": "prawn curry"}),
    ({"diet": "veg", "allergens": ["soy"], "city": "Pune"}, {"cuisine": "Chinese"}),
    ({"diet": "veg", "allergens": ["tree_nut"], "city": "Mumbai"}, {"query": "dessert", "max_price": 150}),
])
def test_real_safe_alternatives_come_with_an_empty_search(base_url, profile, filters):
    me = user(**profile)
    with SessionLocal() as db:
        found = commerce.search(db, me, **filters)
    dishes = [DISHES[d.id] for r in found.restaurants for d in r.dishes]
    assert found.total_matches == 0 and not found.exact_match and dishes
    assert all(is_safe(d, me.diet, me.allergens) and d["price"] <= filters.get("max_price", 9999) for d in dishes)
    if "query" in filters and me.city == "Chennai":  # stays close to what was asked: fish instead of prawns
        assert {r.cuisine for r in found.restaurants} == {"Seafood"}


def test_restaurant_names_do_not_count_as_food(base_url):
    with SessionLocal() as db:
        by_name = commerce.search(db, user(city="Chennai"), query="Biryani Hub 96")
        assert [r.id for r in by_name.restaurants] == ["R096"] and by_name.exact_match
        dish_there = commerce.search(db, user(city="Chennai"), query="Biryani Hub 96 fish fry")
        assert [r.id for r in dish_there.restaurants] == ["R096"]
        biryani = commerce.search(db, user(city="Chennai"), query="biryani", limit=20)
        assert {RESTAURANTS[r.id]["cuisine"] for r in biryani.restaurants} == {"Biryani"}
        missing = commerce.search(db, user(), query="Spice House 7")
        assert not missing.exact_match and any("Nothing in Bengaluru" in n for n in missing.notes)


@pytest.mark.parametrize(("city", "query"), [
    ("Bengaluru", "biryani"), ("Delhi", "biryani"), ("Delhi", "dosa"), ("Bengaluru", "chaat"), ("Pune", "chaat"),
])
def test_a_shop_named_after_food_it_does_not_sell_is_no_match(base_url, city, query):
    """No one sells biryani in Bengaluru. "Biryani Express 31" is a dessert shop."""
    with SessionLocal() as db:
        found = commerce.search(db, user(city=city), query=query)
    assert found.total_matches == 0 and not found.exact_match and found.restaurants
    assert not any("similar name" in n for n in found.notes)


def test_rules_typed_into_the_search_text_are_applied(base_url):
    def found(query, city="Chennai", **profile):
        with SessionLocal() as db:
            result = commerce.search(db, user(city=city, **profile), query=query, limit=20)
        assert result.exact_match, query
        return [DISHES[d.id] for r in result.restaurants for d in r.dishes]

    assert all(d["veg_type"] == "veg" and "Biryani" in d["name"] for d in found("veg biryani"))
    assert all(is_safe(d, "jain", ["gluten"]) for d in found("jain food, gluten free"))
    assert all(is_safe(d, "veg", ["dairy", "egg"]) for d in found("vegan"))
    assert all(is_safe(d, "nonveg", ["tree_nut"]) for d in found("biryani without tree nuts"))
    assert any(d["veg_type"] == "nonveg" for d in found("non veg biryani"))
    # Text can add rules but never remove one that is in the profile.
    assert all(d["veg_type"] == "veg" for d in found("non veg biryani", diet="veg"))


def test_everyday_words_map_to_dataset_labels():
    assert normalize_allergens(["Nuts"]) == ["peanut", "tree_nut"]
    assert normalize_allergens(["Peanuts", "milk", "tree nuts", "prawns"]) == [
        "dairy", "peanut", "shellfish", "tree_nut"]
    assert normalize_allergens(["sesame"]) == ["sesame"]  # kept even though there is no label for it
    assert normalize_diet("Non-Veg") == "nonveg" and normalize_diet("vegetarian") == "veg"
    assert normalize_city("bangalore") == "Bengaluru"


def test_fish_allergy_uses_the_dish_name(base_url):
    with SessionLocal() as db:
        found = commerce.search(db, user(allergens=["fish"], city="Chennai"), query="fish fry")
        assert not any("Fish" in d.name for r in found.restaurants for d in r.dishes)
        assert any("no label for: fish" in n for n in found.notes)
