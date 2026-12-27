"""Genie chat over Server-Sent Events. The event types are listed in docs/API.md."""

import json

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..agent import stream_turn
from ..db import get_db
from ..models import Conversation, User
from ..security import current_user

router = APIRouter(prefix="/api/chat", tags=["chat"])


class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=1000)
    conversation_id: str | None = None


@router.post("")
async def chat(body: ChatIn, user: User = Depends(current_user)) -> StreamingResponse:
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
