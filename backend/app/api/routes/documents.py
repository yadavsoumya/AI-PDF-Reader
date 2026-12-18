import os
from uuid import UUID, uuid4
from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    Form,
    HTTPException,
    UploadFile,
    status,
)
from supabase import Client

from app.api.deps import get_owned_document_or_404
from app.core.security import get_current_user
from app.core.supabase_client import get_supabase_client
from app.schemas.document import (
    DocumentDeleteResponse,
    DocumentDetailResponse,
    DocumentOriginalResponse,
    DocumentPageResponse,
    DocumentResponse,
    DocumentRetryResponse,
    DocumentSummaryResponse,
    DocumentUploadResponse,
    TopicFolderResponse,
)
from app.services.document_processor import (
    BUCKET_NAME,
    clear_document_artifacts,
    process_document_background,
    sanitize_filename,
)

router = APIRouter(prefix="/documents", tags=["documents"])

MAX_UPLOAD_BYTES = 50 * 1024 * 1024  # 50 MB


@router.post(
    "/upload",
    response_model=DocumentUploadResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Upload a PDF and queue extraction",
)
async def upload_document(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    title: str | None = Form(None),
    user_id: UUID = Depends(get_current_user),
    supabase: Client = Depends(get_supabase_client),
) -> DocumentUploadResponse:
    """Validate PDF header/MIME, store privately in Supabase Storage, and queue processing."""
    if (file.content_type or "").lower() != "application/pdf":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid content type. Only application/pdf files are supported.",
        )

    pdf_bytes = await file.read()
    if not pdf_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded PDF file is empty.",
        )

    if len(pdf_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Uploaded PDF exceeds the 50 MB maximum size limit.",
        )

    if not pdf_bytes.lstrip().startswith(b"%PDF-"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid PDF file header. Expected %PDF- signature.",
        )

    document_id = uuid4()
    safe_name = sanitize_filename(file.filename)
    storage_path = f"{user_id}/{document_id}/{safe_name}"
    resolved_title = (title or "").strip() or os.path.splitext(safe_name)[0] or safe_name

    try:
        supabase.storage.from_(BUCKET_NAME).upload(
            path=storage_path,
            file=pdf_bytes,
            file_options={"content-type": "application/pdf"},
        )
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to upload PDF to private storage: {exc}",
        ) from exc

    insert_payload = {
        "id": str(document_id),
        "user_id": str(user_id),
        "title": resolved_title,
        "storage_path": storage_path,
        "page_count": 0,
        "status": "queued",
        "processing_stage": "Queued for extraction",
        "retry_count": 0,
    }

    try:
        supabase.table("documents").insert(insert_payload).execute()
    except Exception as exc:  # noqa: BLE001
        try:
            supabase.storage.from_(BUCKET_NAME).remove([storage_path])
        except Exception:  # noqa: BLE001
            pass
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to create document record: {exc}",
        ) from exc

    background_tasks.add_task(
        process_document_background,
        str(document_id),
        str(user_id),
        supabase,
    )

    return DocumentUploadResponse(
        id=document_id,
        title=resolved_title,
        status="queued",
        processing_stage="Queued for extraction",
        page_count=0,
        message="PDF uploaded and queued for extraction.",
    )


@router.get(
    "",
    response_model=list[DocumentResponse],
    summary="List user documents",
)
def list_documents(
    user_id: UUID = Depends(get_current_user),
    supabase: Client = Depends(get_supabase_client),
) -> list[DocumentResponse]:
    """List all documents owned by the authenticated user ordered newest first."""
    res = (
        supabase.table("documents")
        .select("*")
        .eq("user_id", str(user_id))
        .order("created_at", desc=True)
        .execute()
    )
    return [DocumentResponse.model_validate(row) for row in (res.data or [])]


@router.get(
    "/{document_id}",
    response_model=DocumentDetailResponse,
    summary="Get document status and signed PDF URL",
)
def get_document(
    document_id: UUID,
    user_id: UUID = Depends(get_current_user),
    supabase: Client = Depends(get_supabase_client),
) -> DocumentDetailResponse:
    """Return owned document metadata plus a short-lived signed URL for PDF.js rendering."""
    doc = get_owned_document_or_404(supabase, document_id, user_id)

    signed_url: str | None = None
    try:
        signed_res = supabase.storage.from_(BUCKET_NAME).create_signed_url(
            doc["storage_path"],
            3600,
        )
        if isinstance(signed_res, dict):
            signed_url = signed_res.get("signedURL") or signed_res.get("signedUrl")
    except Exception:  # noqa: BLE001
        signed_url = None

    return DocumentDetailResponse.model_validate({**doc, "signed_url": signed_url})


@router.get(
    "/{document_id}/original",
    response_model=DocumentOriginalResponse,
    summary="Get immutable original extracted pages",
)
def get_document_original_pages(
    document_id: UUID,
    user_id: UUID = Depends(get_current_user),
    supabase: Client = Depends(get_supabase_client),
) -> DocumentOriginalResponse:
    """Return all immutable original document_pages ordered strictly by page_number ASC."""
    doc = get_owned_document_or_404(supabase, document_id, user_id)

    pages_res = (
        supabase.table("document_pages")
        .select("*")
        .eq("document_id", str(document_id))
        .eq("user_id", str(user_id))
        .order("page_number", desc=False)
        .execute()
    )
    pages = [DocumentPageResponse.model_validate(row) for row in (pages_res.data or [])]

    return DocumentOriginalResponse(
        document_id=document_id,
        title=doc["title"],
        page_count=int(doc.get("page_count") or len(pages)),
        pages=pages,
    )


@router.get(
    "/{document_id}/topics",
    response_model=list[TopicFolderResponse],
    summary="Get dynamically generated topic folders",
)
def get_document_topics(
    document_id: UUID,
    user_id: UUID = Depends(get_current_user),
    supabase: Client = Depends(get_supabase_client),
) -> list[TopicFolderResponse]:
    """Return dynamically generated topic_folders for an owned document ordered by sort_order ASC."""
    get_owned_document_or_404(supabase, document_id, user_id)

    topics_res = (
        supabase.table("topic_folders")
        .select("*")
        .eq("document_id", str(document_id))
        .eq("user_id", str(user_id))
        .order("sort_order", desc=False)
        .execute()
    )
    return [TopicFolderResponse.model_validate(row) for row in (topics_res.data or [])]


@router.get(
    "/{document_id}/summary",
    response_model=DocumentSummaryResponse,
    summary="Get separate topic-organized AI summary",
)
def get_document_summary(
    document_id: UUID,
    user_id: UUID = Depends(get_current_user),
    supabase: Client = Depends(get_supabase_client),
) -> DocumentSummaryResponse:
    """Return the document_summaries record for an owned document."""
    get_owned_document_or_404(supabase, document_id, user_id)

    summary_res = (
        supabase.table("document_summaries")
        .select("*")
        .eq("document_id", str(document_id))
        .eq("user_id", str(user_id))
        .limit(1)
        .execute()
    )
    if not summary_res.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document summary not found.",
        )
    return DocumentSummaryResponse.model_validate(summary_res.data[0])


@router.post(
    "/{document_id}/retry",
    response_model=DocumentRetryResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Idempotently retry document extraction",
)
def retry_document(
    document_id: UUID,
    background_tasks: BackgroundTasks,
    user_id: UUID = Depends(get_current_user),
    supabase: Client = Depends(get_supabase_client),
) -> DocumentRetryResponse:
    """Delete partial derived rows, increment retry_count, and re-queue extraction."""
    doc = get_owned_document_or_404(supabase, document_id, user_id)
    clear_document_artifacts(supabase, str(document_id), str(user_id))

    next_retry = int(doc.get("retry_count") or 0) + 1
    (
        supabase.table("documents")
        .update(
            {
                "status": "queued",
                "processing_stage": "Queued for retry",
                "error_message": None,
                "retry_count": next_retry,
            }
        )
        .eq("id", str(document_id))
        .eq("user_id", str(user_id))
        .execute()
    )

    background_tasks.add_task(
        process_document_background,
        str(document_id),
        str(user_id),
        supabase,
    )

    return DocumentRetryResponse(
        id=document_id,
        status="queued",
        retry_count=next_retry,
        processing_stage="Queued for retry",
        message="Document extraction re-queued.",
    )


@router.delete(
    "/{document_id}",
    response_model=DocumentDeleteResponse,
    summary="Delete document from storage and database",
)
def delete_document(
    document_id: UUID,
    user_id: UUID = Depends(get_current_user),
    supabase: Client = Depends(get_supabase_client),
) -> DocumentDeleteResponse:
    """Remove PDF object from Supabase Storage and delete the documents row (cascading children)."""
    doc = get_owned_document_or_404(supabase, document_id, user_id)

    try:
        supabase.storage.from_(BUCKET_NAME).remove([doc["storage_path"]])
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to delete PDF from private storage: {exc}",
        ) from exc

    (
        supabase.table("documents")
        .delete()
        .eq("id", str(document_id))
        .eq("user_id", str(user_id))
        .execute()
    )

    return DocumentDeleteResponse(deleted=True, id=document_id)
