import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileWarning,
  LifeBuoy,
  Package,
  RefreshCw,
  Search,
  ShieldAlert,
  UserCheck,
  Users,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { EmptyStateCard, StatCard, StatusTag } from './ui/Primitives';
import { useFeedback } from './ui/ToastProvider';
import type {
  CategoryRecord,
  PlatformSettings,
  ResourceRecord,
  SupportTicketRecord,
  TransactionRecord,
  UserSummary,
} from '../shared/types';

export type AdminSection =
  | 'overview'
  | 'users'
  | 'resources'
  | 'transactions'
  | 'moderation'
  | 'disputes'
  | 'fraud'
  | 'analytics'
  | 'announcements'
  | 'settings';

interface OverviewResponse {
  kpis: {
    totalUsers?: number;
    registeredStudents: number;
    verifiedStudents: number;
    pendingVerifications: number;
    totalResources: number;
    availableResources: number;
    activeBorrowings: number;
    completedTransactions: number;
    overdueTransactions: number;
    pendingRequests: number;
    openDisputes: number;
    openFraudAlerts: number;
    openSupportTickets?: number;
  };
  monthlyActivity?: Array<{ period: string; requests: number; completed: number }>;
  recentAuditLogs?: Array<{ id: number; action: string; target_type: string; created_at: string; actor_name: string | null }>;
  categoryUtilization: Array<{ category: string; listings: number; transactions: number }>;
  departmentParticipation: Array<{ department: string; students: number; listings: number }>;
  demandForecasts: Array<{
    categoryId: number;
    categoryName: string;
    history: Array<{ periodDate: string; requestCount: number; completedCount: number; isExamPeriod: boolean }>;
    forecast: {
      sufficientData: boolean;
      historicalAverage: number;
      predictedNextPeriod: number;
      percentageChange: number;
      confidenceLabel: string;
      confidenceScore: number;
      methodology: string;
    };
  }>;
  sustainability: {
    duplicatePurchasesAvoided: number;
    estimatedSavingsInr: number;
    assumptions: string[];
  };
}

interface AdminPortalProps {
  user: UserSummary;
  section: AdminSection;
  demoModeEnabled?: boolean;
  categories: CategoryRecord[];
  settings: PlatformSettings;
  onSectionChange?: (s: AdminSection) => void;
  onSettingsUpdated: (s: PlatformSettings) => void;
  onRefreshBootstrap: () => void;
}

interface AdminUserRow {
  id: number;
  full_name: string;
  email: string;
  role: string;
  verification_status: string;
  department_name: string;
  student_id: string;
  trust_score: number;
  is_demo: number;
}

const PAGE_SIZE = 10;

function exportCsv(filename: string, rows: Array<Array<string | number | boolean | null | undefined>>) {
  const csv = rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function AdminPortal({
  user,
  section,
  demoModeEnabled = false,
  categories,
  settings,
  onSectionChange,
  onSettingsUpdated,
  onRefreshBootstrap,
}: AdminPortalProps) {
  const { pushToast, confirmAction } = useFeedback();
  const isAdmin = user.role === 'admin' || user.role === 'super_admin';
  const canVerifyUsers = isAdmin || user.role === 'dept_coordinator';

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [usersList, setUsersList] = useState<AdminUserRow[]>([]);
  const [resourcesList, setResourcesList] = useState<ResourceRecord[]>([]);
  const [txList, setTxList] = useState<TransactionRecord[]>([]);
  const [modData, setModData] = useState<{
    disputes: Array<Record<string, unknown>>;
    reports: Array<Record<string, unknown>>;
    fraudAlerts: Array<Record<string, unknown>>;
  }>({ disputes: [], reports: [], fraudAlerts: [] });
  const [supportTickets, setSupportTickets] = useState<SupportTicketRecord[]>([]);
  const [ticketReplies, setTicketReplies] = useState<Record<number, string>>({});
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [lastBackupInfo, setLastBackupInfo] = useState<{ fileName: string; byteSize: number } | null>(null);

  // Shared table controls (search, filter, sort, pagination)
  const [tableQuery, setTableQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [sortKey, setSortKey] = useState<string>('default');
  const [page, setPage] = useState(1);

  const [formSettings, setFormSettings] = useState<PlatformSettings>(settings);
  const [newCatName, setNewCatName] = useState('');
  const [newCatPrice, setNewCatPrice] = useState(500);
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annCat, setAnnCat] = useState('Platform Update');

  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  useEffect(() => {
    setFormSettings(settings);
  }, [settings]);

  useEffect(() => {
    setTableQuery('');
    setStatusFilter('all');
    setSortKey('default');
    setPage(1);
  }, [section]);

  const loadSectionData = async () => {
    setLoading(true);
    setErr('');
    try {
      const ov = await apiFetch<OverviewResponse>('/api/admin/overview');
      setOverview(ov);

      if (section === 'overview') {
        const [u, t, m] = await Promise.all([
          apiFetch<{ users: AdminUserRow[] }>('/api/admin/users').catch(() => ({ users: [] as AdminUserRow[] })),
          user.role !== 'dept_coordinator'
            ? apiFetch<{ transactions: TransactionRecord[] }>('/api/admin/transactions').catch(() => ({
                transactions: [] as TransactionRecord[],
              }))
            : Promise.resolve({ transactions: [] as TransactionRecord[] }),
          user.role !== 'dept_coordinator'
            ? apiFetch<typeof modData>('/api/admin/moderation').catch(() => ({
                disputes: [],
                reports: [],
                fraudAlerts: [],
              }))
            : Promise.resolve({ disputes: [], reports: [], fraudAlerts: [] }),
        ]);
        setUsersList(u.users);
        setTxList(t.transactions);
        setModData(m);
      } else if (section === 'users') {
        const u = await apiFetch<{ users: AdminUserRow[] }>('/api/admin/users');
        setUsersList(u.users);
      } else if (section === 'resources') {
        const r = await apiFetch<{ resources: ResourceRecord[] }>('/api/resources');
        setResourcesList(r.resources);
      } else if (section === 'transactions') {
        const t = await apiFetch<{ transactions: TransactionRecord[] }>('/api/admin/transactions');
        setTxList(t.transactions);
      } else if (section === 'moderation' || section === 'disputes' || section === 'fraud') {
        const [m, sup] = await Promise.all([
          apiFetch<typeof modData>('/api/admin/moderation'),
          apiFetch<{ tickets: SupportTicketRecord[] }>('/api/admin/support'),
        ]);
        setModData(m);
        setSupportTickets(sup.tickets);
      } else if (section === 'settings' && isAdmin) {
        const l = await apiFetch<{ logs: typeof auditLogs }>('/api/admin/audit-logs');
        setAuditLogs(l.logs);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to load management data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSectionData();
  }, [section]);

  const updateUserVerification = async (targetId: number, targetName: string, status: string) => {
    if (status === 'suspended') {
      const ok = await confirmAction({
        title: `Suspend ${targetName}?`,
        message: 'Suspended accounts cannot borrow, list resources, or generate QR tokens until reactivated.',
        confirmLabel: 'Suspend Account',
        tone: 'danger',
      });
      if (!ok) return;
    }
    try {
      await apiFetch(`/api/admin/users/${targetId}/verification`, {
        method: 'POST',
        body: { status },
      });
      pushToast(`User status updated to "${status}".`);
      await loadSectionData();
    } catch (e) {
      pushToast(e instanceof Error ? e.message : 'Failed to update user status.', 'error');
    }
  };

  const suspendListing = async (id: number, title: string, status: string) => {
    if (status === 'suspended') {
      const ok = await confirmAction({
        title: `Suspend listing "${title}"?`,
        message: 'Suspended listings are hidden from student search and unavailable for new requests.',
        confirmLabel: 'Suspend Listing',
        tone: 'danger',
      });
      if (!ok) return;
    }
    try {
      await apiFetch(`/api/resources/${id}`, { method: 'PATCH', body: { status } });
      pushToast(`Listing status updated to ${status}.`);
      await loadSectionData();
    } catch (e) {
      pushToast(e instanceof Error ? e.message : 'Failed to update listing status.', 'error');
    }
  };

  const resolveDispute = async (id: number, status: string, resolution: string) => {
    try {
      await apiFetch(`/api/admin/disputes/${id}/resolve`, {
        method: 'POST',
        body: { status, resolution },
      });
      pushToast(`Dispute #${id} marked ${status}.`);
      await loadSectionData();
    } catch (e) {
      pushToast(e instanceof Error ? e.message : 'Failed to resolve dispute.', 'error');
    }
  };

  const resolveReport = async (id: number, status: string) => {
    try {
      await apiFetch(`/api/admin/reports/${id}/resolve`, {
        method: 'POST',
        body: { status, resolution: 'Reviewed by campus moderator.' },
      });
      pushToast(`Report #${id} marked ${status}.`);
      await loadSectionData();
    } catch (e) {
      pushToast(e instanceof Error ? e.message : 'Failed to resolve report.', 'error');
    }
  };

  const respondSupportTicket = async (id: number, status: 'in_progress' | 'resolved') => {
    const response = (ticketReplies[id] ?? '').trim();
    if (!response && status === 'resolved') {
      pushToast('Enter a reply before marking a support ticket resolved.', 'error');
      return;
    }
    try {
      await apiFetch(`/api/admin/support/${id}/respond`, {
        method: 'POST',
        body: { status, response: response || 'In progress with campus support.' },
      });
      pushToast(`Support ticket #${id} updated (${status}).`);
      await loadSectionData();
    } catch (e) {
      pushToast(e instanceof Error ? e.message : 'Failed to update support ticket.', 'error');
    }
  };

  const reviewFraudAlert = async (id: number, status: string) => {
    try {
      await apiFetch(`/api/admin/fraud-alerts/${id}/review`, {
        method: 'POST',
        body: { status },
      });
      pushToast(`Fraud alert #${id} marked ${status}.`);
      await loadSectionData();
    } catch (e) {
      pushToast(e instanceof Error ? e.message : 'Failed to update fraud alert.', 'error');
    }
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ settings: PlatformSettings }>('/api/admin/settings', {
        method: 'PUT',
        body: formSettings,
      });
      onSettingsUpdated(res.settings);
      pushToast('Platform operational rules updated and audit-logged.');
      await loadSectionData();
    } catch (e) {
      pushToast(e instanceof Error ? e.message : 'Failed to save platform rules.', 'error');
    }
  };

  const addCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) return;
    try {
      await apiFetch('/api/admin/categories', {
        method: 'POST',
        body: { name: newCatName, referencePriceInr: newCatPrice },
      });
      setNewCatName('');
      pushToast('Resource category added.');
      onRefreshBootstrap();
    } catch (e) {
      pushToast(e instanceof Error ? e.message : 'Failed to add category.', 'error');
    }
  };

  const publishAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/announcements', {
        method: 'POST',
        body: { title: annTitle, body: annBody, category: annCat, isPinned: true },
      });
      setAnnTitle('');
      setAnnBody('');
      pushToast('Announcement published to student dashboards.');
      onRefreshBootstrap();
    } catch (e) {
      pushToast(e instanceof Error ? e.message : 'Failed to publish announcement.', 'error');
    }
  };

  const createBackup = async () => {
    setCreatingBackup(true);
    try {
      const res = await apiFetch<{ fileName: string; byteSize: number }>('/api/admin/backups', {
        method: 'POST',
      });
      setLastBackupInfo({ fileName: res.fileName, byteSize: res.byteSize });
      pushToast(`SQLite backup created (${res.fileName}, ${Math.round(res.byteSize / 1024)} KB).`);
      await loadSectionData();
    } catch (e) {
      pushToast(e instanceof Error ? e.message : 'Database backup failed.', 'error');
    } finally {
      setCreatingBackup(false);
    }
  };

  const resetDemoData = async () => {
    const ok = await confirmAction({
      title: 'Reset demonstration dataset?',
      message: 'Restores seeded demo listings, users, and transactions while keeping newly registered accounts.',
      confirmLabel: 'Reset Demo Data',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await apiFetch('/api/admin/demo/reset', { method: 'POST' });
      pushToast('Demo dataset reset cleanly while preserving real accounts.');
      await loadSectionData();
    } catch (e) {
      pushToast(e instanceof Error ? e.message : 'Failed to reset demo dataset.', 'error');
    }
  };

  // Filtered + Sorted Data
  const filteredUsers = useMemo(() => {
    const q = tableQuery.trim().toLowerCase();
    const list = usersList.filter((u) => {
      if (statusFilter !== 'all' && u.verification_status !== statusFilter) return false;
      if (!q) return true;
      return (
        u.full_name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.student_id.toLowerCase().includes(q) ||
        u.department_name.toLowerCase().includes(q)
      );
    });
    if (sortKey === 'trust') {
      list.sort((a, b) => (sortDir === 'asc' ? a.trust_score - b.trust_score : b.trust_score - a.trust_score));
    } else if (sortKey === 'name') {
      list.sort((a, b) =>
        sortDir === 'asc' ? a.full_name.localeCompare(b.full_name) : b.full_name.localeCompare(a.full_name)
      );
    }
    return list;
  }, [usersList, tableQuery, statusFilter, sortKey, sortDir]);

  const filteredResources = useMemo(() => {
    const q = tableQuery.trim().toLowerCase();
    return resourcesList.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        r.ownerName.toLowerCase().includes(q) ||
        r.categoryName.toLowerCase().includes(q) ||
        r.location.toLowerCase().includes(q)
      );
    });
  }, [resourcesList, tableQuery, statusFilter]);

  const filteredTransactions = useMemo(() => {
    const q = tableQuery.trim().toLowerCase();
    const list = txList.filter((tx) => {
      if (statusFilter === 'overdue') {
        if (!tx.isOverdue) return false;
      } else if (statusFilter !== 'all' && tx.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        tx.txCode.toLowerCase().includes(q) ||
        tx.resourceTitle.toLowerCase().includes(q) ||
        tx.ownerName.toLowerCase().includes(q) ||
        tx.borrowerName.toLowerCase().includes(q)
      );
    });
    if (sortKey === 'dueDate') {
      list.sort((a, b) => (sortDir === 'asc' ? a.dueDate.localeCompare(b.dueDate) : b.dueDate.localeCompare(a.dueDate)));
    }
    return list;
  }, [txList, tableQuery, statusFilter, sortKey, sortDir]);

  const paginate = <T,>(items: T[]) => {
    const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
    const safePage = Math.min(page, totalPages);
    const slice = items.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
    return { slice, totalPages, safePage };
  };

  const renderPagination = (totalItems: number, totalPages: number, safePage: number) => {
    if (totalItems <= PAGE_SIZE) return null;
    return (
      <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600 tabular-nums">
        <span>
          Page {safePage} of {totalPages} ({totalItems} records)
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="px-2.5 py-1 border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1"
          >
            <ChevronLeft className="w-3.5 h-3.5" /> Prev
          </button>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="px-2.5 py-1 border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1"
          >
            Next <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  };

  const downloadSustainabilityReport = () => {
    if (!overview) return;
    exportCsv('campusloop-sustainability-report.csv', [
      ['Metric', 'Value'],
      ['Total Resources', overview.kpis.totalResources],
      ['Completed Transactions', overview.kpis.completedTransactions],
      ['Estimated Duplicate Purchases Avoided', overview.sustainability.duplicatePurchasesAvoided],
      ['Estimated Student Savings (INR)', overview.sustainability.estimatedSavingsInr],
      ['Assumptions', overview.sustainability.assumptions.join(' | ')],
    ]);
    pushToast('Sustainability report CSV downloaded.', 'info');
  };

  const downloadUsersCsv = () => {
    exportCsv('campusloop-users.csv', [
      ['ID', 'Name', 'Email', 'Student ID', 'Department', 'Role', 'Status', 'Trust Score'],
      ...filteredUsers.map((u) => [
        u.id,
        u.full_name,
        u.email,
        u.student_id,
        u.department_name,
        u.role,
        u.verification_status,
        u.trust_score,
      ]),
    ]);
    pushToast('Users CSV exported.', 'info');
  };

  const downloadTransactionsCsv = () => {
    exportCsv('campusloop-transactions.csv', [
      ['Code', 'Type', 'Resource', 'Owner', 'Borrower', 'Borrow Date', 'Due Date', 'Return Date', 'Status', 'Overdue'],
      ...filteredTransactions.map((t) => [
        t.txCode,
        t.type,
        t.resourceTitle,
        t.ownerName,
        t.borrowerName,
        t.borrowDate,
        t.dueDate,
        t.returnDate ?? '',
        t.status,
        t.isOverdue ? 'Yes' : 'No',
      ]),
    ]);
    pushToast('Transactions CSV exported.', 'info');
  };

  if (loading && !overview) {
    return (
      <div className="card-surface p-8 text-sm text-slate-500 animate-pulse">
        Loading management console...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {err && <p className="text-xs text-red-800 bg-red-50 border border-red-200 p-3 rounded-lg">{err}</p>}

      {section === 'overview' && overview && (() => {
        const pendingUsers = usersList.filter((u) => ['pending', 'unverified'].includes(u.verification_status));
        const overdueItems = txList.filter((tx) => tx.isOverdue);
        const unresolvedDisputes = modData.disputes.filter(
          (d) => !['resolved', 'closed'].includes(String(d.status))
        );
        const pendingActionsTotal =
          overview.kpis.pendingVerifications +
          overview.kpis.overdueTransactions +
          overview.kpis.openDisputes +
          overview.kpis.openFraudAlerts +
          (overview.kpis.openSupportTickets ?? 0);

        return (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
                  {isAdmin ? 'Administrator Overview' : 'Moderator Operations Overview'}
                </h1>
                <p className="text-sm text-slate-500 mt-1">
                  Focused campus health summary, verification backlog, overdue monitoring, and recent audit events.
                </p>
              </div>
              <div className="flex items-center gap-2 self-start">
                {onSectionChange && (
                  <button
                    type="button"
                    onClick={() => onSectionChange('analytics')}
                    className="px-3.5 py-2 text-xs font-semibold border border-slate-300 bg-white rounded-lg hover:bg-slate-50"
                  >
                    View Analytics
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void loadSectionData()}
                  className="px-3.5 py-2 text-xs font-semibold border border-slate-300 bg-white rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Refresh
                </button>
              </div>
            </div>

            {/* 4 Primary KPI Stat Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <StatCard
                label="Students"
                value={overview.kpis.registeredStudents}
                subtext={`${overview.kpis.verifiedStudents} verified`}
                icon={<Users className="w-4 h-4" />}
                onClick={() => onSectionChange?.('users')}
              />
              <StatCard
                label="Resources"
                value={overview.kpis.totalResources}
                subtext={`${overview.kpis.availableResources} available now`}
                icon={<Package className="w-4 h-4" />}
                onClick={() => onSectionChange?.('resources')}
              />
              <StatCard
                label="Active Transactions"
                value={overview.kpis.activeBorrowings}
                subtext={`${overview.kpis.completedTransactions} completed cycles`}
                tone="teal"
                icon={<Activity className="w-4 h-4" />}
                onClick={() => onSectionChange?.('transactions')}
              />
              <StatCard
                label="Pending Actions"
                value={pendingActionsTotal}
                subtext={`${overview.kpis.pendingVerifications} verify · ${overview.kpis.overdueTransactions} overdue · ${overview.kpis.openDisputes} disputes`}
                tone={pendingActionsTotal > 0 ? 'amber' : 'indigo'}
                icon={<ShieldAlert className="w-4 h-4" />}
                onClick={() => onSectionChange?.('moderation')}
              />
            </div>

            {/* 4 Focused Operational Lists */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* 1. Pending Verifications */}
              <div className="card-surface p-5 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                  <h2 className="text-sm font-bold text-slate-900 inline-flex items-center gap-2">
                    <UserCheck className="w-4 h-4 text-indigo-800" />
                    Pending Verifications ({overview.kpis.pendingVerifications})
                  </h2>
                  {onSectionChange && (
                    <button
                      type="button"
                      onClick={() => onSectionChange('users')}
                      className="text-xs font-semibold text-indigo-800 hover:underline"
                    >
                      View All
                    </button>
                  )}
                </div>
                {pendingUsers.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4">No student accounts awaiting verification.</p>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {pendingUsers.slice(0, 5).map((u) => (
                      <div key={u.id} className="py-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">{u.full_name}</p>
                          <p className="text-slate-500 truncate">
                            {u.student_id} · {u.department_name}
                          </p>
                        </div>
                        {canVerifyUsers ? (
                          <button
                            type="button"
                            onClick={() => void updateUserVerification(u.id, u.full_name, 'verified')}
                            className="px-2.5 py-1 bg-indigo-900 text-white rounded font-semibold shrink-0 hover:bg-indigo-800"
                          >
                            Verify
                          </button>
                        ) : (
                          <StatusTag status={u.verification_status} />
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 2. Overdue Transactions */}
              <div className="card-surface p-5 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                  <h2 className="text-sm font-bold text-slate-900 inline-flex items-center gap-2">
                    <Activity className="w-4 h-4 text-red-700" />
                    Overdue Transactions ({overview.kpis.overdueTransactions})
                  </h2>
                  {onSectionChange && (
                    <button
                      type="button"
                      onClick={() => onSectionChange('transactions')}
                      className="text-xs font-semibold text-indigo-800 hover:underline"
                    >
                      View All
                    </button>
                  )}
                </div>
                {overdueItems.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4">All active campus borrowings are currently on time.</p>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs tabular-nums">
                    {overdueItems.slice(0, 5).map((tx) => (
                      <div key={tx.id} className="py-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">{tx.resourceTitle}</p>
                          <p className="text-slate-500 truncate">
                            {tx.txCode} · Borrower: {tx.borrowerName}
                          </p>
                        </div>
                        <span className="text-red-700 font-semibold shrink-0">Due {tx.dueDate}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 3. Unresolved Disputes */}
              <div className="card-surface p-5 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                  <h2 className="text-sm font-bold text-slate-900 inline-flex items-center gap-2">
                    <FileWarning className="w-4 h-4 text-amber-700" />
                    Unresolved Disputes ({overview.kpis.openDisputes})
                  </h2>
                  {onSectionChange && (
                    <button
                      type="button"
                      onClick={() => onSectionChange('disputes')}
                      className="text-xs font-semibold text-indigo-800 hover:underline"
                    >
                      Open Queue
                    </button>
                  )}
                </div>
                {unresolvedDisputes.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4">No unresolved disputes or condition escalations.</p>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {unresolvedDisputes.slice(0, 5).map((d) => (
                      <div key={String(d.id)} className="py-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">
                            {String(d.case_code)} · {String(d.resource_title)}
                          </p>
                          <p className="text-slate-500 truncate">{String(d.reason)}</p>
                        </div>
                        <StatusTag status={String(d.status)} />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 4. Recent Activity */}
              <div className="card-surface p-5 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                  <h2 className="text-sm font-bold text-slate-900">Recent Activity</h2>
                  {isAdmin && onSectionChange && (
                    <button
                      type="button"
                      onClick={() => onSectionChange('settings')}
                      className="text-xs font-semibold text-indigo-800 hover:underline"
                    >
                      Full Log
                    </button>
                  )}
                </div>
                <div className="divide-y divide-slate-100 text-xs tabular-nums max-h-60 overflow-y-auto">
                  {(overview.recentAuditLogs ?? []).length === 0 ? (
                    <p className="text-slate-500 py-4">No audit events recorded yet.</p>
                  ) : (
                    (overview.recentAuditLogs ?? []).slice(0, 8).map((log) => (
                      <div key={log.id} className="py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0 truncate">
                          <strong className="font-mono text-slate-900">{log.action}</strong>{' '}
                          <span className="text-slate-500">· {log.actor_name ?? 'System'}</span>
                        </div>
                        <span className="text-slate-400 shrink-0">{log.created_at.slice(0, 16)}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {section === 'users' && (() => {
        const { slice, totalPages, safePage } = paginate(filteredUsers);
        return (
          <div className="card-surface overflow-hidden">
            <div className="p-5 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <h1 className="text-lg font-bold text-slate-900">Student Accounts & Verification Queue</h1>
                <p className="text-xs text-slate-500">{filteredUsers.length} matching accounts</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    value={tableQuery}
                    onChange={(e) => {
                      setTableQuery(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Search name, email, ID..."
                    className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <select
                  aria-label="Filter account status"
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value);
                    setPage(1);
                  }}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="all">All Statuses</option>
                  <option value="verified">Verified</option>
                  <option value="pending">Pending</option>
                  <option value="unverified">Unverified</option>
                  <option value="suspended">Suspended</option>
                </select>
                <button
                  type="button"
                  onClick={downloadUsersCsv}
                  className="px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> CSV
                </button>
              </div>
            </div>

            {/* Mobile Card View */}
            <div className="md:hidden divide-y divide-slate-100">
              {slice.map((u) => (
                <div key={u.id} className="p-4 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-bold text-slate-900 text-sm">{u.full_name}</p>
                      <p className="text-slate-500">{u.email}</p>
                    </div>
                    <StatusTag status={u.verification_status} />
                  </div>
                  <p className="text-slate-600 tabular-nums">
                    {u.student_id} · {u.department_name} · Trust <strong>{u.trust_score}</strong>
                  </p>
                  {(canVerifyUsers || isAdmin) && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {canVerifyUsers && u.verification_status !== 'verified' && (
                        <button
                          type="button"
                          onClick={() => void updateUserVerification(u.id, u.full_name, 'verified')}
                          className="px-3 py-1.5 bg-indigo-900 text-white rounded-lg font-semibold"
                        >
                          Verify
                        </button>
                      )}
                      {isAdmin && u.role === 'student' && u.verification_status !== 'suspended' && (
                        <button
                          type="button"
                          onClick={() => void updateUserVerification(u.id, u.full_name, 'suspended')}
                          className="px-3 py-1.5 border border-red-200 text-red-700 rounded-lg"
                        >
                          Suspend
                        </button>
                      )}
                      {isAdmin && u.verification_status === 'suspended' && (
                        <button
                          type="button"
                          onClick={() => void updateUserVerification(u.id, u.full_name, 'verified')}
                          className="px-3 py-1.5 border border-emerald-300 text-emerald-800 rounded-lg"
                        >
                          Reactivate
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Desktop Table View */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => {
                          setSortKey('name');
                          setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
                        }}
                        className="inline-flex items-center gap-1 font-semibold hover:text-slate-900"
                      >
                        Student <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-3 px-4">ID & Dept</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setSortKey('trust');
                          setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
                        }}
                        className="inline-flex items-center gap-1 font-semibold hover:text-slate-900"
                      >
                        Trust <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {slice.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{u.full_name}</div>
                        <div className="text-slate-500">{u.email}</div>
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {u.student_id} · {u.department_name}
                      </td>
                      <td className="py-3 px-4 text-slate-700 capitalize">{u.role.replace('_', ' ')}</td>
                      <td className="py-3 px-4">
                        <StatusTag status={u.verification_status} />
                      </td>
                      <td className="py-3 px-4 text-right font-semibold text-slate-900">{u.trust_score}</td>
                      <td className="py-3 px-4 text-right space-x-2">
                        {canVerifyUsers && u.verification_status !== 'verified' && (
                          <button
                            type="button"
                            onClick={() => void updateUserVerification(u.id, u.full_name, 'verified')}
                            className="px-2.5 py-1 bg-indigo-900 text-white rounded font-semibold inline-flex items-center gap-1 hover:bg-indigo-800"
                          >
                            <UserCheck className="w-3 h-3" /> Verify
                          </button>
                        )}
                        {isAdmin && u.role === 'student' && u.verification_status !== 'suspended' && (
                          <button
                            type="button"
                            onClick={() => void updateUserVerification(u.id, u.full_name, 'suspended')}
                            className="px-2.5 py-1 border border-red-200 text-red-700 rounded"
                          >
                            Suspend
                          </button>
                        )}
                        {isAdmin && u.verification_status === 'suspended' && (
                          <button
                            type="button"
                            onClick={() => void updateUserVerification(u.id, u.full_name, 'verified')}
                            className="px-2.5 py-1 border border-emerald-300 text-emerald-800 rounded"
                          >
                            Reactivate
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {renderPagination(filteredUsers.length, totalPages, safePage)}
          </div>
        );
      })()}

      {section === 'resources' && (() => {
        const { slice, totalPages, safePage } = paginate(filteredResources);
        return (
          <div className="card-surface overflow-hidden">
            <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-lg font-bold text-slate-900">Resource Listings Oversight</h1>
                <p className="text-xs text-slate-500">{filteredResources.length} active campus listings</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    value={tableQuery}
                    onChange={(e) => {
                      setTableQuery(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Search title, owner, zone..."
                    className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <select
                  aria-label="Filter listing status"
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value);
                    setPage(1);
                  }}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="all">All Statuses</option>
                  <option value="available">Available</option>
                  <option value="reserved">Reserved</option>
                  <option value="borrowed">Borrowed</option>
                  <option value="paused">Paused</option>
                </select>
              </div>
            </div>

            {slice.length === 0 ? (
              <div className="p-6">
                <EmptyStateCard
                  icon={<Package className="w-5 h-5" />}
                  title="No matching listings"
                  description="Adjust your search or status filter."
                />
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {slice.map((r) => (
                  <div key={r.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <p className="font-semibold text-slate-900 text-sm">{r.title}</p>
                        <StatusTag status={r.status} />
                      </div>
                      <p className="text-slate-500">
                        {r.categoryName} · Owner: {r.ownerName} · {r.location} · Method: {r.sharingMethod}
                      </p>
                    </div>
                    <div className="flex gap-2 shrink-0 self-start sm:self-center">
                      {r.status !== 'suspended' ? (
                        <button
                          type="button"
                          onClick={() => void suspendListing(r.id, r.title, 'suspended')}
                          className="px-3 py-1.5 border border-red-200 text-red-700 rounded-lg hover:bg-red-50"
                        >
                          Suspend
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void suspendListing(r.id, r.title, 'available')}
                          className="px-3 py-1.5 border border-emerald-300 text-emerald-800 rounded-lg"
                        >
                          Restore
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {renderPagination(filteredResources.length, totalPages, safePage)}
          </div>
        );
      })()}

      {section === 'transactions' && (() => {
        const { slice, totalPages, safePage } = paginate(filteredTransactions);
        return (
          <div className="card-surface overflow-hidden">
            <div className="p-5 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <h1 className="text-lg font-bold text-slate-900">Platform Transactions & Overdue Monitor</h1>
                <p className="text-xs text-slate-500">{filteredTransactions.length} matching records</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    value={tableQuery}
                    onChange={(e) => {
                      setTableQuery(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Search TX code, item, peer..."
                    className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <select
                  aria-label="Filter transaction status"
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value);
                    setPage(1);
                  }}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="all">All Statuses</option>
                  <option value="overdue">Overdue Only</option>
                  <option value="reserved">Reserved</option>
                  <option value="active">Active</option>
                  <option value="completed">Completed</option>
                  <option value="disputed">Disputed</option>
                </select>
                <button
                  type="button"
                  onClick={downloadTransactionsCsv}
                  className="px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> CSV
                </button>
              </div>
            </div>

            {/* Mobile Card View */}
            <div className="md:hidden divide-y divide-slate-100">
              {slice.map((tx) => (
                <div key={tx.id} className="p-4 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-slate-900">{tx.txCode}</span>
                    <StatusTag status={tx.status} isOverdue={tx.isOverdue} />
                  </div>
                  <p className="font-semibold text-slate-900 text-sm">{tx.resourceTitle}</p>
                  <p className="text-slate-600 tabular-nums">
                    {tx.ownerName} → {tx.borrowerName} · Due {tx.dueDate}
                  </p>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-3 px-4">Code</th>
                    <th className="py-3 px-4">Resource</th>
                    <th className="py-3 px-4">Owner → Borrower</th>
                    <th className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => {
                          setSortKey('dueDate');
                          setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
                        }}
                        className="inline-flex items-center gap-1 font-semibold hover:text-slate-900"
                      >
                        Due Date <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {slice.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono font-semibold text-slate-900">{tx.txCode}</td>
                      <td className="py-3 px-4 text-slate-800">{tx.resourceTitle}</td>
                      <td className="py-3 px-4 text-slate-600">
                        {tx.ownerName} → {tx.borrowerName}
                      </td>
                      <td className="py-3 px-4 text-slate-700">{tx.dueDate}</td>
                      <td className="py-3 px-4">
                        <StatusTag status={tx.status} isOverdue={tx.isOverdue} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {renderPagination(filteredTransactions.length, totalPages, safePage)}
          </div>
        );
      })()}

      {(section === 'moderation' || section === 'disputes') && (
        <div className="space-y-6">
          <div className="card-surface p-6 space-y-4">
            <h1 className="text-lg font-bold text-slate-900 inline-flex items-center gap-2">
              <FileWarning className="w-5 h-5 text-indigo-800" />
              Dispute Cases Queue
            </h1>
            {modData.disputes.length === 0 ? (
              <p className="text-sm text-slate-500">No disputes in queue.</p>
            ) : (
              <div className="divide-y divide-slate-200">
                {modData.disputes.map((d) => (
                  <div key={String(d.id)} className="py-4 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong className="text-sm text-slate-900 font-mono">
                        {String(d.case_code)} · {String(d.tx_code)} — {String(d.resource_title)}
                      </strong>
                      <StatusTag status={String(d.status)} />
                    </div>
                    <p className="text-slate-600">
                      Opened by {String(d.opener_name)} against {String(d.against_name)}: {String(d.reason)}
                    </p>
                    {String(d.status) !== 'resolved' && String(d.status) !== 'closed' && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            void resolveDispute(
                              Number(d.id),
                              'resolved',
                              'Confirmed overdue/damage; borrower notified and penalty recorded.'
                            )
                          }
                          className="px-3 py-1.5 bg-indigo-900 text-white rounded-lg font-semibold"
                        >
                          Resolve (Confirmed)
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void resolveDispute(
                              Number(d.id),
                              'closed',
                              'Dismissed after evidence review; no penalty applied.'
                            )
                          }
                          className="px-3 py-1.5 border border-slate-300 rounded-lg"
                        >
                          Close Without Penalty
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card-surface p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900">Reported Listings & Conversations</h2>
            {modData.reports.length === 0 ? (
              <p className="text-sm text-slate-500">No open reports.</p>
            ) : (
              <div className="divide-y divide-slate-200">
                {modData.reports.map((rp) => (
                  <div key={String(rp.id)} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div>
                      <p className="font-semibold text-slate-900">
                        {String(rp.case_code)} · {String(rp.category)} ({String(rp.subject_type)} #{String(rp.subject_id)})
                      </p>
                      <p className="text-slate-600">
                        {String(rp.reason)} — by {String(rp.submitter_name)}
                      </p>
                    </div>
                    {String(rp.status) === 'open' ? (
                      <button
                        type="button"
                        onClick={() => void resolveReport(Number(rp.id), 'resolved')}
                        className="px-3 py-1.5 bg-slate-900 text-white rounded-lg shrink-0 self-start sm:self-center"
                      >
                        Mark Resolved
                      </button>
                    ) : (
                      <StatusTag status={String(rp.status)} />
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Student Support Tickets Queue */}
          <div className="card-surface p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900 inline-flex items-center gap-2">
              <LifeBuoy className="w-4 h-4 text-teal-700" /> Student Help & Support Queue ({supportTickets.length})
            </h2>
            {supportTickets.length === 0 ? (
              <p className="text-sm text-slate-500">No student support tickets submitted yet.</p>
            ) : (
              <div className="divide-y divide-slate-200">
                {supportTickets.map((t) => (
                  <div key={t.id} className="py-4 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-sm text-slate-900">{t.subject}</span>
                        <span className="text-slate-500 ml-2">
                          by {t.userName} ({t.category})
                        </span>
                      </div>
                      <StatusTag status={t.status} />
                    </div>
                    <p className="text-slate-700">{t.message}</p>
                    {t.response && (
                      <p className="text-teal-900 bg-teal-50 border border-teal-200 rounded-lg p-2.5">
                        <strong>Staff Reply:</strong> {t.response}
                      </p>
                    )}
                    {t.status !== 'resolved' && (
                      <div className="flex flex-col sm:flex-row gap-2 pt-1">
                        <input
                          value={ticketReplies[t.id] ?? ''}
                          onChange={(e) => setTicketReplies({ ...ticketReplies, [t.id]: e.target.value })}
                          placeholder="Write moderator response..."
                          className="flex-1 px-3 py-1.5 border border-slate-300 rounded-lg"
                        />
                        {t.status === 'open' && (
                          <button
                            type="button"
                            onClick={() => void respondSupportTicket(t.id, 'in_progress')}
                            className="px-3.5 py-1.5 border border-slate-300 text-slate-700 font-semibold rounded-lg hover:bg-slate-50"
                          >
                            Mark In Progress
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void respondSupportTicket(t.id, 'resolved')}
                          className="px-3.5 py-1.5 bg-indigo-900 text-white font-semibold rounded-lg"
                        >
                          Reply & Resolve
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {section === 'fraud' && (
        <div className="card-surface p-6 space-y-4">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-5 h-5 text-red-700" />
            <h1 className="text-lg font-bold text-slate-900">AI Fraud & Anomaly Detection Alerts</h1>
          </div>
          <p className="text-xs text-slate-500">
            Explainable risk scores generated from posting velocity, duplicate titles, and cancellation patterns.
            Administrator review is required before punitive action.
          </p>
          <div className="divide-y divide-slate-200">
            {modData.fraudAlerts.length === 0 ? (
              <p className="text-sm text-slate-500 py-4">No active fraud alerts detected.</p>
            ) : (
              modData.fraudAlerts.map((fa) => (
                <div key={String(fa.id)} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <StatusTag status={String(fa.severity)} />
                      <span className="font-semibold text-slate-900 text-sm">
                        Risk Score {String(fa.risk_score)}/100 · {String(fa.user_name || fa.entity_type)}
                      </span>
                    </div>
                    <p className="text-slate-600">{String(fa.explanation)}</p>
                    <p className="text-slate-400">Status: {String(fa.status)}</p>
                  </div>
                  <div className="flex gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void reviewFraudAlert(Number(fa.id), 'actioned')}
                      className="px-3 py-1.5 bg-red-700 text-white rounded-lg font-semibold"
                    >
                      Flag & Action
                    </button>
                    <button
                      type="button"
                      onClick={() => void reviewFraudAlert(Number(fa.id), 'dismissed')}
                      className="px-3 py-1.5 border border-slate-300 rounded-lg"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {section === 'analytics' && overview && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Demand Forecasting &amp; Sustainability Impact</h1>
              <p className="text-sm text-slate-500 mt-1">
                Borrowing trends, category utilization, department participation, and OLS demand regression.
              </p>
            </div>
            <button
              type="button"
              onClick={downloadSustainabilityReport}
              className="px-4 py-2 text-xs font-semibold bg-indigo-900 text-white rounded-lg inline-flex items-center gap-1.5"
            >
              <Download className="w-4 h-4" /> Download Sustainability Report (CSV)
            </button>
          </div>

          <div className="card-surface p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900">Estimated Campus Reuse Impact</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-y border-slate-200 py-3 tabular-nums">
              <div className="py-2 sm:py-0 sm:pr-5">
                <span className="text-xs text-slate-500">Completed Reuse Cycles</span>
                <p className="text-2xl font-bold text-slate-900 mt-1">{overview.kpis.completedTransactions}</p>
              </div>
              <div className="py-2 sm:py-0 sm:px-5">
                <span className="text-xs text-slate-500">Estimated Duplicate Purchases Avoided</span>
                <p className="text-2xl font-bold text-emerald-700 mt-1">
                  {overview.sustainability.duplicatePurchasesAvoided}
                </p>
              </div>
              <div className="py-2 sm:py-0 sm:pl-5">
                <span className="text-xs text-slate-500">Estimated Student Savings</span>
                <p className="text-2xl font-bold text-indigo-900 mt-1">
                  ₹{overview.sustainability.estimatedSavingsInr.toLocaleString()}
                </p>
              </div>
            </div>
            <div className="text-xs text-slate-500 space-y-1">
              {overview.sustainability.assumptions.map((a, i) => (
                <p key={i}>• {a}</p>
              ))}
            </div>
          </div>

          {/* Monthly Borrowing Trend + Category Utilization + Department Participation */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="card-surface p-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-900">Campus Borrowing Activity Trend</h2>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={overview.monthlyActivity ?? []} margin={{ top: 8, right: 12, left: -12, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="period" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend verticalAlign="top" height={28} wrapperStyle={{ fontSize: 11 }} />
                    <Area type="monotone" dataKey="requests" name="Borrow Requests" stroke="#312E81" fill="#E0E7FF" strokeWidth={2} isAnimationActive={false} />
                    <Area type="monotone" dataKey="completed" name="Completed Returns" stroke="#0D9488" fill="#CCFBF1" strokeWidth={2} isAnimationActive={false} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card-surface p-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-900">Category Utilization (Listings vs Transactions)</h2>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={overview.categoryUtilization.slice(0, 7)} margin={{ top: 8, right: 12, left: 16, bottom: 18 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="category" tick={{ fontSize: 10 }} interval={0} angle={-15} textAnchor="end" height={54} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend verticalAlign="top" height={28} wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="listings" name="Listings" fill="#312E81" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                    <Bar dataKey="transactions" name="Transactions" fill="#2563EB" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="card-surface p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">Department Participation</h2>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={overview.departmentParticipation} margin={{ top: 8, right: 12, left: 16, bottom: 18 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="department" tick={{ fontSize: 10 }} interval={0} angle={-12} textAnchor="end" height={54} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend verticalAlign="top" height={28} wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="students" name="Students" fill="#0F172A" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="listings" name="Listings" fill="#0D9488" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {overview.demandForecasts.slice(0, 4).map((df) => (
              <div key={df.categoryId} className="card-surface p-5 space-y-3">
                <div className="flex justify-between items-start gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">{df.categoryName}</h3>
                    <p className="text-xs text-slate-500">{df.forecast.methodology}</p>
                  </div>
                  <div className="text-right text-xs tabular-nums">
                    <strong className="text-indigo-900">
                      Next Period: {df.forecast.predictedNextPeriod} requests
                    </strong>
                    <div className="text-slate-500">
                      Confidence: {df.forecast.confidenceLabel} ({df.forecast.confidenceScore}%)
                    </div>
                  </div>
                </div>
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={df.history} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="periodDate" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend verticalAlign="top" height={24} wrapperStyle={{ fontSize: 11 }} />
                      <Line type="monotone" dataKey="requestCount" name="Historical Requests" stroke="#312E81" strokeWidth={2} isAnimationActive={false} />
                      <Line type="monotone" dataKey="completedCount" name="Completed" stroke="#16A34A" strokeWidth={2} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {section === 'announcements' && (
        <div className="card-surface p-6 max-w-2xl space-y-4">
          <h1 className="text-lg font-bold text-slate-900">Publish Campus Announcement</h1>
          <form onSubmit={publishAnnouncement} className="space-y-3">
            <div>
              <label htmlFor="ann-title" className="block text-xs font-medium text-slate-700 mb-1">
                Announcement Title
              </label>
              <input
                id="ann-title"
                required
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="ann-cat" className="block text-xs font-medium text-slate-700 mb-1">
                Category
              </label>
              <select
                id="ann-cat"
                value={annCat}
                onChange={(e) => setAnnCat(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option>Platform Update</option>
                <option>Sharing Campaign</option>
                <option>Policy Update</option>
                <option>Exam Notice</option>
              </select>
            </div>
            <div>
              <label htmlFor="ann-body" className="block text-xs font-medium text-slate-700 mb-1">
                Message
              </label>
              <textarea
                id="ann-body"
                rows={3}
                required
                value={annBody}
                onChange={(e) => setAnnBody(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold bg-indigo-900 text-white rounded-lg"
            >
              Publish Announcement
            </button>
          </form>
        </div>
      )}

      {section === 'settings' && (
        <div className="space-y-6">
          {!isAdmin ? (
            <p className="text-sm text-slate-600 card-surface p-6">
              Platform configuration requires Administrator privileges.
            </p>
          ) : (
            <>
              <form onSubmit={saveSettings} className="card-surface p-6 space-y-5 max-w-3xl">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                  <div>
                    <h1 className="text-lg font-bold text-slate-900">Platform Configuration &amp; Rules Engine</h1>
                    <p className="text-xs text-slate-500">All changes persist in SQLite and are recorded in the audit log.</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={creatingBackup}
                      onClick={() => void createBackup()}
                      className="px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {creatingBackup ? 'Creating Backup...' : 'Create Database Backup'}
                    </button>
                    {demoModeEnabled && (
                      <button
                        type="button"
                        onClick={() => void resetDemoData()}
                        className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5"
                      >
                        <RefreshCw className="w-3.5 h-3.5" /> Reset Demo Data
                      </button>
                    )}
                  </div>
                </div>
                {lastBackupInfo && (
                  <p className="text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg p-3 tabular-nums">
                    Latest verified backup: <strong className="font-mono">{lastBackupInfo.fileName}</strong> (
                    {Math.round(lastBackupInfo.byteSize / 1024)} KB)
                  </p>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <label className="block">
                    Max Borrowing Duration (Days)
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={formSettings.maxBorrowDurationDays}
                      onChange={(e) =>
                        setFormSettings({ ...formSettings, maxBorrowDurationDays: Number(e.target.value) })
                      }
                      className="w-full mt-1 px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </label>
                  <label className="block">
                    Max Active Borrowings per Student
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={formSettings.maxActiveBorrowings}
                      onChange={(e) =>
                        setFormSettings({ ...formSettings, maxActiveBorrowings: Number(e.target.value) })
                      }
                      className="w-full mt-1 px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </label>
                  <label className="block">
                    QR Token Expiration (Minutes)
                    <input
                      type="number"
                      min={5}
                      max={120}
                      value={formSettings.qrExpirationMinutes}
                      onChange={(e) =>
                        setFormSettings({ ...formSettings, qrExpirationMinutes: Number(e.target.value) })
                      }
                      className="w-full mt-1 px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </label>
                  <label className="block">
                    Approved College Domains (comma-separated)
                    <input
                      value={formSettings.approvedEmailDomains.join(', ')}
                      onChange={(e) =>
                        setFormSettings({
                          ...formSettings,
                          approvedEmailDomains: e.target.value
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      className="w-full mt-1 px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </label>
                </div>

                <div className="space-y-2.5 text-xs text-slate-700 pt-2">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formSettings.rentalsEnabled}
                      onChange={(e) => setFormSettings({ ...formSettings, rentalsEnabled: e.target.checked })}
                    />
                    Enable Optional Paid Rental Module (Disabled by default; sandbox payment mode)
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formSettings.allowExtensions}
                      onChange={(e) => setFormSettings({ ...formSettings, allowExtensions: e.target.checked })}
                    />
                    Allow Borrowers to Request Due-Date Extensions
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formSettings.requireAdminVerification}
                      onChange={(e) =>
                        setFormSettings({ ...formSettings, requireAdminVerification: e.target.checked })
                      }
                    />
                    Require Manual Administrator Verification for All New Signups
                  </label>
                </div>

                <button
                  type="submit"
                  className="px-5 py-2.5 text-xs font-semibold bg-indigo-900 text-white rounded-lg hover:bg-indigo-800"
                >
                  Save Platform Rules
                </button>
              </form>

              <form onSubmit={addCategory} className="card-surface p-6 max-w-3xl space-y-3">
                <h2 className="text-sm font-bold text-slate-900">Add Resource Category ({categories.length} active)</h2>
                <div className="flex flex-wrap gap-3">
                  <input
                    value={newCatName}
                    onChange={(e) => setNewCatName(e.target.value)}
                    placeholder="Category name (e.g. Robotics Kits)"
                    className="flex-1 min-w-[200px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <input
                    type="number"
                    value={newCatPrice}
                    onChange={(e) => setNewCatPrice(Number(e.target.value))}
                    placeholder="Ref price (INR)"
                    className="w-36 px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <button type="submit" className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg">
                    Add Category
                  </button>
                </div>
              </form>

              <div className="card-surface p-6 max-w-3xl space-y-3">
                <h2 className="text-sm font-bold text-slate-900">Immutable Audit Log</h2>
                <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 text-xs tabular-nums">
                  {auditLogs.map((l) => (
                    <div key={String(l.id)} className="py-2 flex justify-between gap-4">
                      <span className="text-slate-800">
                        <strong className="font-mono">{String(l.action)}</strong> · {String(l.actor_name || 'System')}
                      </span>
                      <span className="text-slate-400">{String(l.created_at)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
