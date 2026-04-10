from pydantic import BaseModel, ConfigDict
from typing import List, Optional, Any
from datetime import datetime
from app.models.chat import ChatRole

class ChatMessageBase(BaseModel):
    role: ChatRole
    content: Optional[str] = None
    tool_calls: Optional[List[dict]] = None

class ChatMessageCreate(ChatMessageBase):
    pass

class ChatMessageResponse(ChatMessageBase):
    id: int
    session_id: int
    created_at: datetime
    
    model_config = ConfigDict(from_attributes=True)

class ChatSessionBase(BaseModel):
    title: str

class ChatSessionCreate(ChatSessionBase):
    pass

class ChatSessionUpdate(BaseModel):
    title: str

class ChatSessionResponse(ChatSessionBase):
    id: int
    user_id: int
    created_at: datetime
    updated_at: datetime
    messages: Optional[List[ChatMessageResponse]] = None
    
    model_config = ConfigDict(from_attributes=True)

class ChatCompletionRequest(BaseModel):
    session_id: Optional[int] = None
    message: str