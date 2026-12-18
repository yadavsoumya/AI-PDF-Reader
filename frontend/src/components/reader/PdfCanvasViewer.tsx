import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  FileWarning,
  Loader2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfCanvasViewerHandle {
  jumpToPage: (pageNumber: number) => void;
}

interface PdfCanvasViewerProps {
  signedUrl: string | null;
  currentPage: number;
  onPageChange: (page: number) => void;
  onTotalPagesLoaded?: (count: number) => void;
}

const MIN_ZOOM = 0.6;
const MAX_ZOOM = 2.2;
const ZOOM_STEP = 0.2;

export const PdfCanvasViewer = forwardRef<
  PdfCanvasViewerHandle,
  PdfCanvasViewerProps
>(function PdfCanvasViewer(
  { signedUrl, currentPage, onPageChange, onTotalPagesLoaded },
  ref,
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);

  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState<number>(0);
  const [zoom, setZoom] = useState<number>(1.1);
  const [loadingPdf, setLoadingPdf] = useState<boolean>(false);
  const [renderingPage, setRenderingPage] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const jumpToPage = useCallback(
    (pageNumber: number) => {
      const upperBound = numPages > 0 ? numPages : Math.max(1, pageNumber);
      const clamped = Math.max(1, Math.min(pageNumber, upperBound));
      onPageChange(clamped);
      containerRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      });
    },
    [numPages, onPageChange],
  );

  useImperativeHandle(ref, () => ({ jumpToPage }), [jumpToPage]);

  // Load PDFDocumentProxy when signedUrl changes
  useEffect(() => {
    if (!signedUrl) {
      setPdfDoc(null);
      setNumPages(0);
      setPdfError(null);
      return;
    }

    let cancelled = false;
    const loadingTask = pdfjsLib.getDocument({ url: signedUrl });

    setLoadingPdf(true);
    setPdfError(null);

    loadingTask.promise
      .then((doc) => {
        if (cancelled) {
          void doc.cleanup();
          return;
        }
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        onTotalPagesLoaded?.(doc.numPages);
        setLoadingPdf(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Unable to load PDF preview from Storage.';
        setPdfError(message);
        setLoadingPdf(false);
      });

    return () => {
      cancelled = true;
      void loadingTask.destroy();
    };
  }, [signedUrl, onTotalPagesLoaded]);

  // Render active page to canvas
  useEffect(() => {
    if (!pdfDoc || !canvasRef.current || numPages === 0) return;

    const safePage = Math.max(1, Math.min(currentPage, numPages));
    let cancelled = false;

    const renderPage = async () => {
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
      }

      setRenderingPage(true);
      try {
        const page = await pdfDoc.getPage(safePage);
        if (cancelled || !canvasRef.current) return;

        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const viewport = page.getViewport({ scale: zoom });
        const dpr = window.devicePixelRatio || 1;

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const transform = dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined;
        const task = page.render({
          canvas,
          canvasContext: ctx,
          viewport,
          transform,
        });
        renderTaskRef.current = task;
        await task.promise;
      } catch (err: unknown) {
        if (err instanceof pdfjsLib.RenderingCancelledException) {
          return;
        }
        if (!cancelled) {
          setPdfError(
            err instanceof Error
              ? err.message
              : 'Failed to render PDF page on canvas.',
          );
        }
      } finally {
        if (!cancelled) {
          setRenderingPage(false);
        }
      }
    };

    void renderPage();

    return () => {
      cancelled = true;
      renderTaskRef.current?.cancel();
    };
  }, [pdfDoc, currentPage, numPages, zoom]);

  const safeCurrent = numPages > 0 ? Math.min(currentPage, numPages) : currentPage;

  return (
    <section
      ref={containerRef}
      aria-label="PDF Document Viewer"
      data-testid="pdf-canvas-viewer"
      className="bg-surface border border-border-subtle rounded-lg overflow-hidden flex flex-col card-ambient-shadow h-[720px]"
    >
      {/* Top Toolbar */}
      <div className="bg-primary text-on-primary px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-scanner-laser shrink-0" />
          <span className="font-mono text-mono-sm">PDF.JS CANVAS</span>
          {renderingPage && (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-scanner-laser" />
          )}
        </div>

        {/* Page Navigation */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="Previous page"
            data-testid="pdf-prev-page"
            disabled={safeCurrent <= 1 || loadingPdf || numPages === 0}
            onClick={() => jumpToPage(safeCurrent - 1)}
            className="p-1.5 rounded-sm bg-white/10 hover:bg-white/20 disabled:opacity-40 transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <span
            data-testid="pdf-page-indicator"
            className="font-mono text-mono-sm px-2.5 tabular-nums"
          >
            Page {numPages > 0 ? safeCurrent : '—'} / {numPages > 0 ? numPages : '—'}
          </span>

          <button
            type="button"
            aria-label="Next page"
            data-testid="pdf-next-page"
            disabled={numPages === 0 || safeCurrent >= numPages || loadingPdf}
            onClick={() => jumpToPage(safeCurrent + 1)}
            className="p-1.5 rounded-sm bg-white/10 hover:bg-white/20 disabled:opacity-40 transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {/* Zoom Controls */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Zoom out"
            disabled={zoom <= MIN_ZOOM}
            onClick={() =>
              setZoom((z) => Math.max(MIN_ZOOM, Number((z - ZOOM_STEP).toFixed(2))))
            }
            className="p-1.5 rounded-sm bg-white/10 hover:bg-white/20 disabled:opacity-40 transition-colors"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Reset zoom"
            onClick={() => setZoom(1.1)}
            className="font-mono text-mono-sm px-2 py-1 rounded-sm hover:bg-white/15 tabular-nums transition-colors"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            aria-label="Zoom in"
            disabled={zoom >= MAX_ZOOM}
            onClick={() =>
              setZoom((z) => Math.min(MAX_ZOOM, Number((z + ZOOM_STEP).toFixed(2))))
            }
            className="p-1.5 rounded-sm bg-white/10 hover:bg-white/20 disabled:opacity-40 transition-colors"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Scrollable Canvas Stage */}
      <div className="flex-1 overflow-auto bg-zinc-100 p-4 sm:p-6 flex items-start justify-center">
        {!signedUrl ? (
          <div className="m-auto text-center max-w-xs space-y-2 text-foreground-muted">
            <FileWarning className="w-7 h-7 mx-auto text-foreground-subtle" />
            <p className="text-body-sm font-semibold text-on-surface">
              Signed PDF URL unavailable
            </p>
            <p className="text-body-sm">
              Original extracted pages remain readable in the Original tab.
            </p>
          </div>
        ) : loadingPdf ? (
          <div role="status" className="m-auto flex items-center gap-2.5 text-foreground-muted">
            <Loader2 className="w-5 h-5 animate-spin text-scanner-laser" />
            <span className="font-mono text-mono-sm">LOADING PDF DOCUMENT...</span>
          </div>
        ) : pdfError ? (
          <div
            role="alert"
            className="m-auto max-w-sm rounded-md border border-red-200 bg-red-50 p-4 text-body-sm text-red-900 flex items-start gap-2.5"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{pdfError}</span>
          </div>
        ) : (
          <div className="bg-white shadow-md border border-border-subtle rounded-sm overflow-hidden">
            <canvas ref={canvasRef} className="block" />
          </div>
        )}
      </div>
    </section>
  );
});
