import { ArrowUpRight, Sparkles } from 'lucide-react';
import type { DocumentSummaryItem } from '../../lib/documents';

interface SummaryTabProps {
  summary: DocumentSummaryItem | null;
  onJumpToPage: (pageNumber: number) => void;
}

export function SummaryTab({ summary, onJumpToPage }: SummaryTabProps) {
  if (!summary) {
    return (
      <div
        data-testid="summary-tab-panel"
        className="rounded-md border border-border-subtle bg-surface-secondary p-6 text-center text-body-sm text-foreground-muted"
      >
        AI summary is not available for this document yet.
      </div>
    );
  }

  return (
    <div data-testid="summary-tab-panel" className="space-y-6">
      <div className="flex items-center justify-between gap-2 pb-3 border-b border-border-subtle">
        <div className="inline-flex items-center gap-2 font-mono text-mono-sm text-foreground-subtle">
          <Sparkles className="w-3.5 h-3.5 text-scanner-laser" />
          SEPARATE TOPIC-ORGANIZED AI SUMMARY
        </div>
        <span className="font-mono text-[11px] text-foreground-subtle">
          Original text untouched
        </span>
      </div>

      {/* Executive Overview */}
      <section className="rounded-lg border border-border-subtle bg-surface-secondary p-5 space-y-2.5">
        <h3 className="font-mono text-mono-sm uppercase text-foreground-subtle">
          Document Overview
        </h3>
        <p className="text-body-md text-on-surface leading-relaxed whitespace-pre-wrap">
          {summary.overview}
        </p>
      </section>

      {/* Topic-by-Topic Breakdown */}
      <section className="space-y-3">
        <h3 className="font-headline text-title-card text-on-surface">
          Topic Breakdown
        </h3>
        <div className="space-y-3">
          {summary.topic_summaries.map((item, idx) => (
            <article
              key={`${item.topic_name}-${idx}`}
              className="rounded-lg border border-border-subtle bg-surface p-5 space-y-3"
            >
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <h4 className="font-title text-base font-semibold text-on-surface">
                  {item.topic_name}
                </h4>
                <div className="flex flex-wrap gap-1.5">
                  {item.page_numbers.map((pageNum) => (
                    <button
                      key={pageNum}
                      type="button"
                      onClick={() => onJumpToPage(pageNum)}
                      className="inline-flex items-center gap-0.5 font-mono text-[11px] px-2.5 py-1 rounded-full bg-surface-muted hover:bg-primary hover:text-on-primary text-on-surface transition-colors tabular-nums"
                    >
                      P.{pageNum}
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                  ))}
                </div>
              </div>
              <p className="text-body-sm text-foreground-muted leading-relaxed whitespace-pre-wrap">
                {item.summary}
              </p>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
