import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Award,
  Bell,
  CheckCircle2,
  ChevronRight,
  Eye,
  EyeOff,
  LifeBuoy,
  Lock,
  LogOut,
  MapPin,
  MessageSquare,
  QrCode,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { SupportCenter } from './SupportCenter';
import { ProgressBar, StatCard, StatusTag, TrustLevelBadge } from './ui/Primitives';
import { useFeedback } from './ui/ToastProvider';
import { CAMPUS_ZONES } from '../shared/domain';
import type { TrustScoreBreakdown } from '../shared/domain';
import type { CampusZone, PeerConnectionRecord, ProfileCompletionSummary, UserSummary } from '../shared/types';

type ProfileSection =
  | 'overview'
  | 'edit'
  | 'verification'
  | 'digital-id'
  | 'connections'
  | 'reputation'
  | 'preferences'
  | 'support';

interface NotificationPrefs {
  requests: boolean;
  reminders: boolean;
  messages: boolean;
  savedSearches: boolean;
}

interface ProfilePayload {
  user: UserSummary;
  trustBreakdown: TrustScoreBreakdown;
  trustHistory: Array<{
    id: number;
    previous_score: number;
    new_score: number;
    delta: number;
    reason: string;
    created_at: string;
  }>;
  reviewsReceived: Array<{
    id: number;
    reviewer_name: string;
    tx_code: string;
    communication: number;
    reliability: number;
    accuracy: number;
    overall: number;
    comment: string;
  }>;
  identityQrDataUrl: string;
  activityStats: {
    listedCount: number;
    borrowedCount: number;
    lentCount: number;
  };
  connectionsCount?: number;
  profileCompletion: ProfileCompletionSummary;
}

interface ProfileViewProps {
  departments: Array<{ id: number; name: string }>;
  initialSection?: string;
  onSectionChange?: (sec: string) => void;
  onUserUpdated: (user: UserSummary) => void;
  onOpenShareProfile?: () => void;
  onOpenConnectScanner?: () => void;
  onOpenConversation?: (convId: number) => void;
  onNavigate?: (area: 'home' | 'explore' | 'list' | 'activity' | 'profile', extra?: Record<string, unknown>) => void;
  onLogout?: () => void;
}

const VALID_SECTIONS = new Set<ProfileSection>([
  'overview',
  'edit',
  'verification',
  'digital-id',
  'connections',
  'reputation',
  'preferences',
  'support',
]);

function normalizeSection(sec?: string): ProfileSection {
  if (sec && VALID_SECTIONS.has(sec as ProfileSection)) return sec as ProfileSection;
  return 'overview';
}

export function ProfileView({
  departments,
  initialSection,
  onSectionChange,
  onUserUpdated,
  onOpenShareProfile,
  onOpenConnectScanner,
  onOpenConversation,
  onLogout,
}: ProfileViewProps) {
  const { pushToast, confirmAction } = useFeedback();
  const [section, setSection] = useState<ProfileSection>(() => normalizeSection(initialSection));
  const [data, setData] = useState<ProfilePayload | null>(null);
  const [connections, setConnections] = useState<PeerConnectionRecord[]>([]);
  const [connectCodeInput, setConnectCodeInput] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [loading, setLoading] = useState(true);

  const [fullName, setFullName] = useState('');
  const [departmentId, setDepartmentId] = useState<number>(1);
  const [academicYear, setAcademicYear] = useState('');
  const [division, setDivision] = useState('');
  const [preferredLocation, setPreferredLocation] = useState<CampusZone>('Main Library');
  const [bio, setBio] = useState('');
  const [interestsText, setInterestsText] = useState('');
  const [neededText, setNeededText] = useState('');
  const [locationSharing, setLocationSharing] = useState(true);

  const [notifPrefs, setNotifPrefs] = useState<NotificationPrefs>({
    requests: true,
    reminders: true,
    messages: true,
    savedSearches: true,
  });
  const [savingPrefs, setSavingPrefs] = useState(false);

  const [otpInput, setOtpInput] = useState('');
  const [otpRequested, setOtpRequested] = useState(false);
  const [otpPreview, setOtpPreview] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  // Change password fields
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [changingPw, setChangingPw] = useState(false);
  const [pwError, setPwError] = useState('');

  useEffect(() => {
    setSection(normalizeSection(initialSection));
  }, [initialSection]);

  const selectSection = (next: ProfileSection) => {
    setSection(next);
    onSectionChange?.(next);
  };

  const load = async () => {
    setLoading(true);
    try {
      const [res, connRes, notifRes] = await Promise.all([
        apiFetch<ProfilePayload>('/api/profile/me'),
        apiFetch<{ connections: PeerConnectionRecord[] }>('/api/connections'),
        apiFetch<{ preferences?: NotificationPrefs }>('/api/notifications').catch(() => ({ preferences: undefined })),
      ]);
      setData(res);
      setConnections(connRes.connections);
      if (notifRes.preferences) {
        setNotifPrefs({
          requests: notifRes.preferences.requests !== false,
          reminders: notifRes.preferences.reminders !== false,
          messages: notifRes.preferences.messages !== false,
          savedSearches: notifRes.preferences.savedSearches !== false,
        });
      }
      setFullName(res.user.fullName);
      setDepartmentId(res.user.departmentId);
      setAcademicYear(res.user.academicYear);
      setDivision(res.user.division);
      setPreferredLocation(res.user.preferredLocation);
      setBio(res.user.bio);
      setInterestsText(res.user.academicInterests.join(', '));
      setNeededText(res.user.neededCategories.join(', '));
      setLocationSharing(res.user.locationSharingEnabled);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Failed to load profile.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr('');
    try {
      const res = await apiFetch<{ user: UserSummary }>('/api/profile/me', {
        method: 'PATCH',
        body: {
          fullName,
          departmentId,
          academicYear,
          division,
          preferredLocation,
          bio,
          locationSharingEnabled: locationSharing,
          academicInterests: interestsText
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          neededCategories: neededText
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        },
      });
      onUserUpdated(res.user);
      pushToast('Profile & campus preferences saved.');
      await load();
    } catch (e2) {
      const msg = e2 instanceof Error ? e2.message : 'Failed to save profile.';
      setErr(msg);
      pushToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError('');
    if (newPassword.length < 8) {
      setPwError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPwError('New password and confirmation do not match.');
      return;
    }
    setChangingPw(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      pushToast(res.message || 'Password updated successfully.', 'success');
    } catch (e2) {
      const msg = e2 instanceof Error ? e2.message : 'Could not update password.';
      setPwError(msg);
      pushToast(msg, 'error');
    } finally {
      setChangingPw(false);
    }
  };

  const handleSaveNotificationPrefs = async (next: NotificationPrefs) => {
    setNotifPrefs(next);
    setSavingPrefs(true);
    try {
      await apiFetch('/api/notifications/preferences', { method: 'POST', body: next });
      pushToast('Notification preferences saved.');
    } catch (e2) {
      pushToast(e2 instanceof Error ? e2.message : 'Could not update notification preferences.', 'error');
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleRequestOtp = async () => {
    setErr('');
    try {
      const res = await apiFetch<{ verificationOtpPreview?: string; message: string }>('/api/auth/request-otp', {
        method: 'POST',
      });
      setOtpRequested(true);
      setOtpPreview(res.verificationOtpPreview ?? '');
      pushToast(res.message, 'info');
    } catch (e2) {
      const msg = e2 instanceof Error ? e2.message : 'Could not send verification OTP.';
      setErr(msg);
      pushToast(msg, 'error');
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      const res = await apiFetch<{ user: UserSummary; message: string }>('/api/auth/verify-email', {
        method: 'POST',
        body: { otp: otpInput },
      });
      onUserUpdated(res.user);
      setOtpRequested(false);
      setOtpPreview('');
      setOtpInput('');
      pushToast(res.message);
      await load();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'OTP verification failed.');
    }
  };

  const handleAddConnection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connectCodeInput.trim()) return;
    setConnecting(true);
    try {
      const res = await apiFetch<{ ok: boolean; alreadyConnected: boolean; connection: PeerConnectionRecord }>(
        '/api/connections/connect',
        {
          method: 'POST',
          body: { codeOrPayload: connectCodeInput.trim() },
        }
      );
      pushToast(
        res.alreadyConnected
          ? `${res.connection.fullName} is already in your connections.`
          : `Connected with ${res.connection.fullName}!`,
        res.alreadyConnected ? 'info' : 'success'
      );
      setConnectCodeInput('');
      await load();
    } catch (e2) {
      pushToast(e2 instanceof Error ? e2.message : 'Could not add connection.', 'error');
    } finally {
      setConnecting(false);
    }
  };

  const handleRemoveConnection = async (peer: PeerConnectionRecord) => {
    const ok = await confirmAction({
      title: `Remove ${peer.fullName} from connections?`,
      message: 'You can re-connect later by scanning their Public Profile QR code.',
      confirmLabel: 'Remove',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await apiFetch(`/api/connections/${peer.id}`, { method: 'DELETE' });
      pushToast('Connection removed.', 'info');
      setConnections((prev) => prev.filter((c) => c.id !== peer.id));
    } catch (e2) {
      pushToast(e2 instanceof Error ? e2.message : 'Could not remove connection.', 'error');
    }
  };

  const handleMessagePeer = async (peerId: number) => {
    if (!onOpenConversation) return;
    try {
      const res = await apiFetch<{ conversationId: number }>('/api/conversations/start', {
        method: 'POST',
        body: { otherUserId: peerId },
      });
      onOpenConversation(res.conversationId);
    } catch (e2) {
      pushToast(e2 instanceof Error ? e2.message : 'Could not open conversation.', 'error');
    }
  };

  if (loading || !data) {
    return (
      <div className="card-surface p-8 flex items-center gap-3 text-sm text-slate-600">
        <span className="w-5 h-5 rounded-full border-2 border-indigo-200 border-t-indigo-700 animate-spin shrink-0" />
        <span>Loading profile and trust metrics...</span>
      </div>
    );
  }

  const { user, trustBreakdown, trustHistory, reviewsReceived, identityQrDataUrl, activityStats, profileCompletion } =
    data;
  const isNewMember = user.hasSufficientTrustData === false || !trustBreakdown.hasSufficientData;

  const navGroups: Array<{
    title: string;
    items: Array<{ id: ProfileSection; label: string; subtitle: string; icon: React.ReactNode; badge?: string }>;
  }> = [
    {
      title: 'My Account',
      items: [
        {
          id: 'edit',
          label: 'Edit Profile & Bio',
          subtitle: `${profileCompletion.percentage}% complete`,
          icon: <UserCheck className="w-4 h-4 text-indigo-800" />,
        },
        {
          id: 'verification',
          label: 'Student Verification',
          subtitle: user.verificationStatus === 'verified' ? 'Verified student' : 'Verify campus email',
          icon: <ShieldCheck className="w-4 h-4 text-emerald-700" />,
          badge: user.verificationStatus === 'verified' ? undefined : 'Action',
        },
        {
          id: 'digital-id',
          label: 'Digital Campus ID & QR',
          subtitle: user.publicQrCode,
          icon: <QrCode className="w-4 h-4 text-indigo-800" />,
        },
      ],
    },
    {
      title: 'My CampusLoop',
      items: [
        {
          id: 'reputation',
          label: 'Reputation & Reviews',
          subtitle: `${trustBreakdown.score}/100 trust · ${reviewsReceived.length} reviews`,
          icon: <Award className="w-4 h-4 text-indigo-800" />,
        },
        {
          id: 'connections',
          label: 'Campus Connections',
          subtitle: `${connections.length} trusted peers`,
          icon: <Users className="w-4 h-4 text-teal-700" />,
        },
      ],
    },
    {
      title: 'Preferences',
      items: [
        {
          id: 'preferences',
          label: 'Campus Zone & Notifications',
          subtitle: preferredLocation,
          icon: <SlidersHorizontal className="w-4 h-4 text-slate-700" />,
        },
      ],
    },
    {
      title: 'Support',
      items: [
        {
          id: 'support',
          label: 'Help & Support Center',
          subtitle: 'FAQs & support tickets',
          icon: <LifeBuoy className="w-4 h-4 text-teal-700" />,
        },
      ],
    },
  ];

  const desktopEffectiveSection: ProfileSection = section === 'overview' ? 'reputation' : section;

  const renderSubView = (activeSec: ProfileSection) => {
    if (activeSec === 'edit') {
      return (
        <>
        <form onSubmit={handleSaveProfile} className="card-surface p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="text-base font-bold text-slate-900 inline-flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-indigo-800" />
              Edit Profile &amp; Academic Details
            </h2>
            <span className="text-xs font-semibold text-indigo-900 tabular-nums">
              {profileCompletion.percentage}% complete
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="prof-name" className="block text-xs font-medium text-slate-700 mb-1">
                Full Name
              </label>
              <input
                id="prof-name"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="prof-dept" className="block text-xs font-medium text-slate-700 mb-1">
                Department
              </label>
              <select
                id="prof-dept"
                value={departmentId}
                onChange={(e) => setDepartmentId(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="prof-year" className="block text-xs font-medium text-slate-700 mb-1">
                Academic Year
              </label>
              <select
                id="prof-year"
                value={academicYear}
                onChange={(e) => setAcademicYear(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {academicYear &&
                  !['1st Year', '2nd Year', '3rd Year', '4th Year', 'Postgraduate'].includes(
                    academicYear
                  ) && <option value={academicYear}>{academicYear}</option>}
                <option value="1st Year">1st Year</option>
                <option value="2nd Year">2nd Year</option>
                <option value="3rd Year">3rd Year</option>
                <option value="4th Year">4th Year</option>
                <option value="Postgraduate">Postgraduate</option>
              </select>
            </div>
            <div>
              <label htmlFor="prof-div" className="block text-xs font-medium text-slate-700 mb-1">
                Division / Section
              </label>
              <input
                id="prof-div"
                value={division}
                onChange={(e) => setDivision(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="prof-interests" className="block text-xs font-medium text-slate-700 mb-1">
                Academic Interests (comma-separated)
              </label>
              <input
                id="prof-interests"
                value={interestsText}
                onChange={(e) => setInterestsText(e.target.value)}
                placeholder="Embedded Systems, VLSI, Calculus"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="prof-needed" className="block text-xs font-medium text-slate-700 mb-1">
                Needed Resource Categories
              </label>
              <input
                id="prof-needed"
                value={neededText}
                onChange={(e) => setNeededText(e.target.value)}
                placeholder="Microcontrollers & Lab Kits, Scientific Calculators"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label htmlFor="pref-bio" className="block text-xs font-medium text-slate-700 mb-1">
              Academic Bio
            </label>
            <textarea
              id="pref-bio"
              rows={3}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 text-xs font-semibold bg-indigo-900 text-white rounded-lg hover:bg-indigo-800 disabled:opacity-50 min-h-[42px]"
          >
            {saving ? 'Saving Changes...' : 'Save Profile'}
          </button>
        </form>

        <form onSubmit={handleChangePassword} className="card-surface p-6 space-y-4 mt-5">
          <div className="border-b border-slate-100 pb-3">
            <h3 className="text-base font-bold text-slate-900 inline-flex items-center gap-2">
              <Lock className="w-4 h-4 text-indigo-800" />
              Account Security &amp; Password
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Update your account password. Other active sessions on other browsers will be signed out.
            </p>
          </div>
          {pwError && (
            <p role="alert" className="text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg p-3">
              {pwError}
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="prof-cur-pw" className="block text-xs font-medium text-slate-700 mb-1">
                Current Password
              </label>
              <div className="relative">
                <input
                  id="prof-cur-pw"
                  type={showCurrentPw ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3 pr-9 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrentPw((p) => !p)}
                  aria-label={showCurrentPw ? 'Hide current password' : 'Show current password'}
                  className="absolute right-2.5 top-2.5 p-0.5 text-slate-400 hover:text-slate-700"
                >
                  {showCurrentPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <div>
              <label htmlFor="prof-new-pw" className="block text-xs font-medium text-slate-700 mb-1">
                New Password (min 8 chars)
              </label>
              <div className="relative">
                <input
                  id="prof-new-pw"
                  type={showNewPw ? 'text' : 'password'}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 pr-9 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPw((p) => !p)}
                  aria-label={showNewPw ? 'Hide new password' : 'Show new password'}
                  className="absolute right-2.5 top-2.5 p-0.5 text-slate-400 hover:text-slate-700"
                >
                  {showNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <div>
              <label htmlFor="prof-confirm-pw" className="block text-xs font-medium text-slate-700 mb-1">
                Confirm New Password
              </label>
              <input
                id="prof-confirm-pw"
                type={showNewPw ? 'text' : 'password'}
                required
                minLength={8}
                autoComplete="new-password"
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={changingPw}
            className="px-5 py-2.5 text-xs font-semibold border border-slate-300 bg-white text-slate-900 rounded-lg hover:bg-slate-50 disabled:opacity-50 min-h-[42px]"
          >
            {changingPw ? 'Updating Password...' : 'Update Password'}
          </button>
        </form>
        </>
      );
    }

    if (activeSec === 'verification') {
      return (
        <div className="card-surface p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="text-base font-bold text-slate-900 inline-flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-700" />
              Student Verification
            </h2>
            <StatusTag status={user.verificationStatus} />
          </div>

          {user.verificationStatus === 'verified' ? (
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 space-y-1">
              <p className="font-bold">Campus Email &amp; Student Account Verified</p>
              <p>
                Verified for {user.email} ({user.studentId}). You have full access to borrow, lend, and confirm QR
                handovers.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-xs text-slate-600 leading-relaxed">
                Verify your college email address ({user.email}) with a 6-digit single-use OTP to unlock full campus
                borrowing privileges.
              </p>
              <button
                type="button"
                onClick={() => void handleRequestOtp()}
                className="px-4 py-2.5 text-xs font-semibold bg-indigo-900 text-white rounded-lg hover:bg-indigo-800 min-h-[40px]"
              >
                {otpRequested ? 'Resend Verification OTP' : 'Send Email Verification OTP'}
              </button>

              {otpRequested && (
                <form onSubmit={handleVerifyOtp} className="space-y-3 pt-2 border-t border-slate-200 max-w-sm">
                  {otpPreview && (
                    <p className="text-xs font-mono bg-slate-100 border border-slate-200 p-2.5 rounded-lg text-slate-800">
                      Dev OTP Preview: <strong>{otpPreview}</strong>
                    </p>
                  )}
                  <div>
                    <label htmlFor="prof-otp" className="block text-xs font-medium text-slate-700 mb-1">
                      Enter 6-digit Verification Code
                    </label>
                    <input
                      id="prof-otp"
                      required
                      value={otpInput}
                      onChange={(e) => setOtpInput(e.target.value)}
                      placeholder="6-digit OTP"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800"
                  >
                    Verify Email Now
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      );
    }

    if (activeSec === 'digital-id') {
      return (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="card-surface p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-sm font-bold text-slate-900">Digital CampusLoop ID Card</h2>
              <ShieldCheck
                className={`w-5 h-5 ${user.verificationStatus === 'verified' ? 'text-emerald-700' : 'text-amber-600'}`}
              />
            </div>
            <div className="flex flex-col items-center text-center space-y-3 pt-1">
              <img
                src={identityQrDataUrl}
                alt="Public CampusLoop Profile QR"
                className="w-40 h-40 bg-white p-2 rounded-lg border border-slate-200"
              />
              <div>
                <p className="text-base font-bold text-slate-900">{user.fullName}</p>
                <p className="text-xs text-slate-600">
                  {user.departmentName} · {user.academicYear} ({user.division || 'Div A'})
                </p>
                <p className="text-xs font-mono text-slate-500 mt-1">
                  {user.studentId} · {user.publicQrCode}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <StatusTag status={user.verificationStatus} />
                <TrustLevelBadge level={user.level} isNewMember={isNewMember} />
              </div>
              {onOpenShareProfile && (
                <button
                  type="button"
                  onClick={onOpenShareProfile}
                  className="w-full py-2.5 px-3 text-xs font-semibold bg-indigo-900 text-white rounded-lg hover:bg-indigo-800 inline-flex items-center justify-center gap-1.5"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  Share Profile QR &amp; Link
                </button>
              )}
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Displays verified status &amp; connects peers. Single-use transaction QR codes are generated separately
                inside each transaction.
              </p>
            </div>
          </div>

          <div className="card-surface p-6 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h2 className="text-sm font-bold text-slate-900 inline-flex items-center gap-1.5">
                <Eye className="w-4 h-4 text-teal-700" /> Public Peer Preview
              </h2>
              <span className="text-[11px] text-slate-500">Visible to students</span>
            </div>
            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-sm text-slate-900">{fullName || user.fullName}</strong>
                <span className="font-bold text-indigo-900 tabular-nums">{user.trustScore}/100 Trust</span>
              </div>
              <p className="text-slate-600">
                {departments.find((d) => d.id === departmentId)?.name ?? user.departmentName} · {academicYear} · Zone:{' '}
                <strong>{locationSharing ? preferredLocation : 'Hidden'}</strong>
              </p>
              {bio && <p className="text-slate-700 leading-relaxed">{bio}</p>}
              <div className="flex flex-wrap gap-1.5 pt-1">
                {trustBreakdown.badges.map((b) => (
                  <span
                    key={b}
                    className="px-2 py-0.5 bg-slate-50 border border-slate-200 rounded text-[11px] font-semibold text-indigo-900 inline-flex items-center gap-1"
                  >
                    <CheckCircle2 className="w-3 h-3 text-teal-600" /> {b}
                  </span>
                ))}
              </div>
              <p className="text-[11px] text-slate-400 pt-2">
                Email, phone, and exact room numbers are never shared publicly.
              </p>
            </div>
          </div>
        </div>
      );
    }

    if (activeSec === 'connections') {
      return (
        <div className="card-surface p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 inline-flex items-center gap-2">
                <Users className="w-4 h-4 text-teal-700" />
                Campus Connections ({connections.length})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Peers added via Share Profile QR or Public Student ID for trusted campus borrowing.
              </p>
            </div>
            {onOpenConnectScanner && (
              <button
                type="button"
                onClick={onOpenConnectScanner}
                className="px-3.5 py-2 text-xs font-semibold bg-teal-700 text-white rounded-lg hover:bg-teal-800 inline-flex items-center gap-1.5 self-start sm:self-auto"
              >
                <QrCode className="w-3.5 h-3.5" />
                Scan Peer Profile QR
              </button>
            )}
          </div>

          <form onSubmit={handleAddConnection} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={connectCodeInput}
              onChange={(e) => setConnectCodeInput(e.target.value)}
              placeholder="Enter classmate Public ID (e.g. CLID-...) or paste share link"
              aria-label="Classmate Public ID"
              className="flex-1 px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700"
            />
            <button
              type="submit"
              disabled={connecting || !connectCodeInput.trim()}
              className="px-4 py-2 text-xs font-semibold bg-indigo-900 text-white rounded-lg hover:bg-indigo-800 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <UserPlus className="w-3.5 h-3.5" />
              {connecting ? 'Adding...' : 'Add Connection'}
            </button>
          </form>

          {connections.length === 0 ? (
            <p className="text-xs text-slate-500 pt-2 border-t border-slate-100">
              No campus connections added yet. Ask a peer to open Share My Profile and scan their QR code.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 border-t border-slate-100">
              {connections.map((peer) => (
                <div key={peer.id} className="py-3.5 flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="text-sm font-bold text-slate-900 truncate">{peer.fullName}</p>
                      <TrustLevelBadge level={peer.level} />
                    </div>
                    <p className="text-xs text-slate-600 truncate">
                      {peer.departmentName} · {peer.academicYear}
                    </p>
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      Trust {peer.trustScore}/100 · {peer.activeListingsCount} active listings ·{' '}
                      <span className="font-mono">{peer.publicQrCode}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {onOpenConversation && (
                      <button
                        type="button"
                        onClick={() => void handleMessagePeer(peer.id)}
                        aria-label={`Message ${peer.fullName}`}
                        className="p-2 rounded-lg border border-slate-200 bg-white text-indigo-800 hover:bg-indigo-50"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleRemoveConnection(peer)}
                      aria-label={`Remove ${peer.fullName}`}
                      className="p-2 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-red-700 hover:bg-red-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }

    if (activeSec === 'preferences') {
      return (
        <div className="space-y-6">
          <form onSubmit={handleSaveProfile} className="card-surface p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900 inline-flex items-center gap-2">
              <MapPin className="w-4 h-4 text-indigo-800" />
              Campus Zone &amp; Privacy
            </h2>
            <div>
              <label htmlFor="pref-zone" className="block text-xs font-medium text-slate-700 mb-1">
                Preferred Campus Handover Zone
              </label>
              <select
                id="pref-zone"
                value={preferredLocation}
                onChange={(e) => setPreferredLocation(e.target.value as CampusZone)}
                className="w-full max-w-sm px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {CAMPUS_ZONES.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={locationSharing}
                onChange={(e) => setLocationSharing(e.target.checked)}
              />
              Enable approximate campus zone matching (exact room numbers and live GPS are never shared)
            </label>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold bg-indigo-900 text-white rounded-lg hover:bg-indigo-800 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Zone Preferences'}
            </button>
          </form>

          <div className="card-surface p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 inline-flex items-center gap-2">
                <Bell className="w-4 h-4 text-indigo-800" />
                Notification Preferences
              </h2>
              {savingPrefs && <span className="text-[11px] text-slate-500">Saving...</span>}
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {(
                [
                  ['requests', 'Borrow & Swap Requests', 'Notify when a classmate requests or responds to an item'],
                  ['reminders', 'Due-Date & Overdue Reminders', 'Remind ahead of handover windows and return deadlines'],
                  ['messages', 'Inbox Messages', 'Alert on unread messages from campus peers'],
                  ['savedSearches', 'Saved Search & Availability Alerts', 'Notify when saved alerts match new listings'],
                ] as const
              ).map(([key, label, desc]) => (
                <label key={key} className="py-3 flex items-center justify-between gap-4 cursor-pointer">
                  <div>
                    <p className="font-semibold text-slate-900">{label}</p>
                    <p className="text-slate-500">{desc}</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={notifPrefs[key]}
                    onChange={(e) =>
                      void handleSaveNotificationPrefs({ ...notifPrefs, [key]: e.target.checked })
                    }
                    className="w-4 h-4 accent-indigo-900"
                  />
                </label>
              ))}
            </div>
          </div>
        </div>
      );
    }

    if (activeSec === 'support') {
      return <SupportCenter />;
    }

    // Default: 'reputation'
    return (
      <div className="space-y-6">
        <div className="card-surface p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 inline-flex items-center gap-2">
                <Award className="w-5 h-5 text-indigo-800" />
                Trust Score Breakdown
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Baseline 70/100 · Return Reliability (40%), Peer Ratings (25%), Listing Accuracy (20%), Activity (15%)
              </p>
            </div>
            <span className="text-3xl font-extrabold text-indigo-900 tabular-nums">
              {trustBreakdown.score}/100
            </span>
          </div>

          {isNewMember && (
            <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3">
              <strong>New Member Baseline:</strong> Students begin at a neutral 70/100 trust baseline until verified
              transactions and peer reviews are completed.
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4 text-xs tabular-nums pt-1">
            <div className="space-y-2">
              <div className="flex justify-between">
                <span className="text-slate-600 font-medium">Return Reliability</span>
                <strong className="text-slate-900">{trustBreakdown.returnReliabilityScore} / 40</strong>
              </div>
              <ProgressBar value={trustBreakdown.returnReliabilityScore} max={40} colorClass="bg-indigo-900" />
            </div>
            <div className="space-y-2">
              <div className="flex justify-between">
                <span className="text-slate-600 font-medium">Peer Ratings</span>
                <strong className="text-slate-900">{trustBreakdown.ratingsScore} / 25</strong>
              </div>
              <ProgressBar value={trustBreakdown.ratingsScore} max={25} colorClass="bg-teal-600" />
            </div>
            <div className="space-y-2">
              <div className="flex justify-between">
                <span className="text-slate-600 font-medium">Listing Accuracy</span>
                <strong className="text-slate-900">{trustBreakdown.listingAccuracyScore} / 20</strong>
              </div>
              <ProgressBar value={trustBreakdown.listingAccuracyScore} max={20} colorClass="bg-blue-600" />
            </div>
            <div className="space-y-2">
              <div className="flex justify-between">
                <span className="text-slate-600 font-medium">Platform Activity</span>
                <strong className="text-slate-900">{trustBreakdown.activityScore} / 15</strong>
              </div>
              <ProgressBar value={trustBreakdown.activityScore} max={15} colorClass="bg-emerald-600" />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="card-surface p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Trust Score History</h3>
            {trustHistory.length === 0 ? (
              <p className="text-xs text-slate-500">No score adjustments recorded yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 text-xs tabular-nums">
                {trustHistory.map((h) => (
                  <li key={h.id} className="py-2 flex justify-between gap-2">
                    <span className="text-slate-700">{h.reason}</span>
                    <strong className={h.delta >= 0 ? 'text-emerald-700' : 'text-red-700'}>
                      {h.delta >= 0 ? `+${h.delta}` : h.delta} ({h.new_score})
                    </strong>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="card-surface p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 inline-flex items-center gap-1.5">
              <Star className="w-4 h-4 text-amber-500" /> Verified Reviews ({reviewsReceived.length})
            </h3>
            {reviewsReceived.length === 0 ? (
              <p className="text-xs text-slate-500">No verified peer reviews yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 text-xs space-y-2">
                {reviewsReceived.map((r) => (
                  <li key={r.id} className="pt-2">
                    <div className="flex justify-between font-semibold text-slate-900">
                      <span>
                        {r.reviewer_name} · {r.tx_code}
                      </span>
                      <span className="tabular-nums text-amber-600">{r.overall}/5</span>
                    </div>
                    <p className="text-slate-600 mt-0.5">{r.comment}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Top Profile Header */}
      <div className="card-surface p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-indigo-900 to-indigo-700 text-white text-lg font-extrabold flex items-center justify-center shrink-0">
            {user.fullName
              .split(/\s+/)
              .map((p) => p[0])
              .join('')
              .slice(0, 2)
              .toUpperCase()}
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900 truncate">{user.fullName}</h1>
              <TrustLevelBadge level={user.level} isNewMember={isNewMember} size="md" />
              <StatusTag status={user.verificationStatus} />
            </div>
            <p className="text-xs text-slate-600 truncate">
              {user.departmentName} · {user.academicYear} · {preferredLocation} · Trust{' '}
              <strong className="text-indigo-900 tabular-nums">{trustBreakdown.score}/100</strong>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {onOpenShareProfile && (
            <button
              type="button"
              onClick={onOpenShareProfile}
              className="px-4 py-2 text-xs font-semibold bg-indigo-900 text-white rounded-xl hover:bg-indigo-800 inline-flex items-center gap-1.5 min-h-[40px]"
            >
              <Share2 className="w-3.5 h-3.5" />
              Share My QR
            </button>
          )}
          <button
            type="button"
            onClick={() => selectSection('digital-id')}
            className="px-3.5 py-2 text-xs font-semibold border border-slate-300 bg-white text-slate-800 rounded-xl hover:bg-slate-50 inline-flex items-center gap-1.5 min-h-[40px]"
          >
            <QrCode className="w-3.5 h-3.5 text-indigo-800" />
            Digital ID
          </button>
        </div>
      </div>

      {err && <p className="text-xs font-medium text-red-800 bg-red-50 border border-red-200 p-3 rounded-lg">{err}</p>}

      {/* Summary Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Trust Score"
          value={`${trustBreakdown.score}/100`}
          subtext={isNewMember ? 'New Member baseline' : `${user.level} Level`}
          tone="indigo"
          onClick={() => selectSection('reputation')}
        />
        <StatCard
          label="Connections"
          value={connections.length}
          subtext="Verified campus peers"
          tone="teal"
          onClick={() => selectSection('connections')}
        />
        <StatCard
          label="Listed Items"
          value={activityStats.listedCount}
          subtext="Shared inventory"
        />
        <StatCard
          label="Completed"
          value={activityStats.borrowedCount + activityStats.lentCount}
          subtext={`${activityStats.borrowedCount} borrowed · ${activityStats.lentCount} lent`}
        />
      </div>

      {/* Grouped Navigation + Active Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Grouped Menu: Always visible on desktop; visible on mobile when section === 'overview' */}
        <aside
          className={`lg:col-span-4 space-y-4 ${
            section !== 'overview' ? 'hidden lg:block' : 'block'
          }`}
        >
          {navGroups.map((group) => (
            <div key={group.title} className="card-surface overflow-hidden">
              <p className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                {group.title}
              </p>
              <div className="divide-y divide-slate-100">
                {group.items.map((item) => {
                  const activeDesktop = desktopEffectiveSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectSection(item.id)}
                      className={`w-full px-4 py-3 text-left flex items-center justify-between gap-3 transition-colors min-h-[48px] ${
                        activeDesktop ? 'lg:bg-indigo-50/80' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                          {item.icon}
                        </span>
                        <div className="min-w-0">
                          <p
                            className={`text-sm font-semibold truncate ${
                              activeDesktop ? 'lg:text-indigo-950 text-slate-900' : 'text-slate-900'
                            }`}
                          >
                            {item.label}
                          </p>
                          <p className="text-xs text-slate-500 truncate">{item.subtitle}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {item.badge && (
                          <span className="px-2 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-900 rounded">
                            {item.badge}
                          </span>
                        )}
                        <ChevronRight className="w-4 h-4 text-slate-400" />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              className="w-full card-surface px-4 py-3 text-sm font-semibold text-red-700 hover:bg-red-50 flex items-center justify-center gap-2 min-h-[48px]"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          )}
        </aside>

        {/* Sub-view Workspace: Always visible on desktop; visible on mobile when section !== 'overview' */}
        <section
          className={`lg:col-span-8 space-y-4 ${
            section === 'overview' ? 'hidden lg:block' : 'block'
          }`}
        >
          {section !== 'overview' && (
            <button
              type="button"
              onClick={() => selectSection('overview')}
              className="lg:hidden inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-900 hover:underline py-1"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Profile Menu
            </button>
          )}
          {renderSubView(desktopEffectiveSection)}
        </section>
      </div>
    </div>
  );
}
