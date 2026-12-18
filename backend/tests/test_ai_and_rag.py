import asyncio
import copy
from datetime import datetime, timedelta, timezone
from unittest.mock import patch
import uuid
from google.genai import errors as genai_errors
from langchain_google_genai._common import GoogleGenerativeAIError
import pytest

from app.services.ai_pipeline import AIProcessingError, run_ai_ingestion_pipeline
from app.services.document_processor import (
    process_document_background,
    recover_interrupted_jobs,
)
from app.services.rag_service import RagServiceError, run_rag_chat
from tests.conftest import (
    ContentAwareFakeGenAIClient,
    FakeEmbeddingsClient,
    FakeRagGenAIClient,
    basis_vec,
    make_jwt,
    make_native_two_page_pdf,
)


def _seed_doc_with_pages(fake_supabase, title: str, pages: list[dict]) -> tuple[str, str]:
    doc_id = str(uuid.uuid4())
    user_id = str(uuid.uuid4())
    fake_supabase.tables["documents"].append(
        {
            "id": doc_id,
            "user_id": user_id,
            "title": title,
            "storage_path": f"{user_id}/{doc_id}/doc.pdf",
            "page_count": len(pages),
            "status": "extracting",
            "processing_stage": "Extracted",
            "retry_count": 0,
        }
    )
    for page in pages:
        fake_supabase.tables["document_pages"].append(
            {
                "id": str(uuid.uuid4()),
                "document_id": doc_id,
                "user_id": user_id,
                **page,
            }
        )
    return doc_id, user_id


def test_dynamic_topics_768d_embeddings_and_immutable_pages(fake_supabase) -> None:
    lease_pages = [
        {
            "page_number": 1,
            "extraction_method": "pymupdf",
            "raw_text": (
                "Commercial Lease Premises & Term\n\n"
                "Tenant agrees to lease Suite 400 in Zurich for 36 months."
            ),
        },
        {
            "page_number": 2,
            "extraction_method": "pymupdf",
            "raw_text": (
                "Base Rent & Maintenance Covenants\n\n"
                "Monthly rent is CHF 4,500. Original Conclusion: Both parties execute unconditionally."
            ),
        },
    ]
    clinical_pages = [
        {
            "page_number": 1,
            "extraction_method": "pymupdf",
            "raw_text": (
                "Phase II Oncology Cohort Design\n\n"
                "Patients (n=140) were randomized across three biomarker-stratified arms."
            ),
        },
        {
            "page_number": 2,
            "extraction_method": "ocrmypdf_tesseract",
            "raw_text": (
                "Cytokine Assay Efficacy & Adverse Events\n\n"
                "Progression-free survival improved by 4.2 months. Original Conclusion: Endpoint met."
            ),
        },
    ]

    doc_a, user_a = _seed_doc_with_pages(fake_supabase, "Zurich Lease", lease_pages)
    doc_b, user_b = _seed_doc_with_pages(fake_supabase, "Oncology Trial", clinical_pages)
    immutable_snapshot = copy.deepcopy(fake_supabase.tables["document_pages"])

    embed_a = FakeEmbeddingsClient()
    embed_b = FakeEmbeddingsClient()

    run_ai_ingestion_pipeline(
        document_id=doc_a,
        user_id=user_a,
        title="Zurich Lease",
        pages=lease_pages,
        supabase_client=fake_supabase,
        genai_client=ContentAwareFakeGenAIClient(),
        embeddings_client=embed_a,
    )
    run_ai_ingestion_pipeline(
        document_id=doc_b,
        user_id=user_b,
        title="Oncology Trial",
        pages=clinical_pages,
        supabase_client=fake_supabase,
        genai_client=ContentAwareFakeGenAIClient(),
        embeddings_client=embed_b,
    )

    # document_pages must stay 100% unaltered
    assert fake_supabase.tables["document_pages"] == immutable_snapshot

    topics_a = [t["name"] for t in fake_supabase.tables["topic_folders"] if t["document_id"] == doc_a]
    topics_b = [t["name"] for t in fake_supabase.tables["topic_folders"] if t["document_id"] == doc_b]
    assert topics_a == ["Commercial Lease Premises & Term", "Base Rent & Maintenance Covenants"]
    assert topics_b == ["Phase II Oncology Cohort Design", "Cytokine Assay Efficacy & Adverse Events"]
    assert topics_a != topics_b
    for generic in ("Profile", "Education", "Aim"):
        assert generic not in topics_a
        assert generic not in topics_b

    # Verify explicit 768-d embedding configuration and stored vector lengths
    assert embed_a.calls[0]["output_dimensionality"] == 768
    assert embed_b.calls[0]["output_dimensionality"] == 768
    chunks = [c for c in fake_supabase.tables["document_chunks"] if c["document_id"] == doc_a]
    assert len(chunks) >= 2
    assert all(len(c["embedding"]) == 768 for c in chunks)

    # Verify separate document_summaries created
    summary_b = next(s for s in fake_supabase.tables["document_summaries"] if s["document_id"] == doc_b)
    assert "2 dynamic sections" in summary_b["overview"]
    assert len(summary_b["topic_summaries"]) == 2


def test_rejects_wrong_embedding_dimension_and_retries_transient_errors(fake_supabase) -> None:
    pages = [
        {
            "page_number": 1,
            "extraction_method": "pymupdf",
            "raw_text": "Distributed Consensus Systems\n\nRaft guarantees leader safety.",
        }
    ]
    doc_id, user_id = _seed_doc_with_pages(fake_supabase, "Consensus", pages)

    with pytest.raises(AIProcessingError, match="768"):
        run_ai_ingestion_pipeline(
            document_id=doc_id,
            user_id=user_id,
            title="Consensus",
            pages=pages,
            supabase_client=fake_supabase,
            genai_client=ContentAwareFakeGenAIClient(),
            embeddings_client=FakeEmbeddingsClient(dim=1536),
        )

    rate_limit = genai_errors.APIError(429, {"error": {"status": "RESOURCE_EXHAUSTED"}})
    unavailable = genai_errors.APIError(503, {"error": {"status": "UNAVAILABLE"}})
    wrapped_429 = GoogleGenerativeAIError("Rate limited")
    wrapped_429.__cause__ = genai_errors.APIError(429, {"error": {"status": "RESOURCE_EXHAUSTED"}})

    sleeps: list[float] = []
    result = run_ai_ingestion_pipeline(
        document_id=doc_id,
        user_id=user_id,
        title="Consensus",
        pages=pages,
        supabase_client=fake_supabase,
        genai_client=ContentAwareFakeGenAIClient(fail_plan=[rate_limit, unavailable]),
        embeddings_client=FakeEmbeddingsClient(fail_plan=[wrapped_429]),
        sleep_fn=sleeps.append,
    )
    assert len(sleeps) == 3
    assert sleeps[1] > sleeps[0]
    assert result["chunk_count"] == 1


def test_rag_grounded_citations_and_out_of_context_clarification(fake_supabase) -> None:
    doc_id = str(uuid.uuid4())
    user_id = str(uuid.uuid4())
    fake_supabase.tables["documents"].append(
        {
            "id": doc_id,
            "user_id": user_id,
            "title": "Lease Terms",
            "storage_path": f"{user_id}/{doc_id}/lease.pdf",
            "page_count": 2,
            "status": "ready",
            "retry_count": 0,
        }
    )
    fake_supabase.tables["document_chunks"].append(
        {
            "id": str(uuid.uuid4()),
            "document_id": doc_id,
            "user_id": user_id,
            "topic_id": None,
            "page_number": 2,
            "chunk_index": 0,
            "content": "Security deposit equals three months base rent.",
            "metadata": {"topic_name": "Security Deposit"},
            "embedding": basis_vec(0),
        }
    )

    grounded = run_rag_chat(
        document_id=doc_id,
        user_id=user_id,
        document_title="Lease Terms",
        question="What is the security deposit?",
        supabase_client=fake_supabase,
        genai_client=FakeRagGenAIClient(include_hallucinated_page=True),
        embeddings_client=FakeEmbeddingsClient(query_index=0),
        sleep_fn=lambda _d: None,
    )
    assert "three months base rent" in grounded["answer"]
    assert [c["page_number"] for c in grounded["citations"]] == [2]

    # Out-of-scope question when document chunks don't answer it
    out_of_scope = run_rag_chat(
        document_id=doc_id,
        user_id=user_id,
        document_title="Lease Terms",
        question="Who won the 1998 World Cup?",
        supabase_client=fake_supabase,
        genai_client=FakeRagGenAIClient(out_of_scope=True),
        embeddings_client=FakeEmbeddingsClient(query_index=0),
        sleep_fn=lambda _d: None,
    )
    assert "does not contain" in out_of_scope["answer"].lower()
    assert out_of_scope["citations"] == []

    # Out-of-scope document with zero chunks
    no_chunks_res = run_rag_chat(
        document_id=str(uuid.uuid4()),
        user_id=user_id,
        document_title="Empty",
        question="Anything?",
        supabase_client=fake_supabase,
        genai_client=FakeRagGenAIClient(),
        embeddings_client=FakeEmbeddingsClient(query_index=0),
        sleep_fn=lambda _d: None,
    )
    assert "could not find relevant passages" in no_chunks_res["answer"].lower()
    assert no_chunks_res["citations"] == []

    with pytest.raises(RagServiceError, match="768"):
        run_rag_chat(
            document_id=doc_id,
            user_id=user_id,
            document_title="Lease Terms",
            question="Deposit?",
            supabase_client=fake_supabase,
            genai_client=FakeRagGenAIClient(),
            embeddings_client=FakeEmbeddingsClient(dim=1536),
            sleep_fn=lambda _d: None,
        )


def test_failure_status_recording_retry_cleanup_and_startup_recovery(api_client, fake_supabase) -> None:
    user_id = str(uuid.uuid4())
    headers = {"Authorization": f"Bearer {make_jwt(user_id)}"}
    doc_id = str(uuid.uuid4())
    storage_path = f"{user_id}/{doc_id}/contract.pdf"

    fake_supabase.storage.from_("pdf-documents").upload(storage_path, make_native_two_page_pdf())
    fake_supabase.tables["documents"].append(
        {
            "id": doc_id,
            "user_id": user_id,
            "title": "Contract",
            "storage_path": storage_path,
            "page_count": 0,
            "status": "queued",
            "retry_count": 0,
        }
    )

    always_429 = genai_errors.APIError(429, {"error": {"status": "RESOURCE_EXHAUSTED"}})
    failing_genai = ContentAwareFakeGenAIClient(fail_plan=[always_429] * 4)

    def _failing_ai(**kwargs):
        return run_ai_ingestion_pipeline(
            **kwargs,
            genai_client=failing_genai,
            embeddings_client=FakeEmbeddingsClient(),
            sleep_fn=lambda _d: None,
        )

    with patch("app.services.document_processor.run_ai_ingestion_pipeline", side_effect=_failing_ai):
        process_document_background(doc_id, user_id, supabase_client=fake_supabase)

    failed_row = fake_supabase.tables["documents"][0]
    assert failed_row["status"] == "failed"
    assert failed_row["processing_stage"] == "AI indexing failed"
    assert "Topic detection failed" in failed_row["error_message"]
    assert len(fake_supabase.tables["document_pages"]) == 2

    # Retry succeeds and clears old partial state cleanly
    def _working_ai(**kwargs):
        return run_ai_ingestion_pipeline(
            **kwargs,
            genai_client=ContentAwareFakeGenAIClient(),
            embeddings_client=FakeEmbeddingsClient(),
            sleep_fn=lambda _d: None,
        )

    with patch("app.services.document_processor.run_ai_ingestion_pipeline", side_effect=_working_ai):
        retry_res = api_client.post(f"/api/documents/{doc_id}/retry", headers=headers)

    assert retry_res.status_code == 202
    assert retry_res.json()["retry_count"] == 1
    assert fake_supabase.tables["documents"][0]["status"] == "ready"
    assert len(fake_supabase.tables["topic_folders"]) == 2
    assert len(fake_supabase.tables["document_summaries"]) == 1

    # Startup recovery: retryable stale job vs exhausted stale job
    stale_ts = (datetime.now(timezone.utc) - timedelta(minutes=25)).isoformat()
    doc_stale_ok = str(uuid.uuid4())
    stale_path = f"{user_id}/{doc_stale_ok}/stale.pdf"
    fake_supabase.storage.from_("pdf-documents").upload(stale_path, make_native_two_page_pdf())
    fake_supabase.tables["documents"].append(
        {
            "id": doc_stale_ok,
            "user_id": user_id,
            "title": "Stale OK",
            "storage_path": stale_path,
            "page_count": 0,
            "status": "extracting",
            "retry_count": 1,
            "updated_at": stale_ts,
            "created_at": stale_ts,
        }
    )

    doc_stale_exhausted = str(uuid.uuid4())
    fake_supabase.tables["documents"].append(
        {
            "id": doc_stale_exhausted,
            "user_id": user_id,
            "title": "Stale Exhausted",
            "storage_path": f"{user_id}/{doc_stale_exhausted}/missing.pdf",
            "page_count": 0,
            "status": "indexing",
            "retry_count": 3,
            "updated_at": stale_ts,
            "created_at": stale_ts,
        }
    )

    async def _run_recovery() -> None:
        with patch("app.services.document_processor.run_ai_ingestion_pipeline", side_effect=_working_ai):
            await recover_interrupted_jobs(supabase_client=fake_supabase)
            for _ in range(30):
                row = next(r for r in fake_supabase.tables["documents"] if r["id"] == doc_stale_ok)
                if row["status"] == "ready":
                    break
                await asyncio.sleep(0.1)

    asyncio.run(_run_recovery())

    recovered_row = next(r for r in fake_supabase.tables["documents"] if r["id"] == doc_stale_ok)
    exhausted_row = next(r for r in fake_supabase.tables["documents"] if r["id"] == doc_stale_exhausted)
    assert recovered_row["status"] == "ready"
    assert recovered_row["retry_count"] == 2
    assert exhausted_row["status"] == "failed"
    assert exhausted_row["error_message"] == (
        "Processing interrupted due to server restart. Click Retry to reprocess."
    )


def test_full_document_endpoints_and_delete_cascade(api_client, fake_supabase) -> None:
    user_id = str(uuid.uuid4())
    headers = {"Authorization": f"Bearer {make_jwt(user_id)}"}

    def _working_ai(**kwargs):
        return run_ai_ingestion_pipeline(
            **kwargs,
            genai_client=ContentAwareFakeGenAIClient(),
            embeddings_client=FakeEmbeddingsClient(),
            sleep_fn=lambda _d: None,
        )

    with patch("app.services.document_processor.run_ai_ingestion_pipeline", side_effect=_working_ai):
        upload_res = api_client.post(
            "/api/documents/upload",
            headers=headers,
            files={"file": ("LifecycleDoc.pdf", make_native_two_page_pdf(), "application/pdf")},
        )
    assert upload_res.status_code == 202
    doc_id = upload_res.json()["id"]

    # Detail + signed URL
    detail_res = api_client.get(f"/api/documents/{doc_id}", headers=headers)
    assert detail_res.status_code == 200
    assert detail_res.json()["status"] == "ready"
    assert "expiresIn=3600" in detail_res.json()["signed_url"]

    # Original pages 1..2 preserved
    orig_res = api_client.get(f"/api/documents/{doc_id}/original", headers=headers)
    assert orig_res.status_code == 200
    pages = orig_res.json()["pages"]
    assert [p["page_number"] for p in pages] == [1, 2]
    assert "Original Conclusion" in pages[1]["raw_text"]

    # Dynamic topics + separate summary
    topics_res = api_client.get(f"/api/documents/{doc_id}/topics", headers=headers)
    assert topics_res.status_code == 200
    assert [t["sort_order"] for t in topics_res.json()] == [0, 1]

    summary_res = api_client.get(f"/api/documents/{doc_id}/summary", headers=headers)
    assert summary_res.status_code == 200
    assert len(summary_res.json()["topic_summaries"]) == 2

    # Chat readiness + history persistence
    def _working_rag(**kwargs):
        return run_rag_chat(
            **kwargs,
            genai_client=FakeRagGenAIClient(),
            embeddings_client=FakeEmbeddingsClient(query_index=0),
            sleep_fn=lambda _d: None,
        )

    with patch("app.api.routes.chat.run_rag_chat", side_effect=_working_rag):
        post_chat = api_client.post(
            f"/api/documents/{doc_id}/chat",
            headers=headers,
            json={"question": "What is in Section 1?"},
        )
    assert post_chat.status_code == 200
    assert len(post_chat.json()["citations"]) >= 1

    hist_res = api_client.get(f"/api/documents/{doc_id}/chat", headers=headers)
    assert hist_res.status_code == 200
    assert [m["role"] for m in hist_res.json()] == ["user", "assistant"]

    # Delete removes Storage blob and cascades all DB rows
    del_res = api_client.delete(f"/api/documents/{doc_id}", headers=headers)
    assert del_res.status_code == 200
    assert len(fake_supabase.storage.from_("pdf-documents")._blobs) == 0
    for table in (
        "documents",
        "document_pages",
        "topic_folders",
        "document_chunks",
        "document_summaries",
        "chat_messages",
    ):
        assert len(fake_supabase.tables[table]) == 0

