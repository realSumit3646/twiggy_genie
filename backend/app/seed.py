"""Create the tables and load the Twiggy dataset. Safe to run again: it does nothing once seeded.

    python -m backend.app.seed
"""

import json

from sqlalchemy import func, insert, select
from sqlalchemy.exc import IntegrityError, OperationalError, ProgrammingError

from .config import ROOT
from .db import Base, SessionLocal, engine
from .models import Dish, Restaurant

DATA = ROOT / "data" / "twiggy_genie_v1"


def _load(name: str) -> list[dict]:
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def ensure_seeded() -> None:
    """Called at startup: one quick query when the database is ready, full setup when it is empty."""
    try:
        with SessionLocal() as db:
            if db.scalar(select(func.count()).select_from(Restaurant)):
                return
    except (OperationalError, ProgrammingError):  # tables do not exist yet
        pass
    seed()


def seed() -> tuple[int, int]:
    Base.metadata.create_all(engine)
    with SessionLocal() as db:
        if not db.scalar(select(func.count()).select_from(Restaurant)):
            rows = [
                {**{k: v for k, v in r.items() if k != "description"}, "raw_description": r["description"]}
                for r in _load("restaurants.json")
            ]
            try:
                db.execute(insert(Restaurant), rows)
                db.execute(insert(Dish), _load("dishes.json"))
                db.commit()
            except IntegrityError:  # another instance seeded at the same moment
                db.rollback()
        return (
            db.scalar(select(func.count()).select_from(Restaurant)),
            db.scalar(select(func.count()).select_from(Dish)),
        )


if __name__ == "__main__":
    restaurants, dishes = seed()
    print(f"Seeded: {restaurants} restaurants, {dishes} dishes")
