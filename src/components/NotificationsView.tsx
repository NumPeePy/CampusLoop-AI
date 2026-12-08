import React, { useEffect, useMemo, useState } from 'react';
import { Bell, Check, CheckCheck } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { EmptyStateCard, StatusTag } from './ui/Primitives';
import { useFeedback } from './ui/ToastProvider';

interface NotificationRow {
  id: number;
  type: string;
  title: string;
  body: string;
  link_view: string;
  link_id: number | null;
  read_at: string | null;
  created_at: string;
}

interface NotificationsViewProps {
  onNavigate: (tab: string, linkId?: number | null, type?: string | null) => void;
  onReadChanged: () => void;
}

type NotifCategory = 'all' | 'transactions' | 'messages' | 'reminders' | 'updates';

function classifyNotification(type: string): Exclude<NotifCategory, 'all'> {
  if (['new_message'].includes(type)) return 'messages';
  if (['due_reminder', 'overdue', 'return_reminder'].includes(type)) return 'reminders';
  if (['account_verification', 'support_reply', 'saved_search_match', 'waitlist_available'].includes(type)) {
    return 'updates';
  }
  return 'transactions';
}

export function NotificationsView({ onNavigate, onReadChanged }: NotificationsViewProps) {
  const { pushToast } = useFeedback();
  const [items, setItems] = useState<NotificationRow[]>([]);
  const [prefs, setPrefs] = useState({ requests: true, reminders: true, messages: true, savedSearches: true });
  const [filterCat, setFilterCat] = useState<NotifCategory>('all');
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{
        notifications: NotificationRow[];
        preferences: typeof prefs;
      }>('/api/notifications');
      setItems(res.notifications);
      setPrefs(res.preferences);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to load notifications.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const markSingleRead = async (id: number) => {
    try {
      await apiFetch(`/api/notifications/${id}/read`, { method: 'POST' });
      setItems((prev) => prev.map((x) => (x.id === id ? { ...x, read_at: new Date().toISOString() } : x)));
      onReadChanged();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not mark notification read.', 'error');
    }
  };

  const markAllRead = async () => {
    try {
      await apiFetch('/api/notifications/read-all', { method: 'POST' });
      pushToast('All notifications marked read.');
      await load();
      onReadChanged();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not mark notifications read.', 'error');
    }
  };

  const togglePref = async (key: keyof typeof prefs) => {
    const prev = prefs;
    const next = { ...prefs, [key]: !prefs[key] };
    setPrefs(next);
    try {
      await apiFetch('/api/notifications/preferences', { method: 'POST', body: next });
      pushToast('Notification preference saved.', 'info');
    } catch (err) {
      setPrefs(prev);
      pushToast(err instanceof Error ? err.message : 'Could not update preference.', 'error');
    }
  };

  const filtered = useMemo(() => {
    if (filterCat === 'all') return items;
    return items.filter((n) => classifyNotification(n.type) === filterCat);
  }, [items, filterCat]);

  const unreadTotal = items.filter((i) => !i.read_at).length;

  const resolveTargetTab = (linkView: string) => {
    if (['messages', 'explore', 'profile', 'support', 'saved', 'activity'].includes(linkView)) return linkView;
    return 'activity';
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Notifications & Preferences</h1>
          <p className="text-sm text-slate-500 mt-1">
            Real-time alerts for borrow requests, QR verifications, return deadlines, waitlists, and support replies.
          </p>
        </div>
        <button
          type="button"
          onClick={markAllRead}
          disabled={unreadTotal === 0}
          className="px-4 py-2 text-xs font-semibold border border-slate-300 bg-white rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5 self-start disabled:opacity-50 min-h-[40px]"
        >
          <CheckCheck className="w-4 h-4" /> Mark All Read ({unreadTotal})
        </button>
      </div>

      {/* Category Filters */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ['all', 'All Alerts'],
            ['transactions', 'Transactions'],
            ['messages', 'Messages'],
            ['reminders', 'Reminders'],
            ['updates', 'Platform & Waitlists'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setFilterCat(id)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
              filterCat === id
                ? 'bg-indigo-900 text-white border-indigo-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 space-y-3">
          {loading ? (
            <div className="card-surface p-8 text-sm text-slate-500">Loading notifications...</div>
          ) : filtered.length === 0 ? (
            <EmptyStateCard
              icon={<Bell className="w-5 h-5" />}
              title="No notifications in this category"
              description="New borrow requests, QR updates, and deadline reminders will appear here."
            />
          ) : (
            <div className="card-surface divide-y divide-slate-100 overflow-hidden">
              {filtered.map((n) => {
                const cat = classifyNotification(n.type);
                return (
                  <div
                    key={n.id}
                    className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                      n.read_at ? 'bg-white' : 'bg-indigo-50/45'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {!n.read_at && (
                          <span
                            className="w-2 h-2 rounded-full bg-indigo-600 shrink-0"
                            aria-label="Unread notification"
                          />
                        )}
                        <span className="text-sm font-semibold text-slate-900">{n.title}</span>
                        <StatusTag status={cat} />
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed">{n.body}</p>
                      <p className="text-[11px] text-slate-400 tabular-nums">{n.created_at}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
                      {!n.read_at && (
                        <button
                          type="button"
                          onClick={() => void markSingleRead(n.id)}
                          className="px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 border border-slate-200 bg-white rounded-lg hover:bg-slate-50 inline-flex items-center gap-1"
                        >
                          <Check className="w-3 h-3" /> Read
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (!n.read_at) void markSingleRead(n.id);
                          onNavigate(resolveTargetTab(n.link_view), n.link_id, n.type);
                        }}
                        className="px-3 py-1.5 text-xs font-semibold bg-indigo-900 text-white rounded-lg hover:bg-indigo-800"
                      >
                        Open
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <aside className="lg:col-span-4 card-surface p-5 space-y-4 self-start">
          <h2 className="text-sm font-bold text-slate-900">Alert Preferences</h2>
          <div className="space-y-3 text-xs text-slate-700">
            {(
              [
                ['requests', 'Borrowing & Exchange Requests'],
                ['reminders', 'Due-Date & Overdue Reminders'],
                ['messages', 'Direct Peer Messages'],
                ['savedSearches', 'Saved Search & Waitlist Matches'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center justify-between gap-3 cursor-pointer">
                <span>{label}</span>
                <input
                  type="checkbox"
                  checked={prefs[key]}
                  onChange={() => void togglePref(key)}
                />
              </label>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}
