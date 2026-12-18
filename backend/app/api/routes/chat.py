from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, status
from supabase import Client

from app.api.deps import get_owned_document_or_404
from app.core.security import get_current_user
from app.core.supabase_client import get_supabase_client
from app.schemas.chat import ChatMessageResponse, ChatRequest, ChatResponse
from app.services.rag_service import RagServiceError, run_rag_chat

router = APIRouter(prefix="/documents", tags=["chat"])


@router.post(
    "/{document_id}/chat",
    response_model=ChatResponse,
    summary="Ask a grounded RAG question over an uploaded PDF",
)
def ask_document_question(
    document_id: UUID,
    payload: ChatRequest,
    user_id: UUID = Depends(get_current_user),
    supabase: Client = Depends(get_supabase_client),
) -> ChatResponse:
    """Validate ownership and readiness, execute LangGraph RAG, and persist messages."""
    doc = get_owned_document_or_404(supabase, document_id, user_id)
    if doc.get("status") != "ready":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Document is currently '{doc.get('status')}' and is not ready for Q&A yet.",
        )

    try:
        result = run_rag_chat(
            document_id=str(document_id),
            user_id=str(user_id),
            document_title=str(doc.get("title") or "Untitled Document"),
            question=payload.question,
            supabase_client=supabase,
        )
    except RagServiceError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    return ChatResponse.model_validate(result)


@router.get(
    "/{document_id}/chat",
    response_model=list[ChatMessageResponse],
    summary="Get chronological RAG chat history for a document",
)
def get_document_chat_history(
    document_id: UUID,
    user_id: UUID = Depends(get_current_user),
    supabase: Client = Depends(get_supabase_client),
) -> list[ChatMessageResponse]:
    """Return chronological chat_messages for an owned document."""
    get_owned_document_or_404(supabase, document_id, user_id)

    res = (
        supabase.table("chat_messages")
        .select("*")
        .eq("document_id", str(document_id))
        .eq("user_id", str(user_id))
        .order("created_at", desc=False)
        .execute()
    )
    return [ChatMessageResponse.model_validate(row) for row in (res.data or [])]
