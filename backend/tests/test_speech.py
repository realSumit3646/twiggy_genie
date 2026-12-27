"""Genie's voice, with scripted speech models. No real model is called."""

import pytest

from backend.app import speech
from backend.app.config import get_settings

from .test_agent import SAFE, calls, genie, says  # noqa: F401


class Limited(Exception):
    code = 429


@pytest.fixture
def voices(monkeypatch):
    """voices(model=[chunks] or an exception) sets what each speech model does. Returns what was asked of them."""
    asked = []

    def use(**models):
        async def sound(model, text):
            asked.append((model, text))
            if isinstance(models[model], Exception):
                raise models[model]
            for data in models[model]:
                yield data

        monkeypatch.setattr(speech, "_sound", sound)
        monkeypatch.setattr(speech, "_resting_until", {})
        monkeypatch.setattr(get_settings(), "speech_models", ",".join(models))
        monkeypatch.setattr(get_settings(), "gemini_api_key", "test")
        return asked

    return use


@pytest.fixture
def talk(person, genie):  # noqa: F811
    """A person who has just been shown a preview, and the address of its sound."""
    who = person()
    body = {"message": "Show me the order preview"}
    who.ok("add_to_cart", dish_id=SAFE)
    who.http.post("/api/chat", json=body)
    conversation = who.http.get("/api/chat/latest").json()["conversation_id"]
    return who, f"/api/chat/{conversation}/speech"


def test_the_last_reply_is_read_by_the_first_model_that_can(voices, talk):
    who, url = talk
    asked = voices(first=Limited("GenerateRequestsPerDay"), second=[b"\x01\x02", b"\x03\x04"])
    response = who.http.get(url)
    assert response.status_code == 200 and response.content == b"\x01\x02\x03\x04"
    assert [model for model, _ in asked] == ["first", "second"] and "343 rupees" in asked[1][1]
    who.http.get(url)
    assert [model for model, _ in asked] == ["first", "second", "second"]  # a used-up model is left alone


def test_the_browser_takes_over_when_no_model_can(voices, talk):
    who, url = talk
    voices(only=RuntimeError("overloaded"))
    assert who.http.get(url).status_code == 503


def test_only_your_own_replies_are_read(voices, talk, person):
    _, url = talk
    voices(only=[b"\x01\x02"])
    assert person().http.get(url).status_code == 404
    assert person().http.get("/api/chat/unknown/speech").status_code == 404


@pytest.mark.parametrize(("shown", "said"), [
    ('**Dosa** from Sweet Corner 85. Total ₹2,310, ready.\n\nReply "yes" to order.',
     "Dosa from Sweet Corner 85. Total 2310 rupees, ready. Say yes to order."),
    ("Aapke cart mein 2 x Chicken Biryani hai. Total ₹462 hai.",
     "Aapke cart mein 2 Chicken Biryani hai. Total 462 rupaye hai."),
    ("Jeera Rice (₹272, 35 mins)", "Jeera Rice (272 rupees, 35 minutes)"),
])
def test_replies_are_spoken_the_way_people_talk(shown, said):
    assert speech.spoken(shown) == said
