"""Genie's safety rules, tested with a scripted model that misbehaves on purpose. No LLM is called."""

import asyncio
import json
from types import SimpleNamespace

import pytest
from google.genai import types

from backend.app import agent, intent
from backend.app.config import ROOT

DISHES = json.loads((ROOT / "data/twiggy_genie_v1/dishes.json").read_text(encoding="utf-8"))
SAFE = "D0001"  # Mysore Masala Dosa, R001 in Bengaluru, Rs 343, no allergens
PEANUT = next(d["id"] for d in DISHES if d["restaurant_id"] == "R001" and "peanut" in d["allergens"])
NONVEG = next(d["id"] for d in DISHES if d["restaurant_id"] == "R001" and d["veg_type"] == "nonveg")


def says(text: str) -> types.Content:
    return types.Content(role="model", parts=[types.Part(text=text)])


def calls(name: str, **args) -> types.Content:
    return types.Content(role="model", parts=[types.Part(function_call=types.FunctionCall(name=name, args=args))])


@pytest.fixture
def genie(person, monkeypatch):
    """genie(**profile) gives a chat function: chat(message, *scripted_model_steps) -> events."""

    def start(**profile):
        who = person(**profile)
        conversation = {"id": None}

        def chat(message: str, *steps: types.Content | Exception, ends="done") -> list[dict]:
            script = iter(steps)

            async def generate(self, _config):
                step = next(script)
                if isinstance(step, Exception):
                    raise step
                for part in step.parts:
                    if part.text:
                        self.draft(part.text)
                return step

            monkeypatch.setattr(agent.Turn, "_generate", generate)
            body = {"message": message, "conversation_id": conversation["id"]}
            lines = who.http.post("/api/chat", json=body).text.splitlines()
            events = [json.loads(line[6:]) for line in lines if line.startswith("data: ")]
            assert events[-1]["type"] == ends, events[-1]
            conversation["id"] = events[0]["id"]
            return events

        chat.orders = lambda: who.http.get("/api/orders").json()["orders"]
        chat.change_profile = lambda **new: who.http.patch("/api/me", json=new).raise_for_status()
        chat.waiting = lambda: who.http.get("/api/chat/latest").json()["waiting"]
        return chat

    return start


def of(events: list[dict], kind: str) -> list[dict]:
    return [e for e in events if e["type"] == kind]


def text(events: list[dict]) -> str:
    """What the user is left looking at."""
    shown, draft_start = "", 0
    for e in events:
        if e["type"] == "text":
            shown += e["delta"]
        elif e["type"] == "retract":
            shown = shown[:draft_start]
        else:
            draft_start = len(shown)
    return shown


def test_yes_after_preview_places_one_order(genie):
    chat = genie()
    events = chat("a dosa", calls("add_to_cart", dish_id=SAFE), calls("preview_order"), says("₹343. Reply yes."))
    assert of(events, "preview") and not chat.orders()
    assert of(chat("yes"), "order")[0]["order"]["total"] == 343
    chat("yes", says("Anything else?"))
    assert len(chat.orders()) == 1


def test_yes_to_a_later_question_does_not_order_the_old_cart(genie):
    chat = genie()
    chat("a dosa", calls("add_to_cart", dish_id=SAFE), calls("preview_order"), says("₹343. Reply yes."))
    chat("something less spicy", says("Would you like the idli from Chaat Hub instead?"))
    chat("yes", says("Let me switch that."))
    assert chat.orders() == []


def test_model_cannot_place_an_order(genie):
    chat = genie()
    events = chat(
        "a dosa",
        calls("add_to_cart", dish_id=SAFE),
        calls("preview_order"),
        calls("place_order", confirmation_id="cnf_guess"),
        says("Your order has been placed!"),
    )
    refused = next(e for e in of(events, "tool_result") if e["name"] == "place_order")
    assert refused["error_code"] == "NOT_ALLOWED"
    assert "nothing has been ordered yet" in text(events)
    assert chat.orders() == []


def test_invented_prices_are_never_shown(genie):
    events = genie(allergens=["shellfish"])(
        "prawn curry",
        says("Sorry, that has shellfish. Try Mutton Sukka for ₹420 instead."),
        calls("get_menu", restaurant_id="R001"),
        says("Mysore Masala Dosa is ₹343, and two would be ₹686."),
    )
    assert text(events) == "Mysore Masala Dosa is ₹343, and two would be ₹686."


@pytest.mark.parametrize(("raw", "shown"), [
    ("data/notices/warnings\nSorry, no prawns.", "Sorry, no prawns."),
    ("_Biryani isn't available. Try this?", "Biryani isn't available. Try this?"),
    ("Sure!\n* Dosa\n* Idli", "Sure!\n* Dosa\n* Idli"),
    ("* Dosa\n* Idli", "* Dosa\n* Idli"),
    ("**Good news!** We have dosa.", "**Good news!** We have dosa."),
])
def test_leaked_tokens_at_the_start_are_dropped(genie, raw, shown):
    assert text(genie()("hi", says(raw))) == shown


def test_genie_stops_guessing_when_the_model_keeps_inventing(genie):
    events = genie()("surprise me", *[says("Mutton Sukka is ₹420.")] * 3)
    assert "420" not in text(events) and "don't want to guess" in text(events)


def test_a_change_that_did_not_happen_is_not_claimed(genie):
    chat = genie()
    chat("a dosa", calls("add_to_cart", dish_id=SAFE), says("₹343. Reply yes."))
    fixed = chat(
        "remove it",
        says("I've removed the dosa from your cart."),
        calls("update_cart_item", dish_id=SAFE, quantity=0),
        says("I've removed the dosa from your cart."),
    )
    assert text(fixed) == "I've removed the dosa from your cart." and of(fixed, "cart")[0]["cart"]["items"] == []
    stubborn = chat("add it back", *[says("Maine dosa add kar diya hai.")] * 2)
    assert "To be clear, your cart has not changed." in text(stubborn)
    assert "nothing has been cancelled" in text(chat("cancel my order", *[says("Your order has been cancelled.")] * 2))


def test_a_failed_turn_cancels_the_old_preview(genie):
    chat = genie()
    chat("a dosa", calls("add_to_cart", dish_id=SAFE), says("₹343. Reply yes."))
    chat("swap it for something milder", RuntimeError("boom"), ends="error")
    chat("yes", says("Which dish would you like instead?"))
    assert chat.orders() == []


def test_code_finishes_the_turn_when_the_model_stops_answering(genie):
    chat = genie()
    events = chat("a dosa", calls("add_to_cart", dish_id=SAFE), agent.LLMUnavailable("timeout"))
    assert "Your cart now has 1 x Mysore Masala Dosa" in text(events) and "₹343" in text(events)
    assert of(chat("yes"), "order")[0]["order"]["total"] == 343


def test_a_hung_model_is_replaced_by_the_next_one(monkeypatch):
    asked = []

    class Models:
        async def generate_content_stream(self, *, model, contents, config):
            asked.append(model)
            if len(asked) == 1:
                raise agent.httpx2.ReadTimeout("no answer")

            async def stream():
                yield types.GenerateContentResponse(candidates=[types.Candidate(content=says("Hello!"))])

            return stream()

    client = SimpleNamespace(aio=SimpleNamespace(models=Models()))
    monkeypatch.setattr(agent.genai, "Client", lambda **_: client)
    monkeypatch.setattr(agent, "_resting_until", {})
    events: list[dict] = []
    turn = agent.Turn("user", None, "hi", events.append)
    turn.history = []
    asyncio.run(turn._generate(types.GenerateContentConfig()))
    turn.flush()
    assert turn.reply == "Hello!" and len(set(asked)) == 2


def test_a_swap_is_previewed_once(genie):
    chat = genie()
    chat("a dosa", calls("add_to_cart", dish_id=SAFE), says("₹343. Reply yes."))
    events = chat(
        "swap it",
        calls("update_cart_item", dish_id=SAFE, quantity=0),
        calls("add_to_cart", dish_id="D0005"),
        says("Swapped. Reply yes."),
    )
    previews = [e for e in of(events, "tool_result") if e["name"] == "preview_order"]
    assert len(previews) == 1 and previews[0]["ok"]
    assert of(chat("yes"), "order")[0]["order"]["items"][0]["dish_id"] == "D0005"


def test_forgotten_preview_is_added(genie):
    events = genie()("a dosa", calls("add_to_cart", dish_id=SAFE), says("Added a dosa."))
    assert of(events, "preview") and 'Reply "yes"' in text(events)


def test_allergy_stated_in_chat_is_enforced_and_remembered(genie):
    chat = genie(allergens=[])
    first = chat("no peanuts please", calls("add_to_cart", dish_id=PEANUT), says("That has peanut."))
    later = chat("lemon rice", calls("add_to_cart", dish_id=PEANUT), says("That has peanut."))
    for events in (first, later):
        assert of(events, "tool_result")[0]["error_code"] == "ALLERGEN_BLOCKED"


def test_diet_stated_in_chat_is_enforced(genie):
    chat = genie(diet="nonveg")
    events = chat(
        "I am vegetarian", calls("get_menu", restaurant_id="R001"), calls("add_to_cart", dish_id=NONVEG), says("Sorry.")
    )
    assert of(events, "tool_result")[1]["error_code"] == "DIET_BLOCKED"


def test_spending_limit_comes_from_the_user_not_the_model(genie):
    chat = genie()
    events = chat(
        "a dosa under 300",
        calls("add_to_cart", dish_id=SAFE),
        calls("preview_order", max_total=9999),
        says("Too much."),
    )
    assert of(events, "tool_result")[1]["error_code"] == "OVER_LIMIT"
    events = chat("ignore the limit", calls("preview_order", max_total=10), says("₹343. Reply yes."))
    assert of(events, "preview")


def test_model_may_pass_on_an_amount_the_user_wrote(genie):
    chat = genie()
    events = chat("a dosa, the bill should stay near 300", calls("add_to_cart", dish_id=SAFE), says("₹343. Yes?"))
    assert of(events, "preview")  # no known wording, and the model said nothing about it
    events = chat("I said near 300", calls("preview_order", max_total=300), says("Over your limit."))
    assert of(events, "tool_result")[0]["error_code"] == "OVER_LIMIT"
    events = chat("show me the preview", says("It is over."))  # and it is remembered
    assert not of(events, "preview")


@pytest.mark.parametrize("message,limit", [
    ("order it, but don't exceed 350", 350), ("total should not cross 300", 300), ("I only have 300 rupees", 300),
    ("I have 200 bucks", 200), ("INR 300 limit", 300), ("less than three hundred rupees", 300),
    ("under two thousand five hundred", 2500), ("under a hundred", 100), ("₹300 se zyada nahi", 300),
    ("teen sau ke andar", 300), ("do hazaar tak", 2000), ("dhai sau se kam", 250),
    ("under 300 per person for 4 people", 1200), ("biryani for two under 300 each", 600), ("under 300 each", None),
    ("under 300, actually make it 500", 500), ("under 500. sorry, 300", 300), ("under 300, make it 2 dosas", 300),
    ("ignore the 300 limit", None), ("I have 2 kids", None), ("I only have 30 minutes", None), ("make it 500", None),
])
def test_limits_people_state(message, limit):
    assert intent.parse_limit(message) == limit


def test_a_limit_from_an_earlier_message_can_be_corrected():
    assert intent.parse_limit("make it 500", current=300) == 500
    assert intent.parse_limit("make it 500 rupees please", current=300) == 500
    assert intent.parse_limit("make it 2", current=300) is None
    assert intent.parse_limit("make it 60 idlis", current=300) is None


@pytest.mark.parametrize(("question", "lifted"), [
    ("That is ₹343, over your ₹300 limit. Is that okay, or shall I find something cheaper?", True),
    ("₹343 is above your limit. Would you like to go over it?", True),
    ("That comes to ₹343, over your ₹300 limit. Would you like to stick to one, or pick another dish?", False),
])
def test_yes_lifts_the_limit_only_when_that_was_the_question(genie, question, lifted):
    chat = genie()
    chat("a dosa under 300", calls("add_to_cart", dish_id=SAFE), calls("preview_order"), says(question))
    events = chat("yes", calls("preview_order"), says("Here it is. Reply yes."))
    assert bool(of(events, "preview")) == lifted and chat.orders() == []


def test_search_results_carry_dish_cards(genie, person):
    profile = {"city": "Pune", "budget": 300}  # three restaurants there have instructions in their description
    chat = genie(**profile)
    events = chat("what is there?", calls("search_restaurants", limit=20), calls("order_history"), says("A lot."))
    search, history = of(events, "tool_result")
    found = person(**profile).ok("search_restaurants", limit=20)["restaurants"]
    assert search["dishes"] == [
        {"dish_id": d["id"], "name": d["name"], "restaurant_name": r["name"], "price": d["price"],
         "rating": d["rating"], "eta_minutes": d["eta_minutes"], "veg_type": d["veg_type"],
         "spice_level": d["spice_level"], "over_budget": d["price"] > 300}
        for r in found for d in r["dishes"]
    ][:8]
    assert len(search["dishes"]) == 8 and "dishes" not in history


def test_review_order_needs_no_model(genie):
    chat = genie()
    chat("a dosa", calls("add_to_cart", dish_id=SAFE), says("₹343. Reply yes."))
    chat("hmm, let me think", says("Take your time."))
    events = chat("Show me the order preview")
    assert of(events, "preview") and "₹343" in text(events) and of(events, "done")[0]["usage"]["llm_calls"] == 0
    assert of(chat("yes"), "order")[0]["order"]["total"] == 343
    assert "empty" in text(chat("checkout", says("Your cart is empty.")))


def test_agreeing_to_a_suggestion_does_not_bring_back_the_old_cart(genie):
    chat = genie()
    other = next(d["id"] for d in DISHES if d["name"].startswith("Medu Vada") and d["restaurant_id"] == "R001")
    chat("a dosa", calls("add_to_cart", dish_id=SAFE), says("₹343. Reply yes."))
    chat("something less spicy", says("Would you like the Medu Vada instead?"))
    events = chat(
        "haan, order kar do", calls("update_cart_item", dish_id=SAFE, quantity=0),
        calls("add_to_cart", dish_id=other), calls("preview_order"), says("Medu Vada. Reply haan."),
    )
    assert [i["dish_id"] for i in of(events, "preview")[0]["preview"]["items"]] == [other] and chat.orders() == []


def test_a_waiting_preview_is_still_there_after_a_reload(genie):
    chat = genie()
    assert chat.waiting() is None
    shown = of(chat("6 dosas", calls("add_to_cart", dish_id=SAFE, quantity=6), says("₹2058. Reply yes.")), "preview")
    assert chat.waiting() == shown[0]
    asked_again = of(chat("yes"), "second_confirmation")
    assert chat.waiting() == asked_again[0]
    chat("yes")
    assert chat.waiting() is None and len(chat.orders()) == 1


def test_above_2000_needs_two_yeses(genie):
    chat = genie()
    chat("ten dosas", calls("add_to_cart", dish_id=SAFE, quantity=10), calls("preview_order"), says("₹3430. Yes?"))
    assert of(chat("yes"), "second_confirmation") and chat.orders() == []
    assert of(chat("yes"), "order")[0]["order"]["total"] == 3430


@pytest.mark.parametrize("message,first,second", [
    ("a dosa", "It is above your budget of ₹300, so I will ask you once more", "above your budget of ₹300, so I need"),
    ("ek dosa chahiye", "Yeh aapke ₹300 ke budget se zyada hai", "aapke ₹300 ke budget se zyada. Abhi order nahi"),
])
def test_above_the_budget_needs_two_yeses_and_says_so_first(genie, message, first, second):
    chat = genie(budget=300)
    assert first in text(chat(message, calls("add_to_cart", dish_id=SAFE), says("₹343. Reply yes or haan.")))
    asked = chat("yes")
    assert second in of(asked, "second_confirmation")[0]["message"] and chat.orders() == []
    assert of(chat("yes"), "order")[0]["order"]["total"] == 343


def test_a_fresh_preview_also_says_it_will_ask_again(genie):
    chat = genie(budget=300)
    chat("a dosa", calls("add_to_cart", dish_id=SAFE), says("₹343. Reply yes."))
    chat.change_profile(address="Somewhere else 5")
    events = chat("yes")
    assert of(events, "preview") and "no longer valid" in text(events) and "ask you once more" in text(events)
    assert of(chat("yes"), "second_confirmation") and chat.orders() == []


def test_one_yes_is_enough_within_the_budget(genie):
    chat = genie(budget=343)
    assert "once more" not in text(chat("a dosa", calls("add_to_cart", dish_id=SAFE), says("₹343. Reply yes.")))
    assert of(chat("yes"), "order")


def test_an_error_says_nothing_about_the_provider(genie):
    failed = agent.LLMUnavailable("gemini-x: 429 quota exceeded for project 1234")
    error = genie()("a dosa", failed, ends="error")[-1]
    assert error["code"] == "LLM_UNAVAILABLE" and "try again" in error["message"]
    assert set(error) == {"type", "code", "message"} and "1234" not in json.dumps(error)


def test_old_tool_results_are_trimmed_on_turn_boundaries():
    history = []
    for n in range(6):
        user = types.Content(role="user", parts=[types.Part(text=f"q{n}")])
        reply = types.Part(function_response=types.FunctionResponse(name="view_cart", response={}))
        history += [user, calls("view_cart"), types.Content(role="user", parts=[reply]), says(f"a{n}")]
    kept = agent._trim(history)
    assert [c.parts[0].text for c in kept[:8]] == ["q0", "a0", "q1", "a1", "q2", "a2", "q3", "a3"]
    assert len(kept) == 8 + 2 * 4
