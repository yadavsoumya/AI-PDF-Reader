import logging
import time
from typing import Any, Callable, TypedDict
from google import genai
from google.genai import types as genai_types
from langchain_google_genai import GoogleGenerativeAIEmbeddings
from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field
from supabase import Client

from app.core.config import get_settings
from app.services.ai_pipeline import (
    AIProcessingError,
    EMBEDDING_DIMENSION,
    call_with_retry,
    parse_structured_response,
)

logger = logging.getLogger(__name__)

TOP_K_CHUNKS = 6
MAX_CHAT_HISTORY_MESSAGES = 6


class RagServiceError(Exception):
    """Raised when RAG query embedding, retrieval, or answer generation fails."""


class RagCitationSchema(BaseModel):
    """Structured citation returned by Gemini grounded in retrieved chunks."""

    page_number: int = Field(ge=1)
    snippet: str = Field(min_length=1)
    topic_name: str | None = None


class GroundedRagResponseSchema(BaseModel):
    """Structured Gemini RAG response schema with answer and page citations."""

    answer: str = Field(min_length=1)
    answered_from_document: bool = Field(
        default=True,
        description="True when the retrieved passages contain the answer; false if the document lacks the information.",
    )
    citations: list[RagCitationSchema] = Field(default_factory=list)


class RagState(TypedDict, total=False):
    """LangGraph state for grounded document Q&A."""

    document_id: str
    user_id: str
    document_title: str
    question: str
    history: list[dict[str, Any]]
    query_embedding: list[float]
    retrieved_chunks: list[dict[str, Any]]
    answer: str
    citations: list[dict[str, Any]]


def _format_history(history: list[dict[str, Any]]) -> str:
    if not history:
        return "No prior conversation messages."
    recent = history[-MAX_CHAT_HISTORY_MESSAGES:]
    lines = []
    for msg in recent:
        role_label = "User" if msg.get("role") == "user" else "Assistant"
        lines.append(f"{role_label}: {str(msg.get('content') or '').strip()}")
    return "\n".join(lines)


def _format_retrieved_context(chunks: list[dict[str, Any]]) -> str:
    blocks: list[str] = []
    for idx, chunk in enumerate(chunks, start=1):
        page_num = int(chunk["page_number"])
        metadata = chunk.get("metadata") or {}
        topic_name = str(metadata.get("topic_name") or "General Section")
        similarity = chunk.get("similarity")
        sim_note = f" | Similarity: {similarity:.3f}" if isinstance(similarity, (int, float)) else ""
        content = str(chunk.get("content") or "").strip()
        blocks.append(
            f"[Chunk {idx} | Page {page_num} | Topic: {topic_name}{sim_note}]\n{content}"
        )
    return "\n\n".join(blocks)


def _sanitize_citations(
    raw_citations: list[RagCitationSchema],
    retrieved_chunks: list[dict[str, Any]],
    answered_from_document: bool = True,
) -> list[dict[str, Any]]:
    """Keep citations grounded in the retrieved chunk pages and backfill topic metadata."""
    if not answered_from_document or not raw_citations:
        return []

    chunks_by_page: dict[int, dict[str, Any]] = {}
    for chunk in retrieved_chunks:
        page_num = int(chunk["page_number"])
        chunks_by_page.setdefault(page_num, chunk)

    valid_pages = set(chunks_by_page.keys())
    sanitized: list[dict[str, Any]] = []
    seen_pairs: set[tuple[int, str]] = set()

    for item in raw_citations:
        page_num = int(item.page_number)
        if page_num not in valid_pages:
            continue
        snippet = item.snippet.strip()
        if not snippet:
            continue
        key = (page_num, snippet[:80])
        if key in seen_pairs:
            continue
        seen_pairs.add(key)

        matched_chunk = chunks_by_page[page_num]
        fallback_topic = (matched_chunk.get("metadata") or {}).get("topic_name")
        sanitized.append(
            {
                "page_number": page_num,
                "snippet": snippet[:280],
                "topic_name": (item.topic_name or "").strip() or fallback_topic,
            }
        )

    return sanitized


def build_rag_graph(
    *,
    supabase: Client,
    genai_client: Any,
    embeddings_client: Any,
    generation_model: str,
    sleep_fn: Callable[[float], None] = time.sleep,
):
    """Build and compile the stateful LangGraph RAG question-answering workflow."""

    def embed_query(state: RagState) -> RagState:
        question = state["question"]

        def _embed() -> list[float]:
            return embeddings_client.embed_query(
                question,
                output_dimensionality=EMBEDDING_DIMENSION,
            )

        try:
            vec = call_with_retry("Query embedding", _embed, sleep_fn=sleep_fn)
        except AIProcessingError as exc:
            raise RagServiceError(str(exc)) from exc

        vec_list = [float(x) for x in vec]
        if len(vec_list) != EMBEDDING_DIMENSION:
            raise RagServiceError(
                f"Invalid query embedding dimensionality: expected {EMBEDDING_DIMENSION}, got {len(vec_list)}."
            )
        return {"query_embedding": vec_list}

    def retrieve_chunks(state: RagState) -> RagState:
        res = supabase.rpc(
            "match_document_chunks",
            {
                "query_embedding": state["query_embedding"],
                "match_document_id": state["document_id"],
                "match_user_id": state["user_id"],
                "match_count": TOP_K_CHUNKS,
            },
        ).execute()

        raw_rows = list(res.data or [])
        filtered = [
            row
            for row in raw_rows
            if str(row.get("document_id", state["document_id"])) == state["document_id"]
        ]
        return {"retrieved_chunks": filtered[:TOP_K_CHUNKS]}

    def generate_answer(state: RagState) -> RagState:
        retrieved_chunks = state.get("retrieved_chunks") or []
        if not retrieved_chunks:
            return {
                "answer": (
                    "I could not find relevant passages in this PDF to answer your question. "
                    "Please rephrase or ask about content covered in the uploaded document."
                ),
                "citations": [],
            }

        context_block = _format_retrieved_context(retrieved_chunks)
        history_block = _format_history(state.get("history") or [])

        prompt = (
            "You are a precision document assistant answering a user's question strictly from "
            "the retrieved passages of an uploaded PDF.\n\n"
            "STRICT RULES:\n"
            "1. Answer ONLY using facts explicitly stated in the Retrieved Context below.\n"
            "2. If the Retrieved Context does not contain enough information to answer the question, "
            "clearly state that the document does not provide that answer—do NOT guess or extrapolate—and set "
            "answered_from_document=false with citations=[].\n"
            "3. When answered_from_document=true, cite exact 1-indexed page_number values from the retrieved "
            "[Page X] passages, along with a concise verbatim snippet and the topic_name.\n\n"
            f"Document Title: {state['document_title']}\n\n"
            f"Recent Chat History:\n{history_block}\n\n"
            f"Retrieved Context:\n{context_block}\n\n"
            f"User Question: {state['question']}"
        )

        def _invoke_answer() -> GroundedRagResponseSchema:
            response = genai_client.models.generate_content(
                model=generation_model,
                contents=prompt,
                config=genai_types.GenerateContentConfig(
                    temperature=0.1,
                    response_mime_type="application/json",
                    response_schema=GroundedRagResponseSchema,
                ),
            )
            return parse_structured_response(response, GroundedRagResponseSchema)

        try:
            parsed = call_with_retry(
                "RAG answer generation",
                _invoke_answer,
                sleep_fn=sleep_fn,
            )
        except AIProcessingError as exc:
            raise RagServiceError(str(exc)) from exc

        citations = _sanitize_citations(
            parsed.citations,
            retrieved_chunks,
            answered_from_document=parsed.answered_from_document,
        )
        return {
            "answer": parsed.answer.strip(),
            "citations": citations,
        }

    graph = StateGraph(RagState)
    graph.add_node("embed_query", embed_query)
    graph.add_node("retrieve_chunks", retrieve_chunks)
    graph.add_node("generate_answer", generate_answer)

    graph.add_edge(START, "embed_query")
    graph.add_edge("embed_query", "retrieve_chunks")
    graph.add_edge("retrieve_chunks", "generate_answer")
    graph.add_edge("generate_answer", END)

    return graph.compile()


def run_rag_chat(
    *,
    document_id: str,
    user_id: str,
    document_title: str,
    question: str,
    supabase_client: Client,
    genai_client: Any | None = None,
    embeddings_client: Any | None = None,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> dict[str, Any]:
    """Execute grounded RAG over a ready document and persist user + assistant chat_messages."""
    cleaned_question = question.strip()
    if not cleaned_question:
        raise RagServiceError("Question must not be empty.")

    settings = get_settings()
    if (genai_client is None or embeddings_client is None) and not settings.GEMINI_API_KEY:
        raise RagServiceError(
            "GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in backend environment variables."
        )

    resolved_genai = genai_client or genai.Client(api_key=settings.GEMINI_API_KEY)
    resolved_embeddings = embeddings_client or GoogleGenerativeAIEmbeddings(
        model=settings.GEMINI_EMBEDDING_MODEL,
        google_api_key=settings.GEMINI_API_KEY,
        task_type="RETRIEVAL_QUERY",
        output_dimensionality=EMBEDDING_DIMENSION,
    )

    history_res = (
        supabase_client.table("chat_messages")
        .select("role, content")
        .eq("document_id", document_id)
        .eq("user_id", user_id)
        .order("created_at", desc=False)
        .execute()
    )

    compiled_graph = build_rag_graph(
        supabase=supabase_client,
        genai_client=resolved_genai,
        embeddings_client=resolved_embeddings,
        generation_model=settings.GEMINI_GENERATION_MODEL,
        sleep_fn=sleep_fn,
    )

    result = compiled_graph.invoke(
        {
            "document_id": document_id,
            "user_id": user_id,
            "document_title": document_title,
            "question": cleaned_question,
            "history": list(history_res.data or []),
        }
    )

    answer_text = str(result.get("answer") or "").strip()
    citations = list(result.get("citations") or [])

    user_insert = (
        supabase_client.table("chat_messages")
        .insert(
            {
                "document_id": document_id,
                "user_id": user_id,
                "role": "user",
                "content": cleaned_question,
                "citations": [],
            }
        )
        .execute()
    )
    assistant_insert = (
        supabase_client.table("chat_messages")
        .insert(
            {
                "document_id": document_id,
                "user_id": user_id,
                "role": "assistant",
                "content": answer_text,
                "citations": citations,
            }
        )
        .execute()
    )

    user_msg_id = (user_insert.data or [{}])[0].get("id")
    assistant_msg_id = (assistant_insert.data or [{}])[0].get("id")

    return {
        "answer": answer_text,
        "citations": citations,
        "user_message_id": user_msg_id,
        "assistant_message_id": assistant_msg_id,
    }
