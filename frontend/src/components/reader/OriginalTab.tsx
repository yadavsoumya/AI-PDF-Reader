import { ArrowUpRight } from 'lucide-react';
import type { DocumentPageItem } from '../../lib/documents';

interface OriginalTabProps {
  pages: DocumentPageItem[];
  currentPage: number;
  onJumpToPage: (pageNumber: number) => void;
}

export function OriginalTab({
  pages,
  currentPage,
  onJumpToPage,
}: OriginalTabProps) {
  const orderedPages = [...pages].sort((a, b) => a.page_number - b.page_number);

  return (
    <div data-testid="original-tab-panel" className="space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap pb-3 border-b border-border-subtle">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 font-mono text-mono-sm text-foreground-subtle">
            <span className="w-1.5 h-1.5 rounded-full bg-scanner-laser" />
            IMMUTABLE ORIGINAL TEXT • 1..{orderedPages.length}
          </div>
          <p className="text-body-sm text-foreground-muted">
            Verbatim extracted PDF pages in original reading order, preserving
            headings, paragraphs, and conclusion. Click any page to sync the PDF viewer.
          </p>
        </div>
      </div>

      {orderedPages.length === 0 ? (
        <div className="rounded-md border border-border-subtle bg-surface-secondary p-6 text-center text-body-sm text-foreground-muted">
          No extracted pages available for this document.
        </div>
      ) : (
        <div className="space-y-4">
          {orderedPages.map((page) => {
            const isCurrent = page.page_number === currentPage;
            const methodLabel =
              page.extraction_method === 'ocrmypdf_tesseract'
                ? 'OCR (Tesseract)'
                : 'PyMuPDF Native';

            return (
              <article
                key={page.page_number}
                data-testid={`original-page-${page.page_number}`}
                className={`rounded-lg border p-5 space-y-3 transition-colors duration-state-change ${
                  isCurrent
                    ? 'border-primary bg-surface shadow-sm'
                    : 'border-border-subtle bg-surface-secondary hover:border-foreground-subtle'
                }`}
              >
                <header className="flex items-center justify-between gap-3 pb-2.5 border-b border-border-subtle">
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`font-mono text-mono-sm px-2.5 py-0.5 rounded-full tabular-nums ${
                        isCurrent
                          ? 'bg-primary text-on-primary'
                          : 'bg-surface text-on-surface border border-border-subtle'
                      }`}
                    >
                      PAGE {String(page.page_number).padStart(2, '0')}
                    </span>
                    <span className="font-mono text-[11px] px-2 py-0.5 rounded-full bg-surface-muted text-foreground-muted">
                      {methodLabel}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => onJumpToPage(page.page_number)}
                    className="inline-flex items-center gap-1 font-mono text-mono-sm text-on-surface hover:underline"
                  >
                    Jump to page {page.page_number}
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </header>

                <div className="text-body-sm sm:text-body-md text-on-surface whitespace-pre-wrap leading-relaxed font-body">
                  {page.raw_text ? (
                    page.raw_text
                  ) : (
                    <span className="italic text-foreground-subtle">
                      (No selectable or OCR text recognized on this page.)
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
