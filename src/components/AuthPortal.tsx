import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  RotateCcw,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { CategoryRecord, UserSummary } from '../shared/types';
import { CAMPUS_ZONES } from '../shared/domain';

interface DepartmentItem {
  id: number;
  name: string;
  code: string;
  default_zone: string;
}

interface AuthPortalProps {
  departments: DepartmentItem[];
  categories: CategoryRecord[];
  demoModeEnabled?: boolean;
  adminNeedsBootstrap?: boolean;
  requireBootstrapPasscode?: boolean;
  onAuthenticated: (user: UserSummary) => void;
  showOnboardingForUser?: UserSummary | null;
  onOnboardingDone?: (user: UserSummary) => void;
}

const DEMO_ACCOUNTS = [
  {
    label: 'Verified Student (Arjun Mehta)',
    email: 'arjun.mehta@campusloop.edu',
    roleNote: 'CSE · Trust 94 · Active Borrower & Lender',
  },
  {
    label: 'Peer Owner (Priya Sharma)',
    email: 'priya.sharma@campusloop.edu',
    roleNote: 'ECE · Trust 92 · Calculators & Arduino Owner',
  },
  {
    label: 'New Student (Riya Patel)',
    email: 'riya.patel@campusloop.edu',
    roleNote: 'MECH · Pending Verification · Onboarding',
  },
  {
    label: 'Moderator (Vikram Nair)',
    email: 'vikram.nair@campusloop.edu',
    roleNote: 'Staff Moderator · Disputes & Reports Queue',
  },
  {
    label: 'Administrator (Dr. Kavita Rao)',
    email: 'admin@campusloop.edu',
    roleNote: 'Super Admin · Analytics & Rules Engine',
  },
];

function evaluatePasswordStrength(pw: string): {
  label: string;
  pct: number;
  barClass: string;
  textClass: string;
} {
  if (!pw) return { label: '', pct: 0, barClass: 'bg-slate-200', textClass: 'text-slate-500' };
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (pw.length >= 12) score += 1;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score += 1;
  if (/\d/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw)) score += 1;

  if (score <= 2) return { label: 'Weak', pct: 33, barClass: 'bg-red-500', textClass: 'text-red-700' };
  if (score <= 3) return { label: 'Fair', pct: 66, barClass: 'bg-amber-500', textClass: 'text-amber-700' };
  return { label: 'Strong', pct: 100, barClass: 'bg-emerald-600', textClass: 'text-emerald-700' };
}

export function AuthPortal({
  departments,
  categories,
  demoModeEnabled = false,
  adminNeedsBootstrap = false,
  requireBootstrapPasscode = false,
  onAuthenticated,
  showOnboardingForUser,
  onOnboardingDone,
}: AuthPortalProps) {
  const [mode, setMode] = useState<'login' | 'register' | 'verify' | 'forgot' | 'bootstrap'>(
    adminNeedsBootstrap ? 'bootstrap' : 'login'
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  useEffect(() => {
    if (adminNeedsBootstrap) {
      setMode('bootstrap');
    }
  }, [adminNeedsBootstrap]);

  // Login fields
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // Register fields
  const [fullName, setFullName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [studentId, setStudentId] = useState('');
  const [phone, setPhone] = useState('');
  const [departmentId, setDepartmentId] = useState<number>(departments[0]?.id ?? 1);
  const [academicYear, setAcademicYear] = useState('2nd Year');
  const [division, setDivision] = useState('A');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [showRegPassword, setShowRegPassword] = useState(false);

  // First-run Super Admin Bootstrap fields
  const [bootName, setBootName] = useState('');
  const [bootEmail, setBootEmail] = useState('');
  const [bootPassword, setBootPassword] = useState('');
  const [bootConfirmPassword, setBootConfirmPassword] = useState('');
  const [bootPasscode, setBootPasscode] = useState('');
  const [showBootPassword, setShowBootPassword] = useState(false);

  // Verify OTP
  const [otpCode, setOtpCode] = useState('');
  const [otpPreview, setOtpPreview] = useState('');
  const [pendingUser, setPendingUser] = useState<UserSummary | null>(null);

  // Forgot / Reset password
  const [forgotEmail, setForgotEmail] = useState('');
  const [resetRequested, setResetRequested] = useState(false);
  const [resetCode, setResetCode] = useState('');
  const [resetPreview, setResetPreview] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newConfirmPassword, setNewConfirmPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);

  // Onboarding wizard state
  const [onbStep, setOnbStep] = useState(1);
  const [onbZone, setOnbZone] = useState(showOnboardingForUser?.preferredLocation ?? CAMPUS_ZONES[0]);
  const [onbInterests, setOnbInterests] = useState<string[]>(['Algorithms', 'Electronics']);
  const [onbCategories, setOnbCategories] = useState<string[]>(['Scientific Calculators', 'Textbooks']);
  const [onbBio, setOnbBio] = useState('');

  const handleDemoLogin = async (email: string) => {
    if (!demoModeEnabled) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ user: UserSummary }>('/api/auth/demo-login', {
        method: 'POST',
        body: { email },
      });
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo login failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ user: UserSummary }>('/api/auth/login', {
        method: 'POST',
        body: { email: loginEmail, password: loginPassword },
      });
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    if (regPassword.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (regPassword !== regConfirmPassword) {
      setError('Passwords do not match. Please re-enter to confirm.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{
        user: UserSummary;
        verificationOtpPreview?: string;
        message: string;
      }>('/api/auth/register', {
        method: 'POST',
        body: {
          fullName,
          email: regEmail,
          studentId,
          phone,
          departmentId,
          academicYear,
          division,
          password: regPassword,
        },
      });
      setPendingUser(res.user);
      setOtpPreview(res.verificationOtpPreview ?? '');
      setInfo(res.message);
      setMode('verify');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleBootstrapAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    if (bootPassword.length < 8) {
      setError('Administrator password must be at least 8 characters long.');
      return;
    }
    if (bootPassword !== bootConfirmPassword) {
      setError('Administrator passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ user: UserSummary; message: string }>('/api/auth/bootstrap-admin', {
        method: 'POST',
        body: {
          fullName: bootName,
          email: bootEmail,
          password: bootPassword,
          passcode: bootPasscode || undefined,
          bootstrapPasscode: bootPasscode || undefined,
        },
      });
      setInfo(res.message);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Administrator setup failed.');
    } finally {
      setLoading(false);
    }
  };

  const selectMode = (next: 'login' | 'register' | 'verify' | 'forgot' | 'bootstrap') => {
    setMode(next);
    setError('');
    setInfo('');
    document.getElementById('auth-panel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ user: UserSummary; message: string }>('/api/auth/verify-email', {
        method: 'POST',
        body: { otp: otpCode },
      });
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid verification code.');
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ verificationOtpPreview?: string; message: string }>('/api/auth/request-otp', {
        method: 'POST',
      });
      setOtpPreview(res.verificationOtpPreview ?? '');
      setInfo(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resend OTP.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (resetRequested) {
      if (newPassword.length < 8) {
        setError('New password must be at least 8 characters long.');
        return;
      }
      if (newPassword !== newConfirmPassword) {
        setError('New password and confirmation do not match.');
        return;
      }
    }
    setLoading(true);
    try {
      if (!resetRequested) {
        const res = await apiFetch<{ resetCodePreview?: string; message: string }>('/api/auth/forgot-password', {
          method: 'POST',
          body: { email: forgotEmail },
        });
        setResetRequested(true);
        setResetPreview(res.resetCodePreview ?? '');
        setInfo(res.message);
      } else {
        const res = await apiFetch<{ message: string }>('/api/auth/reset-password', {
          method: 'POST',
          body: { email: forgotEmail, code: resetCode, newPassword },
        });
        setInfo(res.message);
        setResetRequested(false);
        setResetPreview('');
        setResetCode('');
        setNewPassword('');
        setNewConfirmPassword('');
        setMode('login');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password reset failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleOnboardingSave = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ user: UserSummary }>('/api/auth/onboarding', {
        method: 'POST',
        body: {
          preferredLocation: onbZone,
          academicInterests: onbInterests,
          neededCategories: onbCategories,
          bio: onbBio,
        },
      });
      onOnboardingDone?.(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save onboarding profile.');
    } finally {
      setLoading(false);
    }
  };

  const handleOnboardingSkip = async () => {
    if (!showOnboardingForUser) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ user: UserSummary }>('/api/auth/onboarding', {
        method: 'POST',
        body: {
          preferredLocation: onbZone || showOnboardingForUser.preferredLocation || CAMPUS_ZONES[0],
          academicInterests: onbInterests,
          neededCategories: onbCategories,
          bio: onbBio,
        },
      });
      onOnboardingDone?.(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not complete onboarding.');
    } finally {
      setLoading(false);
    }
  };

  if (showOnboardingForUser) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-2xl w-full bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-200 pb-4">
            <div>
              <h1 className="text-xl font-bold text-slate-900">Complete Your CampusLoop Profile</h1>
              <p className="text-sm text-slate-500 mt-1">
                Step {onbStep} of 3 · {showOnboardingForUser.fullName} · {showOnboardingForUser.departmentName}
              </p>
            </div>
            <button
              type="button"
              disabled={loading}
              onClick={handleOnboardingSkip}
              className="text-sm font-medium text-slate-600 hover:text-slate-900 underline disabled:opacity-50"
            >
              Skip for now
            </button>
          </div>
          {error && (
            <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 p-3 rounded-lg">
              {error}
            </p>
          )}

          {onbStep === 1 && (
            <div className="space-y-4">
              <h2 className="text-base font-semibold text-slate-900">1. Identity & Preferred Campus Zone</h2>
              <p className="text-sm text-slate-600">
                Verification status: <strong className="text-slate-900">{showOnboardingForUser.verificationStatus}</strong>.
                Select your primary campus pickup zone (exact hostel rooms or GPS coordinates are never shared).
              </p>
              <div>
                <label htmlFor="onb-zone" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Preferred Campus Location
                </label>
                <select
                  id="onb-zone"
                  value={onbZone}
                  onChange={(e) => setOnbZone(e.target.value as UserSummary['preferredLocation'])}
                  className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {CAMPUS_ZONES.map((z) => (
                    <option key={z} value={z}>
                      {z}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => setOnbStep(2)}
                  className="px-5 py-2.5 bg-indigo-700 text-white text-sm font-semibold rounded-lg hover:bg-indigo-800 inline-flex items-center gap-2"
                >
                  Continue <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {onbStep === 2 && (
            <div className="space-y-4">
              <h2 className="text-base font-semibold text-slate-900">2. Academic Interests & Needed Resources</h2>
              <p className="text-sm text-slate-600">
                Select resource categories you frequently borrow so recommendations match your coursework.
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {categories.slice(0, 9).map((c) => {
                  const selected = onbCategories.includes(c.name);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() =>
                        setOnbCategories((prev) =>
                          selected ? prev.filter((x) => x !== c.name) : [...prev, c.name]
                        )
                      }
                      className={`px-3 py-2 text-xs font-medium rounded-lg border text-left transition-colors ${
                        selected
                          ? 'bg-indigo-700 text-white border-indigo-700'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {c.name}
                    </button>
                  );
                })}
              </div>
              <div>
                <label htmlFor="onb-bio" className="block text-sm font-medium text-slate-700 mb-1">
                  Short Student Bio
                </label>
                <input
                  id="onb-bio"
                  type="text"
                  value={onbBio}
                  onChange={(e) => setOnbBio(e.target.value)}
                  placeholder="e.g. 3rd year ECE working on embedded robotics"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setOnbStep(1)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => setOnbStep(3)}
                  className="px-5 py-2.5 bg-indigo-700 text-white text-sm font-semibold rounded-lg hover:bg-indigo-800"
                >
                  Continue
                </button>
              </div>
            </div>
          )}

          {onbStep === 3 && (
            <div className="space-y-4">
              <h2 className="text-base font-semibold text-slate-900">3. Campus Sharing & QR Verification Rules</h2>
              <ul className="space-y-2.5 text-sm text-slate-600 list-disc pl-5">
                <li>Only verified college students may initiate borrowing, lending, exchanges, or donations.</li>
                <li>Every physical handover and return must be verified using single-use QR codes and condition checklists.</li>
                <li>Return resources on time to build your Trust Score (baseline 70/100) and unlock higher peer priority.</li>
              </ul>
              {error && <p className="text-xs text-red-700 bg-red-50 border border-red-200 p-3 rounded-lg">{error}</p>}
              <div className="flex justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setOnbStep(2)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg"
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleOnboardingSave}
                  className="px-5 py-2.5 bg-indigo-700 text-white text-sm font-semibold rounded-lg hover:bg-indigo-800 disabled:opacity-50"
                >
                  {loading ? 'Saving...' : 'Enter CampusLoop'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-campus-canvas flex flex-col">
      <header className="bg-white/95 backdrop-blur-xs border-b border-slate-200/90 px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4 sm:gap-6">
        <div className="flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-900 to-indigo-700 text-white text-xs font-extrabold inline-flex items-center justify-center shadow-xs">
            CL
          </span>
          <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            CampusLoop AI
          </span>
        </div>
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          <button type="button" onClick={() => selectMode('login')} className="hover:text-slate-900 whitespace-nowrap shrink-0">
            Sign In
          </button>
          <button type="button" onClick={() => selectMode('register')} className="hover:text-slate-900 whitespace-nowrap shrink-0">
            Student Registration
          </button>
          <button type="button" onClick={() => selectMode('forgot')} className="hover:text-slate-900 whitespace-nowrap shrink-0">
            Reset Password
          </button>
        </nav>
        {demoModeEnabled ? (
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => handleDemoLogin('arjun.mehta@campusloop.edu')}
              disabled={loading}
              className="px-4 py-2 text-xs font-semibold text-white bg-indigo-700 rounded-lg hover:bg-indigo-800 whitespace-nowrap shrink-0"
            >
              Open Demo Student
            </button>
          </div>
        ) : (
          <div className="shrink-0">
            <span className="text-xs font-medium text-slate-500">Verified Campus Portal</span>
          </div>
        )}
      </header>

      <main className="flex-1 max-w-[1280px] w-full mx-auto px-6 py-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left Editorial Hero */}
        <section className="lg:col-span-7 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <p className="text-xs font-semibold text-indigo-700 tracking-wide uppercase">
              Campus Resource Economy · Share · Borrow · Verify
            </p>
            <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 leading-tight tracking-tight">
              Every academic resource deserves another semester in circulation.
            </h1>
            <p className="text-base text-slate-600 max-w-2xl leading-relaxed">
              Discover calculators, microcontrollers, textbooks, and lab kits near your department. Verify handovers with
              single-use QR tokens, track trust scores transparently, and coordinate peer exchanges across campus.
            </p>
          </div>

          <div className="rounded-xl overflow-hidden border border-slate-200 bg-white aspect-video shadow-xs">
            <img
              src="/assets/images/hero_campus_hub_1796368007025.jpg"
              alt="Students collaborating with textbooks and electronics kits in a modern university library makerspace"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>

          {demoModeEnabled && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Demo Environment — Instant Role Switcher
                  </h2>
                  <p className="text-xs text-slate-500">
                    Seeded demonstration accounts for testing student, moderator, and administrator workflows.
                  </p>
                </div>
                <span className="text-xs font-mono text-indigo-700 font-semibold">Demo Mode</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {DEMO_ACCOUNTS.map((acc) => (
                  <button
                    key={acc.email}
                    type="button"
                    disabled={loading}
                    onClick={() => handleDemoLogin(acc.email)}
                    className="text-left p-3 rounded-lg border border-slate-200 hover:border-indigo-700 hover:bg-indigo-50/40 transition-colors"
                  >
                    <div className="text-sm font-semibold text-slate-900">{acc.label}</div>
                    <div className="text-xs text-slate-500 mt-0.5">{acc.roleNote}</div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Right Auth Panel */}
        <section
          id="auth-panel"
          className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col justify-between shadow-xs"
        >
          <div className="space-y-6">
            {adminNeedsBootstrap && (
              <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                <p className="font-bold">Initial Campus Setup Required</p>
                <p>No administrator account exists yet. Create the primary Super Admin account to initialize the platform.</p>
              </div>
            )}

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {adminNeedsBootstrap && (
                <button
                  type="button"
                  onClick={() => selectMode('bootstrap')}
                  className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors ${
                    mode === 'bootstrap' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Admin Setup
                </button>
              )}
              <button
                type="button"
                onClick={() => selectMode('login')}
                className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors ${
                  mode === 'login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => selectMode('register')}
                className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors ${
                  mode === 'register' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Create Account
              </button>
              <button
                type="button"
                onClick={() => selectMode('forgot')}
                className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors ${
                  mode === 'forgot' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Reset
              </button>
            </div>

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

            {mode === 'bootstrap' && adminNeedsBootstrap && (
              <form onSubmit={handleBootstrapAdminSubmit} className="space-y-4">
                <div>
                  <h2 className="text-xl font-bold text-slate-900">Initialize Super Admin</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    One-time setup for the campus platform administrator. Locks automatically after creation.
                  </p>
                </div>
                <div>
                  <label htmlFor="boot-name" className="block text-xs font-medium text-slate-700 mb-1">
                    Administrator Full Name
                  </label>
                  <input
                    id="boot-name"
                    required
                    value={bootName}
                    onChange={(e) => setBootName(e.target.value)}
                    placeholder="Dr. Kavita Rao"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="boot-email" className="block text-xs font-medium text-slate-700 mb-1">
                    Administrator Email
                  </label>
                  <input
                    id="boot-email"
                    type="email"
                    required
                    value={bootEmail}
                    onChange={(e) => setBootEmail(e.target.value)}
                    placeholder="admin@campusloop.edu"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="boot-pw" className="block text-xs font-medium text-slate-700 mb-1">
                    Password (min 8 chars)
                  </label>
                  <div className="relative">
                    <input
                      id="boot-pw"
                      type={showBootPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={bootPassword}
                      onChange={(e) => setBootPassword(e.target.value)}
                      className="w-full px-3 pr-9 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={() => setShowBootPassword((prev) => !prev)}
                      aria-label={showBootPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-2.5 p-0.5 text-slate-400 hover:text-slate-700"
                    >
                      {showBootPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {bootPassword && (() => {
                    const strength = evaluatePasswordStrength(bootPassword);
                    return (
                      <div className="mt-1.5 flex items-center gap-2 text-[11px]">
                        <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div className={`h-full ${strength.barClass} transition-all`} style={{ width: `${strength.pct}%` }} />
                        </div>
                        <span className={`font-semibold ${strength.textClass}`}>{strength.label}</span>
                      </div>
                    );
                  })()}
                </div>
                <div>
                  <label htmlFor="boot-pw-confirm" className="block text-xs font-medium text-slate-700 mb-1">
                    Confirm Password
                  </label>
                  <input
                    id="boot-pw-confirm"
                    type={showBootPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={bootConfirmPassword}
                    onChange={(e) => setBootConfirmPassword(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                {requireBootstrapPasscode && (
                  <div>
                    <label htmlFor="boot-code" className="block text-xs font-medium text-slate-700 mb-1">
                      Setup Passcode
                    </label>
                    <input
                      id="boot-code"
                      type="password"
                      required
                      value={bootPasscode}
                      onChange={(e) => setBootPasscode(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                )}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 btn-primary-gradient text-white text-sm font-semibold rounded-lg disabled:opacity-50"
                >
                  {loading ? 'Initializing...' : 'Create Super Admin & Sign In'}
                </button>
                <button
                  type="button"
                  onClick={() => selectMode('login')}
                  className="w-full text-center text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Already initialized? Back to Sign In
                </button>
              </form>
            )}

            {mode === 'login' && (
              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-xl font-bold text-slate-900">Sign in to CampusLoop</h2>
                    <p className="text-xs text-slate-500 mt-1">
                      Enter your verified college email and password.
                    </p>
                  </div>
                  {demoModeEnabled && (
                    <button
                      type="button"
                      onClick={() => {
                        setLoginEmail('arjun.mehta@campusloop.edu');
                        setLoginPassword('CampusLoop@2026');
                        setError('');
                      }}
                      className="px-2.5 py-1 text-[11px] font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-md hover:bg-indigo-100 whitespace-nowrap shrink-0"
                    >
                      Fill Demo Credentials
                    </button>
                  )}
                </div>
                <div>
                  <label htmlFor="login-email" className="block text-sm font-medium text-slate-700 mb-1">
                    College Email
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                    <input
                      id="login-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={loginEmail}
                      onChange={(e) => setLoginEmail(e.target.value)}
                      placeholder="name@campusloop.edu"
                      className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="login-password" className="block text-sm font-medium text-slate-700">
                      Password
                    </label>
                    <button
                      type="button"
                      onClick={() => selectMode('forgot')}
                      className="text-[11px] font-medium text-indigo-700 hover:underline"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                    <input
                      id="login-password"
                      type={showLoginPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="Enter password"
                      className="w-full pl-9 pr-10 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPassword((prev) => !prev)}
                      aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-2.5 p-0.5 text-slate-400 hover:text-slate-700"
                    >
                      {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {demoModeEnabled && (
                    <p className="text-[11px] text-slate-400 mt-1">
                      Seeded demo password: <code className="font-mono text-slate-600">CampusLoop@2026</code>
                    </p>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 bg-indigo-700 text-white text-sm font-semibold rounded-lg hover:bg-indigo-800 disabled:opacity-50"
                >
                  {loading ? 'Signing in...' : 'Sign In'}
                </button>
              </form>
            )}

            {mode === 'register' && (
              <form onSubmit={handleRegisterSubmit} className="space-y-3.5">
                <div>
                  <h2 className="text-xl font-bold text-slate-900">Student Registration</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Approved domains: campusloop.edu, nit.edu, college.edu
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="reg-name" className="block text-xs font-medium text-slate-700 mb-1">
                      Full Name
                    </label>
                    <input
                      id="reg-name"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Aarav Verma"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="reg-sid" className="block text-xs font-medium text-slate-700 mb-1">
                      Student ID
                    </label>
                    <input
                      id="reg-sid"
                      required
                      value={studentId}
                      onChange={(e) => setStudentId(e.target.value)}
                      placeholder="CL-2026-CSE-099"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="reg-email" className="block text-xs font-medium text-slate-700 mb-1">
                      College Email
                    </label>
                    <input
                      id="reg-email"
                      type="email"
                      required
                      value={regEmail}
                      onChange={(e) => setRegEmail(e.target.value)}
                      placeholder="aarav@campusloop.edu"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="reg-phone" className="block text-xs font-medium text-slate-700 mb-1">
                      Phone Number
                    </label>
                    <input
                      id="reg-phone"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+91-9800000000"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div className="col-span-2">
                    <label htmlFor="reg-dept" className="block text-xs font-medium text-slate-700 mb-1">
                      Department
                    </label>
                    <select
                      id="reg-dept"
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
                    <label htmlFor="reg-div" className="block text-xs font-medium text-slate-700 mb-1">
                      Division
                    </label>
                    <input
                      id="reg-div"
                      value={division}
                      onChange={(e) => setDivision(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="reg-year" className="block text-xs font-medium text-slate-700 mb-1">
                    Academic Year
                  </label>
                  <select
                    id="reg-year"
                    value={academicYear}
                    onChange={(e) => setAcademicYear(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option>1st Year</option>
                    <option>2nd Year</option>
                    <option>3rd Year</option>
                    <option>4th Year</option>
                    <option>Postgraduate</option>
                  </select>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="reg-pass" className="block text-xs font-medium text-slate-700 mb-1">
                      Password (min 8 chars)
                    </label>
                    <div className="relative">
                      <input
                        id="reg-pass"
                        type={showRegPassword ? 'text' : 'password'}
                        required
                        minLength={8}
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        className="w-full px-3 pr-9 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                      <button
                        type="button"
                        onClick={() => setShowRegPassword((prev) => !prev)}
                        aria-label={showRegPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-2.5 p-0.5 text-slate-400 hover:text-slate-700"
                      >
                        {showRegPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="reg-pass-confirm" className="block text-xs font-medium text-slate-700 mb-1">
                      Confirm Password
                    </label>
                    <input
                      id="reg-pass-confirm"
                      type={showRegPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={regConfirmPassword}
                      onChange={(e) => setRegConfirmPassword(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
                {regPassword && (() => {
                  const strength = evaluatePasswordStrength(regPassword);
                  return (
                    <div className="flex items-center gap-2 text-[11px]">
                      <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div className={`h-full ${strength.barClass} transition-all`} style={{ width: `${strength.pct}%` }} />
                      </div>
                      <span className={`font-semibold ${strength.textClass}`}>Strength: {strength.label}</span>
                    </div>
                  );
                })()}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 btn-primary-gradient text-white text-sm font-semibold rounded-lg disabled:opacity-50"
                >
                  {loading ? 'Creating account...' : 'Register & Send Verification Code'}
                </button>
              </form>
            )}

            {mode === 'verify' && (
              <form onSubmit={handleVerifyOtp} className="space-y-4">
                <div className="flex items-center gap-2 text-indigo-900">
                  <ShieldCheck className="w-5 h-5" />
                  <h2 className="text-lg font-bold">Verify College Email</h2>
                </div>
                <p className="text-xs text-slate-600">
                  Enter the 6-digit verification code sent to <strong>{pendingUser?.email}</strong>.
                  {otpPreview && (
                    <span className="block mt-2 font-mono text-slate-900 bg-slate-100 px-3 py-2 rounded-lg">
                      Dev OTP Preview: {otpPreview}
                    </span>
                  )}
                </p>
                <div>
                  <label htmlFor="otp-input" className="block text-sm font-medium text-slate-700 mb-1">
                    6-Digit Verification Code
                  </label>
                  <input
                    id="otp-input"
                    required
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    placeholder="Enter 6-digit code"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 bg-indigo-700 text-white text-sm font-semibold rounded-lg hover:bg-indigo-800 disabled:opacity-50"
                >
                  {loading ? 'Verifying...' : 'Verify & Continue'}
                </button>
                <div className="flex items-center justify-between text-xs pt-1">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleResendOtp}
                    className="inline-flex items-center gap-1 font-medium text-indigo-700 hover:underline"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Resend Code
                  </button>
                  <button
                    type="button"
                    onClick={() => selectMode('login')}
                    className="font-medium text-slate-600 hover:text-slate-900"
                  >
                    Back to Sign In
                  </button>
                </div>
              </form>
            )}

            {mode === 'forgot' && (
              <form onSubmit={handleForgotSubmit} className="space-y-4">
                <h2 className="text-xl font-bold text-slate-900">Reset Password</h2>
                <div>
                  <label htmlFor="forgot-email" className="block text-sm font-medium text-slate-700 mb-1">
                    Registered College Email
                  </label>
                  <input
                    id="forgot-email"
                    type="email"
                    required
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                {resetRequested && (
                  <>
                    {resetPreview && (
                      <p className="text-xs font-mono text-slate-900 bg-slate-100 px-3 py-2 rounded-lg">
                        Dev Reset Code Preview: {resetPreview}
                      </p>
                    )}
                    <div>
                      <label htmlFor="reset-code" className="block text-sm font-medium text-slate-700 mb-1">
                        Reset Code (8 characters)
                      </label>
                      <input
                        id="reset-code"
                        required
                        value={resetCode}
                        onChange={(e) => setResetCode(e.target.value)}
                        placeholder="Enter 8-character reset code"
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label htmlFor="reset-new-pw" className="block text-sm font-medium text-slate-700 mb-1">
                        New Password (min 8 chars)
                      </label>
                      <div className="relative">
                        <input
                          id="reset-new-pw"
                          type={showResetPassword ? 'text' : 'password'}
                          required
                          minLength={8}
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          className="w-full px-3 pr-9 py-2 text-sm border border-slate-300 rounded-lg"
                        />
                        <button
                          type="button"
                          onClick={() => setShowResetPassword((prev) => !prev)}
                          aria-label={showResetPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-2.5 top-2.5 p-0.5 text-slate-400 hover:text-slate-700"
                        >
                          {showResetPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      {newPassword && (() => {
                        const strength = evaluatePasswordStrength(newPassword);
                        return (
                          <div className="mt-1.5 flex items-center gap-2 text-[11px]">
                            <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                              <div className={`h-full ${strength.barClass} transition-all`} style={{ width: `${strength.pct}%` }} />
                            </div>
                            <span className={`font-semibold ${strength.textClass}`}>{strength.label}</span>
                          </div>
                        );
                      })()}
                    </div>
                    <div>
                      <label htmlFor="reset-new-pw-confirm" className="block text-sm font-medium text-slate-700 mb-1">
                        Confirm New Password
                      </label>
                      <input
                        id="reset-new-pw-confirm"
                        type={showResetPassword ? 'text' : 'password'}
                        required
                        minLength={8}
                        value={newConfirmPassword}
                        onChange={(e) => setNewConfirmPassword(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                  </>
                )}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 btn-primary-gradient text-white text-sm font-semibold rounded-lg disabled:opacity-50"
                >
                  {resetRequested ? 'Update Password' : 'Send Reset Code'}
                </button>
                <button
                  type="button"
                  onClick={() => selectMode('login')}
                  className="w-full text-center text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Back to Sign In
                </button>
              </form>
            )}
          </div>

          <div className="pt-6 mt-6 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <UserCheck className="w-4 h-4 text-emerald-700" />
              Role-Enforced Campus Access
            </span>
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-indigo-700" />
              QR Replay Protection
            </span>
          </div>
        </section>
      </main>
    </div>
  );
}
