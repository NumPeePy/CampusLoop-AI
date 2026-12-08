import React, { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Bell,
  CalendarClock,
  Check,
  Compass,
  MapPin,
  Package,
  PlusCircle,
  Search,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { ResourceImage } from './CategoryArtwork';
import { StatCard, StatusTag, TrustLevelBadge } from './ui/Primitives';
import { useFeedback } from './ui/ToastProvider';
import type { ResourceRecord, TransactionRecord, UserSummary } from '../shared/types';

interface DashboardData {
  myBorrowings: TransactionRecord[];
  myLendings: TransactionRecord[];
  incomingRequests: Array<{
    id: number;
    resource_title: string;
    resource_location: string;
    requester_name: string;
    requester_trust_score: number;
    start_date: string;
    end_date: string;
    intended_use: string;
  }>;
  recommended: ResourceRecord[];
  recentActivity?: Array<{
    id: number;
    type: string;
    title: string;
    body: string;
    link_view: string;
    link_id?: number | null;
    created_at: string;
  }>;
  upcomingReturns?: TransactionRecord[];
}

interface StudentDashboardProps {
  user: UserSummary;
  unreadNotifications?: number;
  onOpenNotifications?: () => void;
  onSearch: (q: string) => void;
  onNavigate: (area: 'explore' | 'list' | 'activity' | 'profile', extra?: Record<string, unknown>) => void;
  onOpenResource: (resourceId: number) => void;
  onOpenTransaction: (txId: number) => void;
}

function getDueUrgency(dueDateStr: string): { label: string; isUrgent: boolean; tone: 'red' | 'amber' | 'teal' } {
  const today = new Date().toISOString().slice(0, 10);
  const diffDays = Math.round((Date.parse(dueDateStr) - Date.parse(today)) / 86_400_000);
  if (diffDays < 0) return { label: `${Math.abs(diffDays)}d overdue`, isUrgent: true, tone: 'red' };
  if (diffDays === 0) return { label: 'Due today', isUrgent: true, tone: 'amber' };
  if (diffDays === 1) return { label: 'Due tomorrow', isUrgent: true, tone: 'amber' };
  return { label: `Due in ${diffDays}d`, isUrgent: false, tone: 'teal' };
}

export function StudentDashboard({
  user,
  unreadNotifications = 0,
  onOpenNotifications,
  onSearch,
  onNavigate,
  onOpenResource,
  onOpenTransaction,
}: StudentDashboardProps) {
  const { pushToast } = useFeedback();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const loadDashboard = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<DashboardData>('/api/dashboard/student');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDashboard();
  }, [user.id]);

  const handleRequestAction = async (requestId: number, action: 'accept' | 'reject') => {
    try {
      await apiFetch(`/api/borrow-requests/${requestId}/respond`, {
        method: 'POST',
        body: { action },
      });
      pushToast(
        action === 'accept' ? 'Request approved and scheduled for QR handover.' : 'Request declined.',
        'success'
      );
      await loadDashboard();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not update request.', 'error');
    }
  };

  if (loading) {
    return (
      <div className="space-y-6 max-w-6xl">
        <div className="h-44 bg-white border border-slate-200 rounded-2xl p-6 flex flex-col justify-center gap-3">
          <div className="h-4 w-40 bg-slate-200 rounded" />
          <div className="h-7 w-64 bg-slate-200/80 rounded" />
          <div className="h-10 w-full bg-slate-100 rounded-xl" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl p-4 space-y-2">
              <div className="h-3 w-20 bg-slate-200 rounded" />
              <div className="h-6 w-12 bg-slate-200/80 rounded" />
            </div>
          ))}
        </div>
        <div className="h-56 bg-white border border-slate-200 rounded-2xl" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="card-surface p-6 space-y-3 border-red-200">
        <p className="text-sm font-medium text-red-800">{error || 'Unable to load dashboard.'}</p>
        <button
          type="button"
          onClick={() => void loadDashboard()}
          className="px-4 py-2 text-xs font-semibold bg-indigo-700 text-white rounded-lg"
        >
          Retry
        </button>
      </div>
    );
  }

  const allActiveTx = [...data.myBorrowings, ...data.myLendings];
  const urgentTx = (data.upcomingReturns ?? allActiveTx).filter((tx) => {
    const u = getDueUrgency(tx.dueDate);
    return tx.isOverdue || u.isUrgent || tx.status === 'handover_pending' || tx.status === 'return_requested';
  });
  const needsAttentionCount = data.incomingRequests.length + urgentTx.length;
  const recommended = data.recommended.slice(0, 4);
  const recentRows = (data.recentActivity ?? []).slice(0, 3);

  return (
    <div className="space-y-7 max-w-6xl">
      {/* 1. Clean Greeting & Search Hero */}
      <section className="card-surface bg-gradient-to-br from-white via-indigo-50/25 to-sky-50/40 p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1 font-semibold text-slate-900">
                {user.verificationStatus === 'verified' ? (
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-amber-600" />
                )}
                {user.verificationStatus === 'verified' ? 'Verified Student' : 'Verification Pending'}
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span>{user.departmentName}</span>
              <span aria-hidden="true" className="hidden sm:inline text-slate-300">·</span>
              <TrustLevelBadge level={user.level} isNewMember={!user.hasSufficientTrustData} />
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
              Hello, {user.fullName.split(' ')[0]}
            </h1>
            <p className="text-sm text-slate-500">
              Borrow textbooks, calculators, and lab tools near {user.preferredLocation}.
            </p>
          </div>

          {onOpenNotifications && (
            <button
              type="button"
              onClick={onOpenNotifications}
              className="self-start inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 shrink-0 min-h-[40px]"
            >
              <Bell className="w-4 h-4 text-indigo-700" />
              <span>Alerts</span>
              {unreadNotifications > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 tabular-nums">
                  {unreadNotifications}
                </span>
              )}
            </button>
          )}
        </div>

        {user.verificationStatus !== 'verified' && (
          <button
            type="button"
            onClick={() => onNavigate('profile', { profileSection: 'verification' })}
            className="w-full text-left text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 hover:bg-amber-100/70 transition-colors"
          >
            Complete your student email verification to start borrowing or listing items →
          </button>
        )}

        {/* Search + 2 Primary Actions */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSearch(searchQuery.trim());
          }}
          className="flex flex-col md:flex-row gap-3"
        >
          <div className="flex-1 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="What do you need today?"
              aria-label="What do you need today?"
              className="w-full pl-10 pr-4 py-2.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-700 min-h-[44px]"
            />
          </div>
          <div className="flex flex-wrap sm:flex-nowrap gap-2.5 shrink-0">
            <button
              type="submit"
              className="flex-1 sm:flex-none px-4 py-2.5 btn-primary-gradient text-white text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-2 min-h-[44px] whitespace-nowrap shrink-0"
            >
              <Compass className="w-4 h-4" />
              Find a Resource
            </button>
            <button
              type="button"
              onClick={() => onNavigate('list')}
              className="flex-1 sm:flex-none px-4 py-2.5 bg-white hover:bg-slate-50 text-slate-900 border border-slate-300 text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-2 min-h-[44px] whitespace-nowrap shrink-0"
            >
              <PlusCircle className="w-4 h-4 text-indigo-700" />
              Share a Resource
            </button>
          </div>
        </form>
      </section>

      {/* 2. 3 Interactive Summary Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          label="Borrowed"
          value={data.myBorrowings.length}
          subtext={data.myBorrowings.some((t) => t.isOverdue) ? 'Overdue item needs return' : 'Active items borrowed'}
          tone={data.myBorrowings.some((t) => t.isOverdue) ? 'red' : 'indigo'}
          icon={<Package className="w-4 h-4" />}
          onClick={() => onNavigate('activity', { activityTab: 'borrowing' })}
        />
        <StatCard
          label="Lent"
          value={data.myLendings.length}
          subtext="Items currently shared"
          tone="teal"
          icon={<TrendingUp className="w-4 h-4" />}
          onClick={() => onNavigate('activity', { activityTab: 'lending' })}
        />
        <StatCard
          label="Pending"
          value={data.incomingRequests.length}
          subtext={data.incomingRequests.length > 0 ? 'Requests awaiting approval' : 'All caught up'}
          tone={data.incomingRequests.length > 0 ? 'amber' : 'default'}
          icon={<CalendarClock className="w-4 h-4" />}
          onClick={() => onNavigate('activity', { activityTab: 'requests' })}
        />
      </section>

      {/* 3. Conditional Needs Attention Section */}
      {needsAttentionCount > 0 && (
        <section className="card-surface p-5 sm:p-6 space-y-4 border-amber-200/80">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">Needs Attention ({needsAttentionCount})</h2>
              <p className="text-xs text-slate-500">Requests, upcoming handovers, or items due soon</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('activity', { activityTab: data.incomingRequests.length > 0 ? 'requests' : 'borrowing' })}
              className="text-xs font-semibold text-indigo-700 hover:underline inline-flex items-center gap-1"
            >
              Open Activity <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-slate-100">
            {data.incomingRequests.slice(0, 3).map((req) => (
              <div key={`req-${req.id}`} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-semibold text-slate-900 truncate">{req.resource_title}</p>
                  <p className="text-xs text-slate-500 tabular-nums">
                    Request from {req.requester_name} · {req.start_date} to {req.end_date}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleRequestAction(req.id, 'accept')}
                    className="px-3 py-1.5 text-xs font-semibold bg-indigo-700 text-white rounded-lg hover:bg-indigo-800 inline-flex items-center gap-1 min-h-[36px]"
                  >
                    <Check className="w-3.5 h-3.5" /> Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRequestAction(req.id, 'reject')}
                    className="px-3 py-1.5 text-xs font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1 min-h-[36px]"
                  >
                    <X className="w-3.5 h-3.5" /> Decline
                  </button>
                </div>
              </div>
            ))}

            {urgentTx.slice(0, 3).map((tx) => {
              const urgency = getDueUrgency(tx.dueDate);
              return (
                <div key={`tx-${tx.id}`} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900 truncate">{tx.resourceTitle}</span>
                      <StatusTag status={tx.status} isOverdue={tx.isOverdue} />
                    </div>
                    <p className="text-xs text-slate-500 tabular-nums">
                      {tx.ownerId === user.id ? `Lending to ${tx.borrowerName}` : `Borrowed from ${tx.ownerName}`} ·{' '}
                      <span className={urgency.tone === 'red' ? 'text-red-700 font-semibold' : 'text-amber-700 font-semibold'}>
                        {urgency.label} ({tx.dueDate})
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenTransaction(tx.id)}
                    className="px-3.5 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 shrink-0 self-start sm:self-center min-h-[36px]"
                  >
                    Manage & QR
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 4. Recommended Resources (Max 4) */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Recommended For You</h2>
            <p className="text-xs text-slate-500">Available items near {user.preferredLocation}</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('explore')}
            className="text-xs font-semibold text-indigo-700 hover:underline whitespace-nowrap shrink-0 inline-flex items-center gap-1"
          >
            See All <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {recommended.map((item) => (
            <article key={item.id} className="card-interactive group overflow-hidden flex flex-col justify-between">
              <div>
                <div className="overflow-hidden aspect-[4/3] bg-slate-100 border-b border-slate-100">
                  <ResourceImage
                    src={item.images[0]}
                    alt={item.title}
                    category={item.categoryName}
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                </div>
                <div className="p-4 space-y-1.5">
                  <h3 className="text-sm font-bold text-slate-900 line-clamp-1">{item.title}</h3>
                  <p className="text-xs text-slate-500 flex items-center gap-1 truncate">
                    <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                    <span className="truncate">{item.categoryName} · {item.location}</span>
                  </p>
                  <p className="text-xs text-slate-600 capitalize">
                    {item.sharingMethod} · {item.ownerName}
                  </p>
                </div>
              </div>
              <div className="px-4 pb-4 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-emerald-700 tabular-nums">
                  {item.availableQty > 0 ? 'Available' : 'Waitlist'}
                </span>
                <button
                  type="button"
                  onClick={() => onOpenResource(item.id)}
                  className="px-3 py-1.5 text-xs font-semibold bg-indigo-700 text-white rounded-lg hover:bg-indigo-800 min-h-[34px]"
                >
                  View Details
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* 5. Recent Activity (2-3 compact rows) */}
      {recentRows.length > 0 && (
        <section className="card-surface p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Recent Activity</h2>
            <button
              type="button"
              onClick={() => onNavigate('activity')}
              className="text-xs font-semibold text-indigo-700 hover:underline"
            >
              View All
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {recentRows.map((act) => (
              <button
                key={act.id}
                type="button"
                onClick={() => {
                  if (act.link_id && (act.link_view === 'activity' || act.type.includes('tx'))) {
                    onOpenTransaction(act.link_id);
                  } else {
                    onNavigate('activity');
                  }
                }}
                className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 rounded-lg px-2 -mx-2 transition-colors"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 truncate">{act.title}</p>
                  <p className="text-xs text-slate-500 truncate">{act.body}</p>
                </div>
                <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
                  {act.created_at.slice(0, 10)}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
