import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, RotateCcw, Send, Sparkles, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { ResourceImage } from './CategoryArtwork';
import type { ResourceRecord } from '../shared/types';

interface AssistantMessage {
  role: 'user' | 'assistant';
  text: string;
  aiPowered?: boolean;
  aiProvider?: 'OpenRouter' | 'Qwen' | 'Gemini' | 'Campus Index';
  warning?: string;
  failedPrompt?: string;
  suggestions?: ResourceRecord[];
  quickNav?: Array<{ label: string; tab: string }>;
}

interface AssistantDrawerProps {
  open: boolean;
  onClose: () => void;
  onOpenResource: (id: number) => void;
  onNavigate?: (tab: string) => void;
}

const INITIAL_ASSISTANT_MESSAGE: AssistantMessage = {
  role: 'assistant',
  text: 'Ask me to find calculators, Arduino kits, lab equipment, or notes near your zone, check upcoming return deadlines, explain your trust level, or help draft a new listing.',
};

const STARTER_PROMPTS = [
  'Find a scientific calculator near me',
  'Show available Arduino boards',
  'What resources are trending?',
  'Explain my trust score',
  'What resources are due for return?',
  'Help me create a resource listing',
];

function inferNavActions(question: string): Array<{ label: string; tab: string }> {
  const q = question.toLowerCase();
  const actions: Array<{ label: string; tab: string }> = [];
  if (q.includes('create') || q.includes('list') || q.includes('upload')) {
    actions.push({ label: 'Open List Wizard', tab: 'list' });
  }
  if (q.includes('due') || q.includes('return') || q.includes('borrowing')) {
    actions.push({ label: 'Open Activity Center', tab: 'activity' });
  }
  if (q.includes('trust') || q.includes('score') || q.includes('level') || q.includes('connect')) {
    actions.push({ label: 'View Profile & Trust', tab: 'profile' });
  }
  if (q.includes('find') || q.includes('show') || q.includes('trending')) {
    actions.push({ label: 'Browse Explore', tab: 'explore' });
  }
  return actions;
}

function formatInlineBold(line: string): React.ReactNode[] {
  const parts = line.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={i} className="font-semibold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

function renderAssistantText(text: string, isUser: boolean): React.ReactNode {
  if (isUser) return text;
  const lines = text.split('\n');
  return (
    <div className="space-y-1">
      {lines.map((rawLine, idx) => {
        const trimmed = rawLine.trim();
        if (!trimmed) return <div key={idx} className="h-1" />;
        const bulletMatch = trimmed.match(/^(?:\*|-)\s+(.*)$/);
        if (bulletMatch) {
          return (
            <div key={idx} className="flex items-start gap-1.5 pl-2">
              <span className="text-indigo-700 font-bold leading-relaxed">•</span>
              <span>{formatInlineBold(bulletMatch[1])}</span>
            </div>
          );
        }
        return <p key={idx}>{formatInlineBold(trimmed)}</p>;
      })}
    </div>
  );
}

export function AssistantDrawer({ open, onClose, onOpenResource, onNavigate }: AssistantDrawerProps) {
  const [messages, setMessages] = useState<AssistantMessage[]>([INITIAL_ASSISTANT_MESSAGE]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const feedRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [messages, loading]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const ask = async (question: string) => {
    const q = question.trim();
    if (!q || loading) return;
    const priorTurns = messages
      .slice(1)
      .slice(-8)
      .map((m) => ({ role: m.role, text: m.text }));
    setMessages((prev) => [...prev, { role: 'user', text: q }]);
    setInput('');
    setLoading(true);
    try {
      const res = await apiFetch<{
        reply: string;
        aiPowered?: boolean;
        aiProvider?: 'OpenRouter' | 'Qwen' | 'Gemini' | 'Campus Index';
        warning?: string;
        suggestedResources: ResourceRecord[];
      }>('/api/ai/assistant', {
        method: 'POST',
        body: { question: q, history: priorTurns },
      });
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: res.reply,
          aiPowered: res.aiPowered,
          aiProvider: res.aiProvider,
          warning: res.warning,
          suggestions: res.suggestedResources,
          quickNav: inferNavActions(q),
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: err instanceof Error ? err.message : 'Assistant could not respond.',
          failedPrompt: q,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/35 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="CampusLoop AI Assistant"
      onClick={onClose}
    >
      <div
        className="bg-white border-l border-slate-200 w-full max-w-md h-full flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-indigo-900 text-teal-300 flex items-center justify-center">
              <Sparkles className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-slate-900">CampusLoop AI Assistant</h2>
              <p className="text-[11px] text-slate-500">Live inventory, trust rules & schedule helper</p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            {messages.length > 1 && (
              <button
                type="button"
                onClick={() => setMessages([INITIAL_ASSISTANT_MESSAGE])}
                aria-label="Clear chat"
                title="Reset conversation"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/70"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close AI Assistant"
              className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/70"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div ref={feedRef} className="flex-1 p-4 space-y-4 overflow-y-auto">
          <div className="flex flex-wrap gap-1.5">
            {STARTER_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={loading}
                onClick={() => void ask(prompt)}
                className="text-left text-[11px] font-medium px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg hover:bg-indigo-50 hover:border-indigo-300 text-slate-700 transition-colors disabled:opacity-50"
              >
                {prompt}
              </button>
            ))}
          </div>

          {messages.map((m, idx) => (
            <div key={idx} className={`space-y-2 ${m.role === 'user' ? 'text-right' : 'text-left'}`}>
              <div
                className={`inline-block text-left text-xs leading-relaxed px-3.5 py-2.5 rounded-xl max-w-[92%] ${
                  m.role === 'user'
                    ? 'bg-indigo-900 text-white whitespace-pre-wrap'
                    : m.failedPrompt
                      ? 'bg-red-50 text-red-900 border border-red-200'
                      : 'bg-slate-100 text-slate-800 border border-slate-200'
                }`}
              >
                {renderAssistantText(m.text, m.role === 'user')}
                {m.failedPrompt && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void ask(m.failedPrompt!)}
                    className="mt-2 px-2.5 py-1 text-[11px] font-semibold bg-white border border-red-300 text-red-800 rounded-md hover:bg-red-100/60 inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    <RotateCcw className="w-3 h-3" /> Retry
                  </button>
                )}
                {m.role === 'assistant' && idx > 0 && typeof m.aiPowered === 'boolean' && (
                  <span className="block mt-1.5 text-[10px] font-medium text-slate-500">
                    {m.aiPowered ? `Powered by ${m.aiProvider ?? 'AI'} · grounded in CampusLoop data` : 'Grounded via Campus Index'}
                    {m.warning ? ` · ${m.warning}` : ''}
                  </span>
                )}
              </div>

              {m.quickNav && m.quickNav.length > 0 && onNavigate && (
                <div className="flex flex-wrap gap-1.5">
                  {m.quickNav.map((nav) => (
                    <button
                      key={nav.tab}
                      type="button"
                      onClick={() => {
                        onNavigate(nav.tab);
                        onClose();
                      }}
                      className="px-2.5 py-1 text-[11px] font-semibold bg-teal-50 text-teal-900 border border-teal-200 rounded-lg hover:bg-teal-100 inline-flex items-center gap-1"
                    >
                      {nav.label} <ArrowRight className="w-3 h-3" />
                    </button>
                  ))}
                </div>
              )}

              {m.suggestions && m.suggestions.length > 0 && (
                <div className="space-y-1.5">
                  {m.suggestions.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenResource(s.id);
                      }}
                      className="w-full text-left p-2 bg-white border border-slate-200 rounded-lg hover:border-indigo-400 text-xs flex items-center justify-between gap-2.5 transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <ResourceImage
                          src={s.images[0]}
                          alt={s.title}
                          category={s.categoryName}
                          className="w-11 h-11 rounded-md object-cover shrink-0 border border-slate-200"
                          compact
                        />
                        <div className="min-w-0">
                          <span className="font-semibold text-slate-900 truncate block">{s.title}</span>
                          <span className="text-[11px] text-slate-500 truncate block">
                            {s.location} · {s.ownerName}
                          </span>
                        </div>
                      </div>
                      <span className="text-indigo-800 font-semibold shrink-0 tabular-nums">{s.matchScore}%</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
          {loading && (
            <div className="inline-flex items-center gap-2 text-xs text-slate-600 bg-slate-100 border border-slate-200 px-3 py-2 rounded-xl">
              <span className="w-3.5 h-3.5 rounded-full border-2 border-indigo-200 border-t-indigo-700 animate-spin" />
              <span>Checking live campus inventory...</span>
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void ask(input);
          }}
          className="p-4 border-t border-slate-200 flex gap-2 bg-slate-50/70"
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about items, due dates, or trust rules..."
            aria-label="Ask CampusLoop AI Assistant"
            className="flex-1 px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
          />
          <button
            type="submit"
            disabled={loading}
            className="px-3.5 py-2 bg-indigo-900 text-white rounded-lg hover:bg-indigo-800 disabled:opacity-50"
            aria-label="Send question"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
