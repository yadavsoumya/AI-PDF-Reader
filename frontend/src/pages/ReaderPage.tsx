import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Loader2,
  MessageSquare,
  Sparkles,
} from 'lucide-react';
import { BrandMark } from '../components/common/BrandMark';
import { ChatTab } from '../components/reader/ChatTab';
import { OriginalTab } from '../components/reader/OriginalTab';
import {
  PdfCanvasViewer,
  type PdfCanvasViewerHandle,
} from '../components/reader/PdfCanvasViewer';
import { SummaryTab } from '../components/reader/SummaryTab';
import { TopicFolderGrid } from '../components/reader/TopicFolderGrid';
import { useAuth } from '../context/AuthContext';
import {
  askDocumentQuestion,
  getDocumentChatHistory,
  getDocumentDetail,
  getDocumentOriginal,
  getDocumentSummary,
  getDocumentTopics,
  type ChatMessageItem,
  type DocumentDetailItem,
  type DocumentPageItem,
  type DocumentSummaryItem,
  type TopicFolderItem,
} from '../lib/documents';
import { trackEvent } from '../lib/posthog';

type ReaderTab = 'original' | 'summary' | 'chat';

const READER_TABS: Array<{
  id: ReaderTab;
  label: string;
  testId: string;
}> = [
  { id: 'original', label: 'Original', testId: 'reader-tab-original' },
  { id: 'summary', label: 'AI Summary', testId: 'reader-tab-summary' },
  { id: 'chat', label: 'AI Chat', testId: 'reader-tab-chat' },
];

function getErrorMessage(err: unknown, fallback: string): string {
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

export function ReaderPage() {
  const { id } = useParams<{ id: string }>();
  const { user, signOut } = useAuth();
  const navigate = useNavigate();

  const pdfViewerRef = useRef<PdfCanvasViewerHandle>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const trackedOpenRef = useRef<string | null>(null);

  const [doc, setDoc] = useState<DocumentDetailItem | null>(null);
  const [pages, setPages] = useState<DocumentPageItem[]>([]);
  const [topics, setTopics] = useState<TopicFolderItem[]>([]);
  const [summary, setSummary] = useState<DocumentSummaryItem | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessageItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ReaderTab>('original');
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState<number>(1);

  const [sendingChat, setSendingChat] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;

    const loadWorkspace = async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const detail = await getDocumentDetail(id);
        if (cancelled) return;
        setDoc(detail);

        if (trackedOpenRef.current !== id) {
          trackedOpenRef.current = id;
          trackEvent('document_opened', {
            document_id: id,
            status: detail.status,
            page_count: detail.page_count,
          });
        }

        if (detail.status === 'ready') {
          const [origRes, topicsRes, summaryRes, chatRes] = await Promise.all([
            getDocumentOriginal(id),
            getDocumentTopics(id),
            getDocumentSummary(id).catch(() => null),
            getDocumentChatHistory(id).catch(() => []),
          ]);
          if (cancelled) return;
          setPages(origRes.pages);
          setTopics(topicsRes);
          setSummary(summaryRes);
          setChatMessages(chatRes);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            getErrorMessage(err, 'Unable to load this PDF reader workspace.'),
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadWorkspace();

    return () => {
      cancelled = true;
    };
  }, [id]);

  const handleSignOut = async () => {
    await signOut();
    navigate('/', { replace: true });
  };

  const handleJumpToPage = (pageNumber: number) => {
    setCurrentPage(pageNumber);
    pdfViewerRef.current?.jumpToPage(pageNumber);
  };

  const handleSelectTopic = (topic: TopicFolderItem | null) => {
    setSelectedTopicId(topic ? topic.id : null);
    if (topic && id) {
      trackEvent('topic_folder_clicked', {
        document_id: id,
        topic_id: topic.id,
        topic_name: topic.name,
      });
    }
  };

  const handleSwitchTab = (nextTab: ReaderTab) => {
    setActiveTab(nextTab);
    if (id) {
      trackEvent('reader_tab_switched', {
        document_id: id,
        tab: nextTab,
      });
    }
  };

  const handleTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const nextIdx = (index + delta + READER_TABS.length) % READER_TABS.length;
    handleSwitchTab(READER_TABS[nextIdx].id);
    tabRefs.current[nextIdx]?.focus();
  };

  const handleSendQuestion = async (question: string): Promise<boolean> => {
    if (!id) return false;
    setSendingChat(true);
    setChatError(null);
    trackEvent('rag_question_asked', { document_id: id });

    try {
      const response = await askDocumentQuestion(id, question);
      const nowIso = new Date().toISOString();
      setChatMessages((prev) => [
        ...prev,
        {
          id: response.user_message_id ?? `user-${Date.now()}`,
          document_id: id,
          role: 'user',
          content: question,
          citations: [],
          created_at: nowIso,
        },
        {
          id: response.assistant_message_id ?? `assistant-${Date.now()}`,
          document_id: id,
          role: 'assistant',
          content: response.answer,
          citations: response.citations,
          created_at: nowIso,
        },
      ]);
      return true;
    } catch (err) {
      setChatError(
        getErrorMessage(err, 'Failed to generate RAG answer. Please try again.'),
      );
      return false;
    } finally {
      setSendingChat(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface font-body antialiased">
      {/* Top Reader Navigation Bar */}
      <header className="sticky top-0 z-40 bg-surface/85 backdrop-blur-md border-b border-border-subtle">
        <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg lg:px-gutter-xl h-16 flex items-center justify-between gap-gutter-md">
          <div className="flex items-center gap-4 min-w-0">
            <Link
              to="/dashboard"
              data-testid="back-to-library"
              className="inline-flex items-center gap-1.5 text-body-sm font-medium text-foreground-muted hover:text-on-surface px-3 py-1.5 rounded-full border border-border-subtle bg-surface-secondary hover:bg-surface-muted transition-colors shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Library</span>
            </Link>

            <Link
              to="/"
              className="hidden sm:inline-flex items-center gap-2 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
            >
              <BrandMark variant="dark" />
            </Link>

            {doc && (
              <div className="min-w-0 flex items-center gap-2.5">
                <h1 className="font-headline text-base sm:text-title-card text-on-surface truncate">
                  {doc.title}
                </h1>
                {doc.page_count > 0 && (
                  <span className="hidden md:inline-block font-mono text-mono-sm px-2.5 py-0.5 rounded-full bg-surface-muted text-foreground-muted shrink-0 tabular-nums">
                    {doc.page_count} {doc.page_count === 1 ? 'PAGE' : 'PAGES'}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-gutter-md shrink-0">
            <span className="hidden lg:inline-block font-mono text-mono-sm text-foreground-muted bg-surface-muted px-3 py-1 rounded-full">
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

      <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-md sm:px-gutter-lg lg:px-gutter-xl py-8 space-y-8">
        {loading ? (
          <div className="py-20 flex flex-col items-center justify-center gap-3 text-foreground-muted">
            <Loader2 className="w-6 h-6 animate-spin text-scanner-laser" />
            <span className="font-mono text-mono-sm">
              LOADING READER WORKSPACE...
            </span>
          </div>
        ) : loadError || !doc ? (
          <div
            role="alert"
            className="max-w-lg mx-auto rounded-lg border border-red-200 bg-red-50 p-6 space-y-4 text-red-900"
          >
            <div className="flex items-center gap-2 font-semibold">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <span>Unable to open document</span>
            </div>
            <p className="text-body-sm">
              {loadError ?? 'The requested document could not be found.'}
            </p>
            <Link
              to="/dashboard"
              className="inline-flex items-center gap-1.5 bg-primary text-on-primary px-5 py-2.5 rounded-full font-label text-label-lg"
            >
              Return to Library
            </Link>
          </div>
        ) : doc.status !== 'ready' ? (
          <div className="max-w-lg mx-auto rounded-lg border border-border-subtle bg-surface-secondary p-6 space-y-4">
            <div className="inline-flex items-center gap-2 font-mono text-mono-sm text-foreground-muted">
              <Loader2 className="w-4 h-4 animate-spin text-scanner-laser" />
              STATUS: {doc.status.toUpperCase()}
            </div>
            <p className="text-body-md text-on-surface font-semibold">
              {doc.processing_stage || 'Document is still processing.'}
            </p>
            {doc.error_message && (
              <p className="text-body-sm text-red-700">{doc.error_message}</p>
            )}
            <Link
              to="/dashboard"
              className="inline-flex items-center gap-1.5 bg-primary text-on-primary px-5 py-2.5 rounded-full font-label text-label-lg"
            >
              Back to Library
            </Link>
          </div>
        ) : (
          <>
            {/* Dynamic Topic Folders Grid */}
            <TopicFolderGrid
              topics={topics}
              pages={pages}
              selectedTopicId={selectedTopicId}
              onSelectTopic={handleSelectTopic}
              onJumpToPage={handleJumpToPage}
            />

            {/* Split Reader Workspace: PDF.js Viewer + Original / AI Summary / AI Chat */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
              {/* Left 6 Cols: Real PDF.js Canvas Renderer */}
              <div className="lg:col-span-6">
                <PdfCanvasViewer
                  ref={pdfViewerRef}
                  signedUrl={doc.signed_url}
                  currentPage={currentPage}
                  onPageChange={setCurrentPage}
                />
              </div>

              {/* Right 6 Cols: Three Clearly Separated Reader Sections */}
              <section
                aria-label="Document Intelligence Tabs"
                className="lg:col-span-6 bg-surface border border-border-subtle rounded-lg p-gutter-lg card-ambient-shadow space-y-5 lg:h-[720px] flex flex-col"
              >
                <div
                  role="tablist"
                  aria-label="Reader Sections"
                  className="grid grid-cols-3 gap-1 bg-surface-muted p-1 rounded-full shrink-0"
                >
                  {READER_TABS.map((tab, idx) => {
                    const isActive = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        ref={(el) => {
                          tabRefs.current[idx] = el;
                        }}
                        id={`tab-${tab.id}`}
                        role="tab"
                        aria-selected={isActive}
                        aria-controls={`panel-${tab.id}`}
                        tabIndex={isActive ? 0 : -1}
                        data-testid={tab.testId}
                        type="button"
                        onClick={() => handleSwitchTab(tab.id)}
                        onKeyDown={(e) => handleTabKeyDown(e, idx)}
                        className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-full font-label text-label-lg transition-colors duration-state-change ${
                          isActive
                            ? 'bg-primary text-on-primary'
                            : 'text-foreground-muted hover:text-on-surface'
                        }`}
                      >
                        {tab.id === 'original' && <BookOpen className="w-3.5 h-3.5" />}
                        {tab.id === 'summary' && <Sparkles className="w-3.5 h-3.5" />}
                        {tab.id === 'chat' && <MessageSquare className="w-3.5 h-3.5" />}
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div
                  id={`panel-${activeTab}`}
                  role="tabpanel"
                  aria-labelledby={`tab-${activeTab}`}
                  className="flex-1 overflow-y-auto pr-1"
                >
                  {activeTab === 'original' && (
                    <OriginalTab
                      pages={pages}
                      currentPage={currentPage}
                      onJumpToPage={handleJumpToPage}
                    />
                  )}

                  {activeTab === 'summary' && (
                    <SummaryTab
                      summary={summary}
                      onJumpToPage={handleJumpToPage}
                    />
                  )}

                  {activeTab === 'chat' && (
                    <ChatTab
                      messages={chatMessages}
                      sending={sendingChat}
                      error={chatError}
                      onSendQuestion={handleSendQuestion}
                      onJumpToPage={handleJumpToPage}
                    />
                  )}
                </div>
              </section>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
