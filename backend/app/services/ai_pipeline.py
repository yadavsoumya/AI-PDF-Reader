from datetime import datetime, timezone
import logging
import random
import re
import time
from typing import Any, Callable, TypedDict, TypeVar
from google import genai
from google.genai import errors as genai_errors
from google.genai import types as genai_types
import httpx
from langchain_google_genai import GoogleGenerativeAIEmbeddings
from langchain_text_splitters import RecursiveCharacterTextSplitter
from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field
from supabase import Client

from app.core.config import get_settings

logger = logging.getLogger(__name__)

EMBEDDING_DIMENSION = 768
MAX_RETRIES = 3
BASE_RETRY_DELAY_SECONDS = 1.0
CHUNK_SIZE = 1000
CHUNK_OVERLAP = 180
CHUNK_INSERT_BATCH_SIZE = 100

TModel = TypeVar("TModel", bound=BaseModel)
TReturn = TypeVar("TReturn")


class AIProcessingError(Exception):
    """Raised when AI topic detection, embedding indexing, or summarization fails."""


class DetectedTopicSchema(BaseModel):
    """Structured topic folder detected dynamically from PDF content."""

    name: str = Field(
        min_length=1,
        description="Concise topic folder name derived directly from the PDF's actual headings and content.",
    )
    description: str = Field(
        min_length=1,
        description="Brief 1-2 sentence description of what this section/topic covers.",
    )
    page_numbers: list[int] = Field(
        min_length=1,
        description="Sorted 1-indexed page numbers where this topic appears.",
    )
    content_excerpt: str = Field(
        min_length=1,
        description="Verbatim key excerpt or structured section headings/references from those pages.",
    )


class TopicDetectionResponseSchema(BaseModel):
    """Structured Gemini output schema for dynamic topic folder generation."""

    topics: list[DetectedTopicSchema] = Field(min_length=1, max_length=12)


class TopicSummaryItemSchema(BaseModel):
    """Structured per-topic summary entry aligned with detected topic_folders."""

    topic_name: str = Field(min_length=1)
    summary: str = Field(min_length=1)
    page_numbers: list[int] = Field(default_factory=list)


class DocumentSummaryResponseSchema(BaseModel):
    """Structured Gemini output schema for separate topic-organized document summary."""

    overview: str = Field(min_length=1)
    topic_summaries: list[TopicSummaryItemSchema] = Field(min_length=1)


class IngestionState(TypedDict, total=False):
    """LangGraph state passed across topic detection, embedding, and summary nodes."""

    document_id: str
    user_id: str
    title: str
    pages: list[dict[str, Any]]
    topics: list[dict[str, Any]]
    chunk_count: int
    summary: dict[str, Any]


def _iter_exception_chain(exc: BaseException) -> list[BaseException]:
    seen: set[int] = set()
    chain: list[BaseException] = []
    cur: BaseException | None = exc
    while cur is not None and id(cur) not in seen:
        seen.add(id(cur))
        chain.append(cur)
        cur = cur.__cause__ or cur.__context__
    return chain


def is_transient_error(exc: BaseException) -> bool:
    """Return True for rate-limit (429), transient 5xx, or network/timeout errors."""
    transient_codes = {408, 429, 500, 502, 503, 504}
    transient_markers = (
        "429",
        "500",
        "502",
        "503",
        "504",
        "resource_exhausted",
        "unavailable",
        "rate limit",
        "too many requests",
        "timed out",
        "timeout",
        "temporarily unavailable",
        "connection reset",
    )

    for item in _iter_exception_chain(exc):
        if isinstance(item, genai_errors.APIError):
            code = getattr(item, "code", None)
            if isinstance(code, int) and (code in transient_codes or 500 <= code < 600):
                return True
        if isinstance(
            item,
            (
                TimeoutError,
                ConnectionError,
                httpx.TransportError,
                httpx.TimeoutException,
            ),
        ):
            return True
        msg_lower = str(item).lower()
        if any(marker in msg_lower for marker in transient_markers):
            return True

    return False


def call_with_retry(
    operation_name: str,
    fn: Callable[[], TReturn],
    *,
    max_retries: int = MAX_RETRIES,
    base_delay: float = BASE_RETRY_DELAY_SECONDS,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> TReturn:
    """Execute a Gemini API call with bounded exponential backoff on transient failures."""
    last_exc: BaseException | None = None
    for attempt in range(max_retries + 1):
        try:
            return fn()
        except Exception as exc:  # noqa: BLE001
            last_exc = exc
            if not is_transient_error(exc) or attempt >= max_retries:
                raise AIProcessingError(
                    f"{operation_name} failed after {attempt + 1} attempt(s): {exc}"
                ) from exc
            jitter = random.uniform(0.0, 0.25 * base_delay)
            delay = base_delay * (2**attempt) + jitter
            logger.warning(
                "%s transient error (attempt %d/%d), retrying in %.2fs: %s",
                operation_name,
                attempt + 1,
                max_retries + 1,
                delay,
                exc,
            )
            sleep_fn(delay)

    raise AIProcessingError(f"{operation_name} failed: {last_exc}")


def clear_ai_artifacts(
    supabase: Client,
    document_id: str,
    user_id: str,
) -> None:
    """Idempotently clear derived AI tables without altering immutable document_pages."""
    for table_name in ("document_chunks", "topic_folders", "document_summaries"):
        (
            supabase.table(table_name)
            .delete()
            .eq("document_id", document_id)
            .eq("user_id", user_id)
            .execute()
        )


def _update_indexing_stage(
    supabase: Client,
    document_id: str,
    user_id: str,
    processing_stage: str,
) -> None:
    (
        supabase.table("documents")
        .update(
            {
                "status": "indexing",
                "processing_stage": processing_stage,
                "error_message": None,
                "updated_at": datetime.now(timezone.utc).isoformat(),
            }
        )
        .eq("id", document_id)
        .eq("user_id", user_id)
        .execute()
    )


def _format_annotated_pages(pages: list[dict[str, Any]]) -> str:
    """Format immutable extracted pages with explicit [Page X] markers."""
    sections: list[str] = []
    for page in pages:
        page_num = int(page["page_number"])
        raw_text = str(page.get("raw_text") or "").strip()
        if raw_text:
            sections.append(f"[Page {page_num}]\n{raw_text}")
        else:
            sections.append(f"[Page {page_num}]\n(No selectable or OCR text on this page)")
    return "\n\n".join(sections)


def parse_structured_response(
    response: Any,
    schema_cls: type[TModel],
) -> TModel:
    parsed = getattr(response, "parsed", None)
    if isinstance(parsed, schema_cls):
        return parsed
    if isinstance(parsed, BaseModel):
        return schema_cls.model_validate(parsed.model_dump())
    if isinstance(parsed, dict):
        return schema_cls.model_validate(parsed)

    raw_text = getattr(response, "text", None)
    if isinstance(raw_text, str) and raw_text.strip():
        return schema_cls.model_validate_json(raw_text)

    raise AIProcessingError(
        f"Gemini returned an empty or unparseable response for {schema_cls.__name__}."
    )


def _sanitize_page_numbers(page_numbers: list[int], valid_pages: set[int]) -> list[int]:
    cleaned = sorted({int(p) for p in page_numbers if int(p) in valid_pages})
    if cleaned:
        return cleaned
    return [min(valid_pages)] if valid_pages else [1]


def _tokenize(text: str) -> set[str]:
    return {tok for tok in re.findall(r"[a-z0-9]{3,}", text.lower())}


def _match_chunk_topic(
    page_number: int,
    chunk_text: str,
    topics: list[dict[str, Any]],
) -> tuple[str | None, str | None]:
    if not topics:
        return None, None

    on_page = [t for t in topics if page_number in (t.get("page_numbers") or [])]
    if len(on_page) == 1:
        return on_page[0].get("id"), on_page[0].get("name")

    if len(on_page) > 1:
        chunk_tokens = _tokenize(chunk_text)
        best_topic = max(
            on_page,
            key=lambda t: len(
                chunk_tokens
                & _tokenize(
                    f"{t.get('name', '')} {t.get('description', '')} {t.get('content_excerpt', '')}"
                )
            ),
        )
        return best_topic.get("id"), best_topic.get("name")

    # Fallback: closest topic by page distance
    nearest_topic = min(
        topics,
        key=lambda t: min(
            (abs(int(p) - page_number) for p in (t.get("page_numbers") or [page_number])),
            default=10**6,
        ),
    )
    return nearest_topic.get("id"), nearest_topic.get("name")


def build_ingestion_graph(
    *,
    supabase: Client,
    genai_client: Any,
    embeddings_client: Any,
    generation_model: str,
    sleep_fn: Callable[[float], None] = time.sleep,
):
    """Build and compile the stateful LangGraph ingestion workflow."""

    def detect_topics(state: IngestionState) -> IngestionState:
        document_id = state["document_id"]
        user_id = state["user_id"]
        title = state["title"]
        pages = state["pages"]

        _update_indexing_stage(
            supabase,
            document_id,
            user_id,
            "Detecting dynamic document topics",
        )

        valid_pages = {int(p["page_number"]) for p in pages}
        annotated_text = _format_annotated_pages(pages)

        prompt = (
            "Analyze the extracted PDF pages below and organize the document into dynamic, "
            "content-specific topic folders.\n\n"
            "STRICT RULES:\n"
            "1. Derive topic folder names strictly from the document's actual headings, sections, "
            "subjects, and structure.\n"
            "2. NEVER invent or fall back to generic/hardcoded resume/template folders such as "
            "'Profile', 'Education', 'Aim', 'General', or 'Miscellaneous' unless those exact "
            "section headings genuinely appear in the provided PDF text.\n"
            "3. Each topic must include valid 1-indexed page_numbers where it appears and a "
            "verbatim or structured content_excerpt referencing those pages.\n"
            "4. Keep topics mutually coherent and ordered sequentially as they appear across the PDF.\n\n"
            f"Document Title: {title}\n"
            f"Total Pages: {len(pages)}\n\n"
            f"{annotated_text}"
        )

        def _invoke_topics() -> TopicDetectionResponseSchema:
            response = genai_client.models.generate_content(
                model=generation_model,
                contents=prompt,
                config=genai_types.GenerateContentConfig(
                    temperature=0.1,
                    response_mime_type="application/json",
                    response_schema=TopicDetectionResponseSchema,
                ),
            )
            return parse_structured_response(response, TopicDetectionResponseSchema)

        parsed_topics = call_with_retry(
            "Topic detection",
            _invoke_topics,
            sleep_fn=sleep_fn,
        )

        topic_rows: list[dict[str, Any]] = []
        for idx, item in enumerate(parsed_topics.topics):
            page_nums = _sanitize_page_numbers(item.page_numbers, valid_pages)
            topic_rows.append(
                {
                    "document_id": document_id,
                    "user_id": user_id,
                    "name": item.name.strip(),
                    "description": item.description.strip(),
                    "page_numbers": page_nums,
                    "content_excerpt": item.content_excerpt.strip(),
                    "sort_order": idx,
                }
            )

        if not topic_rows:
            raise AIProcessingError("Topic detection returned zero topic folders.")

        insert_res = supabase.table("topic_folders").insert(topic_rows).execute()
        inserted_topics = list(insert_res.data or [])
        if not inserted_topics:
            # Fallback read if client insert omits returning rows
            fetch_res = (
                supabase.table("topic_folders")
                .select("*")
                .eq("document_id", document_id)
                .eq("user_id", user_id)
                .order("sort_order", desc=False)
                .execute()
            )
            inserted_topics = list(fetch_res.data or [])

        return {"topics": inserted_topics}

    def chunk_and_embed(state: IngestionState) -> IngestionState:
        document_id = state["document_id"]
        user_id = state["user_id"]
        pages = state["pages"]
        topics = state.get("topics") or []

        _update_indexing_stage(
            supabase,
            document_id,
            user_id,
            "Chunking pages & generating 768-d embeddings",
        )

        splitter = RecursiveCharacterTextSplitter(
            chunk_size=CHUNK_SIZE,
            chunk_overlap=CHUNK_OVERLAP,
            separators=["\n\n", "\n", ". ", " ", ""],
        )

        chunk_records: list[dict[str, Any]] = []
        chunk_texts: list[str] = []
        chunk_index = 0

        for page in pages:
            page_number = int(page["page_number"])
            raw_text = str(page.get("raw_text") or "").strip()
            if not raw_text:
                continue

            pieces = [p.strip() for p in splitter.split_text(raw_text) if p.strip()]
            for piece in pieces:
                topic_id, topic_name = _match_chunk_topic(page_number, piece, topics)
                chunk_records.append(
                    {
                        "document_id": document_id,
                        "user_id": user_id,
                        "topic_id": topic_id,
                        "page_number": page_number,
                        "chunk_index": chunk_index,
                        "content": piece,
                        "metadata": {
                            "document_id": document_id,
                            "user_id": user_id,
                            "page_number": page_number,
                            "chunk_index": chunk_index,
                            "topic_id": topic_id,
                            "topic_name": topic_name,
                            "extraction_method": page.get("extraction_method", "pymupdf"),
                        },
                    }
                )
                chunk_texts.append(piece)
                chunk_index += 1

        if not chunk_texts:
            return {"chunk_count": 0}

        def _embed_chunks() -> list[list[float]]:
            return embeddings_client.embed_documents(
                chunk_texts,
                output_dimensionality=EMBEDDING_DIMENSION,
            )

        vectors = call_with_retry(
            "Embedding generation",
            _embed_chunks,
            sleep_fn=sleep_fn,
        )

        if len(vectors) != len(chunk_records):
            raise AIProcessingError(
                f"Embedding count mismatch: expected {len(chunk_records)}, got {len(vectors)}."
            )

        rows_to_insert: list[dict[str, Any]] = []
        for record, vec in zip(chunk_records, vectors, strict=True):
            vec_list = [float(x) for x in vec]
            if len(vec_list) != EMBEDDING_DIMENSION:
                raise AIProcessingError(
                    f"Invalid embedding dimensionality for chunk {record['chunk_index']}: "
                    f"expected {EMBEDDING_DIMENSION}, got {len(vec_list)}."
                )
            rows_to_insert.append({**record, "embedding": vec_list})

        for start in range(0, len(rows_to_insert), CHUNK_INSERT_BATCH_SIZE):
            batch = rows_to_insert[start : start + CHUNK_INSERT_BATCH_SIZE]
            supabase.table("document_chunks").insert(batch).execute()

        return {"chunk_count": len(rows_to_insert)}

    def generate_summary(state: IngestionState) -> IngestionState:
        document_id = state["document_id"]
        user_id = state["user_id"]
        title = state["title"]
        pages = state["pages"]
        topics = state.get("topics") or []

        _update_indexing_stage(
            supabase,
            document_id,
            user_id,
            "Generating topic-organized AI summary",
        )

        valid_pages = {int(p["page_number"]) for p in pages}
        annotated_text = _format_annotated_pages(pages)
        topics_outline = "\n".join(
            f"- {t['name']} (Pages: {t.get('page_numbers', [])}): {t.get('description', '')}"
            for t in topics
        )

        prompt = (
            "Generate a separate, factual, topic-organized AI summary of the PDF document below.\n\n"
            "STRICT RULES:\n"
            "1. Provide a concise executive overview capturing the document's scope and key conclusion.\n"
            "2. Align topic_summaries with the detected topic folders listed below, citing exact page_numbers.\n"
            "3. Base every statement strictly on the extracted page text.\n\n"
            f"Document Title: {title}\n"
            f"Detected Topic Folders:\n{topics_outline}\n\n"
            f"Extracted Pages:\n{annotated_text}"
        )

        def _invoke_summary() -> DocumentSummaryResponseSchema:
            response = genai_client.models.generate_content(
                model=generation_model,
                contents=prompt,
                config=genai_types.GenerateContentConfig(
                    temperature=0.2,
                    response_mime_type="application/json",
                    response_schema=DocumentSummaryResponseSchema,
                ),
            )
            return parse_structured_response(response, DocumentSummaryResponseSchema)

        parsed_summary = call_with_retry(
            "Summary generation",
            _invoke_summary,
            sleep_fn=sleep_fn,
        )

        topic_summaries_payload = [
            {
                "topic_name": item.topic_name.strip(),
                "summary": item.summary.strip(),
                "page_numbers": _sanitize_page_numbers(item.page_numbers, valid_pages),
            }
            for item in parsed_summary.topic_summaries
        ]

        summary_row = {
            "document_id": document_id,
            "user_id": user_id,
            "overview": parsed_summary.overview.strip(),
            "topic_summaries": topic_summaries_payload,
        }
        insert_res = supabase.table("document_summaries").insert(summary_row).execute()
        stored_summary = (insert_res.data or [summary_row])[0]
        return {"summary": stored_summary}

    graph = StateGraph(IngestionState)
    graph.add_node("detect_topics", detect_topics)
    graph.add_node("chunk_and_embed", chunk_and_embed)
    graph.add_node("generate_summary", generate_summary)

    graph.add_edge(START, "detect_topics")
    graph.add_edge("detect_topics", "chunk_and_embed")
    graph.add_edge("chunk_and_embed", "generate_summary")
    graph.add_edge("generate_summary", END)

    return graph.compile()


def run_ai_ingestion_pipeline(
    *,
    document_id: str,
    user_id: str,
    title: str,
    pages: list[dict[str, Any]],
    supabase_client: Client,
    genai_client: Any | None = None,
    embeddings_client: Any | None = None,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> IngestionState:
    """
    Execute the full Phase 3 LangGraph AI pipeline on extracted immutable pages.

    Clears prior AI artifacts for idempotency while never touching document_pages.
    """
    settings = get_settings()
    if (genai_client is None or embeddings_client is None) and not settings.GEMINI_API_KEY:
        raise AIProcessingError(
            "GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in backend environment variables."
        )

    if not pages:
        raise AIProcessingError("Cannot run AI indexing on a document with zero pages.")

    resolved_genai = genai_client or genai.Client(api_key=settings.GEMINI_API_KEY)
    resolved_embeddings = embeddings_client or GoogleGenerativeAIEmbeddings(
        model=settings.GEMINI_EMBEDDING_MODEL,
        google_api_key=settings.GEMINI_API_KEY,
        task_type="RETRIEVAL_DOCUMENT",
        output_dimensionality=EMBEDDING_DIMENSION,
    )

    # Idempotently clear AI artifacts while keeping immutable document_pages untouched
    clear_ai_artifacts(supabase_client, document_id, user_id)

    sorted_pages = sorted(pages, key=lambda p: int(p["page_number"]))
    compiled_graph = build_ingestion_graph(
        supabase=supabase_client,
        genai_client=resolved_genai,
        embeddings_client=resolved_embeddings,
        generation_model=settings.GEMINI_GENERATION_MODEL,
        sleep_fn=sleep_fn,
    )

    return compiled_graph.invoke(
        {
            "document_id": document_id,
            "user_id": user_id,
            "title": title,
            "pages": sorted_pages,
        }
    )
