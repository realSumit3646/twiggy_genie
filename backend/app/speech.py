"""Genie's voice: reads the last reply aloud with a Gemini speech model.

It runs in its own request, after the reply is on screen, so the chat is never slower because of it. If no model can
start in time the request fails and the browser uses its own voice.
"""

import asyncio
import logging
import re
import time
from collections.abc import AsyncIterator
from functools import lru_cache

from google import genai
from google.genai import types

from .config import get_settings
from .intent import is_hinglish

log = logging.getLogger(__name__)

START_WITHIN = 2.5  # seconds to the first sound; past that, the browser's own voice is the better choice
_resting_until: dict[str, float] = {}


def spoken(text: str) -> str:
    """The reply as a person would say it, without symbols, and with "say yes" instead of "reply yes"."""
    rupees = "rupaye" if is_hinglish(text) else "rupees"
    text = re.sub(r"[*_`#]", "", text)
    text = re.sub(r"(?:₹|\bRs\.?)\s?(\d+(?:,\d+)*)", lambda m: f"{m[1].replace(',', '')} {rupees}", text)
    text = re.sub(r"\b(\d+) x (?=\w)", r"\1 ", text)
    text = re.sub(r"\b(\d+) mins?\b", r"\1 minutes", text)
    text = re.sub(r"\bReply (?:with )?[\"“']?yes\b[\"”']?", "Say yes", text)
    text = re.sub(r"\breply (?:with )?[\"“']?yes\b[\"”']?", "say yes", text)
    return re.sub(r"\s+", " ", text).strip()[:600]


@lru_cache
def _client() -> genai.Client:
    """Kept open, because a new connection would add to the wait."""
    options = types.HttpOptions(
        api_version="v1beta", timeout=30_000, retry_options=types.HttpRetryOptions(attempts=1))
    return genai.Client(api_key=get_settings().gemini_api_key, http_options=options)


async def _sound(model: str, text: str) -> AsyncIterator[bytes]:
    voice = types.VoiceConfig(prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name=get_settings().speech_voice))
    # The language sets the accent. A style instruction in the text would be read aloud by some models.
    language = "hi-IN" if is_hinglish(text) else "en-IN"
    config = types.GenerateContentConfig(
        response_modalities=["AUDIO"], speech_config=types.SpeechConfig(voice_config=voice, language_code=language))
    async for chunk in await _client().aio.models.generate_content_stream(model=model, contents=text, config=config):
        content = chunk.candidates[0].content if chunk.candidates else None
        for part in (content.parts if content else None) or []:
            if part.inline_data and part.inline_data.data:
                yield part.inline_data.data


async def _continue(first: bytes, rest: AsyncIterator[bytes]) -> AsyncIterator[bytes]:
    yield first
    try:
        async for data in rest:
            yield data
    except Exception as exc:  # the browser plays what it already has
        log.warning("Speech was cut off: %s", type(exc).__name__)


async def say(text: str) -> AsyncIterator[bytes] | None:
    """Raw 24 kHz, 16-bit, mono sound, or None when no speech model can start in time."""
    settings = get_settings()
    text = spoken(text)
    if not settings.gemini_api_key or not text:
        return None
    deadline = time.monotonic() + START_WITHIN
    for model in settings.speech_model_list:
        now = time.monotonic()
        if now >= deadline:
            break
        if _resting_until.get(model, 0) > now:
            continue
        rest = _sound(model, text)
        try:
            return _continue(await asyncio.wait_for(anext(rest), deadline - now), rest)
        except Exception as exc:
            limited = getattr(exc, "code", None) == 429
            # The free tier has a small daily limit for each speech model. The next one has its own.
            _resting_until[model] = time.monotonic() + (1800 if limited and "PerDay" in str(exc) else 60)
            log.warning("Speech model %s failed: %s", model, "rate limited" if limited else type(exc).__name__)
    return None
