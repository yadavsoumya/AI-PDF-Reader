import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Loader2,
  MessageSquare,
  Send,
} from 'lucide-react';
import type { ChatMessageItem } from '../../lib/documents';

interface ChatTabProps {
  messages: ChatMessageItem[];
  sending: boolean;
  error: string | null;
  onSendQuestion: (question: string) => Promise<boolean>;
  onJumpToPage: (pageNumber: number) => void;
}

export function ChatTab({
  messages,
  sending,
  error,
  onSendQuestion,
  onJumpToPage,
}: ChatTabProps) {
  const [input, setInput] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  const submitQuestion = async () => {
    const trimmed = input.trim();
    if (!trimmed || sending) return;
    const ok = await onSendQuestion(trimmed);
    if (ok) {
      setInput('');
    }
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void submitQuestion();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitQuestion();
    }
  };

  return (
    <div
      data-testid="chat-tab-panel"
      className="flex flex-col h-[600px] space-y-4"
    >
      <div className="flex items-center justify-between gap-2 pb-3 border-b border-border-subtle shrink-0">
        <div className="inline-flex items-center gap-2 font-mono text-mono-sm text-foreground-subtle">
          <span className="w-1.5 h-1.5 rounded-full bg-scanner-laser" />
          PGVECTOR RAG CHAT • CITED ANSWERS
        </div>
        <span className="font-mono text-[11px] text-foreground-subtle tabular-nums">
          {messages.length} {messages.length === 1 ? 'MSG' : 'MSGS'}
        </span>
      </div>

      {/* Scrollable Message History */}
      <div className="flex-1 overflow-y-auto space-y-4 pr-1">
        {messages.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border-subtle bg-surface-secondary p-6 text-center space-y-2 my-6">
            <MessageSquare className="w-6 h-6 text-foreground-subtle mx-auto" />
            <p className="font-title text-base font-semibold text-on-surface">
              Ask a question about this PDF
            </p>
            <p className="text-body-sm text-foreground-muted max-w-md mx-auto">
              Questions are embedded in 768-d, matched strictly against this
              document&apos;s pgvector chunks, and answered with clickable page citations.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === 'user';
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[90%] rounded-lg px-4 py-3 space-y-2.5 ${
                    isUser
                      ? 'bg-primary text-on-primary'
                      : 'bg-surface-secondary border border-border-subtle text-on-surface'
                  }`}
                >
                  <div className="font-mono text-[10px] uppercase opacity-70">
                    {isUser ? 'You' : 'Gemini RAG'}
                  </div>

                  <p className="text-body-sm leading-relaxed whitespace-pre-wrap">
                    {msg.content}
                  </p>

                  {!isUser && msg.citations.length > 0 && (
                    <div className="pt-2 border-t border-border-subtle space-y-2">
                      <span className="font-mono text-[10px] uppercase text-foreground-subtle block">
                        Sources
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {msg.citations.map((cit, idx) => (
                          <button
                            key={`${cit.page_number}-${idx}`}
                            type="button"
                            data-testid={`citation-page-${cit.page_number}`}
                            onClick={() => onJumpToPage(cit.page_number)}
                            title={cit.snippet}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-surface border border-border-subtle hover:border-primary hover:bg-primary hover:text-on-primary font-mono text-[11px] text-on-surface transition-colors tabular-nums"
                          >
                            <span>Page {cit.page_number}</span>
                            {cit.topic_name && (
                              <span className="opacity-70 max-w-[130px] truncate">
                                • {cit.topic_name}
                              </span>
                            )}
                            <ArrowUpRight className="w-3 h-3 shrink-0" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {sending && (
          <div
            role="status"
            className="inline-flex items-center gap-2 rounded-lg border border-border-subtle bg-surface-secondary px-4 py-3 text-body-sm text-foreground-muted"
          >
            <Loader2 className="w-4 h-4 animate-spin text-scanner-laser" />
            <span>Searching pgvector chunks &amp; generating grounded answer...</span>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-red-300 bg-red-50 px-3.5 py-2.5 text-body-sm text-red-900 flex items-center gap-2 shrink-0"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Question Input Form */}
      <form
        onSubmit={handleSubmit}
        className="pt-2 border-t border-border-subtle space-y-2 shrink-0"
      >
        <label htmlFor="rag-question-input" className="visually-hidden">
          Ask a question about this PDF
        </label>
        <div className="flex items-end gap-2">
          <textarea
            id="rag-question-input"
            name="question"
            rows={2}
            value={input}
            disabled={sending}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask a question grounded in this PDF (Enter to send)..."
            className="flex-1 rounded-md border border-border-subtle bg-surface px-3.5 py-2.5 text-body-sm text-on-surface placeholder:text-foreground-subtle focus:outline-none focus:border-primary resize-y"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            data-testid="rag-send-btn"
            className="min-h-[44px] inline-flex items-center justify-center gap-1.5 bg-primary text-on-primary px-5 py-2.5 rounded-full font-label text-label-lg hover:bg-primary-hover disabled:opacity-50 transition-colors shrink-0"
          >
            {sending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
            <span>Ask</span>
          </button>
        </div>
      </form>
    </div>
  );
}
