import uuid
from unittest.mock import patch

from app.services.ai_pipeline import run_ai_ingestion_pipeline
from app.services.rag_service import run_rag_chat
from tests.conftest import (
    ContentAwareFakeGenAIClient,
    FakeEmbeddingsClient,
    FakeRagGenAIClient,
    basis_vec,
    make_jwt,
    make_native_two_page_pdf,
)


def test_rejects_missing_malformed_wrong_audience_and_expired_jwts(api_client) -> None:
    doc_id = str(uuid.uuid4())
    uid = str(uuid.uuid4())

    expired_token = make_jwt(uid, exp_offset_seconds=-120)
    wrong_aud_token = make_jwt(uid, audience="anon")
    wrong_secret_token = make_jwt(uid, secret="completely-wrong-signing-secret-value")

    auth_variants = [
        {},
        {"Authorization": "Bearer not.a.valid.jwt"},
        {"Authorization": "Basic dXNlcjpwYXNz"},
        {"Authorization": f"Bearer {expired_token}"},
        {"Authorization": f"Bearer {wrong_aud_token}"},
        {"Authorization": f"Bearer {wrong_secret_token}"},
    ]

    get_routes = [
        "/api/me",
        "/api/documents",
        f"/api/documents/{doc_id}",
        f"/api/documents/{doc_id}/original",
        f"/api/documents/{doc_id}/topics",
        f"/api/documents/{doc_id}/summary",
        f"/api/documents/{doc_id}/chat",
    ]

    for headers in auth_variants:
        for route in get_routes:
            res = api_client.get(route, headers=headers)
            assert res.status_code == 401, f"Expected 401 for {route} with {headers}, got {res.status_code}"

        assert api_client.post(f"/api/documents/{doc_id}/retry", headers=headers).status_code == 401
        assert api_client.delete(f"/api/documents/{doc_id}", headers=headers).status_code == 401
        assert (
            api_client.post(
                f"/api/documents/{doc_id}/chat",
                headers=headers,
                json={"question": "What does this document say?"},
            ).status_code
            == 401
        )
        assert (
            api_client.post(
                "/api/documents/upload",
                headers=headers,
                files={"file": ("doc.pdf", make_native_two_page_pdf(), "application/pdf")},
            ).status_code
            == 401
        )


def test_cross_user_isolation_and_rpc_user_filtering(api_client, fake_supabase) -> None:
    user_a = str(uuid.uuid4())
    user_b = str(uuid.uuid4())
    headers_a = {"Authorization": f"Bearer {make_jwt(user_a)}"}
    headers_b = {"Authorization": f"Bearer {make_jwt(user_b)}"}

    def _stub_ai(**kwargs):
        return run_ai_ingestion_pipeline(
            **kwargs,
            genai_client=ContentAwareFakeGenAIClient(),
            embeddings_client=FakeEmbeddingsClient(),
            sleep_fn=lambda _d: None,
        )

    with patch("app.services.document_processor.run_ai_ingestion_pipeline", side_effect=_stub_ai):
        upload_res = api_client.post(
            "/api/documents/upload",
            headers=headers_a,
            files={"file": ("UserA_Contract.pdf", make_native_two_page_pdf(), "application/pdf")},
        )
    assert upload_res.status_code == 202
    doc_a = upload_res.json()["id"]

    # Seed an extra User B chunk with identical vector to verify RPC isolates strictly by user_id & document_id
    fake_supabase.tables["document_chunks"].append(
        {
            "id": str(uuid.uuid4()),
            "document_id": str(uuid.uuid4()),
            "user_id": user_b,
            "topic_id": None,
            "page_number": 1,
            "chunk_index": 0,
            "content": "CONFIDENTIAL USER B RECORD",
            "metadata": {"topic_name": "Secret"},
            "embedding": basis_vec(0),
        }
    )

    # User B cannot see or access User A's document on any endpoint
    list_b = api_client.get("/api/documents", headers=headers_b)
    assert list_b.status_code == 200
    assert list_b.json() == []

    for endpoint in (
        f"/api/documents/{doc_a}",
        f"/api/documents/{doc_a}/original",
        f"/api/documents/{doc_a}/topics",
        f"/api/documents/{doc_a}/summary",
        f"/api/documents/{doc_a}/chat",
    ):
        assert api_client.get(endpoint, headers=headers_b).status_code == 404

    assert api_client.post(f"/api/documents/{doc_a}/retry", headers=headers_b).status_code == 404
    assert api_client.delete(f"/api/documents/{doc_a}", headers=headers_b).status_code == 404
    assert (
        api_client.post(
            f"/api/documents/{doc_a}/chat",
            headers=headers_b,
            json={"question": "Show me User A contents"},
        ).status_code
        == 404
    )

    # User A RAG query passes verified JWT user_id & document_id to match_document_chunks RPC
    def _stub_rag(**kwargs):
        return run_rag_chat(
            **kwargs,
            genai_client=FakeRagGenAIClient(),
            embeddings_client=FakeEmbeddingsClient(query_index=0),
            sleep_fn=lambda _d: None,
        )

    with patch("app.api.routes.chat.run_rag_chat", side_effect=_stub_rag):
        chat_res = api_client.post(
            f"/api/documents/{doc_a}/chat",
            headers=headers_a,
            json={"question": "What is in the overview?"},
        )
    assert chat_res.status_code == 200
    assert "CONFIDENTIAL USER B RECORD" not in chat_res.json()["answer"]

    rpc_name, rpc_params = fake_supabase.rpc_calls[-1]
    assert rpc_name == "match_document_chunks"
    assert rpc_params["match_user_id"] == user_a
    assert rpc_params["match_document_id"] == doc_a
    assert rpc_params["match_count"] == 6


def test_upload_rejects_invalid_mime_and_non_pdf_payload(api_client) -> None:
    headers = {"Authorization": f"Bearer {make_jwt(str(uuid.uuid4()))}"}

    bad_mime = api_client.post(
        "/api/documents/upload",
        headers=headers,
        files={"file": ("notes.txt", b"%PDF-1.4 fake", "text/plain")},
    )
    assert bad_mime.status_code == 400

    bad_magic = api_client.post(
        "/api/documents/upload",
        headers=headers,
        files={"file": ("broken.pdf", b"PLAIN TEXT NOT PDF", "application/pdf")},
    )
    assert bad_magic.status_code == 400
