import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Ban, Flag, MessageSquare, RotateCcw, Search, Send } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { EmptyStateCard } from './ui/Primitives';
import { useFeedback } from './ui/ToastProvider';
import type { UserSummary } from '../shared/types';

interface ConversationRow {
  id: number;
  resource_id: number | null;
  resource_title: string | null;
  participant_a_id: number;
  participant_b_id: number;
  a_name: string;
  b_name: string;
  last_message: string | null;
  unread_count: number;
  blocked_by_id: number | null;
}

interface MessageRow {
  id: number;
  sender_id: number;
  sender_name: string;
  body: string;
  read_at: string | null;
  created_at: string;
}

interface MessagesViewProps {
  user: UserSummary;
  initialConversationId?: number | null;
  onUnreadUpdated: () => void;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

export function MessagesView({ user, initialConversationId, onUnreadUpdated }: MessagesViewProps) {
  const { pushToast, confirmAction } = useFeedback();
  const [conversations, setConversations] = useState<ConversationRow[]>([]);
  const [activeId, setActiveId] = useState<number | null>(initialConversationId ?? null);
  const [mobileShowChat, setMobileShowChat] = useState<boolean>(Boolean(initialConversationId));
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [body, setBody] = useState('');
  const [threadSearch, setThreadSearch] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const loadConversations = async () => {
    try {
      const res = await apiFetch<{ conversations: ConversationRow[] }>('/api/conversations');
      setConversations(res.conversations);
      if (!activeId && res.conversations.length > 0) {
        setActiveId(initialConversationId ?? res.conversations[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load conversations.');
    } finally {
      setLoading(false);
    }
  };

  const loadMessages = async (convId: number) => {
    try {
      const res = await apiFetch<{ messages: MessageRow[] }>(`/api/conversations/${convId}/messages`);
      setMessages(res.messages);
      onUnreadUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load messages.');
    }
  };

  useEffect(() => {
    void loadConversations();
  }, [user.id]);

  useEffect(() => {
    if (initialConversationId) {
      setActiveId(initialConversationId);
      setMobileShowChat(true);
    }
  }, [initialConversationId]);

  useEffect(() => {
    if (!activeId) return;
    void loadMessages(activeId);
    const timer = setInterval(() => {
      void loadMessages(activeId);
    }, 5000);
    return () => clearInterval(timer);
  }, [activeId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, activeId]);

  const activeConv = conversations.find((c) => c.id === activeId);

  const filteredConversations = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    return conversations.filter((c) => {
      if (unreadOnly && c.unread_count <= 0) return false;
      if (!q) return true;
      const peer = c.participant_a_id === user.id ? c.b_name : c.a_name;
      return (
        peer.toLowerCase().includes(q) ||
        (c.resource_title ?? '').toLowerCase().includes(q) ||
        (c.last_message ?? '').toLowerCase().includes(q)
      );
    });
  }, [conversations, threadSearch, unreadOnly, user.id]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeId || !body.trim()) return;
    setError('');
    try {
      await apiFetch(`/api/conversations/${activeId}/messages`, {
        method: 'POST',
        body: { body },
      });
      setBody('');
      await loadMessages(activeId);
      await loadConversations();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send message.');
    }
  };

  const handleBlock = async () => {
    if (!activeId) return;
    const ok = await confirmAction({
      title: 'Block this conversation?',
      message: 'Neither participant will be able to send additional messages in this thread until unblocked.',
      confirmLabel: 'Block Conversation',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await apiFetch(`/api/conversations/${activeId}/block`, { method: 'POST' });
      pushToast('Conversation blocked.', 'info');
      await loadConversations();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not block conversation.', 'error');
    }
  };

  const handleUnblock = async () => {
    if (!activeId) return;
    try {
      await apiFetch(`/api/conversations/${activeId}/unblock`, { method: 'POST' });
      pushToast('Conversation unblocked.', 'success');
      await loadConversations();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not unblock conversation.', 'error');
    }
  };

  const handleReport = async () => {
    if (!activeId) return;
    const ok = await confirmAction({
      title: 'Report conversation to moderators?',
      message: 'A campus moderator will inspect this message thread for policy compliance.',
      confirmLabel: 'Submit Report',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await apiFetch('/api/reports', {
        method: 'POST',
        body: {
          subjectType: 'message',
          subjectId: activeId,
          category: 'Inappropriate Conversation',
          reason: 'Reported by conversation participant for moderator inspection.',
        },
      });
      pushToast('Conversation reported to campus moderators.', 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not submit report.', 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Messages</h1>
        <p className="text-sm text-slate-500 mt-1">
          Coordinate campus zone handovers safely without exposing phone numbers or hostel rooms.
        </p>
      </div>

      {error && (
        <p className="text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3">
          {error}
        </p>
      )}

      <div className="card-surface overflow-hidden grid grid-cols-1 md:grid-cols-12 min-h-[520px]">
        {/* Conversation List */}
        <aside
          className={`md:col-span-4 border-b md:border-b-0 md:border-r border-slate-200 flex flex-col ${
            mobileShowChat && activeConv ? 'hidden md:flex' : 'flex'
          }`}
        >
          <div className="p-3 border-b border-slate-200 space-y-2 bg-slate-50/70">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                value={threadSearch}
                onChange={(e) => setThreadSearch(e.target.value)}
                placeholder="Search peers or resources..."
                aria-label="Search conversations"
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700"
              />
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-500 tabular-nums">{filteredConversations.length} threads</span>
              <button
                type="button"
                onClick={() => setUnreadOnly(!unreadOnly)}
                className={`px-2 py-0.5 rounded font-semibold ${
                  unreadOnly ? 'bg-indigo-900 text-white' : 'bg-white border border-slate-200 text-slate-600'
                }`}
              >
                Unread only
              </button>
            </div>
          </div>

          <div className="divide-y divide-slate-100 overflow-y-auto flex-1">
            {loading ? (
              <div className="p-6 text-xs text-slate-500">Loading threads...</div>
            ) : filteredConversations.length === 0 ? (
              <div className="p-6 text-xs text-slate-500">
                No matching conversations. Start a chat from any resource listing or borrow request.
              </div>
            ) : (
              filteredConversations.map((c) => {
                const peerName = c.participant_a_id === user.id ? c.b_name : c.a_name;
                const isSelected = c.id === activeId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setActiveId(c.id);
                      setMobileShowChat(true);
                    }}
                    className={`w-full text-left p-3.5 transition-colors flex items-start gap-3 ${
                      isSelected ? 'bg-indigo-50/80' : 'hover:bg-slate-50'
                    }`}
                  >
                    <span className="w-9 h-9 rounded-lg bg-indigo-900 text-white text-xs font-bold flex items-center justify-center shrink-0">
                      {initials(peerName)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900 truncate">{peerName}</span>
                        {c.unread_count > 0 && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-teal-600 text-white tabular-nums shrink-0">
                            {c.unread_count}
                          </span>
                        )}
                      </div>
                      {c.resource_title && (
                        <p className="text-xs text-indigo-800 truncate mt-0.5">{c.resource_title}</p>
                      )}
                      <p className="text-xs text-slate-500 truncate mt-0.5">{c.last_message ?? 'No messages yet'}</p>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Active Chat Thread */}
        <section
          className={`md:col-span-8 flex flex-col justify-between ${
            mobileShowChat || !activeConv ? 'flex' : 'hidden md:flex'
          }`}
        >
          {activeConv ? (
            <>
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setMobileShowChat(false)}
                    aria-label="Back to conversation list"
                    className="md:hidden p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <span className="w-8 h-8 rounded-lg bg-slate-900 text-white text-xs font-bold hidden sm:flex items-center justify-center shrink-0">
                    {initials(activeConv.participant_a_id === user.id ? activeConv.b_name : activeConv.a_name)}
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-slate-900 truncate">
                      {activeConv.participant_a_id === user.id ? activeConv.b_name : activeConv.a_name}
                    </h2>
                    {activeConv.resource_title && (
                      <p className="text-xs text-slate-500 truncate">Regarding: {activeConv.resource_title}</p>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {activeConv.blocked_by_id === user.id ? (
                    <button
                      type="button"
                      onClick={() => void handleUnblock()}
                      className="px-2.5 py-1.5 text-xs text-teal-800 border border-teal-300 bg-teal-50 rounded-lg hover:bg-teal-100 inline-flex items-center gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Unblock
                    </button>
                  ) : !activeConv.blocked_by_id ? (
                    <button
                      type="button"
                      onClick={() => void handleBlock()}
                      className="px-2.5 py-1.5 text-xs text-slate-600 border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1"
                    >
                      <Ban className="w-3.5 h-3.5" /> Block
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => void handleReport()}
                    className="px-2.5 py-1.5 text-xs text-red-700 border border-red-200 rounded-lg hover:bg-red-50 inline-flex items-center gap-1"
                  >
                    <Flag className="w-3.5 h-3.5" /> Report
                  </button>
                </div>
              </div>

              <div className="flex-1 p-4 sm:p-5 space-y-3 overflow-y-auto max-h-[380px]">
                {messages.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-8">
                    Send the first message to agree on a campus zone pickup time.
                  </p>
                ) : (
                  messages.map((m) => {
                    const mine = m.sender_id === user.id;
                    return (
                      <div key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                        <div
                          className={`max-w-[82%] px-4 py-2.5 rounded-xl text-sm ${
                            mine
                              ? 'bg-indigo-900 text-white'
                              : 'bg-slate-100 text-slate-900 border border-slate-200'
                          }`}
                        >
                          <p>{m.body}</p>
                        </div>
                        <span className="text-[11px] text-slate-400 mt-1 tabular-nums">
                          {m.sender_name} · {m.created_at.slice(11, 16)} {mine && m.read_at ? '· Read' : ''}
                        </span>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              <form onSubmit={handleSend} className="p-3.5 sm:p-4 border-t border-slate-200 flex gap-2 bg-slate-50/50">
                <input
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  disabled={Boolean(activeConv.blocked_by_id)}
                  placeholder={
                    activeConv.blocked_by_id ? 'This conversation is blocked.' : 'Coordinate campus zone & handover time...'
                  }
                  aria-label="Message text"
                  className="flex-1 px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                />
                <button
                  type="submit"
                  disabled={Boolean(activeConv.blocked_by_id)}
                  className="px-4 py-2 bg-indigo-900 text-white text-xs font-semibold rounded-lg hover:bg-indigo-800 inline-flex items-center gap-1.5 disabled:opacity-50 min-h-[40px]"
                >
                  <Send className="w-3.5 h-3.5" /> Send
                </button>
              </form>
            </>
          ) : (
            <div className="p-8 my-auto">
              <EmptyStateCard
                icon={<MessageSquare className="w-5 h-5" />}
                title="No conversation selected"
                description="Pick a conversation thread from the left or start one from any resource page."
              />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
