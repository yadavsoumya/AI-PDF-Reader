import os
from pathlib import Path
import re
import sys
import time
from types import SimpleNamespace
import uuid
import jwt
import pymupdf as fitz
import pytest
from fastapi.testclient import TestClient

BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

os.environ.setdefault("SUPABASE_JWT_SECRET", "test-jwt-secret-for-phase5-suite-32bytes")

from app.core.config import get_settings
from app.core.supabase_client import get_supabase_client
from app.main import app
from app.services.ai_pipeline import (
    DocumentSummaryResponseSchema,
    EMBEDDING_DIMENSION,
    TopicDetectionResponseSchema,
)
from app.services.rag_service import GroundedRagResponseSchema
from tests.fake_supabase import FakeSupabaseClient


def make_jwt(
    user_id: str,
    *,
    audience: str = "authenticated",
    exp_offset_seconds: int = 3600,
    secret: str | None = None,
) -> str:
    return jwt.encode(
        {
            "sub": user_id,
            "aud": audience,
            "exp": int(time.time()) + exp_offset_seconds,
        },
        secret or get_settings().SUPABASE_JWT_SECRET,
        algorithm="HS256",
    )


def build_pdf_bytes(page_specs: list[tuple[str, list[tuple[float, float, str]]]]) -> bytes:
    """
    Create an in-memory PDF via PyMuPDF.
    Each spec is ("native" | "scanned", [(x, y, text), ...]).
    For "scanned", text is rendered to a raster PNG image with zero selectable text layer.
    """
    doc = fitz.open()
    for kind, blocks in page_specs:
        page = doc.new_page(width=595, height=842)
        if kind == "native":
            for x, y, text in blocks:
                page.insert_text((x, y), text, fontsize=12)
        else:
            tmp = fitz.open()
            tmp_page = tmp.new_page(width=595, height=842)
            for x, y, text in blocks:
                tmp_page.insert_text((x, y), text, fontsize=14)
            pix = tmp_page.get_pixmap(dpi=150)
            png_bytes = pix.tobytes("png")
            tmp.close()
            page.insert_image(page.rect, stream=png_bytes)
    pdf_bytes = doc.tobytes()
    doc.close()
    return pdf_bytes


def make_native_two_page_pdf() -> bytes:
    return build_pdf_bytes(
        [
            (
                "native",
                [
                    (72, 90, "Section 1: Executive Overview of AI PDF Reader Architecture."),
                ],
            ),
            (
                "native",
                [
                    (72, 90, "Section 2: Original Conclusion and Final Verification Notes."),
                ],
            ),
        ]
    )


def basis_vec(index: int, dim: int = EMBEDDING_DIMENSION) -> list[float]:
    vec = [0.01] * dim
    vec[index % dim] = 1.0
    return vec


class ContentAwareFakeGenAIModels:
    def __init__(self, fail_plan: list[Exception] | None = None):
        self.calls: list[dict] = []
        self._fail_plan = list(fail_plan or [])

    def generate_content(self, *, model: str, contents: str, config: object):
        self.calls.append({"model": model, "contents": contents, "config": config})
        if self._fail_plan:
            exc = self._fail_plan.pop(0)
            if exc is not None:
                raise exc

        schema = getattr(config, "response_schema", None)
        page_matches = re.findall(r"\[Page (\d+)\]\n([^\n]+)", contents)

        if schema is TopicDetectionResponseSchema:
            topics = []
            for p_str, first_line in page_matches:
                p_num = int(p_str)
                clean_heading = first_line.strip().rstrip(".")
                topics.append(
                    {
                        "name": clean_heading[:60],
                        "description": f"Section derived from page {p_num}: {clean_heading}",
                        "page_numbers": [p_num],
                        "content_excerpt": first_line.strip(),
                    }
                )
            parsed = TopicDetectionResponseSchema.model_validate({"topics": topics})
            return SimpleNamespace(parsed=parsed, text=parsed.model_dump_json())

        if schema is DocumentSummaryResponseSchema:
            topic_summaries = []
            for p_str, first_line in page_matches:
                p_num = int(p_str)
                clean_heading = first_line.strip().rstrip(".")
                topic_summaries.append(
                    {
                        "topic_name": clean_heading[:60],
                        "summary": f"Covers {clean_heading} on page {p_num}.",
                        "page_numbers": [p_num],
                    }
                )
            overview = (
                f"Structured summary covering {len(topic_summaries)} dynamic sections across "
                f"{len(page_matches)} page(s)."
            )
            parsed = DocumentSummaryResponseSchema.model_validate(
                {"overview": overview, "topic_summaries": topic_summaries}
            )
            return SimpleNamespace(parsed=parsed, text=parsed.model_dump_json())

        raise AssertionError(f"Unexpected schema: {schema}")


class ContentAwareFakeGenAIClient:
    def __init__(self, fail_plan: list[Exception] | None = None):
        self.models = ContentAwareFakeGenAIModels(fail_plan=fail_plan)


class FakeEmbeddingsClient:
    def __init__(
        self,
        *,
        dim: int = EMBEDDING_DIMENSION,
        query_index: int = 0,
        fail_plan: list[Exception] | None = None,
    ):
        self.dim = dim
        self.query_index = query_index
        self.calls: list[dict] = []
        self._fail_plan = list(fail_plan or [])

    def embed_documents(
        self,
        texts: list[str],
        *,
        output_dimensionality: int | None = None,
    ) -> list[list[float]]:
        self.calls.append(
            {"method": "embed_documents", "count": len(texts), "output_dimensionality": output_dimensionality}
        )
        if self._fail_plan:
            exc = self._fail_plan.pop(0)
            if exc is not None:
                raise exc

        return [basis_vec(idx, self.dim) for idx in range(len(texts))]

    def embed_query(
        self,
        text: str,
        *,
        output_dimensionality: int | None = None,
    ) -> list[float]:
        self.calls.append(
            {"method": "embed_query", "text": text, "output_dimensionality": output_dimensionality}
        )
        if self._fail_plan:
            exc = self._fail_plan.pop(0)
            if exc is not None:
                raise exc

        return basis_vec(self.query_index, self.dim)


class FakeRagGenAIModels:
    def __init__(self, *, include_hallucinated_page: bool = False, out_of_scope: bool = False):
        self.calls: list[dict] = []
        self.include_hallucinated_page = include_hallucinated_page
        self.out_of_scope = out_of_scope

    def generate_content(self, *, model: str, contents: str, config: object):
        self.calls.append({"model": model, "contents": contents, "config": config})
        if self.out_of_scope:
            parsed = GroundedRagResponseSchema.model_validate(
                {
                    "answer": "The uploaded PDF does not contain information answering that question.",
                    "answered_from_document": False,
                    "citations": [],
                }
            )
            return SimpleNamespace(parsed=parsed, text=parsed.model_dump_json())

        chunk_matches = re.findall(
            r"\[Chunk \d+ \| Page (\d+) \| Topic: ([^\]|]+?)(?: \| Similarity: [^\]]+)?\]\n([^\n]+)",
            contents,
        )
        citations = []
        answer_parts = []
        for p_str, topic_name, snippet in chunk_matches[:2]:
            p_num = int(p_str)
            citations.append(
                {
                    "page_number": p_num,
                    "snippet": snippet.strip(),
                    "topic_name": topic_name.strip(),
                }
            )
            answer_parts.append(f"Page {p_num}: {snippet.strip()}")

        if self.include_hallucinated_page:
            citations.append(
                {
                    "page_number": 999,
                    "snippet": "Hallucinated non-existent page",
                    "topic_name": "Invalid",
                }
            )

        parsed = GroundedRagResponseSchema.model_validate(
            {
                "answer": " ".join(answer_parts) or "No supporting information found.",
                "citations": citations,
            }
        )
        return SimpleNamespace(parsed=parsed, text=parsed.model_dump_json())


class FakeRagGenAIClient:
    def __init__(self, *, include_hallucinated_page: bool = False, out_of_scope: bool = False):
        self.models = FakeRagGenAIModels(
            include_hallucinated_page=include_hallucinated_page,
            out_of_scope=out_of_scope,
        )


@pytest.fixture
def fake_supabase() -> FakeSupabaseClient:
    return FakeSupabaseClient()


@pytest.fixture
def api_client(fake_supabase: FakeSupabaseClient):
    get_settings.cache_clear()
    app.dependency_overrides[get_supabase_client] = lambda: fake_supabase
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()
