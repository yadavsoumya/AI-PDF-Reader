from uuid import UUID
from fastapi import HTTPException, status
from supabase import Client


def get_owned_document_or_404(
    supabase: Client,
    document_id: UUID,
    user_id: UUID,
) -> dict:
    """Return the document row owned by user_id or raise 404 Not Found."""
    res = (
        supabase.table("documents")
        .select("*")
        .eq("id", str(document_id))
        .eq("user_id", str(user_id))
        .limit(1)
        .execute()
    )
    if not res.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found.",
        )
    return res.data[0]
