"""Settings, read from environment variables or .env.local in the repo root."""

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(ROOT / ".env", ROOT / ".env.local"), extra="ignore")

    database_url: str = ""  # blank: a local SQLite file
    gemini_api_key: str = ""
    # Tried in order: the next model is used when one is rate limited or overloaded.
    gemini_models: str = "gemini-3.5-flash-lite,gemini-3.1-flash-lite"
    speech_models: str = (
        "gemini-3.8-flash-tts,gemini-3.8-flash-lite-tts,gemini-3.1-flash-tts-preview")
    speech_voice: str = "Sulafat"
    public_url: str = "http://localhost:8000"

    eval_tokens_enabled: bool = True
    session_days: int = 14

    travel_speed_kmph: float = 25.0
    confirmation_ttl_seconds: int = 600
    high_value_threshold: int = 2000

    # Order simulator: seconds after placing at which each stage starts.
    accepted_after: int = 15
    preparing_after: int = 90
    out_for_delivery_after: int = 150
    delivered_after: int = 240

    @property
    def sqlalchemy_url(self) -> str:
        url = self.database_url.strip() or f"sqlite:///{(ROOT / 'twiggy.db').as_posix()}"
        for prefix in ("postgres://", "postgresql://"):
            if url.startswith(prefix):
                return "postgresql+psycopg://" + url[len(prefix):]
        return url

    @property
    def model_list(self) -> list[str]:
        return [m.strip() for m in self.gemini_models.split(",") if m.strip()]

    @property
    def speech_model_list(self) -> list[str]:
        return [m.strip() for m in self.speech_models.split(",") if m.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
