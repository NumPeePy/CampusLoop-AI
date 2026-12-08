import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Bookmark,
  Clock,
  Gift,
  MapPin,
  MessageSquare,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { ResourceImage } from './CategoryArtwork';
import type { ResourceRecord, UserSummary } from '../shared/types';

interface ResourceDetailResponse {
  resource: ResourceRecord;
  related: ResourceRecord[];
  waitlistCount: number;
  ownerReviews: Array<{
    id: number;
    reviewer_name: string;
    overall: number;
    comment: string;
    created_at: string;
  }>;
  isSaved: boolean;
  isWaitlisted: boolean;
}

interface ResourceDetailModalProps {
  resourceId: number | null;
  user: UserSummary;
  onClose: () => void;
  onOpenResource: (id: number) => void;
  onOpenConversation: (convId: number) => void;
  onManageOwnListings?: () => void;
  onActionSuccess: (msg: string) => void;
}

export function ResourceDetailModal({
  resourceId,
  user,
  onClose,
  onOpenResource,
  onOpenConversation,
  onManageOwnListings,
  onActionSuccess,
}: ResourceDetailModalProps) {
  const [detail, setDetail] = useState<ResourceDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [activeImgIdx, setActiveImgIdx] = useState(0);

  // Borrow form
  const todayStr = new Date().toISOString().slice(0, 10);
  const plus2Str = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const [startDate, setStartDate] = useState(todayStr);
  const [endDate, setEndDate] = useState(plus2Str);
  const [intendedUse, setIntendedUse] = useState('');
  const [borrowMessage, setBorrowMessage] = useState('');

  // Exchange proposal
  const [showExchange, setShowExchange] = useState(false);
  const [myListings, setMyListings] = useState<ResourceRecord[]>([]);
  const [offeredIds, setOfferedIds] = useState<number[]>([]);
  const [exchangeMsg, setExchangeMsg] = useState('');

  // Report modal
  const [showReport, setShowReport] = useState(false);
  const [reportReason, setReportReason] = useState('');

  useEffect(() => {
    if (!resourceId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [resourceId, onClose]);

  useEffect(() => {
    if (!resourceId) return;
    const baseToday = new Date().toISOString().slice(0, 10);
    const basePlus2 = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    setLoading(true);
    setError('');
    setActiveImgIdx(0);
    setShowExchange(false);
    setShowReport(false);
    setStartDate(baseToday);
    setEndDate(basePlus2);
    setIntendedUse('');
    setBorrowMessage('');
    setExchangeMsg('');
    setOfferedIds([]);
    setReportReason('');
    apiFetch<ResourceDetailResponse>(`/api/resources/${resourceId}`)
      .then((res) => {
        setDetail(res);
        const maxDays = Math.max(1, res.resource.maxBorrowDays || 7);
        const defaultOffsetDays = Math.min(2, maxDays - 1);
        setEndDate(new Date(Date.now() + defaultOffsetDays * 86_400_000).toISOString().slice(0, 10));
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load resource.'))
      .finally(() => setLoading(false));
  }, [resourceId]);

  const loadMyListings = async () => {
    try {
      const res = await apiFetch<{ resources: ResourceRecord[] }>('/api/resources?mine=1');
      setMyListings(res.resources.filter((r) => r.status === 'available'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load your listings.');
    }
  };

  if (!resourceId) return null;

  const resItem = detail?.resource;
  const isOwner = resItem?.ownerId === user.id;

  const maxEndDateStr = resItem
    ? new Date(
        new Date(`${startDate}T00:00:00Z`).getTime() + (Math.max(1, resItem.maxBorrowDays) - 1) * 86_400_000
      )
        .toISOString()
        .slice(0, 10)
    : undefined;
  const borrowDaysCount = (() => {
    const startMs = new Date(`${startDate}T00:00:00Z`).getTime();
    const endMs = new Date(`${endDate}T00:00:00Z`).getTime();
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) return 0;
    return Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1);
  })();

  const handleToggleSave = async () => {
    if (!resItem) return;
    setError('');
    try {
      const r = await apiFetch<{ saved: boolean }>('/api/favorites/toggle', {
        method: 'POST',
        body: { resourceId: resItem.id },
      });
      setDetail((prev) => (prev ? { ...prev, isSaved: r.saved } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update saved state.');
    }
  };

  const handleStartMessage = async () => {
    if (!resItem) return;
    try {
      const r = await apiFetch<{ conversationId: number }>('/api/conversations/start', {
        method: 'POST',
        body: { otherUserId: resItem.ownerId, resourceId: resItem.id },
      });
      onClose();
      onOpenConversation(r.conversationId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open conversation.');
    }
  };

  const handleBorrowSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resItem) return;
    if (endDate < startDate) {
      setError('Return date must be on or after the borrow date.');
      return;
    }
    const maxAllowedDays = Math.max(1, resItem.maxBorrowDays);
    const spanDays =
      Math.round(
        (new Date(`${endDate}T00:00:00Z`).getTime() - new Date(`${startDate}T00:00:00Z`).getTime()) / 86_400_000
      ) + 1;
    if (spanDays > maxAllowedDays) {
      setError(`Maximum borrow window for this listing is ${maxAllowedDays} day(s).`);
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await apiFetch('/api/borrow-requests', {
        method: 'POST',
        body: {
          resourceId: resItem.id,
          startDate,
          endDate,
          intendedUse,
          message: borrowMessage,
        },
      });
      onActionSuccess(`Borrow request sent to ${resItem.ownerName}.`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit borrow request.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDonationRequest = async () => {
    if (!resItem) return;
    setSubmitting(true);
    setError('');
    try {
      await apiFetch('/api/donations/request', {
        method: 'POST',
        body: { resourceId: resItem.id, message: borrowMessage || 'Thank you for donating!' },
      });
      onActionSuccess(`Donation request sent to ${resItem.ownerName}.`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request donation.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleExchangeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resItem) return;
    setSubmitting(true);
    setError('');
    try {
      await apiFetch('/api/exchanges/propose', {
        method: 'POST',
        body: {
          targetResourceId: resItem.id,
          offeredResourceIds: offeredIds,
          message: exchangeMsg,
        },
      });
      onActionSuccess(`Exchange proposal sent to ${resItem.ownerName}.`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send exchange proposal.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoinWaitlist = async () => {
    if (!resItem) return;
    try {
      await apiFetch('/api/waitlists/join', {
        method: 'POST',
        body: { resourceId: resItem.id },
      });
      setDetail((prev) =>
        prev ? { ...prev, isWaitlisted: true, waitlistCount: prev.waitlistCount + 1 } : prev
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not join waitlist.');
    }
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resItem) return;
    try {
      await apiFetch('/api/reports', {
        method: 'POST',
        body: {
          subjectType: 'listing',
          subjectId: resItem.id,
          category: 'Listing Issue',
          reason: reportReason,
        },
      });
      setShowReport(false);
      onActionSuccess('Listing report submitted to campus moderators.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit report.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Resource details"
    >
      <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full overflow-hidden my-8">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <h2 className="text-lg font-bold text-slate-900 truncate">
            {resItem ? resItem.title : 'Loading resource...'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close resource modal"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6 max-h-[82vh] overflow-y-auto">
          {loading && (
            <div className="h-48 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-center gap-2.5 text-sm text-slate-500">
              <span className="w-5 h-5 rounded-full border-2 border-indigo-200 border-t-indigo-700 animate-spin" />
              <span>Loading resource details...</span>
            </div>
          )}
          {error && (
            <p role="alert" className="text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg p-3">
              {error}
            </p>
          )}

          {resItem && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
                <div className="md:col-span-5 space-y-3">
                  <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
                    <ResourceImage
                      src={resItem.images[activeImgIdx] ?? resItem.images[0]}
                      alt={resItem.title}
                      category={resItem.categoryName}
                      className="w-full h-56 object-cover"
                    />
                  </div>
                  {resItem.images.length > 1 && (
                    <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                      {resItem.images.map((imgUrl, idx) => (
                        <button
                          key={`${imgUrl}-${idx}`}
                          type="button"
                          onClick={() => setActiveImgIdx(idx)}
                          aria-label={`View photo ${idx + 1}`}
                          className={`w-14 h-14 rounded-lg overflow-hidden border-2 shrink-0 transition-all ${
                            activeImgIdx === idx ? 'border-indigo-700 ring-1 ring-indigo-700' : 'border-slate-200 opacity-75 hover:opacity-100'
                          }`}
                        >
                          <img src={imgUrl} alt="" className="w-full h-full object-cover" />
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-slate-400" />
                      {resItem.location}
                    </span>
                    <span className="tabular-nums">{resItem.viewsCount} views</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleToggleSave}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border inline-flex items-center gap-1.5 ${
                        detail?.isSaved
                          ? 'bg-indigo-50 border-indigo-300 text-indigo-900'
                          : 'border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Bookmark className="w-3.5 h-3.5" />
                      {detail?.isSaved ? 'Saved' : 'Save'}
                    </button>
                    {isOwner ? (
                      onManageOwnListings && (
                        <button
                          type="button"
                          onClick={onManageOwnListings}
                          className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-indigo-900 text-white hover:bg-indigo-800 inline-flex items-center gap-1.5"
                        >
                          Manage / Edit Listing
                        </button>
                      )
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={handleStartMessage}
                          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          Message Owner
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowReport(!showReport)}
                          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
                        >
                          <AlertTriangle className="w-3.5 h-3.5" />
                          Report
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="md:col-span-7 space-y-4">
                  <div className="text-xs text-slate-500">
                    {resItem.categoryName} · {resItem.subcategory || 'General'} · Condition:{' '}
                    <span className="text-slate-900 font-medium">{resItem.condition.replace('_', ' ')}</span> · Mode:{' '}
                    <span className="text-indigo-900 font-semibold">{resItem.sharingMethod}</span>
                  </div>
                  <p className="text-sm text-slate-700 leading-relaxed">{resItem.description}</p>

                  {resItem.isBundle && resItem.bundleItems.length > 0 && (
                    <div className="border-t border-slate-200 pt-3">
                      <p className="text-xs font-semibold text-slate-900 mb-1.5">Included Bundle Items:</p>
                      <ul className="text-xs text-slate-600 list-disc pl-5 space-y-1">
                        {resItem.bundleItems.map((bi, i) => (
                          <li key={i}>{bi}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {resItem.tags.length > 0 && (
                    <p className="text-xs text-slate-500">Tags: {resItem.tags.join(' · ')}</p>
                  )}

                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-emerald-700" />
                        {resItem.ownerName} ({resItem.ownerDepartment})
                      </span>
                      <span className="tabular-nums font-semibold text-slate-900">
                        Trust {resItem.ownerTrustScore}/100
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">
                      Availability: {resItem.availableQty} of {resItem.quantity} available · Max {resItem.maxBorrowDays} days
                      {resItem.sharingMethod === 'donate' && ' · Free Campus Donation (Zero Rental Fee)'}
                      {resItem.sharingMethod === 'rent' &&
                        ` · ₹${resItem.rentalPricePerDay}/day + ₹${resItem.rentalDeposit} refundable deposit`}
                    </p>
                    {resItem.specialInstructions && (
                      <p className="text-xs text-slate-500">Pickup note: {resItem.specialInstructions}</p>
                    )}
                  </div>

                  {/* Action Workflows for Non-Owner */}
                  {!isOwner && (
                    <div className="border-t border-slate-200 pt-4 space-y-4">
                      {resItem.status !== 'available' || resItem.availableQty <= 0 ? (
                        <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg space-y-2">
                          <p className="text-xs font-medium text-amber-900">
                            Currently checked out or reserved. {detail?.waitlistCount ?? 0} student(s) on waitlist.
                          </p>
                          <button
                            type="button"
                            disabled={detail?.isWaitlisted}
                            onClick={handleJoinWaitlist}
                            className="px-4 py-2 text-xs font-semibold bg-indigo-900 text-white rounded-lg hover:bg-indigo-800 disabled:opacity-50"
                          >
                            {detail?.isWaitlisted ? 'Joined Waitlist' : 'Join Availability Waitlist'}
                          </button>
                        </div>
                      ) : resItem.sharingMethod === 'donate' ? (
                        <div className="space-y-3">
                          <p className="text-xs text-emerald-800 font-medium">
                            This resource is listed as a free student donation — no rental charges apply.
                          </p>
                          <input
                            type="text"
                            value={borrowMessage}
                            onChange={(e) => setBorrowMessage(e.target.value)}
                            placeholder="Optional thank-you note or pickup timing"
                            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                          />
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={handleDonationRequest}
                            className="px-5 py-2.5 text-sm font-semibold bg-indigo-900 text-white rounded-lg hover:bg-indigo-800 inline-flex items-center gap-2"
                          >
                            <Gift className="w-4 h-4" />
                            {submitting ? 'Requesting...' : 'Request Free Donation'}
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setShowExchange(false)}
                              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${
                                !showExchange
                                  ? 'bg-indigo-900 text-white border-indigo-900'
                                  : 'border-slate-300 text-slate-700'
                              }`}
                            >
                              Request Borrow
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setShowExchange(true);
                                void loadMyListings();
                              }}
                              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border inline-flex items-center gap-1.5 ${
                                showExchange
                                  ? 'bg-indigo-900 text-white border-indigo-900'
                                  : 'border-slate-300 text-slate-700'
                              }`}
                            >
                              <ArrowLeftRight className="w-3.5 h-3.5" />
                              Propose Exchange
                            </button>
                          </div>

                          {!showExchange ? (
                            <form onSubmit={handleBorrowSubmit} className="space-y-3">
                              <div className="grid grid-cols-2 gap-3">
                                <div>
                                  <label htmlFor="borrow-start" className="block text-xs font-medium text-slate-700 mb-1">
                                    Borrow Date
                                  </label>
                                  <input
                                    id="borrow-start"
                                    type="date"
                                    required
                                    min={todayStr}
                                    value={startDate}
                                    onChange={(e) => {
                                      const nextStart = e.target.value;
                                      setStartDate(nextStart);
                                      if (!nextStart) return;
                                      const nextMaxEnd = new Date(
                                        new Date(`${nextStart}T00:00:00Z`).getTime() +
                                          (Math.max(1, resItem.maxBorrowDays) - 1) * 86_400_000
                                      )
                                        .toISOString()
                                        .slice(0, 10);
                                      if (endDate < nextStart) setEndDate(nextStart);
                                      else if (endDate > nextMaxEnd) setEndDate(nextMaxEnd);
                                    }}
                                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                                  />
                                </div>
                                <div>
                                  <label htmlFor="borrow-end" className="block text-xs font-medium text-slate-700 mb-1">
                                    Expected Return Date
                                  </label>
                                  <input
                                    id="borrow-end"
                                    type="date"
                                    required
                                    min={startDate}
                                    max={maxEndDateStr}
                                    value={endDate}
                                    onChange={(e) => setEndDate(e.target.value)}
                                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                                  />
                                </div>
                              </div>
                              {borrowDaysCount > 0 && (
                                <p className="text-xs text-slate-600 tabular-nums">
                                  Selected window: <strong>{borrowDaysCount}</strong> day(s) (max {resItem.maxBorrowDays} days)
                                  {resItem.sharingMethod === 'rent' && (
                                    <>
                                      {' · '}Estimated sandbox total:{' '}
                                      <strong>
                                        ₹{(borrowDaysCount * resItem.rentalPricePerDay + resItem.rentalDeposit).toLocaleString()}
                                      </strong>{' '}
                                      (₹{borrowDaysCount * resItem.rentalPricePerDay} rent + ₹{resItem.rentalDeposit} deposit)
                                    </>
                                  )}
                                </p>
                              )}
                              <div>
                                <label htmlFor="borrow-use" className="block text-xs font-medium text-slate-700 mb-1">
                                  Intended Academic Use
                                </label>
                                <input
                                  id="borrow-use"
                                  required
                                  value={intendedUse}
                                  onChange={(e) => setIntendedUse(e.target.value)}
                                  placeholder="e.g. Engineering Mathematics-III Exam tomorrow"
                                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                                />
                              </div>
                              <div>
                                <label htmlFor="borrow-msg" className="block text-xs font-medium text-slate-700 mb-1">
                                  Note to Owner (Optional)
                                </label>
                                <input
                                  id="borrow-msg"
                                  value={borrowMessage}
                                  onChange={(e) => setBorrowMessage(e.target.value)}
                                  placeholder="Suggested campus handover spot or time"
                                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                                />
                              </div>
                              <button
                                type="submit"
                                disabled={submitting}
                                className="w-full py-2.5 bg-indigo-900 text-white text-sm font-semibold rounded-lg hover:bg-indigo-800 disabled:opacity-50 inline-flex items-center justify-center gap-2"
                              >
                                <Clock className="w-4 h-4" />
                                {submitting ? 'Sending Request...' : 'Submit Borrow Request'}
                              </button>
                            </form>
                          ) : (
                            <form onSubmit={handleExchangeSubmit} className="space-y-3">
                              <p className="text-xs text-slate-600">
                                Select one or more of your available resources to offer in exchange:
                              </p>
                              {myListings.length === 0 ? (
                                <p className="text-xs text-amber-800 bg-amber-50 p-3 rounded-lg">
                                  You have no available listings to offer. Create a listing first to propose an exchange.
                                </p>
                              ) : (
                                <div className="max-h-36 overflow-y-auto space-y-1.5 border border-slate-200 rounded-lg p-2">
                                  {myListings.map((ml) => {
                                    const checked = offeredIds.includes(ml.id);
                                    return (
                                      <label
                                        key={ml.id}
                                        className="flex items-center gap-2 text-xs text-slate-800 p-1.5 rounded hover:bg-slate-50 cursor-pointer"
                                      >
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={() =>
                                            setOfferedIds((prev) =>
                                              checked ? prev.filter((x) => x !== ml.id) : [...prev, ml.id]
                                            )
                                          }
                                        />
                                        <span>{ml.title}</span>
                                      </label>
                                    );
                                  })}
                                </div>
                              )}
                              <input
                                value={exchangeMsg}
                                onChange={(e) => setExchangeMsg(e.target.value)}
                                placeholder="Describe exchange duration or details"
                                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                              />
                              <button
                                type="submit"
                                disabled={submitting || offeredIds.length === 0}
                                className="w-full py-2.5 bg-indigo-900 text-white text-sm font-semibold rounded-lg hover:bg-indigo-800 disabled:opacity-50"
                              >
                                {submitting ? 'Sending Proposal...' : 'Send Exchange Proposal'}
                              </button>
                            </form>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  {showReport && (
                    <form onSubmit={handleReportSubmit} className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                      <label htmlFor="report-reason" className="block text-xs font-semibold text-slate-900">
                        Report Listing to Moderators
                      </label>
                      <input
                        id="report-reason"
                        required
                        minLength={8}
                        value={reportReason}
                        onChange={(e) => setReportReason(e.target.value)}
                        placeholder="Describe inaccurate description, prohibited item, or concern"
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 text-xs font-semibold bg-red-700 text-white rounded-lg"
                      >
                        Submit Report
                      </button>
                    </form>
                  )}
                </div>
              </div>

              {/* Owner Verified Reviews */}
              {detail && detail.ownerReviews.length > 0 && (
                <div className="border-t border-slate-200 pt-4 space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">Recent Verified Peer Reviews for {resItem.ownerName}</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {detail.ownerReviews.map((rv) => (
                      <div key={rv.id} className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1">
                        <div className="flex justify-between font-semibold text-slate-900">
                          <span>{rv.reviewer_name}</span>
                          <span className="tabular-nums">{rv.overall}/5</span>
                        </div>
                        <p className="text-slate-600">{rv.comment}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Related Resources */}
              {detail && detail.related.length > 0 && (
                <div className="border-t border-slate-200 pt-4 space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">Related Resources</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {detail.related.map((rel) => (
                      <button
                        key={rel.id}
                        type="button"
                        onClick={() => onOpenResource(rel.id)}
                        className="text-left p-2.5 border border-slate-200 rounded-lg hover:border-indigo-400 transition-colors flex items-center gap-2.5 min-w-0"
                      >
                        <ResourceImage
                          src={rel.images[0]}
                          alt={rel.title}
                          category={rel.categoryName}
                          className="w-11 h-11 rounded-md object-cover border border-slate-200 shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 truncate">{rel.title}</p>
                          <p className="text-xs text-slate-500 mt-0.5 truncate">{rel.location}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
