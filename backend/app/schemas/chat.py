from datetime import datetime
from typing import Literal
from uuid import UUID
from pydantic import BaseModel, Field, field_validator


class ChatRequest(BaseModel):
    """User question payload for document RAG chat."""

    question: str = Field(..., min_length=1, max_length=4000)

    @field_validator("question")
    @classmethod
    def validate_non_empty_question(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Question must not be empty.")
        return cleaned


class ChatCitation(BaseModel):
    """Grounded source reference linking an answer back to a PDF page."""

    page_number: int = Field(ge=1)
    snippet: str
    topic_name: str | None = None


class ChatResponse(BaseModel):
    """RAG assistant answer with grounded page citations."""

    answer: str
    citations: list[ChatCitation] = Field(default_factory=list)
    user_message_id: UUID | None = None
    assistant_message_id: UUID | None = None


class ChatMessageResponse(BaseModel):
    """Persisted user or assistant chat message for a document."""

    id: UUID
    document_id: UUID
    role: Literal["user", "assistant"]
    content: str
    citations: list[ChatCitation] = Field(default_factory=list)
    created_at: datetime
