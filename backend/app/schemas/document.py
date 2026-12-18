from datetime import datetime
from typing import Any, Literal
from uuid import UUID
from pydantic import BaseModel, Field

DocumentStatus = Literal["queued", "extracting", "indexing", "ready", "failed"]
ExtractionMethod = Literal["pymupdf", "ocrmypdf_tesseract"]


class DocumentResponse(BaseModel):
    """Metadata and lifecycle status for a user-owned PDF document."""

    id: UUID
    user_id: UUID
    title: str
    storage_path: str
    page_count: int = 0
    status: DocumentStatus
    processing_stage: str | None = None
    retry_count: int = 0
    error_message: str | None = None
    created_at: datetime
    updated_at: datetime


class DocumentDetailResponse(DocumentResponse):
    """Document metadata bundled with a short-lived signed Storage URL for PDF.js."""

    signed_url: str | None = None


class DocumentUploadResponse(BaseModel):
    """Immediate 202 Accepted response returned when a PDF upload is queued."""

    id: UUID
    title: str
    status: DocumentStatus
    processing_stage: str | None = None
    page_count: int = 0
    message: str


class DocumentPageResponse(BaseModel):
    """Immutable original extracted content for a single PDF page."""

    id: UUID | None = None
    document_id: UUID
    page_number: int = Field(ge=1)
    extraction_method: ExtractionMethod
    raw_text: str
    structured_blocks: list[dict[str, Any]] | None = None


class DocumentOriginalResponse(BaseModel):
    """Ordered 1..N original extracted pages for a document."""

    document_id: UUID
    title: str
    page_count: int
    pages: list[DocumentPageResponse]


class DocumentRetryResponse(BaseModel):
    """Response returned when a document is re-queued for processing."""

    id: UUID
    status: DocumentStatus
    retry_count: int
    processing_stage: str | None = None
    message: str


class DocumentDeleteResponse(BaseModel):
    """Confirmation returned after deleting a document and its Storage object."""

    deleted: bool
    id: UUID


class TopicFolderResponse(BaseModel):
    """Dynamically detected document topic folder ordered sequentially."""

    id: UUID
    document_id: UUID
    name: str
    description: str | None = None
    page_numbers: list[int] = Field(default_factory=list)
    content_excerpt: str
    sort_order: int = 0


class TopicSummaryItem(BaseModel):
    """Per-topic summary entry aligned with a detected topic folder."""

    topic_name: str
    summary: str
    page_numbers: list[int] = Field(default_factory=list)


class DocumentSummaryResponse(BaseModel):
    """Separate topic-organized AI summary stored in document_summaries."""

    id: UUID
    document_id: UUID
    overview: str
    topic_summaries: list[TopicSummaryItem] = Field(default_factory=list)
    created_at: datetime
