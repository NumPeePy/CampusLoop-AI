import React from 'react';
import { Award } from 'lucide-react';
import { formatSimpleTransactionStatus } from '../../shared/domain';
import type { TrustLevel } from '../../shared/types';

export function StatCard({
  label,
  value,
  subtext,
  icon,
  tone = 'default',
  onClick,
}: {
  label: string;
  value: string | number;
  subtext?: string;
  icon?: React.ReactNode;
  tone?: 'default' | 'teal' | 'amber' | 'red' | 'indigo';
  onClick?: () => void;
}) {
  const toneSub =
    tone === 'red'
      ? 'text-red-700'
      : tone === 'amber'
        ? 'text-amber-700'
        : tone === 'teal'
          ? 'text-emerald-700'
          : tone === 'indigo'
            ? 'text-indigo-700'
            : 'text-slate-500';

  const content = (
    <div className="flex items-start justify-between gap-2 sm:gap-3">
      <div className="min-w-0">
        <p className="text-[11px] sm:text-xs font-medium text-slate-500 leading-snug">{label}</p>
        <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1 tracking-tight">{value}</p>
        {subtext && <p className={`text-xs mt-1 font-medium ${toneSub}`}>{subtext}</p>}
      </div>
      {icon && (
        <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-indigo-50 text-indigo-700 flex items-center justify-center shrink-0">
          {icon}
        </div>
      )}
    </div>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className="card-interactive p-4 sm:p-5 text-left w-full">
        {content}
      </button>
    );
  }
  return <div className="card-surface p-4 sm:p-5">{content}</div>;
}

const TX_STATUS_SET = new Set([
  'pending',
  'accepted',
  'reserved',
  'handover_pending',
  'active',
  'return_requested',
  'completed',
  'cancelled',
  'rejected',
  'disputed',
]);

export function StatusTag({
  status,
  isOverdue = false,
}: {
  status: string;
  isOverdue?: boolean;
}) {
  let label = isOverdue ? 'Overdue' : status.replace(/_/g, ' ');
  let tone: 'neutral' | 'indigo' | 'teal' | 'amber' | 'red' | 'green' = 'neutral';

  if (TX_STATUS_SET.has(status)) {
    const simple = formatSimpleTransactionStatus(status, isOverdue);
    label = simple.label;
    tone = simple.tone;
  } else if (isOverdue) {
    tone = 'red';
  } else if (['available', 'verified', 'resolved', 'approved'].includes(status)) {
    tone = 'green';
  } else if (['in_progress', 'notified'].includes(status)) {
    tone = 'indigo';
  } else if (['open', 'waiting', 'paused'].includes(status)) {
    tone = 'amber';
  } else if (['suspended', 'critical', 'high'].includes(status)) {
    tone = 'red';
  }

  const style =
    tone === 'red'
      ? 'bg-red-50 text-red-700 border-red-200/80'
      : tone === 'green'
        ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
        : tone === 'teal'
          ? 'bg-indigo-50 text-indigo-700 border-indigo-200/80'
          : tone === 'indigo'
            ? 'bg-indigo-50 text-indigo-800 border-indigo-200/80'
            : tone === 'amber'
              ? 'bg-amber-50 text-amber-800 border-amber-200/80'
              : 'bg-slate-100 text-slate-700 border-slate-200';

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold capitalize rounded-md border whitespace-nowrap ${style}`}
    >
      {label}
    </span>
  );
}

export function TrustLevelBadge({
  level,
  size = 'sm',
  isNewMember = false,
}: {
  level: TrustLevel;
  size?: 'sm' | 'md';
  isNewMember?: boolean;
}) {
  if (isNewMember) {
    return (
      <span
        data-testid="trust-level-new-member"
        className={`inline-flex items-center gap-1 font-semibold rounded-md border whitespace-nowrap bg-indigo-50 text-indigo-800 border-indigo-200 ${
          size === 'md' ? 'px-2.5 py-1 text-xs' : 'px-2 py-0.5 text-[11px]'
        }`}
      >
        <Award className={`${size === 'md' ? 'w-3.5 h-3.5' : 'w-3 h-3'} text-indigo-600`} />
        <span>New Member</span>
      </span>
    );
  }

  const palette =
    level === 'Gold'
      ? 'bg-amber-50 text-amber-900 border-amber-200'
      : level === 'Silver'
        ? 'bg-slate-100 text-slate-800 border-slate-200'
        : 'bg-orange-50 text-orange-900 border-orange-200';
  const iconTone =
    level === 'Gold'
      ? 'text-amber-600'
      : level === 'Silver'
        ? 'text-slate-600'
        : 'text-orange-700';

  return (
    <span
      data-testid={`trust-level-${level.toLowerCase()}`}
      className={`inline-flex items-center gap-1 font-semibold rounded-md border whitespace-nowrap ${palette} ${
        size === 'md' ? 'px-2.5 py-1 text-xs' : 'px-2 py-0.5 text-[11px]'
      }`}
    >
      <Award className={`${size === 'md' ? 'w-3.5 h-3.5' : 'w-3 h-3'} ${iconTone}`} />
      <span>{level}</span>
    </span>
  );
}

export function ProgressBar({
  value,
  max = 100,
  colorClass = 'bg-indigo-600',
  label,
}: {
  value: number;
  max?: number;
  colorClass?: string;
  label?: string;
}) {
  const pct = Math.max(0, Math.min(100, Math.round((value / Math.max(1, max)) * 100)));
  return (
    <div className="w-full space-y-1">
      {label && (
        <div className="flex justify-between text-xs tabular-nums">
          <span className="text-slate-600">{label}</span>
          <span className="font-semibold text-slate-900">{pct}%</span>
        </div>
      )}
      <div className="w-full h-2 bg-slate-100 rounded-sm overflow-hidden border border-slate-200/70">
        <div className={`h-full ${colorClass} transition-all duration-300`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function EmptyStateCard({
  icon,
  title,
  description,
  actionLabel,
  onAction,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="card-surface p-8 sm:p-10 text-center space-y-3">
      <div className="w-11 h-11 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center mx-auto">
        {icon}
      </div>
      <div className="space-y-1 max-w-md mx-auto">
        <h3 className="text-base font-bold text-slate-900">{title}</h3>
        <p className="text-xs sm:text-sm text-slate-500">{description}</p>
      </div>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="px-4 py-2 text-xs font-semibold bg-indigo-700 text-white rounded-lg hover:bg-indigo-800 min-h-[40px]"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function SkeletonGrid({ count = 6 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="card-surface overflow-hidden animate-pulse">
          <div className="h-44 bg-slate-200/70" />
          <div className="p-5 space-y-3">
            <div className="h-3 bg-slate-200 rounded w-1/2" />
            <div className="h-4 bg-slate-200 rounded w-4/5" />
            <div className="h-3 bg-slate-100 rounded w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}
