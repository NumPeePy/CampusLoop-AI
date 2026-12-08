import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  Flashlight,
  KeyRound,
  Lock,
  ShieldAlert,
  UserPlus,
  X,
} from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import { TrustLevelBadge } from './ui/Primitives';
import type { PeerConnectionRecord } from '../shared/types';

interface QrScannerModalProps {
  open: boolean;
  initialMode?: 'transaction' | 'connection';
  onClose: () => void;
  onVerified: (result: { purpose: string; newStatus: string; txId: number }) => void;
  onConnected?: (connection: PeerConnectionRecord) => void;
}

type QrErrorCode = 'INVALID' | 'ALREADY_USED' | 'EXPIRED' | 'UNAUTHORIZED' | null;

export function QrScannerModal({
  open,
  initialMode = 'transaction',
  onClose,
  onVerified,
  onConnected,
}: QrScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const [mode, setMode] = useState<'transaction' | 'connection'>(initialMode);
  const [manualCode, setManualCode] = useState('');
  const [conditionRating, setConditionRating] = useState('good');
  const [defects, setDefects] = useState('');
  const [accessoriesIncluded, setAccessoriesIncluded] = useState('');
  const [notes, setNotes] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [errorCode, setErrorCode] = useState<QrErrorCode>(null);
  const [successMsg, setSuccessMsg] = useState('');
  const [connectedPeer, setConnectedPeer] = useState<PeerConnectionRecord | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setCameraActive(false);
    setTorchOn(false);
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (open) {
      setMode(initialMode);
    } else {
      stopCamera();
      setErrorMsg('');
      setErrorCode(null);
      setSuccessMsg('');
      setConnectedPeer(null);
      setManualCode('');
      setNotes('');
    }
    return () => stopCamera();
  }, [open, initialMode]);

  const refreshCameraList = async () => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const all = await navigator.mediaDevices.enumerateDevices();
      const vids = all.filter((d) => d.kind === 'videoinput');
      setDevices(vids);
      if (vids.length > 0 && !selectedDeviceId) {
        setSelectedDeviceId(vids[0].deviceId);
      }
    } catch {
      // Ignore device enumeration errors
    }
  };

  const startCamera = async (overrideDeviceId?: string) => {
    setCameraError('');
    stopCamera();
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Camera access is not available in this browser. Use the 8-character code below.');
        return;
      }
      const targetId = overrideDeviceId ?? selectedDeviceId;
      const constraints: MediaStreamConstraints = {
        video: targetId ? { deviceId: { exact: targetId } } : { facingMode: 'environment' },
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      const track = stream.getVideoTracks()[0];
      const caps = track?.getCapabilities?.() as { torch?: boolean } | undefined;
      setTorchSupported(Boolean(caps?.torch));
      setCameraActive(true);
      void refreshCameraList();
    } catch {
      setCameraError('Could not access camera permission. Enter the 8-character fallback code manually.');
    }
  };

  useEffect(() => {
    if (!cameraActive || !open) return;
    let rafId = 0;
    const scanFrame = () => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && video.readyState === video.HAVE_ENOUGH_DATA) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(imageData.data, imageData.width, imageData.height);
          if (code?.data) {
            stopCamera();
            void submitVerification(code.data);
            return;
          }
        }
      }
      rafId = requestAnimationFrame(scanFrame);
    };
    rafId = requestAnimationFrame(scanFrame);
    return () => cancelAnimationFrame(rafId);
  }, [cameraActive, open]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      await track.applyConstraints({ advanced: [{ torch: !torchOn } as MediaTrackConstraintSet] });
      setTorchOn(!torchOn);
    } catch {
      setCameraError('Torch toggle is unsupported on this device.');
    }
  };

  const submitVerification = async (payload: string) => {
    const cleaned = payload.trim();
    if (!cleaned) {
      setErrorCode('INVALID');
      setErrorMsg(
        mode === 'connection'
          ? 'Enter a classmate Public ID (e.g. CLID-...) or scan their Share Profile QR.'
          : 'Enter or scan a valid QR token / 8-character code.'
      );
      return;
    }

    setSubmitting(true);
    setErrorMsg('');
    setErrorCode(null);
    setSuccessMsg('');
    setConnectedPeer(null);

    const looksLikeProfileCode =
      cleaned.toUpperCase().startsWith('CLID-') ||
      cleaned.includes('connect=') ||
      (cleaned.startsWith('{') && cleaned.includes('CAMPUSLOOP_ID'));

    try {
      if (mode === 'connection' || looksLikeProfileCode) {
        const res = await apiFetch<{
          ok: boolean;
          alreadyConnected: boolean;
          connection: PeerConnectionRecord;
        }>('/api/connections/connect', {
          method: 'POST',
          body: { codeOrPayload: cleaned },
        });
        setConnectedPeer(res.connection);
        setSuccessMsg(
          res.alreadyConnected
            ? `${res.connection.fullName} is already in your campus connections.`
            : `Added ${res.connection.fullName} to your campus connections!`
        );
        onConnected?.(res.connection);
        return;
      }

      const res = await apiFetch<{
        ok: boolean;
        purpose: string;
        newStatus: string;
        transaction: { id: number; txCode: string; resourceTitle: string };
      }>('/api/transactions/qr/verify', {
        method: 'POST',
        body: {
          codeOrPayload: cleaned,
          conditionRating,
          defects,
          accessoriesIncluded,
          notes,
        },
      });
      setSuccessMsg(
        `${res.purpose === 'handover' ? 'Handover' : 'Return'} verified for ${res.transaction.resourceTitle} (${res.transaction.txCode}).`
      );
      onVerified({ purpose: res.purpose, newStatus: res.newStatus, txId: res.transaction.id });
    } catch (err) {
      if (err instanceof ApiError) {
        const code = err.data.errorCode;
        setErrorCode(
          code === 'INVALID' || code === 'ALREADY_USED' || code === 'EXPIRED' || code === 'UNAUTHORIZED'
            ? code
            : 'INVALID'
        );
        setErrorMsg(err.message);
      } else {
        setErrorCode('INVALID');
        setErrorMsg(err instanceof Error ? err.message : 'Verification failed.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  const renderErrorCard = () => {
    if (!errorMsg) return null;
    const meta =
      errorCode === 'EXPIRED'
        ? {
            title: 'QR Code Expired',
            hint: 'Ask the owner or borrower to generate a fresh single-use code.',
            icon: <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />,
            cls: 'bg-amber-50 border-amber-200 text-amber-950',
          }
        : errorCode === 'ALREADY_USED'
          ? {
              title: 'Single-Use Replay Blocked',
              hint: 'This QR code has already completed verification and cannot be reused.',
              icon: <ShieldAlert className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />,
              cls: 'bg-red-50 border-red-200 text-red-900',
            }
          : errorCode === 'UNAUTHORIZED'
            ? {
                title: 'Unauthorized Participant',
                hint: 'Sign in with the designated borrower or owner account assigned to this transaction.',
                icon: <Lock className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />,
                cls: 'bg-red-50 border-red-200 text-red-900',
              }
            : {
                title: 'Invalid Verification Code',
                hint: 'Check the 8-character code or ensure the QR frame is clear and well-lit.',
                icon: <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />,
                cls: 'bg-red-50 border-red-200 text-red-900',
              };

    return (
      <div role="alert" className={`border rounded-xl p-3.5 flex items-start gap-2.5 text-xs ${meta.cls}`}>
        {meta.icon}
        <div className="space-y-0.5">
          <p className="font-bold">{meta.title}</p>
          <p>{errorMsg}</p>
          <p className="opacity-80 pt-0.5">{meta.hint}</p>
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-scanner-title"
    >
      <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-5 sm:p-6 space-y-5 my-6 shadow-xl">
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h2 id="qr-scanner-title" className="text-lg font-bold text-slate-900">
              {mode === 'connection' ? 'Add Student Connection' : 'QR Transaction Verification'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {mode === 'connection'
                ? 'Scan a classmate Share Profile QR or enter their Public ID (CLID-...)'
                : 'Single-use cryptographic verification for campus handover & return'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR scanner"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Switch */}
        {!successMsg && (
          <div className="grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setMode('transaction');
                setErrorMsg('');
              }}
              className={`py-2 px-3 rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 ${
                mode === 'transaction' ? 'bg-white text-indigo-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              Transaction QR
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('connection');
                setErrorMsg('');
              }}
              className={`py-2 px-3 rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 ${
                mode === 'connection' ? 'bg-white text-indigo-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              Add Connection QR
            </button>
          </div>
        )}

        {successMsg ? (
          <div className="p-6 bg-emerald-50 border border-emerald-200 rounded-xl space-y-3 text-center">
            <CheckCircle2 className="w-10 h-10 text-emerald-700 mx-auto" />
            <p className="text-sm font-bold text-emerald-950">{successMsg}</p>
            {connectedPeer && (
              <div className="p-3 bg-white border border-emerald-200 rounded-xl flex items-center justify-between gap-2 text-left text-xs max-w-xs mx-auto">
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 truncate">{connectedPeer.fullName}</p>
                  <p className="text-slate-500 truncate">{connectedPeer.departmentName}</p>
                </div>
                <TrustLevelBadge level={connectedPeer.level} />
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 bg-indigo-900 text-white text-sm font-semibold rounded-lg hover:bg-indigo-800"
            >
              Done
            </button>
          </div>
        ) : (
          <>
            {/* Quick 3-step instructions */}
            <div className="grid grid-cols-3 gap-2 text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-xl p-3">
              {mode === 'connection' ? (
                <>
                  <div>
                    <strong className="text-slate-900 block">1. Ask Peer</strong>
                    Open Share My Profile
                  </div>
                  <div>
                    <strong className="text-slate-900 block">2. Scan or Type</strong>
                    QR or Public ID code
                  </div>
                  <div>
                    <strong className="text-slate-900 block">3. Connect</strong>
                    Added to connections
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <strong className="text-slate-900 block">1. Meet at Zone</strong>
                    Verify item in person
                  </div>
                  <div>
                    <strong className="text-slate-900 block">2. Scan or Type</strong>
                    QR or 8-char code
                  </div>
                  <div>
                    <strong className="text-slate-900 block">3. Log Condition</strong>
                    Record notes & verify
                  </div>
                </>
              )}
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-800">Camera Scanner</span>
                <div className="flex flex-wrap items-center gap-2">
                  {devices.length > 1 && (
                    <select
                      aria-label="Select camera"
                      value={selectedDeviceId}
                      onChange={(e) => {
                        setSelectedDeviceId(e.target.value);
                        if (cameraActive) void startCamera(e.target.value);
                      }}
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white max-w-[160px]"
                    >
                      {devices.map((d, idx) => (
                        <option key={d.deviceId || idx} value={d.deviceId}>
                          {d.label || `Camera ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  )}
                  {torchSupported && cameraActive && (
                    <button
                      type="button"
                      onClick={toggleTorch}
                      className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5"
                    >
                      <Flashlight className="w-3.5 h-3.5" />
                      {torchOn ? 'Torch Off' : 'Torch On'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => (cameraActive ? stopCamera() : void startCamera())}
                    className="px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 inline-flex items-center gap-1.5"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    {cameraActive ? 'Stop Camera' : 'Enable Camera'}
                  </button>
                </div>
              </div>

              {cameraActive && (
                <div className="relative rounded-xl overflow-hidden bg-slate-950 aspect-video border border-slate-800">
                  <video ref={videoRef} className="w-full h-full object-cover" muted playsInline />
                  <canvas ref={canvasRef} className="hidden" />
                  {/* Scan Target Overlay Guide */}
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="w-40 h-40 border-2 border-teal-400/90 rounded-xl shadow-[0_0_0_9999px_rgba(2,6,23,0.35)]" />
                  </div>
                  <p className="pointer-events-none absolute bottom-2 inset-x-0 text-center text-[11px] font-medium text-white">
                    Align QR inside frame
                  </p>
                </div>
              )}

              {cameraError && (
                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
                  {cameraError}
                </p>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitVerification(manualCode);
              }}
              className="space-y-4 border-t border-slate-200 pt-4"
            >
              <div>
                <label htmlFor="manual-qr-code" className="block text-sm font-semibold text-slate-800 mb-1">
                  {mode === 'connection'
                    ? 'Classmate Public ID or Share Profile QR Token'
                    : 'Manual Verification Code or QR Token'}
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  <input
                    id="manual-qr-code"
                    type="text"
                    value={manualCode}
                    onChange={(e) => setManualCode(e.target.value)}
                    placeholder={
                      mode === 'connection'
                        ? 'Enter Public ID (e.g. CLID-Q9336UMF8E)'
                        : 'Enter 8-character code (e.g. A7K9P2QX)'
                    }
                    className="w-full pl-9 pr-3 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700"
                  />
                </div>
              </div>

              {mode === 'transaction' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="scan-condition" className="block text-xs font-medium text-slate-700 mb-1">
                        Observed Condition
                      </label>
                      <select
                        id="scan-condition"
                        value={conditionRating}
                        onChange={(e) => setConditionRating(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="like_new">Like New</option>
                        <option value="good">Good</option>
                        <option value="fair">Fair</option>
                        <option value="worn">Worn / Damaged</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="scan-accessories" className="block text-xs font-medium text-slate-700 mb-1">
                        Accessories Checked
                      </label>
                      <input
                        id="scan-accessories"
                        type="text"
                        value={accessoriesIncluded}
                        onChange={(e) => setAccessoriesIncluded(e.target.value)}
                        placeholder="e.g. Case, cable, probes"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="scan-defects" className="block text-xs font-medium text-slate-700 mb-1">
                        Visible Defects (Optional)
                      </label>
                      <input
                        id="scan-defects"
                        type="text"
                        value={defects}
                        onChange={(e) => setDefects(e.target.value)}
                        placeholder="Scratches or missing parts"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label htmlFor="scan-notes" className="block text-xs font-medium text-slate-700 mb-1">
                        Handover Note (Optional)
                      </label>
                      <input
                        id="scan-notes"
                        type="text"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="Confirmed in person"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                </>
              )}

              {renderErrorCard()}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 text-sm font-semibold text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 disabled:opacity-50"
                >
                  {submitting
                    ? mode === 'connection'
                      ? 'Connecting...'
                      : 'Verifying...'
                    : mode === 'connection'
                      ? 'Add Connection'
                      : 'Verify Transaction'}
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
