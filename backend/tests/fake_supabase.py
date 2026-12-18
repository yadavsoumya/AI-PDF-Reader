from datetime import datetime, timezone
import math
import uuid


class FakeResponse:
    def __init__(self, data: list[dict] | None = None):
        self.data = data or []


class FakeQuery:
    def __init__(self, store: dict[str, list[dict]], table_name: str):
        self._store = store
        self._table_name = table_name
        self._op = "select"
        self._payload = None
        self._filters: list[tuple[str, str, object]] = []
        self._order_col: str | None = None
        self._order_desc = False
        self._limit: int | None = None

    def select(self, *_cols: str) -> "FakeQuery":
        self._op = "select"
        return self

    def insert(self, payload: dict | list[dict]) -> "FakeQuery":
        self._op = "insert"
        self._payload = payload
        return self

    def update(self, payload: dict) -> "FakeQuery":
        self._op = "update"
        self._payload = payload
        return self

    def delete(self) -> "FakeQuery":
        self._op = "delete"
        return self

    def eq(self, col: str, val: object) -> "FakeQuery":
        self._filters.append(("eq", col, val))
        return self

    def in_(self, col: str, vals: list[object]) -> "FakeQuery":
        self._filters.append(("in", col, set(vals)))
        return self

    def lt(self, col: str, val: str) -> "FakeQuery":
        self._filters.append(("lt", col, val))
        return self

    def order(self, col: str, desc: bool = False) -> "FakeQuery":
        self._order_col = col
        self._order_desc = desc
        return self

    def limit(self, count: int) -> "FakeQuery":
        self._limit = count
        return self

    def _matches(self, row: dict) -> bool:
        for op, col, val in self._filters:
            row_val = row.get(col)
            if op == "eq" and row_val != val:
                return False
            if op == "in" and row_val not in val:
                return False
            if op == "lt" and str(row_val) >= str(val):
                return False
        return True

    def execute(self) -> FakeResponse:
        rows = self._store[self._table_name]
        now_iso = datetime.now(timezone.utc).isoformat()

        if self._op == "insert":
            items = self._payload if isinstance(self._payload, list) else [self._payload]
            inserted = []
            for item in items:
                record = dict(item)
                record.setdefault("id", str(uuid.uuid4()))
                if self._table_name in ("documents", "document_summaries", "chat_messages"):
                    record.setdefault("created_at", now_iso)
                if self._table_name == "documents":
                    record.setdefault("updated_at", now_iso)
                rows.append(record)
                inserted.append(dict(record))
            return FakeResponse(inserted)

        if self._op == "update":
            updated = []
            for row in rows:
                if self._matches(row):
                    row.update(dict(self._payload))
                    if self._table_name == "documents" and "updated_at" not in self._payload:
                        row["updated_at"] = now_iso
                    updated.append(dict(row))
            return FakeResponse(updated)

        if self._op == "delete":
            kept = []
            deleted = []
            for row in rows:
                if self._matches(row):
                    deleted.append(dict(row))
                else:
                    kept.append(row)
            self._store[self._table_name] = kept
            if self._table_name == "documents" and deleted:
                deleted_ids = {r["id"] for r in deleted}
                for child in (
                    "document_pages",
                    "topic_folders",
                    "document_chunks",
                    "document_summaries",
                    "chat_messages",
                ):
                    self._store[child] = [
                        r for r in self._store[child] if r.get("document_id") not in deleted_ids
                    ]
            return FakeResponse(deleted)

        matched = [dict(r) for r in rows if self._matches(r)]
        if self._order_col:
            matched.sort(key=lambda r: r.get(self._order_col), reverse=self._order_desc)
        if self._limit is not None:
            matched = matched[: self._limit]
        return FakeResponse(matched)


class FakeBucket:
    def __init__(self, blobs: dict[str, bytes]):
        self._blobs = blobs

    def upload(self, path: str, file: bytes, file_options: dict | None = None) -> dict:
        self._blobs[path] = bytes(file)
        return {"path": path}

    def download(self, path: str) -> bytes:
        if path not in self._blobs:
            raise FileNotFoundError(path)
        return self._blobs[path]

    def create_signed_url(self, path: str, expires_in: int) -> dict:
        return {
            "signedURL": f"https://example.supabase.co/storage/v1/object/sign/pdf-documents/{path}?expiresIn={expires_in}",
            "signedUrl": f"https://example.supabase.co/storage/v1/object/sign/pdf-documents/{path}?expiresIn={expires_in}",
        }

    def remove(self, paths: list[str]) -> list[dict]:
        for p in paths:
            self._blobs.pop(p, None)
        return [{"name": p} for p in paths]


class FakeStorage:
    def __init__(self):
        self._buckets: dict[str, dict[str, bytes]] = {"pdf-documents": {}}

    def from_(self, bucket_name: str) -> FakeBucket:
        return FakeBucket(self._buckets.setdefault(bucket_name, {}))


class FakeRpcQuery:
    def __init__(self, store: dict[str, list[dict]], fn_name: str, params: dict):
        self._store = store
        self._fn_name = fn_name
        self._params = params

    def execute(self) -> FakeResponse:
        if self._fn_name != "match_document_chunks":
            raise NotImplementedError(self._fn_name)

        query_vec = self._params["query_embedding"]
        doc_id = self._params["match_document_id"]
        user_id = self._params["match_user_id"]
        limit = int(self._params.get("match_count", 6))

        def _cosine(a: list[float], b: list[float]) -> float:
            dot = sum(x * y for x, y in zip(a, b, strict=True))
            na = math.sqrt(sum(x * x for x in a)) or 1.0
            nb = math.sqrt(sum(y * y for y in b)) or 1.0
            return dot / (na * nb)

        scored = []
        for row in self._store["document_chunks"]:
            if str(row.get("document_id")) != str(doc_id):
                continue
            if str(row.get("user_id")) != str(user_id):
                continue
            sim = _cosine(query_vec, row["embedding"])
            scored.append(
                {
                    "id": row["id"],
                    "document_id": row["document_id"],
                    "topic_id": row.get("topic_id"),
                    "page_number": row["page_number"],
                    "chunk_index": row["chunk_index"],
                    "content": row["content"],
                    "metadata": row.get("metadata", {}),
                    "similarity": sim,
                }
            )
        scored.sort(key=lambda r: r["similarity"], reverse=True)
        return FakeResponse(scored[:limit])


class FakeSupabaseClient:
    def __init__(self):
        self.tables: dict[str, list[dict]] = {
            "documents": [],
            "document_pages": [],
            "topic_folders": [],
            "document_chunks": [],
            "document_summaries": [],
            "chat_messages": [],
        }
        self.storage = FakeStorage()
        self.rpc_calls: list[tuple[str, dict]] = []

    def table(self, name: str) -> FakeQuery:
        return FakeQuery(self.tables, name)

    def rpc(self, fn_name: str, params: dict | None = None) -> FakeRpcQuery:
        resolved = dict(params or {})
        self.rpc_calls.append((fn_name, resolved))
        return FakeRpcQuery(self.tables, fn_name, resolved)
