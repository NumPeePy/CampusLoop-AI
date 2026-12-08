import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Inbox,
  MessageSquare,
  QrCode,
  RefreshCw,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { ResourceImage } from './CategoryArtwork';
import { MessagesView } from './MessagesView';
import { EmptyStateCard, StatusTag } from './ui/Primitives';
import { useFeedback } from './ui/ToastProvider';
import type { BorrowRequestRecord, TransactionRecord, UserSummary } from '../shared/types';

export type ActivityPrimaryTab = 'borrowing' | 'lending' | 'requests' | 'inbox';
export type ActivitySubFilter =
  | 'active'
  | 'overdue'
  | 'completed'
  | 'cancelled'
  | 'disputes'
  | 'calendar';
export type RequestsSubFilter = 'all' | 'incoming' | 'sent' | 'exchanges' | 'donations';

interface ActivityPayload {
  transactions: TransactionRecord[];
  incomingRequests: Array<
    BorrowRequestRecord & {
      resource_title: string;
      resource_location: string;
      sharing_method: string;
      requester_name: string;
      requester_trust_score: number;
      requester_department: string;
      start_date: string;
      end_date: string;
      intended_use: string;
    }
  >;
  sentRequests: Array<
    BorrowRequestRecord & {
      resource_title: string;
      resource_location: string;
      sharing_method: string;
      owner_name: string;
      start_date: string;
      end_date: string;
      intended_use: string;
    }
  >;
  exchanges: Array<{
    id: number;
    target_title: string;
    proposer_id: number;
    owner_id: number;
    proposer_name: string;
    owner_name: string;
    message: string;
    counter_message: string;
    status: string;
    expires_at: string;
  }>;
  donations: Array<{
    id: number;
    resource_title: string;
    location: string;
    donor_id: number;
    recipient_id: number;
    donor_name: string;
    recipient_name: string;
    pickup_instructions: string;
    status: string;
    transaction_id: number | null;
  }>;
  disputes: Array<{
    id: number;
    case_code: string;
    tx_code: string;
    resource_title: string;
    reason: string;
    status: string;
    resolution: string;
  }>;
}

interface ActivityCenterProps {
  user: UserSummary;
  initialTab?: ActivityPrimaryTab;
  initialFilter?: string;
  initialConversationId?: number | null;
  unreadMessages?: number;
  onTabChange?: (tab: ActivityPrimaryTab) => void;
  onUnreadUpdated?: () => void;
  onOpenTransaction: (txId: number) => void;
  onOpenScanner: () => void;
  onUpdated?: () => void;
}

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function ActivityCenter({
  user,
  initialTab,
  initialFilter,
  initialConversationId,
  unreadMessages = 0,
  onTabChange,
  onUnreadUpdated,
  onOpenTransaction,
  onOpenScanner,
  onUpdated,
}: ActivityCenterProps) {
  const { pushToast, confirmAction } = useFeedback();
  const [tab, setTab] = useState<ActivityPrimaryTab>(initialTab ?? 'borrowing');
  const [txFilter, setTxFilter] = useState<ActivitySubFilter>('active');
  const [reqFilter, setReqFilter] = useState<RequestsSubFilter>('all');
  const [data, setData] = useState<ActivityPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [counterTargetId, setCounterTargetId] = useState<number | null>(null);
  const [counterMsg, setCounterMsg] = useState('');

  // Calendar view state
  const [calMode, setCalMode] = useState<'month' | 'week'>('month');
  const [calCursor, setCalCursor] = useState<Date>(() => new Date());
  const [selectedDay, setSelectedDay] = useState<string>(() => toIsoDate(new Date()));

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<ActivityPayload>('/api/activity');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load activity.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (!initialFilter) return;
    if (['active', 'overdue', 'completed', 'cancelled', 'disputes', 'calendar'].includes(initialFilter)) {
      setTxFilter(initialFilter as ActivitySubFilter);
    } else if (['all', 'incoming', 'sent', 'exchanges', 'donations'].includes(initialFilter)) {
      setReqFilter(initialFilter as RequestsSubFilter);
    }
  }, [initialFilter]);

  useEffect(() => {
    void load();
  }, [user.id]);

  const switchMainTab = (next: ActivityPrimaryTab) => {
    setTab(next);
    onTabChange?.(next);
  };

  const respondBorrow = async (id: number, action: string) => {
    if (action === 'reject' || action === 'cancel') {
      const ok = await confirmAction({
        title: action === 'cancel' ? 'Cancel borrow request?' : 'Decline borrow request?',
        message:
          action === 'cancel'
            ? 'Are you sure you want to withdraw this pending borrow request?'
            : 'Declining will notify the requester that the item is unavailable for those dates.',
        confirmLabel: action === 'cancel' ? 'Cancel Request' : 'Decline Request',
        tone: 'danger',
      });
      if (!ok) return;
    }

    setError('');
    try {
      const res = await apiFetch<{ txCode?: string }>(`/api/borrow-requests/${id}/respond`, {
        method: 'POST',
        body: { action },
      });
      pushToast(res.txCode ? `Approved and reserved (${res.txCode}).` : `Request ${action}ed.`);
      await load();
      onUpdated?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Action failed.';
      setError(msg);
      pushToast(msg, 'error');
    }
  };

  const respondExchange = async (id: number, action: 'accept' | 'reject' | 'counteroffer', message = '') => {
    if (action === 'reject') {
      const ok = await confirmAction({
        title: 'Decline exchange proposal?',
        message: 'This exchange proposal will be marked rejected and cannot be reopened.',
        confirmLabel: 'Decline Swap',
        tone: 'danger',
      });
      if (!ok) return;
    }
    setError('');
    try {
      await apiFetch(`/api/exchanges/${id}/respond`, {
        method: 'POST',
        body: { action, message },
      });
      pushToast(`Exchange proposal ${action === 'counteroffer' ? 'counteroffered' : `${action}ed`}.`);
      setCounterTargetId(null);
      setCounterMsg('');
      await load();
      onUpdated?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Exchange update failed.';
      setError(msg);
      pushToast(msg, 'error');
    }
  };

  const approveDonation = async (id: number) => {
    setError('');
    try {
      await apiFetch(`/api/donations/${id}/approve`, { method: 'POST' });
      pushToast('Donation reserved for QR pickup confirmation.');
      await load();
      onUpdated?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not approve donation.';
      setError(msg);
      pushToast(msg, 'error');
    }
  };

  const exportCalendarIcs = () => {
    if (!data) return;
    const events = data.transactions
      .filter((t) => ['reserved', 'handover_pending', 'active', 'return_requested'].includes(t.status))
      .map((t) => {
        const dt = t.dueDate.replace(/-/g, '');
        return [
          'BEGIN:VEVENT',
          `UID:${t.txCode}@campusloop.edu`,
          `DTSTART;VALUE=DATE:${dt}`,
          `SUMMARY:Return ${t.resourceTitle} (${t.txCode})`,
          `LOCATION:${t.resourceLocation}`,
          'END:VEVENT',
        ].join('\r\n');
      });
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CampusLoop AI//EN', ...events, 'END:VCALENDAR'].join(
      '\r\n'
    );
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'campusloop-schedule.ics';
    a.click();
    URL.revokeObjectURL(url);
    pushToast('Calendar schedule exported (.ics).', 'info');
  };

  const isBorrowingRole = (t: TransactionRecord) => t.borrowerId === user.id;
  const isLendingRole = (t: TransactionRecord) => t.ownerId === user.id;

  const activeBorrowings =
    data?.transactions.filter(
      (t) => isBorrowingRole(t) && ['reserved', 'handover_pending', 'active', 'return_requested'].includes(t.status)
    ) ?? [];
  const activeLendings =
    data?.transactions.filter(
      (t) => isLendingRole(t) && ['reserved', 'handover_pending', 'active', 'return_requested'].includes(t.status)
    ) ?? [];
  const overdueTx = data?.transactions.filter((t) => t.isOverdue) ?? [];

  const roleFilteredTx = useMemo(() => {
    if (!data) return [];
    const roleScoped = data.transactions.filter((t) =>
      tab === 'lending' ? isLendingRole(t) : isBorrowingRole(t)
    );
    if (txFilter === 'overdue') return roleScoped.filter((t) => t.isOverdue);
    if (txFilter === 'completed') return roleScoped.filter((t) => t.status === 'completed');
    if (txFilter === 'cancelled') return roleScoped.filter((t) => t.status === 'cancelled');
    return roleScoped.filter((t) =>
      ['reserved', 'handover_pending', 'active', 'return_requested'].includes(t.status)
    );
  }, [data, tab, txFilter, user.id]);

  const pendingIncomingCount = data?.incomingRequests.filter((r) => r.status === 'pending').length ?? 0;
  const pendingExchangesCount =
    data?.exchanges.filter((e) => e.status === 'pending' || e.status === 'counteroffered').length ?? 0;
  const pendingDonationsCount = data?.donations.filter((d) => d.status === 'requested').length ?? 0;
  const totalRequestsBadge = pendingIncomingCount + pendingExchangesCount + pendingDonationsCount;

  // Calendar events mapped by ISO date
  const calendarEventsByDay = useMemo(() => {
    const map = new Map<
      string,
      Array<{
        id: number;
        txCode: string;
        title: string;
        kind: 'due' | 'handover';
        isOverdue: boolean;
        role: 'borrower' | 'owner';
        location: string;
        status: string;
      }>
    >();
    if (!data) return map;
    const active = data.transactions.filter((t) =>
      ['reserved', 'handover_pending', 'active', 'return_requested'].includes(t.status)
    );
    for (const tx of active) {
      const role = tx.borrowerId === user.id ? 'borrower' : 'owner';
      const dueList = map.get(tx.dueDate) ?? [];
      dueList.push({
        id: tx.id,
        txCode: tx.txCode,
        title: tx.resourceTitle,
        kind: 'due',
        isOverdue: tx.isOverdue,
        role,
        location: tx.resourceLocation,
        status: tx.status,
      });
      map.set(tx.dueDate, dueList);

      if (tx.borrowDate && tx.borrowDate !== tx.dueDate && ['reserved', 'handover_pending'].includes(tx.status)) {
        const handList = map.get(tx.borrowDate) ?? [];
        handList.push({
          id: tx.id,
          txCode: tx.txCode,
          title: tx.resourceTitle,
          kind: 'handover',
          isOverdue: false,
          role,
          location: tx.resourceLocation,
          status: tx.status,
        });
        map.set(tx.borrowDate, handList);
      }
    }
    return map;
  }, [data, user.id]);

  const calendarDays = useMemo(() => {
    const cursor = new Date(calCursor);
    if (calMode === 'week') {
      const dayOfWeek = cursor.getDay();
      const start = new Date(cursor);
      start.setDate(cursor.getDate() - dayOfWeek);
      return Array.from({ length: 7 }, (_, i) => {
        const d = new Date(start);
        d.setDate(start.getDate() + i);
        return { date: d, iso: toIsoDate(d), inMonth: true };
      });
    }
    const year = cursor.getFullYear();
    const month = cursor.getMonth();
    const first = new Date(year, month, 1);
    const startOffset = first.getDay();
    const start = new Date(year, month, 1 - startOffset);
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return { date: d, iso: toIsoDate(d), inMonth: d.getMonth() === month };
    });
  }, [calCursor, calMode]);

  const shiftCalendar = (dir: -1 | 1) => {
    const next = new Date(calCursor);
    if (calMode === 'week') {
      next.setDate(next.getDate() + dir * 7);
    } else {
      next.setMonth(next.getMonth() + dir);
    }
    setCalCursor(next);
  };

  const renderTxList = (list: TransactionRecord[], emptyTitle: string, emptyDesc: string) => {
    if (list.length === 0) {
      return <EmptyStateCard icon={<Inbox className="w-5 h-5" />} title={emptyTitle} description={emptyDesc} />;
    }
    return (
      <div className="divide-y divide-slate-200">
        {list.map((tx) => (
          <div
            key={tx.id}
            className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
          >
            <div className="flex items-start gap-3.5 min-w-0 flex-1">
              <ResourceImage
                src={tx.resourceImage}
                alt={tx.resourceTitle}
                category={tx.resourceCategory}
                className="w-16 h-16 rounded-lg object-cover shrink-0 border border-slate-200"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusTag status={tx.status} isOverdue={tx.isOverdue} />
                  <span className="text-[11px] font-mono text-slate-500">{tx.txCode}</span>
                </div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900 truncate">{tx.resourceTitle}</h3>
                <p className="text-xs text-slate-600 tabular-nums">
                  {tx.ownerId === user.id ? `Borrower: ${tx.borrowerName}` : `Owner: ${tx.ownerName}`} ·{' '}
                  {tx.resourceLocation} · Due{' '}
                  <strong className={tx.isOverdue ? 'text-red-700' : 'text-slate-800'}>{tx.dueDate}</strong>
                </p>
              </div>
            </div>
            <div className="flex items-center shrink-0">
              <button
                type="button"
                onClick={() => onOpenTransaction(tx.id)}
                className="w-full sm:w-auto px-4 py-2 text-xs font-semibold bg-indigo-900 text-white rounded-lg hover:bg-indigo-800 min-h-[40px]"
              >
                Manage & QR
              </button>
            </div>
          </div>
        ))}
      </div>
    );
  };

  const todayIso = toIsoDate(new Date());
  const selectedDayEvents = calendarEventsByDay.get(selectedDay) ?? [];

  const primaryTabs: Array<{ id: ActivityPrimaryTab; label: string; badge?: number; icon?: React.ReactNode }> = [
    { id: 'borrowing', label: 'Borrowing', badge: activeBorrowings.length },
    { id: 'lending', label: 'Lending', badge: activeLendings.length },
    { id: 'requests', label: 'Requests', badge: totalRequestsBadge },
    {
      id: 'inbox',
      label: 'Inbox',
      badge: unreadMessages,
      icon: <MessageSquare className="w-3.5 h-3.5" />,
    },
  ];

  const txSubFilters: Array<{ id: ActivitySubFilter; label: string; count?: number }> = [
    { id: 'active', label: 'Active' },
    { id: 'overdue', label: 'Overdue', count: overdueTx.length },
    { id: 'completed', label: 'Completed' },
    { id: 'cancelled', label: 'Cancelled' },
    { id: 'disputes', label: 'Disputes', count: data?.disputes.length ?? 0 },
    { id: 'calendar', label: 'Calendar' },
  ];

  const reqSubFilters: Array<{ id: RequestsSubFilter; label: string; count?: number }> = [
    { id: 'all', label: 'All' },
    { id: 'incoming', label: 'Incoming', count: pendingIncomingCount },
    { id: 'sent', label: 'Sent', count: data?.sentRequests.length ?? 0 },
    { id: 'exchanges', label: 'Exchanges', count: data?.exchanges.length ?? 0 },
    { id: 'donations', label: 'Donations', count: data?.donations.length ?? 0 },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Activity & Inbox</h1>
          <p className="text-sm text-slate-500 mt-1">
            Manage borrowings, lending handovers, requests, and campus conversations in one place.
          </p>
        </div>
        <div className="flex items-center gap-2 self-start">
          <button
            type="button"
            onClick={() => void load()}
            className="px-3 py-2 text-xs font-semibold border border-slate-300 bg-white rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5 min-h-[40px]"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
          <button
            type="button"
            onClick={onOpenScanner}
            className="px-4 py-2 text-xs font-semibold bg-indigo-900 text-white rounded-lg hover:bg-indigo-800 inline-flex items-center gap-2 min-h-[40px]"
          >
            <QrCode className="w-4 h-4" />
            Scan QR
          </button>
        </div>
      </div>

      {/* Overdue Attention Banner */}
      {overdueTx.length > 0 && tab !== 'inbox' && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-red-900">
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <div>
              <strong>{overdueTx.length} overdue item(s)</strong> require immediate QR return confirmation or extension request.
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              const firstOverdue = overdueTx[0];
              if (firstOverdue && firstOverdue.ownerId === user.id && firstOverdue.borrowerId !== user.id) {
                switchMainTab('lending');
              } else {
                switchMainTab('borrowing');
              }
              setTxFilter('overdue');
            }}
            className="px-3 py-1.5 text-xs font-semibold bg-red-700 text-white rounded-lg hover:bg-red-800 shrink-0 self-start sm:self-auto"
          >
            Review Overdue
          </button>
        </div>
      )}

      {/* 4 Primary Tabs: Borrowing | Lending | Requests | Inbox */}
      <div className="flex items-center gap-0.5 sm:gap-1 border-b border-slate-200 overflow-x-auto no-scrollbar pb-px">
        {primaryTabs.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => switchMainTab(t.id)}
              className={`px-2.5 sm:px-4 py-2.5 text-xs sm:text-sm font-semibold rounded-t-lg whitespace-nowrap shrink-0 border-b-2 inline-flex items-center gap-1 sm:gap-1.5 min-h-[44px] ${
                active
                  ? 'border-indigo-900 text-indigo-900 bg-white'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
              {typeof t.badge === 'number' && t.badge > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold tabular-nums ${
                    active ? 'bg-indigo-100 text-indigo-900' : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {t.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Secondary Sub-Filter Pills */}
      {(tab === 'borrowing' || tab === 'lending') && (
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 pb-1">
          {txSubFilters.map((f) => {
            const active = txFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setTxFilter(f.id)}
                className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                  active
                    ? 'bg-indigo-900 text-white border-indigo-900'
                    : f.id === 'overdue' && (f.count ?? 0) > 0
                      ? 'bg-red-50 text-red-800 border-red-200 hover:bg-red-100'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {f.label}
                {typeof f.count === 'number' && f.count > 0 ? ` (${f.count})` : ''}
              </button>
            );
          })}
        </div>
      )}

      {tab === 'requests' && (
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 pb-1">
          {reqSubFilters.map((f) => {
            const active = reqFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setReqFilter(f.id)}
                className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                  active
                    ? 'bg-indigo-900 text-white border-indigo-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {f.label}
                {typeof f.count === 'number' && f.count > 0 ? ` (${f.count})` : ''}
              </button>
            );
          })}
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg p-3">
          {error}
        </p>
      )}

      {tab === 'inbox' ? (
        <MessagesView
          user={user}
          initialConversationId={initialConversationId}
          onUnreadUpdated={onUnreadUpdated ?? (() => {})}
        />
      ) : (
        <div className="card-surface overflow-hidden">
          {loading || !data ? (
            <div className="p-8 space-y-3 animate-pulse">
              <div className="h-20 bg-slate-100 rounded-xl" />
              <div className="h-20 bg-slate-100 rounded-xl" />
            </div>
          ) : tab === 'borrowing' || tab === 'lending' ? (
            txFilter === 'disputes' ? (
              data.disputes.length === 0 ? (
                <EmptyStateCard
                  icon={<Inbox className="w-5 h-5" />}
                  title="No disputes filed"
                  description="Formal condition or non-return disputes appear here."
                />
              ) : (
                <div className="divide-y divide-slate-200">
                  {data.disputes.map((dp) => (
                    <div key={dp.id} className="p-5 space-y-1.5">
                      <div className="flex items-center gap-2">
                        <StatusTag status={dp.status} />
                        <span className="text-xs text-slate-500 font-mono">
                          {dp.case_code} · {dp.tx_code}
                        </span>
                      </div>
                      <h3 className="text-base font-bold text-slate-900">{dp.resource_title}</h3>
                      <p className="text-xs text-slate-600">{dp.reason}</p>
                      {dp.resolution && (
                        <p className="text-xs text-emerald-800 pt-1">Resolution: {dp.resolution}</p>
                      )}
                    </div>
                  ))}
                </div>
              )
            ) : txFilter === 'calendar' ? (
              /* Interactive Monthly + Weekly Calendar View */
              <div className="p-4 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <CalendarIcon className="w-5 h-5 text-indigo-800" />
                    <div>
                      <h2 className="text-base font-bold text-slate-900">
                        {calCursor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
                      </h2>
                      <p className="text-xs text-slate-500">
                        Borrowing due dates, scheduled pickups, and return windows
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50 text-xs font-semibold">
                      <button
                        type="button"
                        onClick={() => setCalMode('month')}
                        className={`px-3 py-1 rounded-md ${calMode === 'month' ? 'bg-indigo-900 text-white' : 'text-slate-600'}`}
                      >
                        Month
                      </button>
                      <button
                        type="button"
                        onClick={() => setCalMode('week')}
                        className={`px-3 py-1 rounded-md ${calMode === 'week' ? 'bg-indigo-900 text-white' : 'text-slate-600'}`}
                      >
                        Week
                      </button>
                    </div>

                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => shiftCalendar(-1)}
                        aria-label="Previous period"
                        className="p-1.5 border border-slate-300 rounded-lg hover:bg-slate-50"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const now = new Date();
                          setCalCursor(now);
                          setSelectedDay(toIsoDate(now));
                        }}
                        className="px-2.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50"
                      >
                        Today
                      </button>
                      <button
                        type="button"
                        onClick={() => shiftCalendar(1)}
                        aria-label="Next period"
                        className="p-1.5 border border-slate-300 rounded-lg hover:bg-slate-50"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={exportCalendarIcs}
                      className="px-3.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export .ICS
                    </button>
                  </div>
                </div>

                {/* Legend */}
                <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-indigo-700" /> Return Due (Borrowing)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-teal-600" /> Expected Back (Lending)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" /> Handover Window
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-red-600" /> Overdue
                  </span>
                </div>

                {/* Calendar Grid */}
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="grid grid-cols-7 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 text-center">
                    {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                      <div key={d} className="py-2">
                        {d}
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-7 divide-x divide-y divide-slate-100">
                    {calendarDays.map(({ date, iso, inMonth }) => {
                      const dayEvents = calendarEventsByDay.get(iso) ?? [];
                      const isToday = iso === todayIso;
                      const isSelected = iso === selectedDay;
                      return (
                        <button
                          key={iso}
                          type="button"
                          onClick={() => setSelectedDay(iso)}
                          className={`min-h-[70px] sm:min-h-[86px] p-1.5 text-left align-top transition-colors flex flex-col gap-1 ${
                            isSelected
                              ? 'bg-indigo-50/70 ring-1 ring-inset ring-indigo-600'
                              : inMonth
                                ? 'bg-white hover:bg-slate-50'
                                : 'bg-slate-50/60 text-slate-400'
                          }`}
                        >
                          <span
                            className={`text-[11px] font-semibold tabular-nums inline-flex items-center justify-center w-5 h-5 rounded ${
                              isToday ? 'bg-indigo-900 text-white' : inMonth ? 'text-slate-800' : 'text-slate-400'
                            }`}
                          >
                            {date.getDate()}
                          </span>
                          <div className="space-y-1 w-full overflow-hidden">
                            {dayEvents.slice(0, 2).map((ev, idx) => {
                              const pillColor = ev.isOverdue
                                ? 'bg-red-100 text-red-900'
                                : ev.kind === 'handover'
                                  ? 'bg-amber-100 text-amber-900'
                                  : ev.role === 'owner'
                                    ? 'bg-teal-100 text-teal-900'
                                    : 'bg-indigo-100 text-indigo-900';
                              const barColor = ev.isOverdue
                                ? 'bg-red-600'
                                : ev.kind === 'handover'
                                  ? 'bg-amber-500'
                                  : ev.role === 'owner'
                                    ? 'bg-teal-600'
                                    : 'bg-indigo-700';
                              return (
                                <React.Fragment key={`${ev.id}-${idx}`}>
                                  <span
                                    className={`sm:hidden block w-full h-1.5 rounded-full ${barColor}`}
                                    title={ev.title}
                                  />
                                  <div
                                    className={`hidden sm:block text-[10px] font-semibold px-1 py-0.5 rounded truncate ${pillColor}`}
                                  >
                                    {ev.title}
                                  </div>
                                </React.Fragment>
                              );
                            })}
                            {dayEvents.length > 2 && (
                              <span className="text-[10px] text-slate-500 font-medium tabular-nums">
                                +{dayEvents.length - 2}
                                <span className="hidden sm:inline"> more</span>
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Selected Day & Upcoming Schedule */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-2.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 tabular-nums">
                      Schedule for {selectedDay}
                    </h3>
                    {selectedDayEvents.length === 0 ? (
                      <p className="text-xs text-slate-500">No handovers or returns scheduled on this date.</p>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {selectedDayEvents.map((ev, idx) => (
                          <div
                            key={`${ev.id}-sel-${idx}`}
                            className="py-2.5 first:pt-1 last:pb-1 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 truncate">{ev.title}</p>
                              <p className="text-slate-500">
                                {ev.kind === 'handover' ? 'Handover window' : 'Return due'} · {ev.location} (
                                {ev.txCode})
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => onOpenTransaction(ev.id)}
                              className="text-indigo-800 font-semibold hover:underline shrink-0"
                            >
                              Manage
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-2.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      All Upcoming Deadlines ({activeBorrowings.length + activeLendings.length})
                    </h3>
                    {[...activeBorrowings, ...activeLendings].length === 0 ? (
                      <p className="text-xs text-slate-500">No upcoming active transactions.</p>
                    ) : (
                      <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto">
                        {[...activeBorrowings, ...activeLendings]
                          .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
                          .map((t) => (
                            <div
                              key={t.id}
                              className="py-2 first:pt-1 last:pb-1 flex items-center justify-between gap-2 text-xs tabular-nums"
                            >
                              <div className="min-w-0">
                                <span className={`font-bold ${t.isOverdue ? 'text-red-700' : 'text-slate-900'}`}>
                                  {t.dueDate}
                                </span>{' '}
                                — <span className="truncate">{t.resourceTitle}</span>
                              </div>
                              <button
                                type="button"
                                onClick={() => onOpenTransaction(t.id)}
                                className="text-indigo-800 font-semibold hover:underline shrink-0"
                              >
                                Open
                              </button>
                            </div>
                          ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              renderTxList(
                roleFilteredTx,
                `No ${txFilter} ${tab === 'borrowing' ? 'borrowings' : 'lendings'}`,
                tab === 'borrowing'
                  ? 'Items you borrow or rent appear here with QR handover and return tools.'
                  : 'Approved requests for your listed resources appear here.'
              )
            )
          ) : (
            /* Requests Tab: Incoming, Sent, Exchanges, Donations */
            <div className="divide-y divide-slate-200">
              {(reqFilter === 'all' || reqFilter === 'incoming') && (
                <div>
                  <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                      Incoming Borrow Requests ({data.incomingRequests.length})
                    </h2>
                  </div>
                  {data.incomingRequests.length === 0 ? (
                    <div className="p-6 text-xs text-slate-500">
                      No incoming requests from classmates yet.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {data.incomingRequests.map((req) => (
                        <div key={req.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <StatusTag status={req.status} />
                              <span className="text-xs text-slate-500 tabular-nums">
                                {req.requester_name} ({req.requester_department}) · Trust {req.requester_trust_score}/100
                              </span>
                            </div>
                            <h3 className="text-base font-bold text-slate-900">{req.resource_title}</h3>
                            <p className="text-xs text-slate-600 tabular-nums">
                              Dates: {req.start_date} to {req.end_date} · Use: {req.intended_use}
                            </p>
                          </div>
                          {req.status === 'pending' && (
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => void respondBorrow(req.id, 'accept')}
                                className="px-3.5 py-2 text-xs font-semibold bg-indigo-900 text-white rounded-lg inline-flex items-center gap-1 min-h-[38px]"
                              >
                                <Check className="w-3.5 h-3.5" /> Accept
                              </button>
                              <button
                                type="button"
                                onClick={() => void respondBorrow(req.id, 'reject')}
                                className="px-3.5 py-2 text-xs font-medium border border-slate-300 rounded-lg inline-flex items-center gap-1 min-h-[38px]"
                              >
                                <X className="w-3.5 h-3.5" /> Decline
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {(reqFilter === 'all' || reqFilter === 'sent') && (
                <div>
                  <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                      Sent Borrow Requests ({data.sentRequests.length})
                    </h2>
                  </div>
                  {data.sentRequests.length === 0 ? (
                    <div className="p-6 text-xs text-slate-500">
                      No sent borrow requests yet. Browse Explore to request a campus item.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {data.sentRequests.map((req) => (
                        <div key={req.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <StatusTag status={req.status} />
                              <span className="text-xs text-slate-500">
                                Owner: {req.owner_name} · {req.resource_location}
                              </span>
                            </div>
                            <h3 className="text-base font-bold text-slate-900">{req.resource_title}</h3>
                            <p className="text-xs text-slate-600 tabular-nums">
                              {req.start_date} to {req.end_date} · {req.intended_use}
                            </p>
                          </div>
                          {req.status === 'pending' && (
                            <button
                              type="button"
                              onClick={() => void respondBorrow(req.id, 'cancel')}
                              className="px-3.5 py-2 text-xs font-semibold border border-red-200 text-red-700 rounded-lg hover:bg-red-50 self-start sm:self-auto"
                            >
                              Cancel Request
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {(reqFilter === 'all' || reqFilter === 'exchanges') && (reqFilter === 'exchanges' || data.exchanges.length > 0) && (
                <div>
                  <div className="px-5 py-3 bg-slate-50 border-b border-slate-200">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                      Exchange Proposals ({data.exchanges.length})
                    </h2>
                  </div>
                  {data.exchanges.length === 0 ? (
                    <div className="p-6 text-xs text-slate-500">
                      No exchange proposals yet.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {data.exchanges.map((ex) => {
                        const isOwner = ex.owner_id === user.id;
                        const isProposer = ex.proposer_id === user.id;
                        const canAccept =
                          (ex.status === 'pending' && isOwner) ||
                          (ex.status === 'counteroffered' && (isOwner || isProposer));
                        const canCounter = ex.status === 'pending' || ex.status === 'counteroffered';
                        const canReject = ex.status === 'pending' || ex.status === 'counteroffered';
                        const isCounterOpen = counterTargetId === ex.id;
                        return (
                          <div key={ex.id} className="p-5 space-y-3">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                              <div className="space-y-1">
                                <div className="flex items-center gap-2">
                                  <StatusTag status={ex.status} />
                                  <span className="text-xs text-slate-500">
                                    {ex.proposer_name} ↔ {ex.owner_name}
                                  </span>
                                </div>
                                <h3 className="text-base font-bold text-slate-900">{ex.target_title}</h3>
                                {ex.message && <p className="text-xs text-slate-600">{ex.message}</p>}
                                {ex.counter_message && (
                                  <p className="text-xs text-indigo-900 font-medium">
                                    Counteroffer: {ex.counter_message}
                                  </p>
                                )}
                              </div>
                              {(canAccept || canCounter || canReject) && (
                                <div className="flex flex-wrap gap-2 shrink-0">
                                  {canAccept && (
                                    <button
                                      type="button"
                                      onClick={() => void respondExchange(ex.id, 'accept')}
                                      className="px-3 py-1.5 text-xs font-semibold bg-indigo-900 text-white rounded-lg hover:bg-indigo-800"
                                    >
                                      Accept Swap
                                    </button>
                                  )}
                                  {canCounter && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (isCounterOpen) {
                                          setCounterTargetId(null);
                                        } else {
                                          setCounterTargetId(ex.id);
                                          setCounterMsg(ex.counter_message || '');
                                        }
                                      }}
                                      className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50"
                                    >
                                      Counteroffer
                                    </button>
                                  )}
                                  {canReject && (
                                    <button
                                      type="button"
                                      onClick={() => void respondExchange(ex.id, 'reject')}
                                      className="px-3 py-1.5 text-xs font-medium border border-red-200 text-red-700 rounded-lg hover:bg-red-50"
                                    >
                                      {isProposer && ex.status === 'pending' ? 'Withdraw' : 'Decline'}
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                            {isCounterOpen && (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  if (!counterMsg.trim()) {
                                    pushToast('Enter your counteroffer terms before sending.', 'info');
                                    return;
                                  }
                                  void respondExchange(ex.id, 'counteroffer', counterMsg.trim());
                                }}
                                className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-slate-100"
                              >
                                <input
                                  type="text"
                                  required
                                  value={counterMsg}
                                  onChange={(e) => setCounterMsg(e.target.value)}
                                  placeholder="Propose swap dates, pickup zone, or item adjustment..."
                                  className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg"
                                />
                                <div className="flex items-center gap-2 shrink-0">
                                  <button
                                    type="submit"
                                    className="px-3.5 py-2 text-xs font-semibold bg-teal-700 text-white rounded-lg hover:bg-teal-800"
                                  >
                                    Send Counteroffer
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setCounterTargetId(null)}
                                    className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </form>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {(reqFilter === 'all' || reqFilter === 'donations') && (reqFilter === 'donations' || data.donations.length > 0) && (
                <div>
                  <div className="px-5 py-3 bg-slate-50 border-b border-slate-200">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                      Donations & Free Pickups ({data.donations.length})
                    </h2>
                  </div>
                  {data.donations.length === 0 ? (
                    <div className="p-6 text-xs text-slate-500">
                      No donation pickups scheduled.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {data.donations.map((dn) => (
                        <div key={dn.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <StatusTag status={dn.status} />
                              <span className="text-xs text-slate-500">
                                Donor: {dn.donor_name} → Recipient: {dn.recipient_name}
                              </span>
                            </div>
                            <h3 className="text-base font-bold text-slate-900">{dn.resource_title}</h3>
                            <p className="text-xs text-slate-600">{dn.pickup_instructions}</p>
                          </div>
                          <div className="flex gap-2 shrink-0">
                            {dn.status === 'requested' && dn.donor_id === user.id && (
                              <button
                                type="button"
                                onClick={() => void approveDonation(dn.id)}
                                className="px-3.5 py-1.5 text-xs font-semibold bg-indigo-900 text-white rounded-lg"
                              >
                                Approve Pickup
                              </button>
                            )}
                            {dn.transaction_id && (
                              <button
                                type="button"
                                onClick={() => onOpenTransaction(dn.transaction_id!)}
                                className="px-3.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg"
                              >
                                Open QR Pickup
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
