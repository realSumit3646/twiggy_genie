"""Genie chat over Server-Sent Events. The event types are listed in docs/API.md."""

import json
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import speech
from ..agent import stream_turn
from ..db import SessionLocal, get_db, utcnow
from ..models import AuthToken, Conversation, User
from ..security import current_user

router = APIRouter(prefix="/api/chat", tags=["chat"])
MAX_TURNS, TURNS_WINDOW = 30, timedelta(minutes=5)


class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=1000)
    conversation_id: str | None = Field(default=None, max_length=64)


def _not_too_fast(user: User = Depends(current_user)) -> User:
    """Protects the shared model quota. Every turn issues one "agent" token, so those rows count the turns."""
    with SessionLocal() as db:
        turns = db.scalar(select(func.count()).where(
            AuthToken.user_id == user.id, AuthToken.kind == "agent", AuthToken.created_at > utcnow() - TURNS_WINDOW))
    if turns >= MAX_TURNS:
        raise HTTPException(
            429, "That is a lot of messages at once. Your cart is safe. Please try again in a few minutes.")
    return user


@router.post("")
async def chat(body: ChatIn, user: User = Depends(_not_too_fast)) -> StreamingResponse:
    async def events():
        async for event in stream_turn(user.id, body.conversation_id, body.message.strip()):
            yield f"data: {json.dumps(event, ensure_ascii=False, default=str)}\n\n"

    return StreamingResponse(
        events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
    )


@router.get("/latest")
def latest(user: User = Depends(current_user), db: Session = Depends(get_db)) -> dict:
    conv = db.scalar(
        select(Conversation).where(Conversation.user_id == user.id).order_by(Conversation.updated_at.desc()).limit(1)
    )
    if conv is None:
        return {"conversation_id": None, "messages": [], "waiting": None}
    pending = conv.state.get("pending")
    answerable = pending and pending["turn"] == conv.state["turn"]  # a yes counts only straight after its preview
    return {
        "conversation_id": conv.id,
        "messages": conv.state.get("messages", []),
        "waiting": pending.get("event") if answerable else None,
    }


def _last_reply(conversation_id: str, user: User = Depends(current_user)) -> str:
    with SessionLocal() as db:  # closed before the sound starts, so listening does not hold a connection
        conv = db.scalar(
            select(Conversation).where(Conversation.id == conversation_id, Conversation.user_id == user.id))
    replies = [m["text"] for m in conv.state.get("messages", []) if m["role"] != "user"] if conv else []
    if not replies:
        raise HTTPException(404, "There is no reply to read.")
    return replies[-1]


@router.get("/{conversation_id}/speech")
async def read_aloud(reply: str = Depends(_last_reply)) -> StreamingResponse:
    """Genie's last reply as raw sound. Only saved replies can be read, so this cannot be used for other text."""
    sound = await speech.say(reply)
    if sound is None:
        raise HTTPException(503, "No natural voice is available right now.")
    return StreamingResponse(
        sound, media_type="audio/L16;rate=24000;channels=1",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})
