import json
import logging
from typing import Optional
from datetime import datetime
from cachetools import TTLCache

from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session
import httpx

from app.database import get_db
from app.models.chat import ChatSession, ChatMessage, ChatRole
from app.schemas.chat import ChatSessionResponse, ChatMessageResponse, ChatSessionCreate, ChatSessionUpdate, ChatCompletionRequest
from app.routes.ledger import get_ledger_context_for_llm
from app.services.llm.llm_manager import run_llm_completion

import os
router = APIRouter()
logger = logging.getLogger(__name__)

OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://localhost:11434" if os.name == 'posix' else "http://host.docker.internal:11434")
MODEL = "gemma4:e2b"
CURRENT_USER_ID = 1

_dashboard_summary_cache = TTLCache(maxsize=1, ttl=3600)

@router.get("/sessions", response_model=list[ChatSessionResponse])
def get_sessions(db: Session = Depends(get_db)):
    return db.query(ChatSession).filter(ChatSession.user_id == CURRENT_USER_ID).order_by(ChatSession.updated_at.desc()).all()

@router.post("/sessions", response_model=ChatSessionResponse)
def create_session(session: ChatSessionCreate, db: Session = Depends(get_db)):
    db_session = ChatSession(user_id=CURRENT_USER_ID, title=session.title)
    db.add(db_session)
    db.commit()
    db.refresh(db_session)
    return db_session

@router.delete("/sessions/{session_id}")
def delete_session(session_id: int, db: Session = Depends(get_db)):
    session = db.query(ChatSession).filter(ChatSession.id == session_id, ChatSession.user_id == CURRENT_USER_ID).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    db.delete(session)
    db.commit()
    return {"status": "success", "message": "Session deleted"}

@router.patch("/sessions/{session_id}", response_model=ChatSessionResponse)
def update_session(session_id: int, update_data: ChatSessionUpdate, db: Session = Depends(get_db)):
    session = db.query(ChatSession).filter(ChatSession.id == session_id, ChatSession.user_id == CURRENT_USER_ID).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    session.title = update_data.title
    db.commit()
    db.refresh(session)
    return session

@router.get("/sessions/{session_id}/messages", response_model=list[ChatMessageResponse])
def get_session_messages(session_id: int, db: Session = Depends(get_db)):
    messages = db.query(ChatMessage).filter(
        ChatMessage.session_id == session_id,
        ChatMessage.session.has(user_id=CURRENT_USER_ID)
    ).order_by(ChatMessage.created_at.asc()).all()
    if not messages:
        session = db.query(ChatSession).filter(ChatSession.id == session_id, ChatSession.user_id == CURRENT_USER_ID).first()
        if not session:
            raise HTTPException(status_code=404, detail="Session not found")
    return messages

@router.post("/completions/stream")
async def chat_completion(request: ChatCompletionRequest, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    if not request.session_id:
        db_session = ChatSession(user_id=CURRENT_USER_ID, title=request.message[:30])
        db.add(db_session)
        db.commit()
        db.refresh(db_session)
        session_id = db_session.id
    else:
        session_id = request.session_id

    session = db.query(ChatSession).filter(ChatSession.id == session_id, ChatSession.user_id == CURRENT_USER_ID).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
        
    user_msg = ChatMessage(session_id=session_id, role=ChatRole.USER, content=request.message)
    db.add(user_msg)
    db.commit()
    
    messages = db.query(ChatMessage).filter(ChatMessage.session_id == session_id).order_by(ChatMessage.created_at.asc()).all()
    chat_history = [{"role": msg.role.value, "content": msg.content} for msg in messages][-10:]

    return StreamingResponse(
        run_llm_completion(session_id, request.message, chat_history, db, background_tasks),
        media_type="text/event-stream"
    )

@router.get("/summary")
async def get_dashboard_summary(force: bool = False, db: Session = Depends(get_db)):
    global _dashboard_summary_cache
    if not force and "data" in _dashboard_summary_cache:
        cache = _dashboard_summary_cache["data"]
        return {"summary": cache["summary"], "generated_at": cache["generated_at"]}
    
    if force: _dashboard_summary_cache.clear()

    db.expire_all()
    base_context = get_ledger_context_for_llm(db)
    summary_persona = (
        "You are the STRATEGIC WEALTH ANALYST. Your role is to provide a single, sharp, 1-sentence "
        "high-level executive summary of the user's current net worth and financial trajectory.\n"
        "RULES:\n"
        "1. Be professional and analytical.\n"
        "2. Do NOT use introductory filler (e.g., 'Based on the data...').\n"
        "3. Focus on a single key insight (e.g., net worth trend, liquidity status, or liability risk).\n"
        "4. STRICTLY ONE SENTENCE."
    )
    
    payload = {
        "model": MODEL,
        "messages": [
            {"role": "system", "content": summary_persona},
            {"role": "user", "content": f"Analyze this financial state and provide a 1-sentence summary: {json.dumps(base_context, default=str)}"}
        ],
        "stream": False
    }
    
    async with httpx.AsyncClient(timeout=30.0) as client:
        try:
            r = await client.post(f"{OLLAMA_URL}/api/chat", json=payload)
            r.raise_for_status()
            res = r.json()
            content = res.get("message", {}).get("content", "Summary unavailable.")
            generated_at = datetime.utcnow().isoformat() + "Z"
            _dashboard_summary_cache["data"] = {"summary": content, "generated_at": generated_at}
            return {"summary": content, "generated_at": generated_at}
        except:
            return {"summary": "Unable to connect to AI."}