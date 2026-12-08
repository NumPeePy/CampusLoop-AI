import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCheck2,
  QrCode,
  ShieldAlert,
  Star,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { ResourceImage } from './CategoryArtwork';
import { StatusTag } from './ui/Primitives';
import { useFeedback } from './ui/ToastProvider';
import { getTransactionStepIndex, TRANSACTION_LIFECYCLE_STEPS } from '../shared/domain';
import type { TransactionRecord, UserSummary } from '../shared/types';

interface TransactionDetailModalProps {
  txId: number | null;
  user: UserSummary;
  onClose: () => void;
  onOpenScanner: () => void;
  onUpdated: () => void;
}

interface TxDetailPayload {
  transaction: TransactionRecord;
  evidence: Array<{
    id: number;
    phase: string;
    submitted_by_name: string;
    condition_rating: string;
    defects: string;
    accessories_included: string;
    notes: string;
    created_at: string;
  }>;
  extensions: Array<{
    id: number;
    previous_due_date: string;
    new_due_date: string;
    reason: string;
    status: string;
  }>;
  qrHistory: Array<{
    id: number;
    purpose: string;
    short_code: string;
    expires_at: string;
    used_at: string | null;
  }>;
  reviews: Array<{
    id: number;
    reviewer_id: number;
    reviewer_name: string;
    overall: number;
    comment: string;
  }>;
}

export function TransactionDetailModal({
  txId,
  user,
  onClose,
  onOpenScanner,
  onUpdated,
}: TransactionDetailModalProps) {
  const { pushToast, confirmAction } = useFeedback();
  const [data, setData] = useState<TxDetailPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  // QR generation state
  const [generatedQr, setGeneratedQr] = useState<{
    purpose: string;
    qrDataUrl: string;
    shortCode: string;
    expiresAt: string;
  } | null>(null);
  const [condRating, setCondRating] = useState('good');
  const [condDefects, setCondDefects] = useState('');
  const [condAccessories, setCondAccessories] = useState('');

  // Extension form
  const [extDate, setExtDate] = useState('');
  const [extReason, setExtReason] = useState('');

  // Review form
  const [revOverall, setRevOverall] = useState(5);
  const [revComm, setRevComm] = useState(5);
  const [revRel, setRevRel] = useState(5);
  const [revAcc, setRevAcc] = useState(5);
  const [revComment, setRevComment] = useState('');

  // Dispute form
  const [showDispute, setShowDispute] = useState(false);
  const [disputeReason, setDisputeReason] = useState('');

  const loadDetail = async () => {
    if (!txId) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<TxDetailPayload>(`/api/transactions/${txId}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load transaction details.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!txId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [txId, onClose]);

  useEffect(() => {
    setGeneratedQr(null);
    setInfo('');
    setShowDispute(false);
    if (txId) void loadDetail();
  }, [txId]);

  if (!txId) return null;

  const tx = data?.transaction;
  const isOwner = tx?.ownerId === user.id;
  const isBorrower = tx?.borrowerId === user.id;

  const handleGenerateQr = async (purpose: 'handover' | 'return') => {
    if (!tx) return;
    setError('');
    try {
      const res = await apiFetch<{
        purpose: string;
        qrDataUrl: string;
        shortCode: string;
        expiresAt: string;
      }>(`/api/transactions/${tx.id}/qr/generate`, {
        method: 'POST',
        body: {
          purpose,
          conditionRating: condRating,
          defects: condDefects,
          accessoriesIncluded: condAccessories,
        },
      });
      setGeneratedQr(res);
      setInfo(
        `Single-use ${purpose} QR generated. Share the QR or 8-character code (${res.shortCode}) with ${
          purpose === 'handover' ? tx.borrowerName : tx.ownerName
        }.`
      );
      pushToast(`Single-use ${purpose} QR code ready (${res.shortCode}).`);
      await loadDetail();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate QR.');
    }
  };

  const handleExtensionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tx) return;
    setError('');
    try {
      await apiFetch(`/api/transactions/${tx.id}/extensions`, {
        method: 'POST',
        body: { newDueDate: extDate, reason: extReason },
      });
      setInfo('Extension request sent to owner.');
      pushToast('Extension request sent.');
      setExtDate('');
      setExtReason('');
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request extension.');
    }
  };

  const handleRespondExtension = async (extId: number, approve: boolean) => {
    setError('');
    try {
      await apiFetch(`/api/extensions/${extId}/respond`, {
        method: 'POST',
        body: { approve },
      });
      pushToast(approve ? 'Due date extension approved.' : 'Extension request declined.');
      await loadDetail();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update extension.');
    }
  };

  const handleSandboxPay = async () => {
    if (!tx) return;
    setError('');
    try {
      await apiFetch(`/api/transactions/${tx.id}/pay-sandbox`, { method: 'POST' });
      setInfo('Sandbox rental payment & refundable deposit recorded.');
      pushToast('Sandbox rental deposit recorded.');
      await loadDetail();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record sandbox payment.');
    }
  };

  const handleCancelTransaction = async () => {
    if (!tx) return;
    const confirmed = await confirmAction({
      title: 'Cancel this reservation?',
      message:
        'Cancelling releases the reserved item back to campus availability before handover.',
      confirmLabel: 'Cancel Reservation',
      tone: 'danger',
    });
    if (!confirmed) return;
    setError('');
    try {
      await apiFetch(`/api/transactions/${tx.id}/cancel`, { method: 'POST' });
      setInfo('Reservation cancelled and item quantity restored.');
      pushToast('Reservation cancelled.');
      await loadDetail();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not cancel reservation.');
    }
  };

  const handleCopyShortCode = async (code: string) => {
    try {
      await navigator.clipboard?.writeText(code);
      pushToast(`Copied verification code ${code}.`, 'info');
    } catch {
      pushToast(`Manual verification code: ${code}`, 'info');
    }
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tx) return;
    setError('');
    try {
      await apiFetch(`/api/transactions/${tx.id}/reviews`, {
        method: 'POST',
        body: {
          overall: revOverall,
          communication: revComm,
          reliability: revRel,
          accuracy: revAcc,
          comment: revComment,
        },
      });
      setInfo('Verified review published and trust score updated.');
      pushToast('Verified peer review published.');
      await loadDetail();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit review.');
    }
  };

  const handleDisputeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tx) return;
    const confirmed = await confirmAction({
      title: 'Submit formal campus dispute?',
      message:
        'Opening a dispute freezes this transaction and queues condition evidence for moderator review.',
      confirmLabel: 'Submit Dispute Case',
      tone: 'danger',
    });
    if (!confirmed) return;

    setError('');
    try {
      const res = await apiFetch<{ caseCode: string }>('/api/disputes', {
        method: 'POST',
        body: {
          transactionId: tx.id,
          reason: disputeReason,
          evidence: data?.evidence.map((ev) => `${ev.phase}: ${ev.condition_rating} (${ev.defects || 'no defects'})`),
        },
      });
      setShowDispute(false);
      setInfo(`Dispute ${res.caseCode} opened and assigned to moderation queue.`);
      pushToast(`Dispute ${res.caseCode} submitted.`, 'info');
      await loadDetail();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit dispute.');
    }
  };

  const handleDownloadReceipt = () => {
    if (!tx) return;
    const lines = [
      'CAMPUSLOOP AI — VERIFIED TRANSACTION RECEIPT',
      `Transaction Code: ${tx.txCode}`,
      `Type: ${tx.type.toUpperCase()}`,
      `Resource: ${tx.resourceTitle} (${tx.resourceCategory})`,
      `Campus Handover Zone: ${tx.resourceLocation}`,
      `Owner: ${tx.ownerName}`,
      `Borrower: ${tx.borrowerName}`,
      `Borrow Date: ${tx.borrowDate}`,
      `Due Date: ${tx.dueDate}`,
      `Return Date: ${tx.returnDate ?? 'Pending'}`,
      `Status: ${tx.status.toUpperCase()}`,
      `Handover Timestamp: ${tx.handedOverAt ?? 'Pending QR Verification'}`,
      `Return Timestamp: ${tx.returnedAt ?? 'Pending'}`,
      `Generated: ${new Date().toISOString()}`,
    ].join('\n');
    const blob = new Blob([lines], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${tx.txCode}-receipt.txt`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast('Transaction receipt downloaded.', 'info');
  };

  const currentStepIdx = tx ? getTransactionStepIndex(tx.status) : 0;
  const alreadyReviewed = data?.reviews.some((r) => r.reviewer_id === user.id);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Transaction details"
    >
      <div className="bg-white border border-slate-200 rounded-2xl max-w-3xl w-full overflow-hidden my-6 shadow-xl">
        <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-200 gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {tx && (
              <ResourceImage
                src={tx.resourceImage}
                alt={tx.resourceTitle}
                category={tx.resourceCategory}
                className="w-11 h-11 rounded-lg object-cover border border-slate-200 shrink-0"
              />
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                  {tx ? `${tx.resourceTitle}` : 'Loading transaction...'}
                </h2>
                {tx && <StatusTag status={tx.status} isOverdue={tx.isOverdue} />}
              </div>
              {tx && (
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums truncate">
                  <span className="font-mono font-semibold text-slate-700">{tx.txCode}</span> · Owner: {tx.ownerName} ·
                  Borrower: {tx.borrowerName} · {tx.resourceLocation}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close transaction modal"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-6 max-h-[82vh] overflow-y-auto">
          {loading && <div className="h-40 bg-slate-100 rounded-xl animate-pulse" />}
          {error && (
            <p role="alert" className="text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg p-3">
              {error}
            </p>
          )}
          {info && (
            <p className="text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg p-3">
              {info}
            </p>
          )}

          {tx && (
            <>
              {/* 8-Step Transaction Lifecycle Timeline */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-800">Transaction Lifecycle</span>
                  <span className="text-slate-500 tabular-nums">
                    Stage {currentStepIdx + 1} of {TRANSACTION_LIFECYCLE_STEPS.length}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
                  {TRANSACTION_LIFECYCLE_STEPS.map((label, idx) => {
                    const done = idx <= currentStepIdx && tx.status !== 'cancelled';
                    const isCurrent = idx === currentStepIdx && tx.status !== 'cancelled';
                    return (
                      <div key={label} className="space-y-1.5">
                        <div className="flex items-center gap-1">
                          <span
                            className={`w-4 h-4 rounded flex items-center justify-center text-[10px] font-bold shrink-0 ${
                              done
                                ? isCurrent
                                  ? 'bg-teal-600 text-white'
                                  : 'bg-indigo-900 text-white'
                                : 'bg-slate-200 text-slate-500'
                            }`}
                          >
                            {done && !isCurrent ? <Check className="w-2.5 h-2.5" /> : idx + 1}
                          </span>
                          <div className={`h-1 flex-1 rounded ${done ? 'bg-indigo-900' : 'bg-slate-200'}`} />
                        </div>
                        <p
                          className={`text-[11px] leading-tight ${
                            isCurrent
                              ? 'font-bold text-teal-800'
                              : done
                                ? 'font-medium text-slate-800'
                                : 'text-slate-400'
                          }`}
                        >
                          {label}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs border-b border-slate-200 pb-4 tabular-nums">
                <div>
                  <span className="text-slate-500 block">Method</span>
                  <strong className="text-sm text-slate-900 capitalize">{tx.type}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Borrow Date</span>
                  <strong className="text-sm text-slate-900">{tx.borrowDate}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Due Date</span>
                  <strong className={`text-sm ${tx.isOverdue ? 'text-red-700' : 'text-slate-900'}`}>{tx.dueDate}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Return Date</span>
                  <strong className="text-sm text-slate-900">{tx.returnDate ?? 'Pending'}</strong>
                </div>
              </div>

              {/* Sandbox Rental Payment if Applicable */}
              {tx.paymentStatus === 'pending' && isBorrower && (
                <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="text-xs text-amber-900">
                    <strong>Rental Sandbox Fee Pending:</strong> ₹{tx.paymentAmount} rental + ₹{tx.depositAmount}{' '}
                    refundable deposit.
                  </div>
                  <button
                    type="button"
                    onClick={handleSandboxPay}
                    className="px-3.5 py-2 text-xs font-semibold bg-indigo-900 text-white rounded-lg shrink-0 self-start sm:self-auto"
                  >
                    Record Sandbox Payment
                  </button>
                </div>
              )}

              {/* QR Handover / Return Controls */}
              {(tx.status === 'reserved' || tx.status === 'handover_pending') && (
                <div className="border border-slate-200 rounded-xl p-5 space-y-4">
                  <h3 className="text-sm font-bold text-slate-900 inline-flex items-center gap-2">
                    <QrCode className="w-4 h-4 text-indigo-800" />
                    Handover Verification (Single-Use QR)
                  </h3>
                  {isOwner ? (
                    <div className="space-y-3">
                      <p className="text-xs text-slate-600">
                        Record pre-handover condition and generate a single-use QR code for {tx.borrowerName} to scan.
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <select
                          aria-label="Pre-handover condition"
                          value={condRating}
                          onChange={(e) => setCondRating(e.target.value)}
                          className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="like_new">Like New</option>
                          <option value="good">Good</option>
                          <option value="fair">Fair</option>
                        </select>
                        <input
                          value={condAccessories}
                          onChange={(e) => setCondAccessories(e.target.value)}
                          placeholder="Accessories included"
                          className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                        />
                        <input
                          value={condDefects}
                          onChange={(e) => setCondDefects(e.target.value)}
                          placeholder="Existing defects (if any)"
                          className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleGenerateQr('handover')}
                        className="px-4 py-2 text-xs font-semibold bg-indigo-900 text-white rounded-lg hover:bg-indigo-800"
                      >
                        Generate Handover QR Code
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-xs text-slate-600">
                        Meet {tx.ownerName} at {tx.resourceLocation} and scan their handover QR code or enter their
                        8-character code to activate this borrowing.
                      </p>
                      <button
                        type="button"
                        onClick={onOpenScanner}
                        className="px-4 py-2 text-xs font-semibold bg-indigo-900 text-white rounded-lg hover:bg-indigo-800 inline-flex items-center gap-1.5"
                      >
                        <QrCode className="w-4 h-4" /> Scan / Enter Handover Code
                      </button>
                    </div>
                  )}
                </div>
              )}

              {(tx.status === 'active' || tx.status === 'return_requested') && (
                <div className="border border-slate-200 rounded-xl p-5 space-y-4">
                  <h3 className="text-sm font-bold text-slate-900 inline-flex items-center gap-2">
                    <FileCheck2 className="w-4 h-4 text-indigo-800" />
                    Return Verification & Extensions
                  </h3>
                  {isBorrower ? (
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <p className="text-xs text-slate-600">
                          Ready to return? Record item condition and generate a single-use Return QR for {tx.ownerName}.
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <select
                            aria-label="Return condition"
                            value={condRating}
                            onChange={(e) => setCondRating(e.target.value)}
                            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                          >
                            <option value="like_new">Like New</option>
                            <option value="good">Good</option>
                            <option value="fair">Fair</option>
                            <option value="worn">Damaged / Worn</option>
                          </select>
                          <input
                            value={condAccessories}
                            onChange={(e) => setCondAccessories(e.target.value)}
                            placeholder="Accessories returned"
                            className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                          />
                          <input
                            value={condDefects}
                            onChange={(e) => setCondDefects(e.target.value)}
                            placeholder="Any return remarks"
                            className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleGenerateQr('return')}
                          className="px-4 py-2 text-xs font-semibold bg-indigo-900 text-white rounded-lg hover:bg-indigo-800"
                        >
                          Request Return & Generate QR
                        </button>
                      </div>

                      <form onSubmit={handleExtensionSubmit} className="border-t border-slate-100 pt-3 flex flex-wrap gap-2 items-end">
                        <div>
                          <label htmlFor="ext-date" className="block text-xs text-slate-600 mb-1">
                            Request Extension Until
                          </label>
                          <input
                            id="ext-date"
                            type="date"
                            required
                            min={tx.dueDate}
                            value={extDate}
                            onChange={(e) => setExtDate(e.target.value)}
                            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                          />
                        </div>
                        <div className="flex-1 min-w-[180px]">
                          <label htmlFor="ext-reason" className="block text-xs text-slate-600 mb-1">
                            Reason
                          </label>
                          <input
                            id="ext-reason"
                            required
                            value={extReason}
                            onChange={(e) => setExtReason(e.target.value)}
                            placeholder="Need 2 more days for lab evaluation"
                            className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                          />
                        </div>
                        <button
                          type="submit"
                          className="px-3.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50"
                        >
                          Request Extension
                        </button>
                      </form>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <p className="text-xs text-slate-600">
                        When {tx.borrowerName} hands back the resource, scan their Return QR or enter their 8-character
                        return code to inspect condition and complete the transaction.
                      </p>
                      <button
                        type="button"
                        onClick={onOpenScanner}
                        className="px-4 py-2 text-xs font-semibold bg-indigo-900 text-white rounded-lg hover:bg-indigo-800 inline-flex items-center gap-1.5"
                      >
                        <QrCode className="w-4 h-4" /> Verify Return QR Code
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Generated QR Display Card */}
              {generatedQr && (
                <div className="bg-slate-50 border border-indigo-200 rounded-xl p-5 flex flex-col sm:flex-row items-center gap-5">
                  <img
                    src={generatedQr.qrDataUrl}
                    alt="Transaction verification QR code"
                    className="w-40 h-40 bg-white p-2 rounded-lg border border-slate-200"
                  />
                  <div className="space-y-2 text-xs">
                    <p className="text-sm font-bold text-slate-900">
                      {generatedQr.purpose === 'handover' ? 'Handover' : 'Return'} Verification Code
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-slate-600">
                      <span>Fallback manual code (single-use):</span>
                      <strong className="font-mono text-base text-indigo-900 select-all">
                        {generatedQr.shortCode}
                      </strong>
                      <button
                        type="button"
                        onClick={() => void handleCopyShortCode(generatedQr.shortCode)}
                        className="px-2 py-1 text-[11px] font-semibold border border-slate-300 bg-white text-slate-700 rounded hover:bg-slate-100 inline-flex items-center gap-1"
                      >
                        <Copy className="w-3 h-3" /> Copy Code
                      </button>
                    </div>
                    <p className="text-slate-500 tabular-nums">
                      Expires at: {new Date(generatedQr.expiresAt).toLocaleTimeString()}
                    </p>
                  </div>
                </div>
              )}

              {/* Pending Extensions List */}
              {data && data.extensions.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Extension Requests</h4>
                  {data.extensions.map((ext) => (
                    <div
                      key={ext.id}
                      className="p-3 border border-slate-200 rounded-lg flex items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-slate-900">
                          {ext.previous_due_date} → {ext.new_due_date}
                        </span>
                        <span className="ml-2"><StatusTag status={ext.status} /></span>
                        <p className="text-slate-600 mt-0.5">{ext.reason}</p>
                      </div>
                      {isOwner && ext.status === 'pending' && (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => void handleRespondExtension(ext.id, true)}
                            className="px-3 py-1 bg-indigo-900 text-white rounded font-semibold"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRespondExtension(ext.id, false)}
                            className="px-3 py-1 border border-slate-300 rounded"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Technical Verification History & Condition Evidence (Collapsed by default) */}
              {data && (data.evidence.length > 0 || data.qrHistory.length > 0) && (
                <details className="border border-slate-200 rounded-xl bg-slate-50/70">
                  <summary className="px-4 py-3 text-xs font-semibold text-slate-700 cursor-pointer select-none flex items-center justify-between gap-2 hover:bg-slate-100/70 rounded-xl">
                    <span>
                      Technical Verification History &amp; Condition Evidence ({data.evidence.length} condition logs ·{' '}
                      {data.qrHistory.length} QR tokens)
                    </span>
                    <span className="text-[11px] font-medium text-indigo-800">Toggle details</span>
                  </summary>
                  <div className="px-4 pb-4 pt-2 space-y-4 border-t border-slate-200/80">
                    {data.evidence.length > 0 && (
                      <div className="space-y-2">
                        <h4 className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                          Condition Evidence Comparison
                        </h4>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {data.evidence.map((ev) => (
                            <div
                              key={ev.id}
                              className="p-3.5 bg-white border border-slate-200 rounded-xl text-xs space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-slate-900 uppercase">{ev.phase}</span>
                                <StatusTag status={ev.condition_rating === 'worn' ? 'disputed' : 'available'} />
                              </div>
                              <p className="text-slate-700 font-medium capitalize">
                                Condition: {ev.condition_rating.replace('_', ' ')}
                              </p>
                              <p className="text-slate-500">Logged by {ev.submitted_by_name}</p>
                              {ev.accessories_included && (
                                <p className="text-slate-600">Accessories: {ev.accessories_included}</p>
                              )}
                              {ev.defects && <p className="text-amber-800">Notes/Defects: {ev.defects}</p>}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {data.qrHistory.length > 0 && (
                      <div className="space-y-2">
                        <h4 className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                          QR Token Audit Trail
                        </h4>
                        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 text-xs tabular-nums">
                          {data.qrHistory.map((qr) => (
                            <div key={qr.id} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <span className="font-mono font-semibold text-slate-900">{qr.short_code}</span>
                                <span className="text-slate-500 ml-2 capitalize">· {qr.purpose}</span>
                              </div>
                              <span className={qr.used_at ? 'text-emerald-700 font-medium' : 'text-slate-500'}>
                                {qr.used_at
                                  ? `Verified ${new Date(qr.used_at).toLocaleString()}`
                                  : `Expires ${new Date(qr.expires_at).toLocaleTimeString()}`}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </details>
              )}

              {/* Verified Review Form for Completed Transactions */}
              {tx.status === 'completed' && !alreadyReviewed && (isOwner || isBorrower) && (
                <form onSubmit={handleReviewSubmit} className="border border-slate-200 rounded-xl p-5 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900 inline-flex items-center gap-1.5">
                    <Star className="w-4 h-4 text-amber-500" />
                    Rate Verified Peer Experience
                  </h3>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <label>
                      Overall (1-5)
                      <input
                        type="number"
                        min={1}
                        max={5}
                        value={revOverall}
                        onChange={(e) => setRevOverall(Number(e.target.value))}
                        className="w-full mt-1 px-2 py-1.5 border border-slate-300 rounded"
                      />
                    </label>
                    <label>
                      Communication
                      <input
                        type="number"
                        min={1}
                        max={5}
                        value={revComm}
                        onChange={(e) => setRevComm(Number(e.target.value))}
                        className="w-full mt-1 px-2 py-1.5 border border-slate-300 rounded"
                      />
                    </label>
                    <label>
                      Reliability
                      <input
                        type="number"
                        min={1}
                        max={5}
                        value={revRel}
                        onChange={(e) => setRevRel(Number(e.target.value))}
                        className="w-full mt-1 px-2 py-1.5 border border-slate-300 rounded"
                      />
                    </label>
                    <label>
                      Accuracy
                      <input
                        type="number"
                        min={1}
                        max={5}
                        value={revAcc}
                        onChange={(e) => setRevAcc(Number(e.target.value))}
                        className="w-full mt-1 px-2 py-1.5 border border-slate-300 rounded"
                      />
                    </label>
                  </div>
                  <input
                    value={revComment}
                    onChange={(e) => setRevComment(e.target.value)}
                    placeholder="Optional verified feedback on handover punctuality and item condition"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-semibold bg-indigo-900 text-white rounded-lg"
                  >
                    Submit Verified Review
                  </button>
                </form>
              )}

              {alreadyReviewed && (
                <p className="text-xs text-emerald-800 inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" /> You have submitted your verified review for this transaction.
                </p>
              )}

              {/* Footer Actions: Receipt + Cancel + Dispute */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={handleDownloadReceipt}
                  className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Receipt
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  {['reserved', 'handover_pending'].includes(tx.status) && (isOwner || isBorrower) && (
                    <button
                      type="button"
                      onClick={() => void handleCancelTransaction()}
                      className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                    >
                      Cancel Reservation
                    </button>
                  )}
                  {tx.status !== 'disputed' && tx.status !== 'cancelled' && (
                    <button
                      type="button"
                      onClick={() => setShowDispute(!showDispute)}
                      className="px-4 py-2 text-xs font-medium text-red-700 border border-red-200 rounded-lg hover:bg-red-50 inline-flex items-center gap-1.5"
                    >
                      <ShieldAlert className="w-3.5 h-3.5" />
                      Raise Dispute
                    </button>
                  )}
                </div>
              </div>

              {showDispute && (
                <form onSubmit={handleDisputeSubmit} className="p-4 bg-red-50 border border-red-200 rounded-xl space-y-2.5">
                  <label htmlFor="tx-dispute" className="block text-xs font-semibold text-red-900">
                    Open Formal Dispute (Reviewed by Campus Moderators)
                  </label>
                  <textarea
                    id="tx-dispute"
                    rows={2}
                    required
                    minLength={8}
                    value={disputeReason}
                    onChange={(e) => setDisputeReason(e.target.value)}
                    placeholder="Describe damage, missing accessories, or non-return details..."
                    className="w-full px-3 py-2 text-xs border border-red-200 rounded-lg bg-white"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-semibold bg-red-700 text-white rounded-lg inline-flex items-center gap-1.5"
                  >
                    <AlertCircle className="w-3.5 h-3.5" /> Submit Dispute Case
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
