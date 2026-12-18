# AI PDF Reader

Full-stack PDF scanning, dynamic topic organization, and RAG-powered reading application.

- **Frontend (`frontend/`):** React, Vite, TypeScript, Tailwind CSS, React Router, Axios, PDF.js (`pdfjs-dist`), PostHog (`posthog-js`), Supabase Auth.
- **Backend (`backend/`):** Python 3.11, FastAPI, Uvicorn, PyMuPDF (`pymupdf`), OCRmyPDF + Tesseract OCR, Gemini API (`google-genai`), LangChain, LangGraph.
- **Database & Storage:** Supabase PostgreSQL + `pgvector` (`VECTOR(768)`), private Storage bucket (`pdf-documents`), Row-Level Security (RLS), JWT verification.

---

## Architecture Highlights

1. **Page-Level Hybrid Extraction (`backend/app/services/pdf_extractor.py`):**
   - Native PDF pages (`>= 30` selectable characters) are extracted directly with PyMuPDF (`get_text("blocks", sort=True)`).
   - Scanned/image-only pages are isolated into a sub-PDF and OCR'd via OCRmyPDF + Tesseract (`force_ocr=True, deskew=True, optimize=0`), then merged back in exact `1..N` page order.
   - Extracted pages stored in `document_pages` are immutable and never modified by AI.
2. **Stateful LangGraph Ingestion (`backend/app/services/ai_pipeline.py`):**
   - **Detect Topics:** Dynamically generates content-specific `topic_folders` from actual PDF headings/sections (never hardcoded).
   - **Chunk & Embed:** Splits pages with `RecursiveCharacterTextSplitter` and embeds via Gemini Embeddings (`output_dimensionality=768`) into `document_chunks`.
   - **Summarize:** Generates a separate topic-organized summary in `document_summaries`.
3. **Grounded RAG Chat (`backend/app/services/rag_service.py`):**
   - Embeds user questions in `768` dimensions, calls `match_document_chunks` filtered strictly by `document_id` and verified JWT `user_id`, generates grounded answers with clickable `[Page X]` citations, and persists history in `chat_messages`.

---

## 1. Supabase Setup

1. Create a Supabase project and open the **SQL Editor**.
2. Execute the idempotent schema migration file:
   ```text
   backend/supabase_schema.sql
   ```
   This enables `vector`, creates all 6 tables (`documents`, `document_pages`, `topic_folders`, `document_chunks`, `document_summaries`, `chat_messages`), creates the HNSW cosine index and `match_document_chunks` RPC, enables RLS (`auth.uid() = user_id`), and creates the private `pdf-documents` Storage bucket with folder-scoped RLS policies.
3. In **Authentication → Settings**, verify your **JWT Secret** (`SUPABASE_JWT_SECRET`) and Project URL/Keys.

---

## 2. Environment Variables

### Backend (`backend/.env`)
Copy `backend/.env.example` to `backend/.env`:

```env
GEMINI_API_KEY=your_gemini_api_key
GEMINI_GENERATION_MODEL=gemini-2.5-flash
GEMINI_EMBEDDING_MODEL=gemini-embedding-001
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key
SUPABASE_JWT_SECRET=your_supabase_jwt_secret
ALLOWED_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
```

### Frontend (`frontend/.env`)
Copy `frontend/.env.example` to `frontend/.env`:

```env
VITE_API_BASE_URL=http://localhost:8000
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
VITE_POSTHOG_KEY=
VITE_POSTHOG_HOST=https://us.i.posthog.com
```

> PostHog initialization is a safe no-op when `VITE_POSTHOG_KEY` is omitted.

---

## 3. Local Development

### Backend
System prerequisites for scanned-PDF OCR locally: `tesseract-ocr`, `ghostscript`, `qpdf`, and `poppler-utils` (automatically bundled in `backend/Dockerfile` for production).

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate  |  macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
uvicorn app.main:app --reload --port 8000
```

### Frontend
```bash
cd frontend
npm install
npm run dev
```

---

## 4. Running Tests & Builds

### Backend (`pytest`)
```bash
cd backend
pytest -v
```

### Frontend (Type-check & Production Build)
```bash
cd frontend
npx tsc -b --noEmit
npm run build
```

---

## 5. Deployment (GitHub → Netlify & Render)

### Backend on Render (Docker)
1. Push this monorepo to GitHub.
2. Create a new **Blueprint** or **Web Service** on Render pointing to the repo (`render.yaml` configures `rootDir: backend`, `dockerfilePath: ./Dockerfile`, and `healthCheckPath: /api/health`).
3. Set the secret environment variables in Render (`GEMINI_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, and `ALLOWED_ORIGINS` set to your Netlify domain).

### Frontend on Netlify
1. Connect the GitHub repository in Netlify (`netlify.toml` sets `base = "frontend"`, `command = "npm run build"`, `publish = "dist"`, and `frontend/public/_redirects` configures SPA routing `/* /index.html 200`).
2. Add Netlify environment variables (`VITE_API_BASE_URL` pointing to your Render backend URL, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and optional `VITE_POSTHOG_KEY` / `VITE_POSTHOG_HOST`).
3. Deploy and verify `/`, `/login`, `/dashboard`, and `/documents/:id`.
