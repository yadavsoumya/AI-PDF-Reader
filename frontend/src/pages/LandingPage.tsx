import { useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { BrandMark } from '../components/common/BrandMark';
import { useAuth } from '../context/AuthContext';

type ScannerMode = 'original' | 'ocr-layer' | 'clean' | 'ai';

interface ModeOption {
  mode: ScannerMode;
  label: string;
  testId: string;
  filterClass: string;
  statusText: string;
}

const MODE_OPTIONS: ModeOption[] = [
  {
    mode: 'original',
    label: 'Original',
    testId: 'filter-mode-original',
    filterClass: 'filter-original',
    statusText: 'PYMUPDF + OCR READY',
  },
  {
    mode: 'ocr-layer',
    label: 'OCR Layer',
    testId: 'filter-mode-bw',
    filterClass: 'filter-ocr-layer',
    statusText: 'TESSERACT OCR LAYER',
  },
  {
    mode: 'clean',
    label: 'Clean Text',
    testId: 'filter-mode-clean',
    filterClass: 'filter-clean',
    statusText: 'OCRMYPDF • DESKEWED',
  },
  {
    mode: 'ai',
    label: 'AI Summary',
    testId: 'filter-mode-ocr',
    filterClass: 'filter-ai',
    statusText: 'GEMINI RAG • CITED',
  },
];

const INDEXED_CHUNKS = [
  'Invoice #4821 — $1,240.00',
  'Federal Tax Return 2025',
  'NDA_Signed_Zurich.pdf',
];

const FAQ_ITEMS = [
  {
    testId: 'faq-item-1',
    defaultOpen: true,
    question: 'How are my uploaded PDFs processed and stored?',
    answer:
      'Uploaded files are stored in private Supabase Storage buckets and processed by our FastAPI backend using PyMuPDF and OCRmyPDF. Access to your documents and pgvector embeddings is restricted to your authenticated account via Supabase Row-Level Security.',
  },
  {
    testId: 'faq-item-2',
    defaultOpen: false,
    question: 'Can AI PDF Reader read scanned, image-only PDFs?',
    answer:
      'Yes. When a PDF lacks an embedded text layer, the ingestion pipeline automatically invokes OCRmyPDF and Tesseract to deskew pages and extract searchable text before generating embeddings.',
  },
  {
    testId: 'faq-item-3',
    defaultOpen: false,
    question: 'How does AI Q&A find answers inside my documents?',
    answer:
      'Your queries are embedded with Gemini Embeddings and matched against your document chunks in PostgreSQL pgvector. A LangGraph workflow then passes the retrieved context to the Gemini API to generate grounded answers with page references.',
  },
];

export function LandingPage() {
  const { user } = useAuth();
  const docPreviewRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const [scannerMode, setScannerMode] = useState<ScannerMode>('original');
  const [flashOn, setFlashOn] = useState(false);
  const [statusLabel, setStatusLabel] = useState('PYMUPDF + OCR READY');
  const [deskewOn, setDeskewOn] = useState(true);
  const [chunkQuery, setChunkQuery] = useState('');

  const activeModeConfig =
    MODE_OPTIONS.find((opt) => opt.mode === scannerMode) ?? MODE_OPTIONS[0];

  const handleSelectMode = (mode: ScannerMode) => {
    const cfg = MODE_OPTIONS.find((opt) => opt.mode === mode) ?? MODE_OPTIONS[0];
    setScannerMode(cfg.mode);
    setStatusLabel(cfg.statusText);
  };

  const handleTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const nextIndex = (index + delta + MODE_OPTIONS.length) % MODE_OPTIONS.length;
    handleSelectMode(MODE_OPTIONS[nextIndex].mode);
    tabRefs.current[nextIndex]?.focus();
  };

  const handleToggleFlash = () => {
    setFlashOn((prev) => {
      const next = !prev;
      setStatusLabel(next ? 'CHUNKS HIGHLIGHTED' : activeModeConfig.statusText);
      return next;
    });
  };

  const handlePreviewAiSummary = () => {
    handleSelectMode('ai');
    docPreviewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleIndexPdf = () => {
    setStatusLabel('INDEXED IN PGVECTOR');
  };

  const normalizedQuery = chunkQuery.trim().toLowerCase();
  const visibleChunks = INDEXED_CHUNKS.filter((item) =>
    normalizedQuery.length === 0
      ? true
      : item.toLowerCase().includes(normalizedQuery),
  );

  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface font-body antialiased selection:bg-primary selection:text-on-primary">
      {/* Sticky Navigation Bar */}
      <header
        className="sticky top-0 z-50 bg-surface/85 backdrop-blur-md border-b border-border-subtle"
        data-testid="top-navbar"
      >
        <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg lg:px-gutter-xl h-16 flex items-center justify-between gap-gutter-md">
          <Link
            className="inline-flex items-center gap-2.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
            data-testid="brand-logo"
            to="/"
          >
            <BrandMark variant="dark" />
            <span className="font-headline text-headline-subsection tracking-tight text-on-surface">
              AI PDF Reader
            </span>
          </Link>

          <nav aria-label="Primary" className="hidden md:flex items-center gap-gutter-xl">
            <a
              className="text-body-sm text-foreground-muted hover:text-on-surface transition-colors duration-state-change"
              data-testid="nav-link-features"
              href="#features"
            >
              Features
            </a>
            <a
              className="text-body-sm text-foreground-muted hover:text-on-surface transition-colors duration-state-change"
              data-testid="nav-link-how-it-works"
              href="#how-it-works"
            >
              How it works
            </a>
            <a
              className="text-body-sm text-foreground-muted hover:text-on-surface transition-colors duration-state-change"
              data-testid="nav-link-ocr"
              href="#ocr-engine"
            >
              Semantic RAG
            </a>
          </nav>

          <div className="flex items-center gap-gutter-md shrink-0">
            <Link
              className="hidden sm:inline-block text-body-sm text-foreground-muted hover:text-on-surface transition-colors duration-state-change"
              data-testid="nav-signin-link"
              to={user ? '/dashboard' : '/login'}
            >
              {user ? 'Signed in' : 'Sign in'}
            </Link>
            <Link
              className="inline-flex items-center justify-center gap-1.5 bg-primary text-on-primary px-5 py-2.5 rounded-full hover:bg-primary-hover transition-colors duration-state-change whitespace-nowrap"
              data-testid="nav-cta-button"
              to={user ? '/dashboard' : '/login'}
            >
              <span className="font-label text-label-lg">Open Workspace</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero Section */}
        <section className="py-section-y lg:py-section-y-lg overflow-hidden">
          <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg lg:px-gutter-xl">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-8 items-center">
              {/* Hero Left */}
              <div className="lg:col-span-7 space-y-8">
                <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border border-border-subtle bg-surface-secondary">
                  <span className="w-1.5 h-1.5 rounded-full bg-scanner-laser shrink-0" />
                  <span className="font-label text-label-sm uppercase text-foreground-subtle">
                    PYMUPDF + OCRMYPDF • GEMINI &amp; LANGGRAPH RAG
                  </span>
                </div>

                <h1 className="font-display text-display-hero-mobile lg:text-display-hero text-on-surface text-balance">
                  <span className="block">Turn static PDFs</span>
                  <span className="block">into searchable,</span>
                  <span className="block">cited answers.</span>
                </h1>

                <p className="font-body text-body-md sm:text-body-lg text-foreground-muted max-w-xl text-pretty">
                  Upload scanned contracts, receipts, research papers, and multi-page
                  reports. AI PDF Reader extracts text with PyMuPDF and Tesseract OCR,
                  indexes chunks in pgvector, and lets you ask grounded questions powered
                  by Gemini and LangGraph inside your private Supabase workspace.
                </p>

                <div className="flex flex-wrap items-center gap-gutter-md">
                  <Link
                    className="inline-flex items-center justify-center gap-2 bg-primary text-on-primary px-7 py-3.5 rounded-full hover:bg-primary-hover transition-colors duration-state-change"
                    data-testid="hero-primary-cta"
                    to={user ? '/dashboard' : '/login'}
                  >
                    <span className="font-label text-label-lg">Upload &amp; Query PDF</span>
                    <svg
                      aria-hidden="true"
                      className="w-4 h-4"
                      fill="none"
                      stroke="currentColor"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="2"
                      viewBox="0 0 24 24"
                    >
                      <path d="M5 12h14" />
                      <path d="m12 5 7 7-7 7" />
                    </svg>
                  </Link>

                  <button
                    className="inline-flex items-center justify-center gap-2 bg-surface text-on-surface border border-border-subtle px-6 py-3.5 rounded-full hover:bg-surface-muted transition-colors duration-state-change"
                    data-testid="hero-secondary-cta"
                    id="watch-demo-btn"
                    type="button"
                    onClick={handlePreviewAiSummary}
                  >
                    <span className="font-label text-label-lg">Preview AI Summary</span>
                  </button>
                </div>
              </div>

              {/* Hero Right: Interactive Document Ingestion Previewer */}
              <div className="lg:col-span-5 relative flex justify-center">
                <div className="relative w-full max-w-sm">
                  {/* Floating Chip 1: Top-Left */}
                  <div className="hidden sm:flex items-center gap-2.5 absolute -top-5 -left-8 z-20 bg-surface border border-border-subtle rounded-full px-3.5 py-2 chip-ambient-shadow">
                    <svg
                      aria-hidden="true"
                      className="w-3.5 h-3.5 text-on-surface shrink-0"
                      fill="none"
                      stroke="currentColor"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="2"
                      viewBox="0 0 24 24"
                    >
                      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                    </svg>
                    <span className="text-body-sm text-on-surface whitespace-nowrap">
                      Pipeline: PyMuPDF + OCRmyPDF
                    </span>
                    <span className="font-mono text-mono-sm bg-surface-muted text-foreground-muted px-2 py-0.5 rounded-full tabular-nums">
                      FastAPI
                    </span>
                  </div>

                  {/* Floating Chip 2: Top-Right */}
                  <div className="hidden sm:flex items-center gap-2 absolute top-1/4 -right-10 z-20 bg-surface border border-border-subtle rounded-full px-3.5 py-2 chip-ambient-shadow">
                    <svg
                      aria-hidden="true"
                      className="w-3.5 h-3.5 text-on-surface shrink-0"
                      fill="none"
                      stroke="currentColor"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="2"
                      viewBox="0 0 24 24"
                    >
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                      <polyline points="14 2 14 8 20 8" />
                      <line x1="16" x2="8" y1="13" y2="13" />
                      <line x1="16" x2="8" y1="17" y2="17" />
                    </svg>
                    <span className="text-body-sm text-on-surface whitespace-nowrap">
                      Gemini Embeddings + pgvector
                    </span>
                    <span className="font-mono text-mono-sm bg-surface-muted text-foreground-muted px-2 py-0.5 rounded-full">
                      Indexed
                    </span>
                  </div>

                  {/* Floating Chip 3: Bottom-Right */}
                  <div className="hidden sm:flex items-center gap-2.5 absolute -bottom-5 -right-8 z-20 bg-surface border border-border-subtle rounded-full px-3.5 py-2 chip-ambient-shadow">
                    <svg
                      aria-hidden="true"
                      className="w-3.5 h-3.5 text-on-surface shrink-0"
                      fill="none"
                      stroke="currentColor"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="2"
                      viewBox="0 0 24 24"
                    >
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                    <span className="text-body-sm text-on-surface whitespace-nowrap">
                      Supabase Auth &amp; Storage
                    </span>
                    <span className="font-mono text-mono-sm bg-primary/10 text-primary px-2 py-0.5 rounded-full">
                      RLS
                    </span>
                  </div>

                  {/* Document Frame Bezel */}
                  <div className="bg-primary rounded-xl p-3 card-ambient-shadow border border-border-subtle">
                    <div className="bg-surface rounded-lg overflow-hidden border border-border-subtle flex flex-col">
                      {/* Top Status Bar */}
                      <div className="bg-primary text-on-primary px-4 py-2.5 flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-scanner-laser" />
                          <span className="font-mono text-mono-sm text-on-primary tabular-nums">
                            LANGGRAPH RAG
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          <button
                            aria-label="Toggle citation highlight"
                            aria-pressed={flashOn}
                            className={`transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-scanner-laser rounded-sm p-0.5 ${
                              flashOn
                                ? 'text-scanner-laser'
                                : 'text-on-footer-surface hover:text-on-primary'
                            }`}
                            data-testid="scanner-flash-toggle"
                            id="flash-toggle-btn"
                            type="button"
                            onClick={handleToggleFlash}
                          >
                            <svg
                              aria-hidden="true"
                              className="w-4 h-4"
                              fill="none"
                              stroke="currentColor"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeWidth="2"
                              viewBox="0 0 24 24"
                            >
                              <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                            </svg>
                          </button>
                          <span className="font-mono text-mono-sm text-on-footer-surface tabular-nums">
                            PDF
                          </span>
                        </div>
                      </div>

                      {/* Active Document Viewfinder */}
                      <div
                        ref={docPreviewRef}
                        className={`relative h-88 bg-zinc-200 overflow-hidden select-none transition-all duration-filter-switch ${
                          flashOn ? 'flash-active' : ''
                        }`}
                        id="scanner-viewfinder-stage"
                      >
                        <div
                          className={`w-full h-96 p-7 flex items-center justify-center bg-gradient-to-br from-zinc-200 via-zinc-300/80 to-zinc-200 transition-all duration-filter-switch ${
                            activeModeConfig.filterClass
                          } ${flashOn ? 'brightness-110' : ''}`}
                          id="scanner-doc-image"
                        >
                          {/* Realistic Vector Paper Sheet */}
                          <div className="w-full h-full bg-[#FCFBF9] rounded-sm shadow-md border border-zinc-300/80 p-5 flex flex-col justify-between text-left relative overflow-hidden">
                            <div className="absolute inset-0 bg-gradient-to-tr from-transparent via-amber-100/20 to-zinc-400/15 pointer-events-none" />
                            <div className="space-y-3 relative z-10">
                              <div className="flex items-center justify-between border-b border-zinc-200 pb-2">
                                <span className="font-mono text-[9px] tracking-widest uppercase text-zinc-500">
                                  REF: MSA-2026-CH
                                </span>
                                <span className="font-mono text-[9px] text-zinc-400">
                                  PAGE 01 / 04
                                </span>
                              </div>
                              <div className="space-y-1">
                                <p className="font-headline text-xs font-bold tracking-tight text-zinc-900">
                                  MASTER SERVICES AGREEMENT
                                </p>
                                <p className="font-mono text-[9px] text-zinc-500">
                                  Zurich • Switzerland — Executed Instrument
                                </p>
                              </div>
                              <div className="space-y-1.5 pt-1 text-[9.5px] leading-relaxed text-zinc-700 font-body">
                                <p>
                                  <strong className="text-zinc-900">
                                    4.2 Archival Retention.
                                  </strong>{' '}
                                  All executed instruments shall be preserved with a
                                  searchable OCR text layer and chunk-level vector
                                  citations.
                                </p>
                                <p>
                                  <strong className="text-zinc-900">
                                    4.3 Workspace Isolation.
                                  </strong>{' '}
                                  Uploaded files and pgvector embeddings remain scoped
                                  to the authenticated user via Supabase Row-Level
                                  Security.
                                </p>
                              </div>
                            </div>

                            {/* Signature & Stamp Footer */}
                            <div className="pt-3 border-t border-zinc-200 flex items-end justify-between relative z-10">
                              <div className="space-y-1">
                                <svg
                                  aria-hidden="true"
                                  className="w-20 h-6 text-zinc-800"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeLinecap="round"
                                  strokeWidth="1.5"
                                  viewBox="0 0 100 30"
                                >
                                  <path d="M5 22 C 18 6, 25 26, 38 14 C 46 7, 52 24, 66 16 C 75 11, 84 19, 94 12" />
                                </svg>
                                <p className="font-mono text-[8px] uppercase tracking-wider text-zinc-400">
                                  Authorized Signatory
                                </p>
                              </div>
                              <div className="border border-zinc-400/70 rounded-sm px-2 py-0.5 rotate-[-3deg]">
                                <span className="font-mono text-[8px] font-semibold tracking-widest text-zinc-600">
                                  VERIFIED
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* AI Summary Overlay */}
                        <div
                          className="absolute inset-0 p-6 flex flex-col justify-center gap-2.5 bg-primary/85 text-on-primary backdrop-blur-[1px]"
                          hidden={scannerMode !== 'ai'}
                          id="ocr-text-overlay"
                        >
                          <div className="flex items-center justify-between border-b border-on-primary/20 pb-2">
                            <span className="font-mono text-mono-sm text-scanner-laser">
                              GEMINI RAG • CITED ANSWER
                            </span>
                            <span className="font-mono text-mono-sm tabular-nums">
                              P. 1, §4.2
                            </span>
                          </div>
                          <p className="font-mono text-mono-sm leading-relaxed text-on-primary">
                            SUMMARY — MASTER SERVICES AGREEMENT
                            <br />
                            • Clause 4.2 mandates searchable OCR retention and
                            page-level source citations.
                            <br />• Clause 4.3 enforces per-user Supabase RLS
                            isolation across storage and pgvector chunks.
                          </p>
                        </div>

                        {/* 4 Corner Reticle Brackets */}
                        <div className="absolute inset-5 pointer-events-none">
                          <span className="absolute top-0 left-0 w-5 h-5 border-t-2 border-l-2 border-scanner-laser" />
                          <span className="absolute top-0 right-0 w-5 h-5 border-t-2 border-r-2 border-scanner-laser" />
                          <span className="absolute bottom-0 left-0 w-5 h-5 border-b-2 border-l-2 border-scanner-laser" />
                          <span className="absolute bottom-0 right-0 w-5 h-5 border-b-2 border-r-2 border-scanner-laser" />
                        </div>

                        {/* Animated Laser Scan Line */}
                        <div className="absolute inset-x-5 top-0 h-0.5 bg-scanner-laser laser-glow animate-scan-sweep pointer-events-none" />

                        {/* Detection Status Pill */}
                        <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-primary/90 text-on-primary px-3 py-1 rounded-full flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-scanner-laser" />
                          <span
                            className="font-mono text-mono-sm whitespace-nowrap"
                            id="scanner-status-label"
                          >
                            {statusLabel}
                          </span>
                        </div>
                      </div>

                      {/* Viewfinder Controls & Filter Modes */}
                      <div className="bg-surface p-3.5 border-t border-border-subtle space-y-3">
                        <div
                          aria-label="Document inspection modes"
                          className="grid grid-cols-4 gap-1 bg-surface-muted p-1 rounded-full"
                          role="tablist"
                        >
                          {MODE_OPTIONS.map((opt, idx) => {
                            const isActive = scannerMode === opt.mode;
                            return (
                              <button
                                key={opt.mode}
                                ref={(el) => {
                                  tabRefs.current[idx] = el;
                                }}
                                aria-selected={isActive}
                                className={`filter-mode-btn px-2 py-1.5 rounded-full text-mono-sm font-mono transition-colors duration-state-change truncate ${
                                  isActive
                                    ? 'bg-primary text-on-primary'
                                    : 'text-foreground-muted hover:text-on-surface'
                                }`}
                                data-mode={opt.mode}
                                data-testid={opt.testId}
                                role="tab"
                                tabIndex={isActive ? 0 : -1}
                                type="button"
                                onClick={() => handleSelectMode(opt.mode)}
                                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex items-center justify-between px-1">
                          <span className="font-mono text-mono-sm text-foreground-subtle">
                            TESSERACT • PGVECTOR
                          </span>
                          <button
                            className="inline-flex items-center gap-2 bg-primary text-on-primary px-4 py-2 rounded-full hover:bg-primary-hover transition-colors duration-state-change"
                            data-testid="scanner-capture-btn"
                            id="capture-shutter-btn"
                            type="button"
                            onClick={handleIndexPdf}
                          >
                            <svg
                              aria-hidden="true"
                              className="w-3.5 h-3.5"
                              fill="none"
                              stroke="currentColor"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeWidth="2"
                              viewBox="0 0 24 24"
                            >
                              <path d="M3 7V5a2 2 0 0 1 2-2h2" />
                              <path d="M17 3h2a2 2 0 0 1 2 2v2" />
                              <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
                              <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
                              <line x1="7" x2="17" y1="12" y2="12" />
                            </svg>
                            <span className="font-label text-label-lg">Index PDF</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Architectural Spec Band */}
        <section className="border-y border-border-subtle py-8 bg-surface-secondary/50">
          <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg lg:px-gutter-xl">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-gutter-xl">
              <div className="space-y-1">
                <p className="font-stat text-headline-subsection sm:text-stat-number text-on-surface tabular-nums">
                  OCRmyPDF
                </p>
                <p className="font-label text-label-sm uppercase text-foreground-subtle">
                  Hybrid text extraction
                </p>
                <p className="text-body-sm text-foreground-muted text-balance">
                  PyMuPDF + Tesseract fallback
                </p>
              </div>
              <div className="space-y-1">
                <p className="font-stat text-headline-subsection sm:text-stat-number text-on-surface tabular-nums">
                  pgvector
                </p>
                <p className="font-label text-label-sm uppercase text-foreground-subtle">
                  Semantic chunk indexing
                </p>
                <p className="text-body-sm text-foreground-muted text-balance">
                  PostgreSQL + Gemini Embeddings
                </p>
              </div>
              <div className="space-y-1">
                <p className="font-stat text-headline-subsection sm:text-stat-number text-on-surface tabular-nums">
                  LangGraph
                </p>
                <p className="font-label text-label-sm uppercase text-foreground-subtle">
                  Stateful RAG workflows
                </p>
                <p className="text-body-sm text-foreground-muted text-balance">
                  LangChain + Gemini API
                </p>
              </div>
              <div className="space-y-1">
                <p className="font-stat text-headline-subsection sm:text-stat-number text-on-surface tabular-nums">
                  Supabase RLS
                </p>
                <p className="font-label text-label-sm uppercase text-foreground-subtle">
                  Tenant data isolation
                </p>
                <p className="text-body-sm text-foreground-muted text-balance">
                  Scoped Auth &amp; Storage buckets
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section className="py-section-y lg:py-section-y-lg" id="how-it-works">
          <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg lg:px-gutter-xl space-y-12">
            <div className="max-w-2xl space-y-4">
              <h2 className="font-headline text-headline-section-mobile lg:text-headline-section text-on-surface text-balance">
                Three steps. From raw PDF upload to cited answers.
              </h2>
              <p className="font-body text-body-md text-foreground-muted text-pretty">
                Upload any native or scanned PDF through the React workspace. FastAPI
                processes the document, indexes vector embeddings, and prepares it for
                grounded Q&amp;A.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-xl items-stretch">
              <article className="bg-surface-secondary border border-border-subtle rounded-lg p-gutter-xl flex flex-col justify-between gap-6 h-full">
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-mono-sm text-foreground-subtle tabular-nums">
                      01
                    </span>
                    <span className="font-mono text-mono-sm bg-surface border border-border-subtle px-2.5 py-1 rounded-full text-foreground-muted">
                      PyMuPDF + Tesseract
                    </span>
                  </div>
                  <h3 className="font-title text-title-card text-on-surface">
                    Native &amp; Scanned Text Extraction
                  </h3>
                  <p className="font-body text-body-sm text-foreground-muted">
                    FastAPI inspects each page with PyMuPDF for native text and
                    automatically runs OCRmyPDF with Tesseract on image-only scans so no
                    page is left unreadable.
                  </p>
                </div>
              </article>

              <article className="bg-surface-secondary border border-border-subtle rounded-lg p-gutter-xl flex flex-col justify-between gap-6 h-full">
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-mono-sm text-foreground-subtle tabular-nums">
                      02
                    </span>
                    <span className="font-mono text-mono-sm bg-surface border border-border-subtle px-2.5 py-1 rounded-full text-foreground-muted">
                      Gemini Embeddings
                    </span>
                  </div>
                  <h3 className="font-title text-title-card text-on-surface">
                    Chunking &amp; pgvector Indexing
                  </h3>
                  <p className="font-body text-body-sm text-foreground-muted">
                    Extracted pages are split into structured segments with page
                    metadata, embedded via the Gemini API, and stored in Supabase
                    PostgreSQL with pgvector.
                  </p>
                </div>
              </article>

              <article className="bg-surface-secondary border border-border-subtle rounded-lg p-gutter-xl flex flex-col justify-between gap-6 h-full">
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-mono-sm text-foreground-subtle tabular-nums">
                      03
                    </span>
                    <span className="font-mono text-mono-sm bg-surface border border-border-subtle px-2.5 py-1 rounded-full text-foreground-muted">
                      LangGraph + Gemini
                    </span>
                  </div>
                  <h3 className="font-title text-title-card text-on-surface">
                    Grounded Q&amp;A with Page Citations
                  </h3>
                  <p className="font-body text-body-sm text-foreground-muted">
                    Ask questions in natural language. LangChain and LangGraph retrieve
                    the most relevant passages and synthesize answers grounded in your
                    exact source pages.
                  </p>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* Features Bento */}
        <section
          className="py-section-y lg:py-section-y-lg bg-surface-secondary border-y border-border-subtle"
          id="features"
        >
          <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg lg:px-gutter-xl space-y-12">
            <div className="max-w-2xl space-y-4">
              <h2 className="font-headline text-headline-section-mobile lg:text-headline-section text-on-surface text-balance">
                Engineered like a Swiss timekeeper.
              </h2>
              <p className="font-body text-body-md text-foreground-muted text-pretty">
                A focused, full-stack document intelligence pipeline built for accurate
                extraction, fast retrieval, and clear answers.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-gutter-lg items-stretch">
              {/* Bento 1: Deskew & Layout Normalization (7 cols) */}
              <article className="md:col-span-7 bg-surface border border-border-subtle rounded-lg p-gutter-xl flex flex-col justify-between gap-6">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-4 flex-wrap">
                    <h3 className="font-title text-title-card text-on-surface">
                      OCRmyPDF Deskew &amp; Text Layer
                    </h3>
                    <button
                      aria-pressed={deskewOn}
                      className="font-mono text-mono-sm bg-surface-muted hover:bg-border-subtle text-on-surface px-3 py-1.5 rounded-full transition-colors duration-state-change"
                      data-testid="perspective-toggle"
                      id="perspective-toggle-btn"
                      type="button"
                      onClick={() => setDeskewOn((prev) => !prev)}
                    >
                      {deskewOn ? 'Deskew: ON' : 'Deskew: OFF'}
                    </button>
                  </div>
                  <p className="font-body text-body-sm text-foreground-muted max-w-xl">
                    OCRmyPDF straightens skewed scans and embeds a clean, selectable
                    Tesseract OCR text layer directly onto PDF pages before chunking and
                    retrieval.
                  </p>
                </div>

                {/* Self-contained Open Book Mesh Graphic */}
                <div className="relative rounded-md overflow-hidden border border-border-subtle bg-zinc-100 h-56 flex items-center justify-center p-5">
                  <div
                    className="w-full max-w-md h-40 bg-white rounded-sm border border-zinc-300 shadow-sm grid grid-cols-2 overflow-hidden transition-transform duration-filter-switch"
                    id="archival-book-img"
                    style={{
                      transform: deskewOn
                        ? 'scale(1) skewY(0deg)'
                        : 'scale(1.04) skewY(-2deg)',
                    }}
                  >
                    <div className="p-4 border-r border-zinc-200 flex flex-col justify-between bg-gradient-to-r from-zinc-50 to-white">
                      <div className="space-y-1.5">
                        <div className="h-1.5 w-16 bg-zinc-800 rounded-full" />
                        <div className="h-1 w-full bg-zinc-300 rounded-full" />
                        <div className="h-1 w-11/12 bg-zinc-300 rounded-full" />
                        <div className="h-1 w-4/5 bg-zinc-300 rounded-full" />
                        <div className="h-1 w-full bg-zinc-300 rounded-full" />
                      </div>
                      <span className="font-mono text-[9px] text-zinc-400">
                        PAGE 01 — SOURCE
                      </span>
                    </div>

                    <div className="p-4 flex flex-col justify-between relative bg-gradient-to-l from-zinc-50 to-white">
                      <svg
                        aria-hidden="true"
                        className="absolute inset-0 w-full h-full text-scanner-laser/35 pointer-events-none"
                        fill="none"
                        viewBox="0 0 200 160"
                      >
                        <path
                          d="M0 32 H200 M0 64 H200 M0 96 H200 M0 128 H200 M40 0 V160 M80 0 V160 M120 0 V160 M160 0 V160"
                          stroke="currentColor"
                          strokeWidth="1"
                        />
                      </svg>
                      <div className="space-y-1.5 relative z-10">
                        <div className="h-1.5 w-20 bg-zinc-800 rounded-full" />
                        <div className="h-1 w-full bg-zinc-300 rounded-full" />
                        <div className="h-1 w-10/12 bg-zinc-300 rounded-full" />
                        <div className="h-1 w-full bg-zinc-300 rounded-full" />
                        <div className="h-1 w-3/4 bg-zinc-300 rounded-full" />
                      </div>
                      <span className="font-mono text-[9px] text-zinc-500 relative z-10">
                        OCR LAYER ALIGNED
                      </span>
                    </div>
                  </div>
                  <div className="absolute bottom-3 left-3 bg-primary/90 text-on-primary px-3 py-1 rounded-full">
                    <span
                      className="font-mono text-mono-sm"
                      id="perspective-badge-text"
                    >
                      {deskewOn
                        ? 'OCRMYPDF DESKEWED • 0.0° SKEW'
                        : 'RAW SCAN • 14.2° SKEW'}
                    </span>
                  </div>
                </div>
              </article>

              {/* Bento 2: Semantic RAG Search (5 cols) */}
              <article
                className="md:col-span-5 bg-surface border border-border-subtle rounded-lg p-gutter-xl flex flex-col justify-between gap-6"
                id="ocr-engine"
              >
                <div className="space-y-3">
                  <h3 className="font-title text-title-card text-on-surface">
                    pgvector Semantic Retrieval
                  </h3>
                  <p className="font-body text-body-sm text-foreground-muted">
                    Search across your indexed PDFs by concept or keyword. Gemini
                    Embeddings and pgvector surface matching clauses and documents
                    inside your authenticated workspace.
                  </p>
                </div>

                <div className="bg-surface-secondary border border-border-subtle rounded-md p-4 space-y-3">
                  <search>
                    <div className="relative">
                      <label htmlFor="ocr-search-input" className="visually-hidden">
                        Filter indexed PDF chunks
                      </label>
                      <input
                        className="w-full bg-surface border border-border-subtle rounded-full pl-9 pr-4 py-2 text-body-sm text-on-surface placeholder:text-foreground-subtle focus:outline-none focus:border-primary focus:ring-0"
                        data-testid="ocr-search-input"
                        id="ocr-search-input"
                        name="chunkQuery"
                        placeholder="Filter indexed chunks (e.g. 'invoice', 'tax')..."
                        type="search"
                        value={chunkQuery}
                        onChange={(e) => setChunkQuery(e.target.value)}
                      />
                      <svg
                        aria-hidden="true"
                        className="w-4 h-4 text-foreground-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                        fill="none"
                        stroke="currentColor"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="2"
                        viewBox="0 0 24 24"
                      >
                        <circle cx="11" cy="11" r="8" />
                        <path d="m21 21-4.3-4.3" />
                      </svg>
                    </div>
                  </search>

                  <ul
                    className="space-y-2 text-mono-sm font-mono text-foreground-muted"
                    id="ocr-results-list"
                  >
                    {visibleChunks.length === 0 ? (
                      <li className="bg-surface border border-dashed border-border-subtle rounded-sm px-3 py-2 text-foreground-subtle">
                        No indexed chunks match &ldquo;{chunkQuery}&rdquo;.
                      </li>
                    ) : (
                      visibleChunks.map((item) => (
                        <li
                          key={item}
                          className="flex items-center justify-between bg-surface border border-border-subtle rounded-sm px-3 py-2"
                          data-ocr-item={item.toLowerCase()}
                        >
                          <span>{item}</span>
                          <span className="inline-flex items-center gap-1.5 text-on-surface">
                            <span className="w-1.5 h-1.5 rounded-full bg-scanner-laser" />
                            CHUNK
                          </span>
                        </li>
                      ))
                    )}
                  </ul>
                </div>
              </article>

              {/* Bento 3: Multi-Document RAG (4 cols) */}
              <article className="md:col-span-4 bg-surface border border-border-subtle rounded-lg p-gutter-xl flex flex-col justify-between gap-6">
                <div className="space-y-3">
                  <div className="inline-flex items-center gap-2 bg-surface-muted px-3 py-1 rounded-full">
                    <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                      LangChain + LangGraph
                    </span>
                  </div>
                  <h3 className="font-title text-title-card text-on-surface">
                    Multi-Page &amp; Multi-File Q&amp;A
                  </h3>
                  <p className="font-body text-body-sm text-foreground-muted text-pretty">
                    Query across long reports or multiple uploaded PDFs at once with
                    stateful LangGraph retrieval and synthesis workflows.
                  </p>
                </div>
              </article>

              {/* Bento 4: Searchable PDF Output (4 cols) */}
              <article className="md:col-span-4 bg-surface border border-border-subtle rounded-lg p-gutter-xl flex flex-col justify-between gap-6">
                <div className="space-y-3">
                  <div className="inline-flex items-center gap-2 bg-surface-muted px-3 py-1 rounded-full">
                    <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                      PyMuPDF + OCRmyPDF
                    </span>
                  </div>
                  <h3 className="font-title text-title-card text-on-surface">
                    Searchable Text-Layer PDFs
                  </h3>
                  <p className="font-body text-body-sm text-foreground-muted text-balance">
                    Convert image-only scans into clean, text-selectable PDFs ready for
                    fast keyword lookup and downstream AI indexing.
                  </p>
                </div>
              </article>

              {/* Bento 5: Supabase Isolation (4 cols) */}
              <article className="md:col-span-4 bg-surface border border-border-subtle rounded-lg p-gutter-xl flex flex-col justify-between gap-6">
                <div className="space-y-3">
                  <div className="inline-flex items-center gap-2 bg-surface-muted px-3 py-1 rounded-full">
                    <span className="font-mono text-mono-sm text-on-surface">
                      Supabase Auth + RLS
                    </span>
                  </div>
                  <h3 className="font-title text-title-card text-on-surface">
                    User-Isolated Cloud Storage
                  </h3>
                  <p className="font-body text-body-sm text-foreground-muted text-pretty">
                    Documents and vector embeddings are stored in Supabase Storage and
                    PostgreSQL with per-user authentication and Row-Level Security.
                  </p>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* FAQ Section */}
        <section className="py-section-y lg:py-section-y-lg">
          <div className="max-w-3xl mx-auto px-gutter-md sm:px-gutter-lg lg:px-gutter-xl space-y-10">
            <h2 className="font-headline text-headline-section-mobile lg:text-headline-section text-on-surface">
              Frequently answered questions
            </h2>
            <div className="divide-y divide-border-subtle border-y border-border-subtle">
              {FAQ_ITEMS.map((faq) => (
                <details
                  key={faq.testId}
                  className="group py-6"
                  data-testid={faq.testId}
                  open={faq.defaultOpen ? true : undefined}
                >
                  <summary className="flex items-center justify-between gap-4 cursor-pointer list-none text-on-surface hover:text-foreground-muted transition-colors duration-state-change">
                    <span className="font-title text-title-card">{faq.question}</span>
                    <svg
                      aria-hidden="true"
                      className="w-5 h-5 text-foreground-subtle transition-transform duration-state-change group-open:rotate-180 shrink-0"
                      fill="none"
                      stroke="currentColor"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="2"
                      viewBox="0 0 24 24"
                    >
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </summary>
                  <div className="pt-3 pr-8">
                    <p className="font-body text-body-md text-foreground-muted">
                      {faq.answer}
                    </p>
                  </div>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="bg-footer-surface text-on-footer-surface pt-16 pb-12 mt-20">
        <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg lg:px-gutter-xl space-y-12">
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-10">
            <div className="space-y-3 max-w-sm">
              <span className="font-headline text-headline-subsection text-on-primary block">
                AI PDF Reader
              </span>
              <p className="font-body text-body-sm text-on-footer-surface">
                Make space for what matters. Extract text from scanned PDFs, index your
                knowledge base, and get cited answers without manual page hunting.
              </p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-10 text-body-sm">
              <div className="space-y-3">
                <p className="font-label text-label-sm uppercase text-on-primary">
                  Product
                </p>
                <ul className="space-y-2">
                  <li>
                    <a
                      className="hover:text-on-primary transition-colors duration-state-change"
                      href="#features"
                    >
                      Features
                    </a>
                  </li>
                  <li>
                    <a
                      className="hover:text-on-primary transition-colors duration-state-change"
                      href="#how-it-works"
                    >
                      How it works
                    </a>
                  </li>
                  <li>
                    <a
                      className="hover:text-on-primary transition-colors duration-state-change"
                      href="#ocr-engine"
                    >
                      Semantic RAG
                    </a>
                  </li>
                </ul>
              </div>
              <div className="space-y-3">
                <p className="font-label text-label-sm uppercase text-on-primary">
                  Pipeline
                </p>
                <ul className="space-y-2">
                  <li>
                    <span>PyMuPDF + OCRmyPDF</span>
                  </li>
                  <li>
                    <span>Gemini + LangGraph</span>
                  </li>
                  <li>
                    <span>PostgreSQL + pgvector</span>
                  </li>
                </ul>
              </div>
              <div className="space-y-3">
                <p className="font-label text-label-sm uppercase text-on-primary">
                  Security &amp; Stack
                </p>
                <ul className="space-y-2">
                  <li>
                    <span>Supabase Auth + RLS</span>
                  </li>
                  <li>
                    <span>React + FastAPI</span>
                  </li>
                  <li>
                    <span>Tesseract OCR</span>
                  </li>
                </ul>
              </div>
            </div>
          </div>

          <div className="border-t border-on-primary/15 pt-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-body-sm">
            <p>© 2026 AI PDF Reader. Engineered with Swiss archival precision.</p>
            <p className="font-mono text-mono-sm">FASTAPI • GEMINI RAG • PGVECTOR</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
