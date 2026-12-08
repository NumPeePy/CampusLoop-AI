import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, Link2, QrCode, ShieldCheck, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { TrustLevelBadge } from './ui/Primitives';
import { useFeedback } from './ui/ToastProvider';
import type { UserSummary } from '../shared/types';

interface ShareProfileModalProps {
  open: boolean;
  user: UserSummary;
  onClose: () => void;
  onOpenConnectScanner?: () => void;
}

interface ShareResponse {
  publicQrCode: string;
  qrDataUrl: string;
  sharePayload: string;
}

export function ShareProfileModal({
  open,
  user,
  onClose,
  onOpenConnectScanner,
}: ShareProfileModalProps) {
  const { pushToast } = useFeedback();
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'id' | 'link' | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    apiFetch<ShareResponse>('/api/profile/share')
      .then((res) => setQrDataUrl(res.qrDataUrl))
      .catch(() => pushToast('Could not generate profile QR code.', 'error'))
      .finally(() => setLoading(false));
  }, [open, user.id, user.level, user.trustScore]);

  if (!open) return null;

  const shareUrl = `${window.location.origin}/?connect=${encodeURIComponent(user.publicQrCode)}`;
  const initials = user.fullName
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const handleCopy = async (text: string, key: 'id' | 'link') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      pushToast(key === 'id' ? 'Public ID copied to clipboard.' : 'Profile connection link copied.');
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      pushToast('Clipboard unavailable in this browser.', 'info');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-profile-title"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-5 sm:p-6 space-y-5 my-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <h2 id="share-profile-title" className="text-lg font-bold text-slate-900 inline-flex items-center gap-2">
              <QrCode className="w-5 h-5 text-indigo-900" />
              Share My Profile
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Other students can scan this QR or enter your Public ID to add you to their connections.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share profile dialog"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Public Card Header */}
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-indigo-900 text-white text-sm font-bold flex items-center justify-center shrink-0">
            {initials}
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-bold text-slate-900 truncate">{user.fullName}</p>
              <TrustLevelBadge level={user.level} />
            </div>
            <p className="text-xs text-slate-600 truncate">
              {user.departmentName} · Trust {user.trustScore}/100
            </p>
          </div>
          {user.verificationStatus === 'verified' && (
            <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0" aria-label="Verified student" />
          )}
        </div>

        {/* QR Display */}
        <div className="flex flex-col items-center justify-center py-2 space-y-3">
          {loading || !qrDataUrl ? (
            <div className="w-52 h-52 rounded-xl bg-slate-100 border border-slate-200 animate-pulse" />
          ) : (
            <div className="p-3 bg-white border border-slate-200 rounded-xl shadow-xs">
              <img
                src={qrDataUrl}
                alt={`Share profile QR code for ${user.fullName}`}
                className="w-48 h-48"
              />
            </div>
          )}
          <div className="text-center space-y-1">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-slate-400">Public Student ID</p>
            <p className="text-sm font-mono font-bold text-indigo-950 select-all">{user.publicQrCode}</p>
          </div>
        </div>

        {/* Actions */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => void handleCopy(user.publicQrCode, 'id')}
            className="px-3.5 py-2.5 text-xs font-semibold border border-slate-300 bg-white text-slate-800 rounded-lg hover:bg-slate-50 inline-flex items-center justify-center gap-1.5 min-h-[40px]"
          >
            {copiedKey === 'id' ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
            Copy Public ID
          </button>
          <button
            type="button"
            onClick={() => void handleCopy(shareUrl, 'link')}
            className="px-3.5 py-2.5 text-xs font-semibold border border-slate-300 bg-white text-slate-800 rounded-lg hover:bg-slate-50 inline-flex items-center justify-center gap-1.5 min-h-[40px]"
          >
            {copiedKey === 'link' ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Link2 className="w-3.5 h-3.5" />}
            Copy Share Link
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          {qrDataUrl && (
            <a
              href={qrDataUrl}
              download={`campusloop-${user.publicQrCode}.png`}
              className="px-3.5 py-2 text-xs font-semibold text-slate-700 hover:text-indigo-900 inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Save QR PNG
            </a>
          )}
          {onOpenConnectScanner && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenConnectScanner();
              }}
              className="px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-lg hover:bg-teal-800 inline-flex items-center gap-1.5 ml-auto"
            >
              <QrCode className="w-3.5 h-3.5" />
              Scan Classmate QR
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
