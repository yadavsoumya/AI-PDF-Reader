import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  FileText,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import { BrandMark } from '../components/common/BrandMark';
import { useAuth } from '../context/AuthContext';
import {
  deleteDocument,
  listDocuments,
  retryDocument,
  uploadDocument,
  type DocumentItem,
  type DocumentStatus,
} from '../lib/documents';
import { trackEvent } from '../lib/posthog';

const PROCESSING_STATUSES: ReadonlySet<DocumentStatus> = new Set([
  'queued',
  'extracting',
  'indexing',
]);

const POLL_INTERVAL_MS = 2500;
const MAX_CLIENT_BYTES = 50 * 1024 * 1024;

interface StatusMeta {
  label: string;
  badgeClass: string;
  dotClass: string;
  spinning?: boolean;
}

const STATUS_META: Record<DocumentStatus, StatusMeta> = {
  queued: {
    label: 'QUEUED',
    badgeClass: 'bg-surface-muted text-foreground-muted border-border-subtle',
    dotClass: 'bg-foreground-subtle',
    spinning: true,
  },
  extracting: {
    label: 'EXTRACTING',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
    dotClass: 'bg-amber-500',
    spinning: true,
  },
  indexing: {
    label: 'INDEXING',
    badgeClass: 'bg-blue-50 text-blue-900 border-blue-200',
    dotClass: 'bg-blue-500',
    spinning: true,
  },
  ready: {
    label: 'READY',
    badgeClass: 'bg-primary text-on-primary border-primary',
    dotClass: 'bg-scanner-laser',
  },
  failed: {
    label: 'FAILED',
    badgeClass: 'bg-red-50 text-red-900 border-red-200',
    dotClass: 'bg-red-600',
  },
};

function formatTimestamp(isoString: string): string {
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return isoString;
  return parsed.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getApiErrorMessage(err: unknown, fallback: string): string {
  if (
    typeof err === 'object' &&
    err !== null &&
    'response' in err &&
    typeof (err as { response?: { data?: { detail?: string } } }).response?.data
      ?.detail === 'string'
  ) {
    return (err as { response: { data: { detail: string } } }).response.data
      .detail;
  }
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export function DashboardPage() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [isDragOver, setIsDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState<number>(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  const [retryingIds, setRetryingIds] = useState<Record<string, boolean>>({});
  const [deletingIds, setDeletingIds] = useState<Record<string, boolean>>({});

  const fetchDocuments = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoadingDocs(true);
    try {
      const items = await listDocuments();
      setDocuments(items);
      setLoadError(null);
    } catch (err) {
      setLoadError(
        getApiErrorMessage(
          err,
          'Unable to load documents from the backend API.',
        ),
      );
    } finally {
      if (showSpinner) setLoadingDocs(false);
    }
  }, []);

  useEffect(() => {
    fetchDocuments(true);
  }, [fetchDocuments]);

  const hasProcessingDocs = useMemo(
    () => documents.some((doc) => PROCESSING_STATUSES.has(doc.status)),
    [documents],
  );

  useEffect(() => {
    if (!hasProcessingDocs) return;
    const intervalId = window.setInterval(() => {
      fetchDocuments(false);
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(intervalId);
  }, [hasProcessingDocs, fetchDocuments]);

  const handleSignOut = async () => {
    await signOut();
    navigate('/', { replace: true });
  };

  const handleSelectedFile = async (file: File | undefined) => {
    if (!file) return;
    setUploadError(null);
    setStatusBanner(null);

    const isPdfMime = file.type === 'application/pdf';
    const isPdfName = file.name.toLowerCase().endsWith('.pdf');
    if (!isPdfMime && !isPdfName) {
      setUploadError('Please select a valid PDF document (.pdf).');
      return;
    }

    if (file.size === 0) {
      setUploadError('The selected PDF file is empty.');
      return;
    }

    if (file.size > MAX_CLIENT_BYTES) {
      setUploadError('PDF file size exceeds the 50 MB limit.');
      return;
    }

    setUploading(true);
    setUploadPercent(0);
    trackEvent('document_upload_started', { size_bytes: file.size });

    try {
      const created = await uploadDocument(file, setUploadPercent);
      trackEvent('document_upload_succeeded', { document_id: created.id });
      setStatusBanner(
        `"${created.title}" uploaded and queued for PyMuPDF + OCR extraction.`,
      );
      await fetchDocuments(false);
    } catch (err) {
      const msg = getApiErrorMessage(err, 'Failed to upload PDF document.');
      trackEvent('document_upload_failed', { reason: msg });
      setUploadError(msg);
    } finally {
      setUploading(false);
      setUploadPercent(0);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    handleSelectedFile(e.target.files?.[0]);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!uploading) setIsDragOver(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    if (uploading) return;
    handleSelectedFile(e.dataTransfer.files?.[0]);
  };

  const handleRetry = async (doc: DocumentItem) => {
    setUploadError(null);
    setStatusBanner(null);
    setRetryingIds((prev) => ({ ...prev, [doc.id]: true }));
    try {
      const res = await retryDocument(doc.id);
      trackEvent('document_retry_triggered', {
        document_id: doc.id,
        retry_count: res.retry_count,
      });
      setStatusBanner(`Re-queued "${doc.title}" for extraction.`);
      await fetchDocuments(false);
    } catch (err) {
      setUploadError(getApiErrorMessage(err, 'Failed to retry extraction.'));
    } finally {
      setRetryingIds((prev) => ({ ...prev, [doc.id]: false }));
    }
  };

  const handleDelete = async (doc: DocumentItem) => {
    setUploadError(null);
    setStatusBanner(null);
    setDeletingIds((prev) => ({ ...prev, [doc.id]: true }));
    try {
      await deleteDocument(doc.id);
      trackEvent('document_deleted', { document_id: doc.id });
      setDocuments((prev) => prev.filter((item) => item.id !== doc.id));
      setStatusBanner(`Deleted "${doc.title}" from storage and workspace.`);
    } catch (err) {
      setUploadError(getApiErrorMessage(err, 'Failed to delete document.'));
    } finally {
      setDeletingIds((prev) => ({ ...prev, [doc.id]: false }));
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface font-body antialiased">
      {/* Sticky Workspace Navbar */}
      <header className="sticky top-0 z-40 bg-surface/85 backdrop-blur-md border-b border-border-subtle">
        <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg lg:px-gutter-xl h-16 flex items-center justify-between gap-gutter-md">
          <div className="flex items-center gap-6">
            <Link
              to="/"
              className="inline-flex items-center gap-2.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
            >
              <BrandMark variant="dark" />
              <span className="font-headline text-headline-subsection tracking-tight text-on-surface">
                AI PDF Reader
              </span>
            </Link>

            <nav aria-label="Workspace" className="hidden sm:flex items-center gap-6">
              <span className="font-label text-label-lg text-on-surface border-b-2 border-primary py-1">
                Library
              </span>
              <span className="font-label text-label-lg text-foreground-subtle">
                Reader
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-gutter-md">
            <span className="hidden md:inline-block font-mono text-mono-sm text-foreground-muted bg-surface-muted px-3 py-1 rounded-full">
              {user?.email ?? user?.id}
            </span>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center justify-center bg-surface text-on-surface border border-border-subtle px-4 py-2 rounded-full font-label text-label-lg hover:bg-surface-muted transition-colors duration-state-change"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-md sm:px-gutter-lg lg:px-gutter-xl py-section-y space-y-10">
        {/* Header Band */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-border-subtle pb-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-border-subtle bg-surface-secondary">
              <span className="w-1.5 h-1.5 rounded-full bg-scanner-laser" />
              <span className="font-label text-label-sm uppercase text-foreground-subtle">
                PRIVATE SUPABASE STORAGE • HYBRID OCR
              </span>
            </div>
            <h1 className="font-headline text-headline-section-mobile sm:text-headline-section text-on-surface">
              Document Library
            </h1>
            <p className="text-body-md text-foreground-muted max-w-2xl">
              Upload native or scanned PDFs. Pages are processed selectively with PyMuPDF
              and OCRmyPDF + Tesseract while preserving original reading order.
            </p>
          </div>

          <div className="flex items-center gap-3">
            {hasProcessingDocs && (
              <span
                role="status"
                className="inline-flex items-center gap-2 font-mono text-mono-sm px-3 py-1.5 rounded-full bg-surface-secondary border border-border-subtle text-foreground-muted"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin text-scanner-laser" />
                LIVE POLLING ACTIVE
              </span>
            )}
            <button
              type="button"
              onClick={() => fetchDocuments(true)}
              disabled={loadingDocs}
              className="inline-flex items-center gap-2 bg-surface text-on-surface border border-border-subtle px-4 py-2 rounded-full font-label text-label-lg hover:bg-surface-muted disabled:opacity-60 transition-colors duration-state-change"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loadingDocs ? 'animate-spin' : ''}`}
              />
              Refresh
            </button>
          </div>
        </div>

        {/* Upload Dropzone */}
        <section aria-labelledby="upload-heading" className="space-y-4">
          <h2 id="upload-heading" className="visually-hidden">
            Upload PDF Document
          </h2>

          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={`rounded-lg border-2 border-dashed p-gutter-xl text-center transition-colors duration-state-change ${
              isDragOver
                ? 'border-primary bg-surface-muted'
                : 'border-border-subtle bg-surface-secondary hover:border-foreground-subtle'
            }`}
          >
            <input
              ref={fileInputRef}
              id="pdf-upload-input"
              name="file"
              type="file"
              accept="application/pdf,.pdf"
              disabled={uploading}
              onChange={handleFileInputChange}
              className="visually-hidden"
            />

            <div className="max-w-md mx-auto space-y-4">
              <div className="w-12 h-12 rounded-full bg-primary text-on-primary mx-auto flex items-center justify-center">
                {uploading ? (
                  <Loader2 className="w-5 h-5 animate-spin text-scanner-laser" />
                ) : (
                  <Upload className="w-5 h-5" />
                )}
              </div>

              <div className="space-y-1">
                <p className="font-title text-title-card text-on-surface">
                  {uploading
                    ? `Uploading PDF... ${uploadPercent}%`
                    : 'Drop a PDF here or select from your computer'}
                </p>
                <p className="text-body-sm text-foreground-muted">
                  Supports native digital, scanned image-only, and mixed PDFs up to 50 MB.
                </p>
              </div>

              {uploading ? (
                <div className="w-full max-w-xs mx-auto h-2 rounded-full bg-surface-muted overflow-hidden border border-border-subtle">
                  <div
                    className="h-full bg-primary transition-[width] duration-150"
                    style={{ width: `${uploadPercent}%` }}
                  />
                </div>
              ) : (
                <label
                  htmlFor="pdf-upload-input"
                  className="inline-flex items-center justify-center gap-2 bg-primary text-on-primary px-6 py-3 rounded-full font-label text-label-lg hover:bg-primary-hover transition-colors duration-state-change cursor-pointer"
                >
                  Select PDF File
                </label>
              )}
            </div>
          </div>

          {uploadError && (
            <div
              role="alert"
              className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-body-sm text-red-900 flex items-center gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{uploadError}</span>
            </div>
          )}

          {statusBanner && (
            <div
              role="status"
              className="rounded-md border border-border-subtle bg-surface-secondary px-4 py-3 text-body-sm text-on-surface flex items-center gap-2.5"
            >
              <CheckCircle2 className="w-4 h-4 text-scanner-laser shrink-0" />
              <span>{statusBanner}</span>
            </div>
          )}
        </section>

        {/* Document List */}
        <section aria-labelledby="library-heading" className="space-y-4">
          <div className="flex items-center justify-between">
            <h2
              id="library-heading"
              className="font-headline text-headline-subsection text-on-surface"
            >
              Uploaded Documents
            </h2>
            <span className="font-mono text-mono-sm text-foreground-subtle tabular-nums">
              {documents.length} {documents.length === 1 ? 'FILE' : 'FILES'}
            </span>
          </div>

          {loadError && (
            <div
              role="alert"
              className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-body-sm text-red-900"
            >
              {loadError}
            </div>
          )}

          {loadingDocs ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-gutter-lg">
              {[0, 1, 2].map((skeleton) => (
                <div
                  key={skeleton}
                  className="h-44 rounded-lg border border-border-subtle bg-surface-secondary p-gutter-lg animate-pulse"
                />
              ))}
            </div>
          ) : documents.length === 0 ? (
            <div className="rounded-lg border border-border-subtle bg-surface-secondary p-gutter-xl text-center space-y-2">
              <FileText className="w-8 h-8 text-foreground-subtle mx-auto" />
              <p className="font-title text-title-card text-on-surface">
                No documents uploaded yet
              </p>
              <p className="text-body-sm text-foreground-muted">
                Upload your first PDF above to trigger PyMuPDF + OCRmyPDF extraction.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-gutter-lg">
              {documents.map((doc) => {
                const meta = STATUS_META[doc.status] ?? STATUS_META.queued;
                const isRetrying = Boolean(retryingIds[doc.id]);
                const isDeleting = Boolean(deletingIds[doc.id]);

                return (
                  <article
                    key={doc.id}
                    data-testid={`document-card-${doc.id}`}
                    className="bg-surface border border-border-subtle rounded-lg p-gutter-lg flex flex-col justify-between gap-5 card-ambient-shadow"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-mono text-mono-sm ${meta.badgeClass}`}
                        >
                          {meta.spinning ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${meta.dotClass}`}
                            />
                          )}
                          {meta.label}
                        </span>

                        <span className="font-mono text-mono-sm text-foreground-subtle tabular-nums">
                          {doc.page_count > 0
                            ? `${doc.page_count} ${doc.page_count === 1 ? 'PAGE' : 'PAGES'}`
                            : 'PENDING'}
                        </span>
                      </div>

                      <div className="space-y-1">
                        <h3 className="font-title text-title-card text-on-surface line-clamp-2 break-words">
                          {doc.status === 'ready' ? (
                            <Link
                              to={`/documents/${doc.id}`}
                              className="hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                            >
                              {doc.title}
                            </Link>
                          ) : (
                            doc.title
                          )}
                        </h3>
                        <p className="font-mono text-mono-sm text-foreground-subtle">
                          Updated {formatTimestamp(doc.updated_at)}
                          {doc.retry_count > 0 ? ` • Retry #${doc.retry_count}` : ''}
                        </p>
                      </div>

                      {doc.processing_stage && doc.status !== 'failed' && (
                        <p className="text-body-sm text-foreground-muted">
                          {doc.processing_stage}
                        </p>
                      )}

                      {doc.status === 'failed' && doc.error_message && (
                        <div className="rounded-sm border border-red-200 bg-red-50 px-3 py-2 text-body-sm text-red-900">
                          {doc.error_message}
                        </div>
                      )}
                    </div>

                    <div className="pt-3 border-t border-border-subtle flex items-center justify-between gap-2">
                      {doc.status === 'failed' ? (
                        <button
                          type="button"
                          onClick={() => handleRetry(doc)}
                          disabled={isRetrying || isDeleting}
                          className="inline-flex items-center gap-1.5 bg-primary text-on-primary px-4 py-2 rounded-full font-label text-label-lg hover:bg-primary-hover disabled:opacity-60 transition-colors duration-state-change"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${isRetrying ? 'animate-spin' : ''}`}
                          />
                          {isRetrying ? 'Retrying...' : 'Retry'}
                        </button>
                      ) : doc.status === 'ready' ? (
                        <Link
                          to={`/documents/${doc.id}`}
                          data-testid={`open-reader-${doc.id}`}
                          className="inline-flex items-center gap-1.5 bg-primary text-on-primary px-4 py-2 rounded-full font-label text-label-lg hover:bg-primary-hover transition-colors duration-state-change"
                        >
                          <span>Open Reader</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </Link>
                      ) : (
                        <span className="font-mono text-mono-sm text-foreground-subtle">
                          Processing...
                        </span>
                      )}

                      <button
                        type="button"
                        aria-label={`Delete ${doc.title}`}
                        onClick={() => handleDelete(doc)}
                        disabled={isDeleting || isRetrying}
                        className="inline-flex items-center gap-1.5 text-body-sm text-foreground-muted hover:text-red-700 px-3 py-2 rounded-full hover:bg-red-50 disabled:opacity-60 transition-colors duration-state-change"
                      >
                        <Trash2 className="w-4 h-4" />
                        <span>{isDeleting ? 'Deleting...' : 'Delete'}</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
