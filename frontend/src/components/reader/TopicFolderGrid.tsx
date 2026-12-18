import { FolderOpen, ArrowUpRight, X } from 'lucide-react';
import type { DocumentPageItem, TopicFolderItem } from '../../lib/documents';

interface TopicFolderGridProps {
  topics: TopicFolderItem[];
  pages: DocumentPageItem[];
  selectedTopicId: string | null;
  onSelectTopic: (topic: TopicFolderItem | null) => void;
  onJumpToPage: (pageNumber: number) => void;
}

export function TopicFolderGrid({
  topics,
  pages,
  selectedTopicId,
  onSelectTopic,
  onJumpToPage,
}: TopicFolderGridProps) {
  const selectedTopic =
    topics.find((topic) => topic.id === selectedTopicId) ?? null;

  const matchingPages = selectedTopic
    ? pages
        .filter((p) => selectedTopic.page_numbers.includes(p.page_number))
        .sort((a, b) => a.page_number - b.page_number)
    : [];

  return (
    <section aria-labelledby="topic-folders-heading" className="space-y-4">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="space-y-1">
          <h2
            id="topic-folders-heading"
            className="font-headline text-headline-subsection text-on-surface"
          >
            Dynamic Topic Folders
          </h2>
          <p className="text-body-sm text-foreground-muted">
            Detected dynamically from this PDF&apos;s actual sections and headings.
            Select a folder to inspect its excerpt and jump to referenced pages.
          </p>
        </div>
        <span className="font-mono text-mono-sm text-foreground-subtle bg-surface-muted px-3 py-1 rounded-full tabular-nums">
          {topics.length} {topics.length === 1 ? 'TOPIC' : 'TOPICS'}
        </span>
      </div>

      {topics.length === 0 ? (
        <div className="rounded-lg border border-border-subtle bg-surface-secondary p-gutter-lg text-body-sm text-foreground-muted">
          No topic folders detected for this document.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-gutter-md">
          {topics.map((topic, idx) => {
            const isSelected = topic.id === selectedTopicId;
            return (
              <button
                key={topic.id}
                type="button"
                data-testid={`topic-folder-${topic.id}`}
                aria-pressed={isSelected}
                onClick={() => onSelectTopic(isSelected ? null : topic)}
                className={`text-left rounded-lg border p-gutter-md transition-colors duration-state-change flex flex-col justify-between gap-3 ${
                  isSelected
                    ? 'bg-primary text-on-primary border-primary card-ambient-shadow'
                    : 'bg-surface border-border-subtle text-on-surface hover:border-primary hover:bg-surface-secondary'
                }`}
              >
                <div className="space-y-2 w-full">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-mono-sm opacity-75 tabular-nums">
                      <FolderOpen className="w-3.5 h-3.5 text-scanner-laser" />
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <div className="flex flex-wrap gap-1 justify-end">
                      {topic.page_numbers.slice(0, 4).map((pageNum) => (
                        <span
                          key={pageNum}
                          className={`font-mono text-[11px] px-2 py-0.5 rounded-full tabular-nums ${
                            isSelected
                              ? 'bg-white/15 text-on-primary'
                              : 'bg-surface-muted text-foreground-muted'
                          }`}
                        >
                          P.{pageNum}
                        </span>
                      ))}
                      {topic.page_numbers.length > 4 && (
                        <span
                          className={`font-mono text-[11px] px-2 py-0.5 rounded-full ${
                            isSelected
                              ? 'bg-white/15 text-on-primary'
                              : 'bg-surface-muted text-foreground-muted'
                          }`}
                        >
                          +{topic.page_numbers.length - 4}
                        </span>
                      )}
                    </div>
                  </div>

                  <h3 className="font-title text-base font-semibold leading-snug line-clamp-2">
                    {topic.name}
                  </h3>

                  {topic.description && (
                    <p
                      className={`text-body-sm line-clamp-2 ${
                        isSelected ? 'text-on-footer-surface' : 'text-foreground-muted'
                      }`}
                    >
                      {topic.description}
                    </p>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Dedicated Selected Topic Folder Panel */}
      {selectedTopic && (
        <div
          data-testid="selected-topic-panel"
          className="rounded-lg border border-primary bg-surface-secondary p-gutter-lg space-y-4 card-ambient-shadow"
        >
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 font-mono text-mono-sm text-foreground-subtle">
                <span className="w-1.5 h-1.5 rounded-full bg-scanner-laser" />
                FOLDER CONTENT &amp; REFERENCES
              </div>
              <h3 className="font-title text-title-card text-on-surface">
                {selectedTopic.name}
              </h3>
              {selectedTopic.description && (
                <p className="text-body-sm text-foreground-muted">
                  {selectedTopic.description}
                </p>
              )}
            </div>

            <button
              type="button"
              aria-label="Close topic folder details"
              onClick={() => onSelectTopic(null)}
              className="p-1.5 rounded-full border border-border-subtle bg-surface hover:bg-surface-muted text-foreground-muted hover:text-on-surface transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="rounded-md border border-border-subtle bg-surface p-4 space-y-1.5">
            <span className="font-mono text-mono-sm text-foreground-subtle block">
              EXTRACTED REFERENCE EXCERPT
            </span>
            <p className="text-body-sm text-on-surface whitespace-pre-wrap leading-relaxed">
              {selectedTopic.content_excerpt}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-mono-sm text-foreground-muted mr-1">
              Jump to PDF page:
            </span>
            {selectedTopic.page_numbers.map((pageNum) => (
              <button
                key={pageNum}
                type="button"
                onClick={() => onJumpToPage(pageNum)}
                className="inline-flex items-center gap-1 bg-primary text-on-primary px-3 py-1.5 rounded-full font-mono text-mono-sm hover:bg-primary-hover transition-colors"
              >
                Page {pageNum}
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            ))}
          </div>

          {matchingPages.length > 0 && (
            <div className="space-y-3 pt-2 border-t border-border-subtle">
              <span className="font-mono text-mono-sm text-foreground-subtle block">
                MATCHING IMMUTABLE EXTRACTED PAGES
              </span>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-64 overflow-y-auto pr-1">
                {matchingPages.map((page) => (
                  <div
                    key={page.page_number}
                    className="rounded-md border border-border-subtle bg-surface p-3.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-mono-sm font-semibold text-on-surface">
                        Page {page.page_number}
                      </span>
                      <button
                        type="button"
                        onClick={() => onJumpToPage(page.page_number)}
                        className="font-mono text-[11px] text-primary hover:underline inline-flex items-center gap-1"
                      >
                        Open in viewer
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    </div>
                    <p className="text-body-sm text-foreground-muted whitespace-pre-wrap line-clamp-5">
                      {page.raw_text || '(No selectable text on this page)'}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
