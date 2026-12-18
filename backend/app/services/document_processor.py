import asyncio
from datetime import datetime, timedelta, timezone
import logging
import os
import re
from supabase import Client

from app.core.config import get_settings
from app.core.supabase_client import get_supabase_client
from app.services.ai_pipeline import (
    AIProcessingError,
    clear_ai_artifacts,
    run_ai_ingestion_pipeline,
)
from app.services.pdf_extractor import PDFExtractionError, extract_pdf_pages

logger = logging.getLogger(__name__)

BUCKET_NAME = "pdf-documents"
STALE_JOB_MINUTES = 10
MAX_AUTO_RETRIES = 3
_BACKGROUND_TASKS: set[asyncio.Task[None]] = set()


def sanitize_filename(filename: str | None) -> str:
    """Return a storage-safe PDF filename preserving extension."""
    base = os.path.basename(filename or "").strip()
    if not base:
        return "document.pdf"
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", base).strip("._")
    if not cleaned:
        return "document.pdf"
    if not cleaned.lower().endswith(".pdf"):
        cleaned = f"{cleaned}.pdf"
    return cleaned[:120]


def clear_document_artifacts(
    supabase: Client,
    document_id: str,
    user_id: str,
) -> None:
    """Idempotently delete derived child rows for a document scoped by user_id."""
    clear_ai_artifacts(supabase, document_id, user_id)
    (
        supabase.table("document_pages")
        .delete()
        .eq("document_id", document_id)
        .eq("user_id", user_id)
        .execute()
    )


def _update_document_state(
    supabase: Client,
    document_id: str,
    user_id: str,
    **fields: object,
) -> None:
    payload = {
        **fields,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    (
        supabase.table("documents")
        .update(payload)
        .eq("id", document_id)
        .eq("user_id", user_id)
        .execute()
    )


def process_document_background(
    document_id: str,
    user_id: str,
    supabase_client: Client | None = None,
) -> None:
    """
    Download raw PDF from private Storage, run hybrid PyMuPDF + OCRmyPDF extraction,
    and persist immutable 1..N pages into document_pages.
    """
    supabase = supabase_client or get_supabase_client()

    doc_res = (
        supabase.table("documents")
        .select("id, user_id, title, storage_path, status")
        .eq("id", document_id)
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    if not doc_res.data:
        logger.warning("Background processor skipped missing document %s", document_id)
        return

    doc_row = doc_res.data[0]
    storage_path = doc_row["storage_path"]

    try:
        _update_document_state(
            supabase,
            document_id,
            user_id,
            status="extracting",
            processing_stage="Downloading PDF from private storage",
            error_message=None,
        )

        pdf_bytes = supabase.storage.from_(BUCKET_NAME).download(storage_path)
        if not isinstance(pdf_bytes, (bytes, bytearray)) or not pdf_bytes:
            raise PDFExtractionError("Downloaded PDF payload from storage is empty.")

        _update_document_state(
            supabase,
            document_id,
            user_id,
            status="extracting",
            processing_stage="Extracting text & running selective OCR",
        )

        extraction_result = extract_pdf_pages(bytes(pdf_bytes))

        # Ensure retries/recoveries never conflict with UNIQUE(document_id, page_number)
        (
            supabase.table("document_pages")
            .delete()
            .eq("document_id", document_id)
            .eq("user_id", user_id)
            .execute()
        )

        page_rows = [
            {
                "document_id": document_id,
                "user_id": user_id,
                "page_number": page.page_number,
                "extraction_method": page.extraction_method,
                "raw_text": page.raw_text,
                "structured_blocks": page.structured_blocks,
            }
            for page in extraction_result.pages
        ]
        if page_rows:
            supabase.table("document_pages").insert(page_rows).execute()

        _update_document_state(
            supabase,
            document_id,
            user_id,
            page_count=extraction_result.page_count,
            status="indexing",
            processing_stage="Starting AI topic detection & indexing",
            error_message=None,
        )

        run_ai_ingestion_pipeline(
            document_id=document_id,
            user_id=user_id,
            title=str(doc_row.get("title") or "Untitled Document"),
            pages=page_rows,
            supabase_client=supabase,
        )

        _update_document_state(
            supabase,
            document_id,
            user_id,
            page_count=extraction_result.page_count,
            status="ready",
            processing_stage="Ready for reading & Q&A",
            error_message=None,
        )
    except PDFExtractionError as exc:
        logger.warning("PDF extraction error for %s: %s", document_id, exc)
        _update_document_state(
            supabase,
            document_id,
            user_id,
            status="failed",
            processing_stage="Extraction failed",
            error_message=str(exc)[:500],
        )
    except AIProcessingError as exc:
        logger.warning("AI indexing error for %s: %s", document_id, exc)
        _update_document_state(
            supabase,
            document_id,
            user_id,
            status="failed",
            processing_stage="AI indexing failed",
            error_message=str(exc)[:500],
        )
    except Exception as exc:  # noqa: BLE001
        logger.exception("Unexpected error processing document %s", document_id)
        _update_document_state(
            supabase,
            document_id,
            user_id,
            status="failed",
            processing_stage="Processing failed",
            error_message=f"Unexpected processing error: {str(exc)[:450]}",
        )


async def recover_interrupted_jobs(supabase_client: Client | None = None) -> None:
    """
    Detect stale interrupted ingestion jobs on server startup and either re-queue
    them (retry_count < 3) or mark them failed with a clear recovery prompt.
    """
    settings = get_settings()
    if supabase_client is None and (
        not settings.SUPABASE_URL or not settings.SUPABASE_SERVICE_ROLE_KEY
    ):
        logger.info("Skipping interrupted-job recovery: Supabase credentials not configured.")
        return

    supabase = supabase_client or get_supabase_client()
    cutoff_iso = (
        datetime.now(timezone.utc) - timedelta(minutes=STALE_JOB_MINUTES)
    ).isoformat()

    try:
        stale_res = (
            supabase.table("documents")
            .select("id, user_id, retry_count, status, updated_at")
            .in_("status", ["queued", "extracting", "indexing"])
            .lt("updated_at", cutoff_iso)
            .execute()
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("Startup interrupted-job recovery query skipped: %s", exc)
        return

    for row in stale_res.data or []:
        doc_id = str(row["id"])
        user_id = str(row["user_id"])
        retry_count = int(row.get("retry_count") or 0)

        if retry_count < MAX_AUTO_RETRIES:
            clear_document_artifacts(supabase, doc_id, user_id)
            _update_document_state(
                supabase,
                doc_id,
                user_id,
                retry_count=retry_count + 1,
                status="queued",
                processing_stage="Recovered after server restart; re-queued",
                error_message=None,
            )
            task = asyncio.create_task(
                asyncio.to_thread(process_document_background, doc_id, user_id, supabase)
            )
            _BACKGROUND_TASKS.add(task)
            task.add_done_callback(_BACKGROUND_TASKS.discard)
        else:
            _update_document_state(
                supabase,
                doc_id,
                user_id,
                status="failed",
                processing_stage="Interrupted",
                error_message="Processing interrupted due to server restart. Click Retry to reprocess.",
            )
