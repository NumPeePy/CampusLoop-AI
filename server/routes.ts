import type { NextFunction, Request, Response, Router } from 'express';
import express from 'express';
import path from 'node:path';
import QRCode from 'qrcode';
import { checkDatabaseIntegrity, createDatabaseBackup, db, runInTransaction } from './db.ts';
import {
  computeUserTrustDetails,
  createNotification,
  evaluateAndLogUserFraud,
  getBookedQtyForDateRange,
  getPlatformSettings,
  getUserSummaryById,
  hydrateResources,
  hydrateTransactions,
  recalculateUserTrustScore,
  writeAuditLog,
} from './helpers.ts';
import { askCampusAssistant, parseNaturalLanguageSearch, recognizeResourceImage, suggestListingDetails } from './ai.ts';
import {
  generateOtpCode,
  generateSecureToken,
  generateShortCode,
  getConfiguredAdminBootstrapPasscode,
  hashOtpWithSalt,
  hashPassword,
  isDemoEnabled,
  isDevOtpPreviewEnabled,
  persistentRateLimiter,
  sanitizeText,
  sha256Hex,
  timingSafeEqualsString,
  verifyOtpWithSalt,
  verifyPassword,
} from './security.ts';
import {
  attachUploadsToResource,
  deleteUnlinkedUpload,
  isAcceptedResourceImageUrl,
  parseMultipartImagesRequest,
  resolveSafeUploadFile,
  saveValidatedImages,
} from './storage.ts';
import { sendPasswordResetEmail, sendVerificationOtpEmail } from './email.ts';
import { CATEGORY_IMAGES, resetDemoDataset, resolveSeededResourceImage } from './seed.ts';
import {
  CAMPUS_ZONES,
  computeProfileCompletion,
  computeTrustLevel,
  estimateSustainabilityImpact,
  extractPublicProfileCode,
  forecastDemand,
  scoreResourceMatch,
} from '../src/shared/domain.ts';
import type { CampusZone, ResourceCondition, SharingMethod, UserRole, UserSummary } from '../src/shared/types.ts';

interface AuthedRequest extends Request {
  user?: UserSummary;
  sessionTokenHash?: string;
}

const SESSION_COOKIE_NAME = 'campusloop_session';

function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  return persistentRateLimiter.check(key, maxRequests, Math.max(1, Math.ceil(windowMs / 1000)));
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      out[k] = decodeURIComponent(v);
    }
  }
  return out;
}

function extractRawToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE_NAME] ?? null;
}

function setSessionCookie(req: Request, res: Response, rawToken: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${7 * 24 * 3600}`,
  ];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) parts.push('SameSite=None', 'Secure', 'Partitioned');
  else parts.push('SameSite=Lax');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function attachAuth(req: AuthedRequest, _res: Response, next: NextFunction): void {
  const raw = extractRawToken(req);
  if (!raw) return next();
  const hash = sha256Hex(raw);
  const sess = db
    .prepare(
      `SELECT user_id FROM sessions WHERE token_hash = ? AND datetime(expires_at) > datetime('now')`
    )
    .get(hash) as { user_id: number } | undefined;
  if (sess) {
    const user = getUserSummaryById(sess.user_id);
    if (user && user.verificationStatus !== 'suspended') {
      req.user = user;
      req.sessionTokenHash = hash;
    }
  }
  next();
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  next();
}

function requireVerified(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (req.user.verificationStatus !== 'verified') {
    res.status(403).json({
      error: 'College identity verification is required before initiating borrowing or lending transactions.',
    });
    return;
  }
  next();
}

function requireRoles(...roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Insufficient permissions for this portal action' });
      return;
    }
    next();
  };
}

export function createApiRouter(): Router {
  const router = express.Router();
  router.use(attachAuth);

  // CSRF / Origin check for cookie-authenticated mutating requests
  router.use((req: AuthedRequest, res: Response, next: NextFunction) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !req.headers.authorization) {
      const origin = req.headers.origin;
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      if (origin && host) {
        try {
          const originHost = new URL(origin).host;
          if (originHost !== host && req.headers['x-requested-with'] !== 'CampusLoop') {
            res.status(403).json({ error: 'Origin mismatch' });
            return;
          }
        } catch {
          res.status(403).json({ error: 'Invalid origin header' });
          return;
        }
      }
    }
    next();
  });

  // ==========================================
  // 1. META, HEALTH, DEPARTMENTS, CATEGORIES
  // ==========================================
  router.get('/health', (_req, res) => {
    const integrity = checkDatabaseIntegrity();
    res.status(integrity.ok ? 200 : 500).json({
      status: integrity.ok ? 'ok' : 'degraded',
      time: new Date().toISOString(),
      dbIntegrity: integrity.ok,
    });
  });

  router.get('/bootstrap', (req: AuthedRequest, res) => {
    const categories = db
      .prepare(
        `SELECT c.*, (SELECT COUNT(*) FROM resources r WHERE r.category_id = c.id AND r.status = 'available') as resource_count
         FROM resource_categories c ORDER BY c.id ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const departments = db.prepare('SELECT * FROM departments ORDER BY id ASC').all();
    const announcements = db
      .prepare('SELECT * FROM announcements WHERE active = 1 ORDER BY is_pinned DESC, created_at DESC LIMIT 8')
      .all();
    const settings = getPlatformSettings();
    const adminCount = (
      db.prepare(`SELECT COUNT(*) as c FROM users WHERE role IN ('admin', 'super_admin')`).get() as { c: number }
    ).c;

    res.json({
      user: req.user ?? null,
      settings,
      departments,
      zones: CAMPUS_ZONES,
      announcements,
      demoModeEnabled: isDemoEnabled(),
      adminNeedsBootstrap: adminCount === 0,
      requireBootstrapPasscode: Boolean(getConfiguredAdminBootstrapPasscode()),
      categories: categories.map((c) => ({
        id: Number(c.id),
        name: String(c.name),
        slug: String(c.slug),
        description: String(c.description),
        referencePriceInr: Number(c.reference_price_inr),
        isRestricted: Boolean(c.is_restricted),
        resourceCount: Number(c.resource_count ?? 0),
      })),
    });
  });

  // ==========================================
  // 2. AUTHENTICATION, VERIFICATION & ONBOARDING
  // ==========================================
  router.get('/auth/me', (req: AuthedRequest, res) => {
    res.json({ user: req.user ?? null });
  });

  router.post('/auth/bootstrap-admin', (req: AuthedRequest, res) => {
    const ip = req.ip || 'local';
    if (!checkRateLimit(`bootstrap:${ip}`, 6, 900_000)) {
      res.status(429).json({ error: 'Too many bootstrap attempts. Please try again later.' });
      return;
    }

    const configuredPasscode = getConfiguredAdminBootstrapPasscode();
    if (configuredPasscode) {
      const provided = String(req.body?.passcode ?? req.body?.bootstrapPasscode ?? '').trim();
      if (!provided || !timingSafeEqualsString(provided, configuredPasscode)) {
        res.status(403).json({ error: 'Invalid administrator bootstrap passcode.' });
        return;
      }
    }

    const fullName = sanitizeText(req.body?.fullName, 120);
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const password = String(req.body?.password ?? '');
    if (fullName.length < 2 || !email.includes('@') || password.length < 8) {
      res.status(400).json({ error: 'Provide a valid full name, email, and password (min 8 characters).' });
      return;
    }

    let createdAdminId: number;
    try {
      createdAdminId = runInTransaction(() => {
        const existingAdmins = (
          db.prepare(`SELECT COUNT(*) as c FROM users WHERE role IN ('admin', 'super_admin')`).get() as { c: number }
        ).c;
        if (existingAdmins > 0) {
          throw new Error('ALREADY_BOOTSTRAPPED');
        }
        const existingEmail = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
        if (existingEmail) {
          throw new Error('EMAIL_IN_USE');
        }
        const dept = db.prepare('SELECT id, college_id, default_zone FROM departments ORDER BY id ASC LIMIT 1').get() as
          | { id: number; college_id: number; default_zone: string }
          | undefined;
        if (!dept) {
          throw new Error('NO_DEPT');
        }

        const uRes = db
          .prepare(
            `INSERT INTO users (college_id, department_id, full_name, email, password_hash, role, verification_status, email_verified, onboarding_completed, is_demo)
             VALUES (?, ?, ?, ?, ?, 'super_admin', 'verified', 1, 1, 0)`
          )
          .run(dept.college_id, dept.id, fullName, email, hashPassword(password));
        const uid = Number(uRes.lastInsertRowid);
        db.prepare(
          `INSERT INTO user_profiles (user_id, student_id, phone, academic_year, division, preferred_location, trust_score, public_qr_code)
           VALUES (?, ?, '', 'Administration', 'A', ?, 70, ?)`
        ).run(uid, `ADM-${generateShortCode(6)}`, dept.default_zone, `CLID-${generateShortCode(10)}`);
        writeAuditLog(uid, 'ADMIN_BOOTSTRAPPED', 'user', uid, { email });
        return uid;
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'ALREADY_BOOTSTRAPPED') {
        res.status(409).json({ error: 'An administrator account already exists. Sign in with your administrator credentials.' });
        return;
      }
      if (code === 'EMAIL_IN_USE') {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }
      res.status(500).json({ error: 'Unable to initialize administrator account.' });
      return;
    }

    const rawSession = generateSecureToken(32);
    db.prepare(
      `INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (?, ?, datetime('now', '+7 days'))`
    ).run(createdAdminId, sha256Hex(rawSession));
    setSessionCookie(req, res, rawSession);

    res.status(201).json({
      user: getUserSummaryById(createdAdminId),
      message: 'Initial Super Administrator account created.',
    });
  });

  router.post('/auth/register', async (req: AuthedRequest, res) => {
    const ip = req.ip || 'local';
    if (!checkRateLimit(`reg:${ip}`, 10, 300_000)) {
      res.status(429).json({ error: 'Too many registration attempts. Please wait a few minutes.' });
      return;
    }

    const fullName = sanitizeText(req.body?.fullName, 120);
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const studentId = sanitizeText(req.body?.studentId, 50).toUpperCase();
    const phone = sanitizeText(req.body?.phone, 30);
    const departmentId = Number(req.body?.departmentId || 1);
    const academicYear = sanitizeText(req.body?.academicYear, 40) || '1st Year';
    const division = sanitizeText(req.body?.division, 10) || 'A';
    const password = String(req.body?.password ?? '');

    if (fullName.length < 2 || !email.includes('@') || studentId.length < 4 || password.length < 8) {
      res.status(400).json({
        error: 'Provide valid full name, college email, student ID (min 4 chars), and password (min 8 chars).',
      });
      return;
    }

    const settings = getPlatformSettings();
    const domain = email.split('@')[1] ?? '';
    const domainApproved = settings.approvedEmailDomains.some((d) => domain === d.toLowerCase());

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this college email already exists.' });
      return;
    }

    const existingSid = db.prepare('SELECT user_id FROM user_profiles WHERE student_id = ?').get(studentId);
    if (existingSid) {
      res.status(409).json({ error: 'This Student ID is already registered.' });
      return;
    }

    const dept = db.prepare('SELECT id, college_id, default_zone FROM departments WHERE id = ?').get(departmentId) as
      | { id: number; college_id: number; default_zone: string }
      | undefined;
    if (!dept) {
      res.status(400).json({ error: 'Invalid department selected.' });
      return;
    }

    const passHash = hashPassword(password);
    const otpCode = generateOtpCode();
    const otpHash = hashOtpWithSalt(otpCode);

    const newUserId = runInTransaction(() => {
      const uRes = db
        .prepare(
          `INSERT INTO users (college_id, department_id, full_name, email, password_hash, role, verification_status, email_verified, onboarding_completed, is_demo)
           VALUES (?, ?, ?, ?, ?, 'student', ?, 0, 0, 0)`
        )
        .run(
          dept.college_id,
          dept.id,
          fullName,
          email,
          passHash,
          domainApproved && !settings.requireAdminVerification ? 'pending' : 'unverified'
        );
      const uid = Number(uRes.lastInsertRowid);
      db.prepare(
        `INSERT INTO user_profiles (user_id, student_id, phone, academic_year, division, preferred_location, trust_score, public_qr_code)
         VALUES (?, ?, ?, ?, ?, ?, 70, ?)`
      ).run(uid, studentId, phone, academicYear, division, dept.default_zone, `CLID-${generateShortCode(10)}`);

      db.prepare(
        `INSERT INTO verification_tokens (user_id, purpose, token_hash, expires_at)
         VALUES (?, 'email_otp', ?, datetime('now', '+15 minutes'))`
      ).run(uid, otpHash);

      writeAuditLog(uid, 'USER_REGISTERED', 'user', uid, { domainApproved });
      return uid;
    });

    await sendVerificationOtpEmail(email, fullName, otpCode);

    const rawSession = generateSecureToken(32);
    db.prepare(
      `INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (?, ?, datetime('now', '+7 days'))`
    ).run(newUserId, sha256Hex(rawSession));
    setSessionCookie(req, res, rawSession);

    const user = getUserSummaryById(newUserId);
    res.status(201).json({
      user,
      domainApproved,
      ...(isDevOtpPreviewEnabled() ? { verificationOtpPreview: otpCode } : {}),
      message: domainApproved
        ? 'Account created. Enter the 6-digit verification code sent to your college email.'
        : 'Account created. Domain is outside auto-approved college domains; administrator verification is required.',
    });
  });

  router.post('/auth/login', (req: AuthedRequest, res) => {
    const ip = req.ip || 'local';
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const password = String(req.body?.password ?? '');
    if (
      !checkRateLimit(`login:${ip}`, 15, 300_000) ||
      (email && !checkRateLimit(`login-acct:${email}`, 10, 300_000))
    ) {
      res.status(429).json({ error: 'Too many sign-in attempts. Please wait a few minutes and try again.' });
      return;
    }
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const row = db
      .prepare('SELECT id, password_hash, verification_status FROM users WHERE email = ?')
      .get(email) as { id: number; password_hash: string; verification_status: string } | undefined;

    if (!row || !verifyPassword(password, row.password_hash)) {
      res.status(401).json({ error: 'Invalid college email or password.' });
      return;
    }
    if (row.verification_status === 'suspended') {
      res.status(403).json({ error: 'This account is currently suspended by administration.' });
      return;
    }

    const rawSession = generateSecureToken(32);
    db.prepare(
      `INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (?, ?, datetime('now', '+7 days'))`
    ).run(row.id, sha256Hex(rawSession));
    setSessionCookie(req, res, rawSession);
    writeAuditLog(row.id, 'USER_LOGIN', 'user', row.id);

    res.json({ user: getUserSummaryById(row.id) });
  });

  // Controlled Demo Role Switcher (explicitly disabled in production unless ALLOW_DEMO_MODE=true)
  router.post('/auth/demo-login', (req: AuthedRequest, res) => {
    if (!isDemoEnabled()) {
      res.status(403).json({ error: 'Demo mode is disabled in this environment.' });
      return;
    }
    const ip = req.ip || 'local';
    if (!checkRateLimit(`demo:${ip}`, 30, 60_000)) {
      res.status(429).json({ error: 'Too many demo switches. Wait a moment.' });
      return;
    }
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const row = db
      .prepare('SELECT id, verification_status FROM users WHERE email = ? AND is_demo = 1')
      .get(email) as { id: number; verification_status: string } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Demo account not found.' });
      return;
    }
    if (row.verification_status === 'suspended') {
      res.status(403).json({ error: 'Account is suspended.' });
      return;
    }
    const rawSession = generateSecureToken(32);
    db.prepare(
      `INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (?, ?, datetime('now', '+7 days'))`
    ).run(row.id, sha256Hex(rawSession));
    setSessionCookie(req, res, rawSession);
    res.json({ user: getUserSummaryById(row.id) });
  });

  router.post('/auth/logout', (req: AuthedRequest, res) => {
    if (req.sessionTokenHash) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionTokenHash);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  router.post('/auth/request-otp', requireAuth, async (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    if (!checkRateLimit(`otp-req:${uid}`, 5, 300_000)) {
      res.status(429).json({ error: 'Verification code rate limit reached. Wait a few minutes before requesting another.' });
      return;
    }
    const otpCode = generateOtpCode();
    const otpHash = hashOtpWithSalt(otpCode);
    runInTransaction(() => {
      db.prepare(
        `UPDATE verification_tokens SET used_at = datetime('now') WHERE user_id = ? AND purpose = 'email_otp' AND used_at IS NULL`
      ).run(uid);
      db.prepare(
        `INSERT INTO verification_tokens (user_id, purpose, token_hash, expires_at)
         VALUES (?, 'email_otp', ?, datetime('now', '+15 minutes'))`
      ).run(uid, otpHash);
    });

    await sendVerificationOtpEmail(req.user!.email, req.user!.fullName, otpCode);

    res.json({
      ok: true,
      ...(isDevOtpPreviewEnabled() ? { verificationOtpPreview: otpCode } : {}),
      message: isDevOtpPreviewEnabled()
        ? 'Verification OTP issued (developer preview enabled).'
        : 'Verification code sent to your registered college email.',
    });
  });

  router.post('/auth/verify-email', requireAuth, (req: AuthedRequest, res) => {
    const otp = sanitizeText(req.body?.otp, 16);
    const uid = req.user!.id;
    if (!checkRateLimit(`otp-verify:${uid}`, 12, 300_000)) {
      res.status(429).json({ error: 'Too many verification attempts. Wait a few minutes.' });
      return;
    }
    if (!otp) {
      res.status(400).json({ error: 'Enter the 6-digit verification code.' });
      return;
    }

    const tok = db
      .prepare(
        `SELECT id, token_hash, failed_attempts, locked_until FROM verification_tokens
         WHERE user_id = ? AND purpose = 'email_otp'
           AND used_at IS NULL AND datetime(expires_at) > datetime('now')
         ORDER BY id DESC LIMIT 1`
      )
      .get(uid) as
      | { id: number; token_hash: string; failed_attempts: number; locked_until: string | null }
      | undefined;

    if (!tok) {
      res.status(400).json({ error: 'Invalid or expired verification OTP.' });
      return;
    }

    if (tok.locked_until && Date.parse(`${tok.locked_until.replace(' ', 'T')}Z`) > Date.now()) {
      res.status(429).json({ error: 'Verification code locked after too many failed attempts. Request a new code.' });
      return;
    }

    if (!verifyOtpWithSalt(otp, tok.token_hash)) {
      const nextAttempts = (tok.failed_attempts ?? 0) + 1;
      if (nextAttempts >= 5) {
        db.prepare(
          `UPDATE verification_tokens
           SET failed_attempts = ?, locked_until = datetime('now', '+15 minutes')
           WHERE id = ?`
        ).run(nextAttempts, tok.id);
        res.status(429).json({ error: 'Too many invalid attempts. Request a new verification code.' });
        return;
      }
      db.prepare(`UPDATE verification_tokens SET failed_attempts = ? WHERE id = ?`).run(nextAttempts, tok.id);
      res.status(400).json({ error: `Invalid verification code (${5 - nextAttempts} attempts left).` });
      return;
    }

    const settings = getPlatformSettings();
    const emailDomain = req.user!.email.split('@')[1] ?? '';
    const autoVerify =
      settings.approvedEmailDomains.includes(emailDomain) && !settings.requireAdminVerification;

    runInTransaction(() => {
      db.prepare(`UPDATE verification_tokens SET used_at = datetime('now') WHERE id = ?`).run(tok.id);
      db.prepare(
        `UPDATE users
         SET email_verified = 1,
             verification_status = CASE WHEN ? = 1 THEN 'verified' ELSE 'pending' END,
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(autoVerify ? 1 : 0, uid);
      writeAuditLog(uid, 'EMAIL_VERIFIED', 'user', uid, { autoVerified: autoVerify });
    });

    res.json({
      user: getUserSummaryById(uid),
      autoVerified: autoVerify,
      message: autoVerify
        ? 'College email verified! Your student identity is now active.'
        : 'Email verified. Pending administrator identity review.',
    });
  });

  router.post('/auth/forgot-password', async (req, res) => {
    const ip = req.ip || 'local';
    if (!checkRateLimit(`pw-forgot:${ip}`, 8, 300_000)) {
      res.status(429).json({ error: 'Too many reset requests. Please wait a few minutes.' });
      return;
    }
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const user = db.prepare('SELECT id, full_name FROM users WHERE email = ?').get(email) as
      | { id: number; full_name: string }
      | undefined;
    if (!user) {
      res.json({ ok: true, message: 'If that college email is registered, a password reset code has been sent.' });
      return;
    }
    const resetCode = generateShortCode(8);
    const resetHash = hashOtpWithSalt(resetCode);
    runInTransaction(() => {
      db.prepare(
        `UPDATE verification_tokens SET used_at = datetime('now') WHERE user_id = ? AND purpose = 'password_reset' AND used_at IS NULL`
      ).run(user.id);
      db.prepare(
        `INSERT INTO verification_tokens (user_id, purpose, token_hash, expires_at)
         VALUES (?, 'password_reset', ?, datetime('now', '+15 minutes'))`
      ).run(user.id, resetHash);
    });

    await sendPasswordResetEmail(email, user.full_name, resetCode);

    res.json({
      ok: true,
      ...(isDevOtpPreviewEnabled() ? { resetCodePreview: resetCode } : {}),
      message: 'If that college email is registered, a password reset code has been sent.',
    });
  });

  router.post('/auth/reset-password', (req, res) => {
    const ip = req.ip || 'local';
    if (!checkRateLimit(`pw-reset:${ip}`, 10, 300_000)) {
      res.status(429).json({ error: 'Too many password reset attempts. Please wait a few minutes.' });
      return;
    }
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const code = sanitizeText(req.body?.code, 32).toUpperCase();
    const newPassword = String(req.body?.newPassword ?? '');
    if (newPassword.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }
    const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: number } | undefined;
    if (!user) {
      res.status(400).json({ error: 'Invalid email or reset code.' });
      return;
    }
    const tok = db
      .prepare(
        `SELECT id, token_hash, failed_attempts FROM verification_tokens
         WHERE user_id = ? AND purpose = 'password_reset'
           AND used_at IS NULL AND datetime(expires_at) > datetime('now')
         ORDER BY id DESC LIMIT 1`
      )
      .get(user.id) as { id: number; token_hash: string; failed_attempts: number } | undefined;
    if (!tok) {
      res.status(400).json({ error: 'Invalid or expired reset code.' });
      return;
    }

    if (!verifyOtpWithSalt(code, tok.token_hash)) {
      const nextAttempts = (tok.failed_attempts ?? 0) + 1;
      if (nextAttempts >= 5) {
        db.prepare(
          `UPDATE verification_tokens
           SET failed_attempts = ?, locked_until = datetime('now', '+15 minutes'), used_at = datetime('now')
           WHERE id = ?`
        ).run(nextAttempts, tok.id);
        res.status(429).json({ error: 'Reset code invalidated after too many invalid attempts. Request a new one.' });
        return;
      }
      db.prepare(`UPDATE verification_tokens SET failed_attempts = ? WHERE id = ?`).run(nextAttempts, tok.id);
      res.status(400).json({ error: 'Invalid or expired reset code.' });
      return;
    }

    runInTransaction(() => {
      db.prepare(`UPDATE verification_tokens SET used_at = datetime('now') WHERE id = ?`).run(tok.id);
      db.prepare(`UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`).run(
        hashPassword(newPassword),
        user.id
      );
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
      writeAuditLog(user.id, 'PASSWORD_RESET', 'user', user.id);
    });

    res.json({ ok: true, message: 'Password updated. Please sign in with your new password.' });
  });

  router.post('/auth/change-password', requireAuth, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    if (!checkRateLimit(`pw-change:${uid}`, 8, 300_000)) {
      res.status(429).json({ error: 'Too many password update attempts. Please wait a few minutes.' });
      return;
    }
    const currentPassword = String(req.body?.currentPassword ?? '');
    const newPassword = String(req.body?.newPassword ?? '');
    if (!currentPassword || newPassword.length < 8) {
      res.status(400).json({ error: 'Enter your current password and a new password (min 8 characters).' });
      return;
    }
    if (currentPassword === newPassword) {
      res.status(400).json({ error: 'New password must be different from your current password.' });
      return;
    }

    const row = db.prepare('SELECT id, password_hash FROM users WHERE id = ?').get(uid) as
      | { id: number; password_hash: string }
      | undefined;
    if (!row || !verifyPassword(currentPassword, row.password_hash)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }

    runInTransaction(() => {
      db.prepare(`UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`).run(
        hashPassword(newPassword),
        uid
      );
      if (req.sessionTokenHash) {
        db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(uid, req.sessionTokenHash);
      }
      writeAuditLog(uid, 'PASSWORD_CHANGED', 'user', uid);
    });

    res.json({ ok: true, message: 'Password updated successfully.' });
  });

  router.post('/auth/onboarding', requireAuth, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const departmentId = Number(req.body?.departmentId || req.user!.departmentId);
    const academicYear = sanitizeText(req.body?.academicYear, 40) || req.user!.academicYear;
    const division = sanitizeText(req.body?.division, 10) || req.user!.division;
    const preferredLocation = CAMPUS_ZONES.includes(req.body?.preferredLocation)
      ? (req.body.preferredLocation as CampusZone)
      : req.user!.preferredLocation;
    const academicInterests = Array.isArray(req.body?.academicInterests)
      ? req.body.academicInterests.slice(0, 10).map(String)
      : req.user!.academicInterests;
    const neededCategories = Array.isArray(req.body?.neededCategories)
      ? req.body.neededCategories.slice(0, 10).map(String)
      : req.user!.neededCategories;
    const bio = sanitizeText(req.body?.bio, 400);
    const locationSharingEnabled = req.body?.locationSharingEnabled !== false ? 1 : 0;

    runInTransaction(() => {
      db.prepare(`UPDATE users SET department_id = ?, onboarding_completed = 1, updated_at = datetime('now') WHERE id = ?`).run(
        departmentId,
        uid
      );
      db.prepare(
        `UPDATE user_profiles
         SET academic_year = ?, division = ?, preferred_location = ?, location_sharing_enabled = ?,
             academic_interests_json = ?, needed_categories_json = ?, bio = ?, updated_at = datetime('now')
         WHERE user_id = ?`
      ).run(
        academicYear,
        division,
        preferredLocation,
        locationSharingEnabled,
        JSON.stringify(academicInterests),
        JSON.stringify(neededCategories),
        bio,
        uid
      );
    });

    res.json({ user: getUserSummaryById(uid) });
  });

  // Profile & Trust Score Breakdown + QR Identity Card
  router.get('/profile/me', requireAuth, async (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const user = getUserSummaryById(uid)!;
    const trustBreakdown = computeUserTrustDetails(uid);

    const trustHistory = db
      .prepare('SELECT * FROM trust_score_history WHERE user_id = ? ORDER BY created_at DESC LIMIT 20')
      .all(uid);

    const reviewsReceived = db
      .prepare(
        `SELECT rv.*, u.full_name as reviewer_name, t.tx_code
         FROM reviews rv
         JOIN users u ON u.id = rv.reviewer_id
         JOIN transactions t ON t.id = rv.transaction_id
         WHERE rv.reviewee_id = ? AND rv.moderation_status = 'published'
         ORDER BY rv.created_at DESC`
      )
      .all(uid);

    const publicCardPayload = JSON.stringify({
      type: 'CAMPUSLOOP_ID',
      code: user.publicQrCode,
      userId: user.id,
      name: user.fullName,
      department: user.departmentName,
      level: user.level,
      verified: user.verificationStatus === 'verified',
    });
    const identityQrDataUrl = await QRCode.toDataURL(publicCardPayload, { width: 240, margin: 1 });

    const listedCount = (
      db.prepare(`SELECT COUNT(*) as c FROM resources WHERE owner_id = ? AND status != 'archived'`).get(uid) as { c: number }
    ).c;
    const borrowedCount = (
      db.prepare(`SELECT COUNT(*) as c FROM transactions WHERE borrower_id = ?`).get(uid) as { c: number }
    ).c;
    const lentCount = (
      db.prepare(`SELECT COUNT(*) as c FROM transactions WHERE owner_id = ?`).get(uid) as { c: number }
    ).c;
    const connectionsCount = (
      db.prepare(`SELECT COUNT(*) as c FROM user_connections WHERE user_id = ?`).get(uid) as { c: number }
    ).c;

    res.json({
      user,
      trustBreakdown,
      trustHistory,
      reviewsReceived,
      identityQrDataUrl,
      activityStats: { listedCount, borrowedCount, lentCount },
      connectionsCount,
      profileCompletion: computeProfileCompletion(user),
    });
  });

  router.patch('/profile/me', requireAuth, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const current = req.user!;
    const fullName = sanitizeText(req.body?.fullName, 100) || current.fullName;
    const departmentId = Number(req.body?.departmentId || current.departmentId);
    const academicYear = sanitizeText(req.body?.academicYear, 40) || current.academicYear;
    const division = sanitizeText(req.body?.division, 10) || current.division;
    const preferredLocation = CAMPUS_ZONES.includes(req.body?.preferredLocation)
      ? (req.body.preferredLocation as CampusZone)
      : current.preferredLocation;
    const bio = req.body?.bio !== undefined ? sanitizeText(req.body.bio, 400) : current.bio;
    const locationSharingEnabled =
      req.body?.locationSharingEnabled !== undefined ? (req.body.locationSharingEnabled ? 1 : 0) : current.locationSharingEnabled ? 1 : 0;
    const academicInterests = Array.isArray(req.body?.academicInterests)
      ? req.body.academicInterests.slice(0, 10).map((x: unknown) => sanitizeText(x, 40)).filter(Boolean)
      : current.academicInterests;
    const neededCategories = Array.isArray(req.body?.neededCategories)
      ? req.body.neededCategories.slice(0, 10).map((x: unknown) => sanitizeText(x, 60)).filter(Boolean)
      : current.neededCategories;

    runInTransaction(() => {
      db.prepare(`UPDATE users SET full_name = ?, department_id = ?, updated_at = datetime('now') WHERE id = ?`).run(
        fullName,
        departmentId,
        uid
      );
      db.prepare(
        `UPDATE user_profiles
         SET academic_year = ?, division = ?, preferred_location = ?, location_sharing_enabled = ?,
             academic_interests_json = ?, needed_categories_json = ?, bio = ?, updated_at = datetime('now')
         WHERE user_id = ?`
      ).run(
        academicYear,
        division,
        preferredLocation,
        locationSharingEnabled,
        JSON.stringify(academicInterests),
        JSON.stringify(neededCategories),
        bio,
        uid
      );
      writeAuditLog(uid, 'PROFILE_UPDATED', 'user', uid);
    });

    res.json({ user: getUserSummaryById(uid) });
  });

  // ==========================================
  // 2B. SHARE PROFILE QR & PEER CONNECTIONS
  // ==========================================
  router.get('/profile/share', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    const sharePayload = JSON.stringify({
      type: 'CAMPUSLOOP_ID',
      code: user.publicQrCode,
      userId: user.id,
      name: user.fullName,
      department: user.departmentName,
      level: user.level,
      verified: user.verificationStatus === 'verified',
    });
    const qrDataUrl = await QRCode.toDataURL(sharePayload, { width: 260, margin: 1 });
    res.json({
      publicQrCode: user.publicQrCode,
      qrDataUrl,
      sharePayload,
      user: {
        id: user.id,
        fullName: user.fullName,
        departmentName: user.departmentName,
        academicYear: user.academicYear,
        trustScore: user.trustScore,
        level: user.level,
        verificationStatus: user.verificationStatus,
      },
    });
  });

  router.get('/connections', requireAuth, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const rows = db
      .prepare(
        `SELECT uc.created_at as connected_at,
                u.id, u.full_name, u.verification_status,
                d.name as department_name,
                p.academic_year, p.preferred_location, p.location_sharing_enabled,
                p.trust_score, p.public_qr_code,
                (SELECT COUNT(*) FROM resources r WHERE r.owner_id = u.id AND r.status = 'available') as active_listings_count
         FROM user_connections uc
         JOIN users u ON u.id = uc.connected_user_id
         JOIN departments d ON d.id = u.department_id
         JOIN user_profiles p ON p.user_id = u.id
         WHERE uc.user_id = ?
         ORDER BY uc.created_at DESC`
      )
      .all(uid) as Array<Record<string, unknown>>;

    const connections = rows.map((r) => {
      const score = Number(r.trust_score);
      return {
        id: Number(r.id),
        fullName: String(r.full_name),
        departmentName: String(r.department_name),
        academicYear: String(r.academic_year),
        preferredLocation: Boolean(r.location_sharing_enabled)
          ? (r.preferred_location as CampusZone)
          : ('Hidden' as const),
        verificationStatus: r.verification_status as UserSummary['verificationStatus'],
        trustScore: score,
        level: computeTrustLevel(score),
        publicQrCode: String(r.public_qr_code),
        activeListingsCount: Number(r.active_listings_count ?? 0),
        connectedAt: String(r.connected_at),
      };
    });

    res.json({ connections });
  });

  router.post('/connections/connect', requireAuth, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const rawCode = sanitizeText(req.body?.codeOrPayload ?? req.body?.publicQrCode, 500);
    const code = extractPublicProfileCode(rawCode);
    if (!code || !code.startsWith('CLID-')) {
      res.status(400).json({ error: 'Enter a valid student Public ID (e.g. CLID-...) or scan a Share Profile QR code.' });
      return;
    }

    const target = db
      .prepare(
        `SELECT u.id, u.full_name, u.verification_status, d.name as department_name,
                p.academic_year, p.preferred_location, p.location_sharing_enabled, p.trust_score, p.public_qr_code,
                (SELECT COUNT(*) FROM resources r WHERE r.owner_id = u.id AND r.status = 'available') as active_listings_count
         FROM user_profiles p
         JOIN users u ON u.id = p.user_id
         JOIN departments d ON d.id = u.department_id
         WHERE UPPER(p.public_qr_code) = ?`
      )
      .get(code) as Record<string, unknown> | undefined;

    if (!target) {
      res.status(404).json({ error: `No CampusLoop student found with Public ID ${code}.` });
      return;
    }

    const targetId = Number(target.id);
    if (targetId === uid) {
      res.status(400).json({ error: 'You cannot add your own profile to connections.' });
      return;
    }
    if (target.verification_status === 'suspended') {
      res.status(403).json({ error: 'This account is currently suspended and cannot be added.' });
      return;
    }

    const existing = db
      .prepare('SELECT id FROM user_connections WHERE user_id = ? AND connected_user_id = ?')
      .get(uid, targetId) as { id: number } | undefined;

    if (!existing) {
      runInTransaction(() => {
        db.prepare(`INSERT INTO user_connections (user_id, connected_user_id, source) VALUES (?, ?, 'qr_scan')`).run(
          uid,
          targetId
        );
        createNotification({
          userId: targetId,
          type: 'connection_added',
          title: 'New campus connection',
          body: `${req.user!.fullName} (${req.user!.departmentName}) added you to their connections using your Public Profile QR.`,
          linkView: 'profile',
          linkId: uid,
        });
        writeAuditLog(uid, 'CONNECTION_ADDED', 'user', targetId, { publicQrCode: code });
      });
    }

    const score = Number(target.trust_score);
    res.status(existing ? 200 : 201).json({
      ok: true,
      alreadyConnected: Boolean(existing),
      connection: {
        id: targetId,
        fullName: String(target.full_name),
        departmentName: String(target.department_name),
        academicYear: String(target.academic_year),
        preferredLocation: Boolean(target.location_sharing_enabled)
          ? (target.preferred_location as CampusZone)
          : ('Hidden' as const),
        verificationStatus: target.verification_status as UserSummary['verificationStatus'],
        trustScore: score,
        level: computeTrustLevel(score),
        publicQrCode: String(target.public_qr_code),
        activeListingsCount: Number(target.active_listings_count ?? 0),
        connectedAt: new Date().toISOString(),
      },
    });
  });

  router.delete('/connections/:connectedUserId', requireAuth, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const targetId = Number(req.params.connectedUserId);
    if (!Number.isFinite(targetId)) {
      res.status(400).json({ error: 'Invalid connection id.' });
      return;
    }
    db.prepare('DELETE FROM user_connections WHERE user_id = ? AND connected_user_id = ?').run(uid, targetId);
    res.json({ ok: true });
  });

  // ==========================================
  // 3. STUDENT DASHBOARD SUMMARY
  // ==========================================
  router.get('/dashboard/student', requireAuth, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const user = req.user!;

    const myBorrowings = hydrateTransactions(`t.borrower_id = ? AND t.status IN ('reserved','handover_pending','active','return_requested')`, [uid]);
    const myLendings = hydrateTransactions(`t.owner_id = ? AND t.status IN ('reserved','handover_pending','active','return_requested')`, [uid]);
    const incomingRequests = db
      .prepare(
        `SELECT br.*, r.title as resource_title, r.location as resource_location,
                u.full_name as requester_name, p.trust_score as requester_trust_score
         FROM borrow_requests br
         JOIN resources r ON r.id = br.resource_id
         JOIN users u ON u.id = br.requester_id
         JOIN user_profiles p ON p.user_id = u.id
         WHERE br.owner_id = ? AND br.status = 'pending'
         ORDER BY br.created_at DESC`
      )
      .all(uid);

    const availableResources = hydrateResources(`r.status = 'available' AND r.available_qty > 0 AND r.owner_id != ?`, [uid]);
    const recommended = availableResources
      .map((r) => {
        const scored = scoreResourceMatch(
          r,
          { keywords: user.academicInterests },
          user.preferredLocation,
          user.academicInterests
        );
        return { ...r, matchScore: scored.score, matchReasons: scored.reasons, distanceMeters: scored.distanceMeters };
      })
      .sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0))
      .slice(0, 6);

    const nearby = availableResources
      .map((r) => {
        const scored = scoreResourceMatch(r, { keywords: [] }, user.preferredLocation, user.academicInterests);
        return { ...r, distanceMeters: scored.distanceMeters };
      })
      .filter((r) => r.location === user.preferredLocation || (r.distanceMeters ?? 999) < 220)
      .sort((a, b) => (a.distanceMeters ?? 999) - (b.distanceMeters ?? 999))
      .slice(0, 4);

    const trending = [...availableResources]
      .sort((a, b) => (b.viewsCount + (b.txCount ?? 0) * 5 + (b.savesCount ?? 0) * 2) - (a.viewsCount + (a.txCount ?? 0) * 5 + (a.savesCount ?? 0) * 2))
      .slice(0, 4);

    const saved = hydrateResources(
      `r.id IN (SELECT resource_id FROM favorites WHERE user_id = ?)`,
      [uid]
    ).slice(0, 4);

    const recentlyViewed = hydrateResources(
      `r.id IN (SELECT resource_id FROM recently_viewed WHERE user_id = ? ORDER BY viewed_at DESC LIMIT 6)`,
      [uid]
    );

    const recentActivity = db
      .prepare(
        `SELECT id, type, title, body, link_view, link_id, read_at, created_at
         FROM notifications
         WHERE user_id = ?
         ORDER BY created_at DESC LIMIT 6`
      )
      .all(uid);

    const upcomingReturns = [...myBorrowings, ...myLendings]
      .filter((t) => ['active', 'return_requested', 'reserved', 'handover_pending'].includes(t.status))
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .slice(0, 5);

    const listedCount = (
      db.prepare(`SELECT COUNT(*) as c FROM resources WHERE owner_id = ? AND status != 'archived'`).get(uid) as { c: number }
    ).c;
    const completedLends = (
      db.prepare(`SELECT COUNT(*) as c FROM transactions WHERE owner_id = ? AND status = 'completed'`).get(uid) as { c: number }
    ).c;
    const donationsCompleted = (
      db.prepare(`SELECT COUNT(*) as c FROM transactions WHERE owner_id = ? AND type = 'donate' AND status = 'completed'`).get(uid) as { c: number }
    ).c;
    const trustBreakdown = computeUserTrustDetails(uid);

    const deptPopular = db
      .prepare(
        `SELECT c.name as category_name, COUNT(*) as req_count
         FROM borrow_requests br
         JOIN resources r ON r.id = br.resource_id
         JOIN resource_categories c ON c.id = r.category_id
         GROUP BY c.id
         ORDER BY req_count DESC
         LIMIT 3`
      )
      .all() as Array<{ category_name: string; req_count: number }>;

    const insights: string[] = [];
    if (deptPopular[0]) {
      insights.push(`${deptPopular[0].category_name} are experiencing high campus borrowing demand.`);
    }
    if (nearby.length > 0) {
      insights.push(`${nearby.length} relevant resources are available near ${user.preferredLocation}.`);
    }
    insights.push(`Popular among ${user.departmentName} peers this week.`);

    res.json({
      myBorrowings,
      myLendings,
      incomingRequests,
      recommended,
      nearby,
      trending,
      saved,
      recentlyViewed,
      recentActivity,
      upcomingReturns,
      contributionStats: {
        listedCount,
        completedLends,
        donationsCompleted,
      },
      profileCompletion: computeProfileCompletion(user),
      trustBreakdown,
      insights,
    });
  });

  // ==========================================
  // 4. MARKETPLACE, SEARCH & AI DISCOVERY
  // ==========================================
  router.get('/resources', (req: AuthedRequest, res) => {
    const q = sanitizeText(req.query.q, 200).toLowerCase();
    const categoryId = req.query.categoryId ? Number(req.query.categoryId) : null;
    const categoryGroup = sanitizeText(req.query.categoryGroup, 40).toLowerCase();
    const condition = sanitizeText(req.query.condition, 30);
    const location = sanitizeText(req.query.location, 80);
    const sharingMethod = sanitizeText(req.query.sharingMethod, 30);
    const availability = sanitizeText(req.query.availability, 30);
    const departmentId = req.query.departmentId ? Number(req.query.departmentId) : null;
    const maxDays = req.query.maxDays ? Number(req.query.maxDays) : null;
    const minTrust = req.query.minTrust ? Number(req.query.minTrust) : null;
    const mine = req.query.mine === '1';
    const sort = sanitizeText(req.query.sort, 30) || 'newest';

    const clauses: string[] = ["r.status != 'archived'", "r.status != 'suspended'"];
    const params: Array<string | number> = [];

    if (mine && req.user) {
      clauses.push('r.owner_id = ?');
      params.push(req.user.id);
    } else {
      clauses.push("r.status != 'draft'");
    }
    if (categoryId) {
      clauses.push('r.category_id = ?');
      params.push(categoryId);
    } else if (categoryGroup && categoryGroup !== 'all') {
      const groupMap: Record<string, string[]> = {
        books: ['Textbooks', 'Reference Books', 'Previous-Year Papers', 'Notes and Study Material'],
        calculators: ['Scientific Calculators'],
        electronics: ['Electronics', 'Arduino and Microcontrollers', 'Sensors and Components'],
        lab: ['Lab Equipment'],
        tools: ['Project Tools', 'Engineering Drawing Instruments'],
        other: ['Stationery', 'Other Academic Resources'],
      };
      const names = groupMap[categoryGroup];
      if (names && names.length > 0) {
        clauses.push(`c.name IN (${names.map(() => '?').join(', ')})`);
        params.push(...names);
      }
    }
    if (condition) {
      clauses.push('r.condition = ?');
      params.push(condition);
    }
    if (location) {
      clauses.push('r.location = ?');
      params.push(location);
    }
    if (sharingMethod) {
      clauses.push('r.sharing_method = ?');
      params.push(sharingMethod);
    }
    if (availability === 'available') {
      clauses.push("r.status = 'available' AND r.available_qty > 0");
    } else if (availability === 'unavailable') {
      clauses.push("(r.status != 'available' OR r.available_qty = 0)");
    }
    if (departmentId) {
      clauses.push('u.department_id = ?');
      params.push(departmentId);
    }
    if (maxDays) {
      clauses.push('r.max_borrow_days >= ?');
      params.push(maxDays);
    }
    if (minTrust && Number.isFinite(minTrust)) {
      clauses.push('p.trust_score >= ?');
      params.push(minTrust);
    }

    let items = hydrateResources(clauses.join(' AND '), params);

    if (q) {
      if (req.user) {
        db.prepare('INSERT INTO search_history (user_id, query_text) VALUES (?, ?)').run(req.user.id, q);
      }
      const tokens = q.split(/\s+/).filter((t) => t.length >= 2);
      items = items
        .map((r) => {
          const scored = scoreResourceMatch(
            r,
            { keywords: tokens },
            req.user?.preferredLocation ?? 'Main Library',
            req.user?.academicInterests ?? []
          );
          const hay = `${r.title} ${r.categoryName} ${r.subcategory} ${r.description} ${r.tags.join(' ')}`.toLowerCase();
          const hasAny = tokens.some((t) => hay.includes(t));
          return { ...r, matchScore: scored.score, matchReasons: scored.reasons, distanceMeters: scored.distanceMeters, _hasAny: hasAny };
        })
        .filter((r) => r._hasAny || (r.matchScore ?? 0) >= 45)
        .sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0));
    } else {
      items = items.map((r) => {
        const scored = scoreResourceMatch(r, { keywords: [] }, req.user?.preferredLocation ?? 'Main Library');
        return { ...r, distanceMeters: scored.distanceMeters };
      });
    }

    if (sort === 'trust') items.sort((a, b) => b.ownerTrustScore - a.ownerTrustScore);
    else if (sort === 'nearest') items.sort((a, b) => (a.distanceMeters ?? 999) - (b.distanceMeters ?? 999));
    else if (sort === 'popular') items.sort((a, b) => b.viewsCount - a.viewsCount);
    else if (sort === 'relevance' && !q) {
      items.sort((a, b) => (b.matchScore ?? b.ownerTrustScore) - (a.matchScore ?? a.ownerTrustScore));
    }

    const total = items.length;
    const limitParam = req.query.limit ? Math.max(1, Math.min(100, Number(req.query.limit))) : null;
    const offsetParam = req.query.offset ? Math.max(0, Number(req.query.offset)) : 0;
    const paged = limitParam ? items.slice(offsetParam, offsetParam + limitParam) : items;

    const recentSearches = req.user
      ? (
          db
            .prepare(
              `SELECT query_text FROM search_history WHERE user_id = ? GROUP BY lower(query_text) ORDER BY MAX(id) DESC LIMIT 6`
            )
            .all(req.user.id) as Array<{ query_text: string }>
        ).map((r) => r.query_text)
      : [];

    res.json({ resources: paged, total, recentSearches });
  });

  router.post('/ai/semantic-search', async (req: AuthedRequest, res) => {
    const ip = req.ip || 'local';
    if (!checkRateLimit(`ai-search:${req.user?.id ?? ip}`, 25, 300_000)) {
      res.status(429).json({ error: 'Search rate limit reached. Please try again in a minute.' });
      return;
    }
    const query = sanitizeText(req.body?.query, 300);
    if (!query) {
      res.status(400).json({ error: 'Search query is required.' });
      return;
    }
    if (req.user) {
      db.prepare('INSERT INTO search_history (user_id, query_text) VALUES (?, ?)').run(req.user.id, query);
    }

    const parsed = await parseNaturalLanguageSearch(query);
    const allItems = hydrateResources("r.status != 'archived' AND r.status != 'draft' AND r.status != 'suspended'");
    const ranked = allItems
      .map((r) => {
        const scored = scoreResourceMatch(
          r,
          parsed.intent,
          req.user?.preferredLocation ?? 'Main Library',
          req.user?.academicInterests ?? []
        );
        return {
          ...r,
          matchScore: scored.score,
          matchReasons: scored.reasons,
          distanceMeters: scored.distanceMeters,
        };
      })
      .filter((r) => (r.matchScore ?? 0) >= 35)
      .sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0))
      .slice(0, 16);

    res.json({
      query,
      extracted: parsed.intent,
      purpose: parsed.purpose,
      aiPowered: parsed.aiPowered,
      warning: parsed.warning,
      resources: ranked,
    });
  });

  router.post('/ai/recognize-image', requireAuth, async (req: AuthedRequest, res) => {
    if (!checkRateLimit(`ai-img:${req.user!.id}`, 15, 300_000)) {
      res.status(429).json({ error: 'Too many image recognition requests. Please wait a minute.' });
      return;
    }
    const base64Data = String(req.body?.base64Data ?? '');
    const mimeType = sanitizeText(req.body?.mimeType, 40) || 'image/jpeg';
    if (!base64Data || base64Data.length > 6_000_000) {
      res.status(400).json({ error: 'Provide a valid image under 4MB.' });
      return;
    }
    const cats = (
      db.prepare('SELECT name FROM resource_categories ORDER BY id ASC').all() as Array<{ name: string }>
    ).map((c) => c.name);
    const result = await recognizeResourceImage(base64Data, mimeType, cats);
    res.json(result);
  });

  router.post('/ai/listing-assist', requireAuth, async (req: AuthedRequest, res) => {
    if (!checkRateLimit(`ai-assist:${req.user!.id}`, 20, 300_000)) {
      res.status(429).json({ error: 'Too many AI auto-fill requests. Please wait a minute.' });
      return;
    }
    const title = sanitizeText(req.body?.title, 150);
    const notes = sanitizeText(req.body?.notes, 500);
    if (!title) {
      res.status(400).json({ error: 'Provide a resource title first.' });
      return;
    }
    const cats = (
      db.prepare('SELECT name FROM resource_categories WHERE is_restricted = 0 ORDER BY id ASC').all() as Array<{ name: string }>
    ).map((c) => c.name);
    const result = await suggestListingDetails(title, notes, cats);
    res.json(result);
  });

  router.post('/ai/assistant', requireAuth, async (req: AuthedRequest, res) => {
    if (!checkRateLimit(`ai-chat:${req.user!.id}`, 25, 300_000)) {
      res.status(429).json({ error: 'Assistant rate limit reached. Please wait a moment.' });
      return;
    }
    const question = sanitizeText(req.body?.question, 500);
    if (!question) {
      res.status(400).json({ error: 'Please enter a question.' });
      return;
    }
    const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
    const history = rawHistory
      .slice(-8)
      .map((item: unknown) => {
        const obj = item as { role?: unknown; text?: unknown };
        const role: 'user' | 'assistant' = obj?.role === 'assistant' ? 'assistant' : 'user';
        return {
          role,
          text: sanitizeText(obj?.text, 1000),
        };
      })
      .filter((item: { role: 'user' | 'assistant'; text: string }) => item.text.length > 0);

    const user = req.user!;
    const { structuredSearchFallback } = await import('./ai.ts');
    const intent = structuredSearchFallback(question);
    const isMetaQuestion =
      /\b(trust|score|level|tier|due|return|qr|connect|friend|rule|policy|explain|help me create|list a|saved|wishlist|bookmark|overdue)\b/i.test(
        question
      ) &&
      !/\b(find|show|borrow|exchange|donate|calc|arduino|esp32|book|sensor|coat|tool|note|paper|multimeter|oscilloscope)\b/i.test(
        question
      );

    const allItems = hydrateResources("r.status = 'available' AND r.available_qty > 0");
    const scoredAll = allItems
      .map((r) => ({
        r,
        s: scoreResourceMatch(r, intent, user.preferredLocation, user.academicInterests),
      }))
      .sort((a, b) => b.s.score - a.s.score);

    const hasSearchSignals =
      intent.keywords.length > 0 ||
      Boolean(intent.categoryHint) ||
      Boolean(intent.sharingMethod) ||
      Boolean(intent.preferredLocation);

    const matches = isMetaQuestion
      ? []
      : hasSearchSignals
        ? scoredAll.filter((m) => m.s.score >= 38).slice(0, 4)
        : scoredAll.slice(0, 3);

    const matchingResourcesSummary = matches
      .map(
        ({ r, s }) =>
          `- [ID #${r.id}] ${r.title} (${r.categoryName}, ${r.sharingMethod}) at ${r.location} (~${s.distanceMeters}m away), owner ${r.ownerName} (Trust ${r.ownerTrustScore}/100), max ${r.maxBorrowDays} days.`
      )
      .join('\n');

    const trendingItems = [...allItems]
      .sort((a, b) => b.viewsCount + (b.txCount ?? 0) * 4 - (a.viewsCount + (a.txCount ?? 0) * 4))
      .slice(0, 3);
    const trendingSummary = trendingItems
      .map((r) => `- ${r.title} (${r.categoryName}, ${r.sharingMethod}) at ${r.location} · ${r.viewsCount} views`)
      .join('\n');

    const myTx = hydrateTransactions(
      `(t.borrower_id = ? OR t.owner_id = ?) AND t.status IN ('reserved','handover_pending','active','return_requested')`,
      [user.id, user.id]
    );
    const todayIso = new Date().toISOString().slice(0, 10);
    const overdueCount = myTx.filter(
      (t) => t.borrowerId === user.id && (t.status === 'active' || t.status === 'return_requested') && t.dueDate < todayIso
    ).length;
    const activeTransactionsSummary = myTx
      .map((t) => `- ${t.txCode}: ${t.resourceTitle} (${t.status}, due ${t.dueDate})`)
      .join('\n');

    const savedRows = db
      .prepare(
        `SELECT r.id, r.title, r.location, r.sharing_method
         FROM favorites f
         JOIN resources r ON r.id = f.resource_id
         WHERE f.user_id = ?
         ORDER BY f.created_at DESC
         LIMIT 5`
      )
      .all(user.id) as Array<{ id: number; title: string; location: string; sharing_method: string }>;
    const savedSummary = savedRows
      .map((s) => `- [ID #${s.id}] ${s.title} (${s.sharing_method}) at ${s.location}`)
      .join('\n');

    const connectionsCount = (
      db.prepare('SELECT COUNT(*) as c FROM user_connections WHERE user_id = ?').get(user.id) as { c: number }
    ).c;

    const settings = getPlatformSettings();
    const rulesSummary = `Max borrow days: ${settings.maxBorrowDurationDays}. Max active borrowings: ${settings.maxActiveBorrowings}. QR handover window: ${settings.qrExpirationMinutes} mins. Rentals enabled: ${settings.rentalsEnabled}.`;

    const aiReply = await askCampusAssistant({
      question,
      history,
      userName: user.fullName,
      userZone: user.preferredLocation,
      trustScore: user.trustScore,
      userLevel: user.level,
      completedTransactionsCount: user.completedTransactionsCount,
      connectionsCount,
      overdueCount,
      savedSummary,
      activeTransactionsSummary,
      matchingResourcesSummary,
      trendingSummary,
      rulesSummary,
    });

    const suggestedResources = matches.map((m) => ({
      ...m.r,
      matchScore: m.s.score,
      matchReasons: m.s.reasons,
      distanceMeters: m.s.distanceMeters,
    }));

    res.json({
      reply: aiReply.reply,
      aiPowered: aiReply.aiPowered,
      aiProvider: aiReply.aiProvider,
      warning: aiReply.warning,
      suggestedResources,
    });
  });

  router.get('/resources/:id', (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid resource ID' });
      return;
    }
    const [resource] = hydrateResources('r.id = ?', [id]);
    if (!resource) {
      res.status(404).json({ error: 'Resource not found' });
      return;
    }

    db.prepare('UPDATE resources SET views_count = views_count + 1 WHERE id = ?').run(id);
    if (req.user) {
      db.prepare(
        `INSERT INTO recently_viewed (user_id, resource_id, viewed_at) VALUES (?, ?, datetime('now'))
         ON CONFLICT(user_id, resource_id) DO UPDATE SET viewed_at = datetime('now')`
      ).run(req.user.id, id);
    }

    const related = hydrateResources(
      `r.category_id = ? AND r.id != ? AND r.status = 'available'`,
      [resource.categoryId, id]
    ).slice(0, 3);

    const waitlistCount = (
      db.prepare(`SELECT COUNT(*) as c FROM waitlists WHERE resource_id = ? AND status = 'waiting'`).get(id) as {
        c: number;
      }
    ).c;

    const ownerReviews = db
      .prepare(
        `SELECT rv.*, u.full_name as reviewer_name
         FROM reviews rv JOIN users u ON u.id = rv.reviewer_id
         WHERE rv.reviewee_id = ? AND rv.moderation_status = 'published'
         ORDER BY rv.created_at DESC LIMIT 5`
      )
      .all(resource.ownerId);

    const isSaved = req.user
      ? Boolean(db.prepare('SELECT id FROM favorites WHERE user_id = ? AND resource_id = ?').get(req.user.id, id))
      : false;
    const isWaitlisted = req.user
      ? Boolean(
          db
            .prepare(`SELECT id FROM waitlists WHERE user_id = ? AND resource_id = ? AND status = 'waiting'`)
            .get(req.user.id, id)
        )
      : false;

    res.json({ resource, related, waitlistCount, ownerReviews, isSaved, isWaitlisted });
  });

  // ==========================================
  // 4B. MULTIPART IMAGE UPLOAD STORAGE
  // ==========================================
  router.post('/uploads/images', requireVerified, async (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    if (!checkRateLimit(`upload:${uid}`, 20, 600_000)) {
      res.status(429).json({ error: 'Upload rate limit reached. Please wait a few minutes.' });
      return;
    }
    try {
      const parsedFiles = await parseMultipartImagesRequest(req);
      const saved = saveValidatedImages(uid, parsedFiles);
      writeAuditLog(uid, 'RESOURCE_IMAGES_UPLOADED', 'upload', saved[0]?.id ?? null, { count: saved.length });
      res.status(201).json({ uploads: saved });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to upload images.' });
    }
  });

  router.get('/uploads/:filename', (req, res) => {
    const rawName = path.basename(String(req.params.filename || ''));
    const resolved = resolveSafeUploadFile(rawName);
    if (!resolved) {
      res.status(404).json({ error: 'Uploaded image not found.' });
      return;
    }
    res.setHeader('Content-Type', resolved.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(resolved.fullPath);
  });

  router.delete('/uploads/:filename', requireAuth, (req: AuthedRequest, res) => {
    const rawName = path.basename(String(req.params.filename || ''));
    const deleted = deleteUnlinkedUpload(rawName, req.user!.id);
    if (!deleted) {
      res.status(404).json({ error: 'Upload not found or unauthorized.' });
      return;
    }
    res.json({ ok: true });
  });

  router.post('/resources', requireVerified, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const settings = getPlatformSettings();
    const title = sanitizeText(req.body?.title, 150);
    const categoryId = Number(req.body?.categoryId);
    const subcategory = sanitizeText(req.body?.subcategory, 80);
    const description = sanitizeText(req.body?.description, 2000);
    const condition = (['like_new', 'good', 'fair', 'worn'].includes(req.body?.condition)
      ? req.body.condition
      : 'good') as ResourceCondition;
    const quantity = Math.max(1, Math.min(20, Number(req.body?.quantity || 1)));
    const location = CAMPUS_ZONES.includes(req.body?.location)
      ? (req.body.location as CampusZone)
      : req.user!.preferredLocation;
    const maxBorrowDays = Math.max(
      1,
      Math.min(settings.maxBorrowDurationDays, Number(req.body?.maxBorrowDays || 7))
    );
    const sharingMethod = (['borrow', 'exchange', 'donate', 'rent'].includes(req.body?.sharingMethod)
      ? req.body.sharingMethod
      : 'borrow') as SharingMethod;

    if (sharingMethod === 'rent' && !settings.rentalsEnabled) {
      res.status(403).json({ error: 'Rentals are currently disabled by campus administration.' });
      return;
    }

    if (title.length < 3 || !categoryId || description.length < 10) {
      res.status(400).json({ error: 'Provide resource title, category, and a clear description (min 10 chars).' });
      return;
    }

    const catRow = db.prepare('SELECT id, name, is_restricted FROM resource_categories WHERE id = ?').get(categoryId) as
      | { id: number; name: string; is_restricted: number }
      | undefined;
    if (!catRow || catRow.is_restricted) {
      res.status(400).json({ error: 'Selected category is invalid or restricted by administration.' });
      return;
    }

    // Duplicate listing check
    const dup = db
      .prepare(`SELECT id FROM resources WHERE owner_id = ? AND lower(title) = lower(?) AND status != 'archived'`)
      .get(uid, title) as { id: number } | undefined;
    if (dup && !req.body?.confirmDuplicate) {
      res.status(409).json({
        error: 'You already have an active listing with this exact title.',
        duplicateWarning: true,
      });
      return;
    }

    const status = req.body?.isDraft ? 'draft' : settings.requireListingModeration ? 'paused' : 'available';
    const rawImages: string[] = Array.isArray(req.body?.images)
      ? req.body.images.slice(0, 4).map(String).filter((img: string) => isAcceptedResourceImageUrl(img))
      : [];
    const defaultCategoryImage =
      resolveSeededResourceImage(title, catRow.name) ||
      CATEGORY_IMAGES[catRow.name] ||
      CATEGORY_IMAGES['Other Academic Resources'];
    const images = rawImages.length > 0 ? rawImages : defaultCategoryImage ? [defaultCategoryImage] : [];
    const tags: string[] = Array.isArray(req.body?.tags) ? req.body.tags.slice(0, 8).map((t: unknown) => sanitizeText(t, 40).toLowerCase()).filter(Boolean) : [];
    const isBundle = Boolean(req.body?.isBundle);
    const bundleItems: string[] = Array.isArray(req.body?.bundleItems) ? req.body.bundleItems.slice(0, 12).map(String) : [];
    const rentalPricePerDay = sharingMethod === 'rent' ? Math.max(0, Number(req.body?.rentalPricePerDay || 0)) : 0;
    const rentalDeposit = sharingMethod === 'rent' ? Math.max(0, Number(req.body?.rentalDeposit || 0)) : 0;
    const specialInstructions = sanitizeText(req.body?.specialInstructions, 500);

    const newId = runInTransaction(() => {
      const rRes = db
        .prepare(
          `INSERT INTO resources (owner_id, category_id, title, subcategory, description, condition, status, quantity, available_qty, location, max_borrow_days, sharing_method, rental_price_per_day, rental_deposit, special_instructions, is_bundle, bundle_items_json, expires_at, is_demo)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', '+60 days'), 0)`
        )
        .run(
          uid,
          categoryId,
          title,
          subcategory,
          description,
          condition,
          status,
          quantity,
          quantity,
          location,
          maxBorrowDays,
          sharingMethod,
          rentalPricePerDay,
          rentalDeposit,
          specialInstructions,
          isBundle ? 1 : 0,
          JSON.stringify(bundleItems)
        );
      const rid = Number(rRes.lastInsertRowid);
      for (let i = 0; i < images.length; i++) {
        db.prepare('INSERT INTO resource_images (resource_id, image_url, sort_order) VALUES (?, ?, ?)').run(
          rid,
          images[i],
          i
        );
      }
      attachUploadsToResource(rid, images, uid);
      for (const tag of tags) {
        db.prepare('INSERT OR IGNORE INTO resource_tags (resource_id, tag) VALUES (?, ?)').run(rid, tag);
      }
      writeAuditLog(uid, 'RESOURCE_CREATED', 'resource', rid, { title, status });
      return rid;
    });

    evaluateAndLogUserFraud(uid, title);

    // Match saved searches
    const savedSearches = db
      .prepare('SELECT id, user_id, label, query_json FROM saved_searches WHERE user_id != ?')
      .all(uid) as Array<{ id: number; user_id: number; label: string; query_json: string }>;
    for (const ss of savedSearches) {
      if (title.toLowerCase().includes(ss.label.toLowerCase().split(' ')[0])) {
        createNotification({
          userId: ss.user_id,
          type: 'saved_search_match',
          title: 'Saved search match',
          body: `"${title}" was just listed matching "${ss.label}".`,
          linkView: 'explore',
          linkId: newId,
        });
      }
    }

    const [created] = hydrateResources('r.id = ?', [newId]);
    res.status(201).json({ resource: created });
  });

  router.patch('/resources/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const [existing] = hydrateResources('r.id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Resource not found' });
      return;
    }
    const isAdmin = ['admin', 'super_admin', 'moderator'].includes(req.user!.role);
    if (existing.ownerId !== req.user!.id && !isAdmin) {
      res.status(403).json({ error: 'You cannot modify another student’s listing.' });
      return;
    }

    const activeTx = db
      .prepare(
        `SELECT COUNT(*) as c FROM transactions WHERE resource_id = ? AND status IN ('reserved','handover_pending','active','return_requested')`
      )
      .get(id) as { c: number };

    const nextStatus = req.body?.status ? String(req.body.status) : existing.status;
    if (activeTx.c > 0 && ['archived', 'paused'].includes(nextStatus)) {
      res.status(409).json({ error: 'Cannot archive or pause a resource while a transaction is active.' });
      return;
    }

    const settings = getPlatformSettings();
    const title = req.body?.title ? sanitizeText(req.body.title, 150) : existing.title;
    const categoryId = req.body?.categoryId ? Number(req.body.categoryId) : existing.categoryId;
    const subcategory = req.body?.subcategory !== undefined ? sanitizeText(req.body.subcategory, 80) : existing.subcategory;
    const description = req.body?.description ? sanitizeText(req.body.description, 2000) : existing.description;
    const condition = ['like_new', 'good', 'fair', 'worn'].includes(req.body?.condition)
      ? (req.body.condition as ResourceCondition)
      : existing.condition;
    const location = CAMPUS_ZONES.includes(req.body?.location) ? (req.body.location as CampusZone) : existing.location;
    const maxBorrowDays = req.body?.maxBorrowDays
      ? Math.max(1, Math.min(settings.maxBorrowDurationDays, Number(req.body.maxBorrowDays)))
      : existing.maxBorrowDays;
    const sharingMethod = ['borrow', 'exchange', 'donate', 'rent'].includes(req.body?.sharingMethod)
      ? (req.body.sharingMethod as SharingMethod)
      : existing.sharingMethod;
    const rentalPricePerDay =
      sharingMethod === 'rent'
        ? Math.max(0, Number(req.body?.rentalPricePerDay ?? existing.rentalPricePerDay))
        : 0;
    const rentalDeposit =
      sharingMethod === 'rent'
        ? Math.max(0, Number(req.body?.rentalDeposit ?? existing.rentalDeposit))
        : 0;
    const specialInstructions =
      req.body?.specialInstructions !== undefined
        ? sanitizeText(req.body.specialInstructions, 500)
        : existing.specialInstructions;
    const isBundle = req.body?.isBundle !== undefined ? Boolean(req.body.isBundle) : existing.isBundle;
    const bundleItems: string[] = Array.isArray(req.body?.bundleItems)
      ? req.body.bundleItems.slice(0, 12).map(String)
      : existing.bundleItems;
    const quantity = req.body?.quantity ? Math.max(1, Math.min(20, Number(req.body.quantity))) : existing.quantity;
    const availableQty =
      nextStatus === 'available' && existing.availableQty === 0 && activeTx.c === 0
        ? quantity
        : Math.min(quantity, Math.max(existing.availableQty, quantity - (existing.quantity - existing.availableQty)));

    runInTransaction(() => {
      db.prepare(
        `UPDATE resources
         SET title = ?, category_id = ?, subcategory = ?, description = ?, condition = ?,
             location = ?, max_borrow_days = ?, sharing_method = ?, rental_price_per_day = ?,
             rental_deposit = ?, special_instructions = ?, is_bundle = ?, bundle_items_json = ?,
             quantity = ?, available_qty = ?, status = ?,
             expires_at = CASE WHEN ? = 'available' THEN datetime('now', '+60 days') ELSE expires_at END,
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        title,
        categoryId,
        subcategory,
        description,
        condition,
        location,
        maxBorrowDays,
        sharingMethod,
        rentalPricePerDay,
        rentalDeposit,
        specialInstructions,
        isBundle ? 1 : 0,
        JSON.stringify(bundleItems),
        quantity,
        availableQty,
        nextStatus,
        nextStatus,
        id
      );

      if (Array.isArray(req.body?.images)) {
        db.prepare('DELETE FROM resource_images WHERE resource_id = ?').run(id);
        const imgs = req.body.images
          .slice(0, 4)
          .map(String)
          .filter((img: string) => isAcceptedResourceImageUrl(img));
        for (let i = 0; i < imgs.length; i++) {
          db.prepare('INSERT INTO resource_images (resource_id, image_url, sort_order) VALUES (?, ?, ?)').run(
            id,
            imgs[i],
            i
          );
        }
        attachUploadsToResource(id, imgs, existing.ownerId);
      }

      if (Array.isArray(req.body?.tags)) {
        db.prepare('DELETE FROM resource_tags WHERE resource_id = ?').run(id);
        const nextTags = req.body.tags
          .slice(0, 8)
          .map((t: unknown) => sanitizeText(t, 40).toLowerCase())
          .filter(Boolean);
        for (const tag of nextTags) {
          db.prepare('INSERT OR IGNORE INTO resource_tags (resource_id, tag) VALUES (?, ?)').run(id, tag);
        }
      }
    });

    // Notify waitlist if resource became available
    if (existing.status !== 'available' && nextStatus === 'available' && availableQty > 0) {
      const waiters = db
        .prepare(`SELECT id, user_id FROM waitlists WHERE resource_id = ? AND status = 'waiting' ORDER BY created_at ASC LIMIT 3`)
        .all(id) as Array<{ id: number; user_id: number }>;
      for (const w of waiters) {
        db.prepare(`UPDATE waitlists SET status = 'notified' WHERE id = ?`).run(w.id);
        createNotification({
          userId: w.user_id,
          type: 'waitlist_available',
          title: 'Waitlist item available',
          body: `"${title}" is now available to request.`,
          linkView: 'explore',
          linkId: id,
        });
      }
    }

    writeAuditLog(req.user!.id, 'RESOURCE_UPDATED', 'resource', id, { status: nextStatus });
    const [updated] = hydrateResources('r.id = ?', [id]);
    res.json({ resource: updated });
  });

  router.delete('/resources/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const [existing] = hydrateResources('r.id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Resource not found' });
      return;
    }
    const isAdmin = ['admin', 'super_admin', 'moderator'].includes(req.user!.role);
    if (existing.ownerId !== req.user!.id && !isAdmin) {
      res.status(403).json({ error: 'You cannot delete another user’s listing.' });
      return;
    }
    const activeTx = db
      .prepare(
        `SELECT COUNT(*) as c FROM transactions WHERE resource_id = ? AND status IN ('reserved','handover_pending','active','return_requested')`
      )
      .get(id) as { c: number };
    if (activeTx.c > 0) {
      res.status(409).json({ error: 'Resource has an active or reserved transaction and cannot be deleted.' });
      return;
    }
    db.prepare(`UPDATE resources SET status = 'archived', updated_at = datetime('now') WHERE id = ?`).run(id);
    writeAuditLog(req.user!.id, 'RESOURCE_ARCHIVED', 'resource', id);
    res.json({ ok: true });
  });

  // Favorites, Wishlists, Waitlists, Saved Searches, History
  router.get('/saved', requireAuth, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const favorites = hydrateResources(`r.id IN (SELECT resource_id FROM favorites WHERE user_id = ?)`, [uid]);
    const favoriteLinks = db
      .prepare('SELECT resource_id, wishlist_id FROM favorites WHERE user_id = ?')
      .all(uid) as Array<{ resource_id: number; wishlist_id: number | null }>;
    const favoriteWishlistMap: Record<number, number | null> = {};
    for (const fl of favoriteLinks) {
      favoriteWishlistMap[fl.resource_id] = fl.wishlist_id;
    }
    const wishlists = db.prepare('SELECT * FROM wishlists WHERE user_id = ? ORDER BY created_at DESC').all(uid);
    const savedSearches = (
      db.prepare('SELECT * FROM saved_searches WHERE user_id = ? ORDER BY created_at DESC').all(uid) as Array<
        Record<string, unknown>
      >
    ).map((row) => ({
      ...row,
      parsedQuery: safeParseJson<Record<string, unknown>>(row.query_json as string, {}),
    }));
    const waitlists = db
      .prepare(
        `SELECT w.*, r.title, r.status as resource_status, r.location
         FROM waitlists w JOIN resources r ON r.id = w.resource_id
         WHERE w.user_id = ? AND w.status IN ('waiting','notified')`
      )
      .all(uid);
    const recentlyViewed = hydrateResources(
      `r.id IN (SELECT resource_id FROM recently_viewed WHERE user_id = ? ORDER BY viewed_at DESC LIMIT 12)`,
      [uid]
    );
    const recentSearches = (
      db
        .prepare(`SELECT query_text FROM search_history WHERE user_id = ? GROUP BY lower(query_text) ORDER BY MAX(id) DESC LIMIT 8`)
        .all(uid) as Array<{ query_text: string }>
    ).map((r) => r.query_text);
    res.json({ favorites, favoriteWishlistMap, wishlists, savedSearches, waitlists, recentlyViewed, recentSearches });
  });

  router.post('/favorites/toggle', requireAuth, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const resourceId = Number(req.body?.resourceId);
    if (!Number.isInteger(resourceId) || resourceId <= 0) {
      res.status(400).json({ error: 'Valid resourceId is required.' });
      return;
    }
    const existing = db.prepare('SELECT id FROM favorites WHERE user_id = ? AND resource_id = ?').get(uid, resourceId);
    if (existing) {
      db.prepare('DELETE FROM favorites WHERE user_id = ? AND resource_id = ?').run(uid, resourceId);
      res.json({ saved: false });
    } else {
      const resourceExists = db.prepare('SELECT id FROM resources WHERE id = ?').get(resourceId);
      if (!resourceExists) {
        res.status(404).json({ error: 'Resource not found.' });
        return;
      }
      db.prepare('INSERT INTO favorites (user_id, resource_id) VALUES (?, ?)').run(uid, resourceId);
      res.json({ saved: true });
    }
  });

  router.post('/favorites/wishlist', requireAuth, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const resourceId = Number(req.body?.resourceId);
    const wishlistId = req.body?.wishlistId ? Number(req.body.wishlistId) : null;
    if (wishlistId) {
      const ownList = db.prepare('SELECT id FROM wishlists WHERE id = ? AND user_id = ?').get(wishlistId, uid);
      if (!ownList) {
        res.status(404).json({ error: 'Wishlist not found.' });
        return;
      }
    }
    db.prepare('UPDATE favorites SET wishlist_id = ? WHERE user_id = ? AND resource_id = ?').run(wishlistId, uid, resourceId);
    res.json({ ok: true });
  });

  router.post('/wishlists', requireAuth, (req: AuthedRequest, res) => {
    const name = sanitizeText(req.body?.name, 80);
    if (!name) {
      res.status(400).json({ error: 'Wishlist name is required.' });
      return;
    }
    const r = db.prepare('INSERT OR IGNORE INTO wishlists (user_id, name) VALUES (?, ?)').run(req.user!.id, name);
    res.status(201).json({ id: Number(r.lastInsertRowid), name });
  });

  router.delete('/wishlists/:id', requireAuth, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const id = Number(req.params.id);
    const ownList = db.prepare('SELECT id FROM wishlists WHERE id = ? AND user_id = ?').get(id, uid);
    if (!ownList) {
      res.status(404).json({ error: 'Wishlist not found.' });
      return;
    }
    runInTransaction(() => {
      db.prepare('UPDATE favorites SET wishlist_id = NULL WHERE wishlist_id = ? AND user_id = ?').run(id, uid);
      db.prepare('DELETE FROM wishlists WHERE id = ? AND user_id = ?').run(id, uid);
    });
    res.json({ ok: true });
  });

  router.post('/saved-searches', requireAuth, (req: AuthedRequest, res) => {
    const label = sanitizeText(req.body?.label, 120);
    if (!label) {
      res.status(400).json({ error: 'Search label is required.' });
      return;
    }
    const r = db
      .prepare('INSERT INTO saved_searches (user_id, label, query_json) VALUES (?, ?, ?)')
      .run(req.user!.id, label, JSON.stringify(req.body?.query ?? {}));
    res.status(201).json({ id: Number(r.lastInsertRowid), label });
  });

  router.delete('/saved-searches/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    db.prepare('DELETE FROM saved_searches WHERE id = ? AND user_id = ?').run(id, req.user!.id);
    res.json({ ok: true });
  });

  router.post('/waitlists/join', requireVerified, (req: AuthedRequest, res) => {
    const resourceId = Number(req.body?.resourceId);
    const [resource] = hydrateResources('r.id = ?', [resourceId]);
    if (!resource) {
      res.status(404).json({ error: 'Resource not found.' });
      return;
    }
    if (resource.ownerId === req.user!.id) {
      res.status(400).json({ error: 'Cannot join waitlist for your own listing.' });
      return;
    }
    db.prepare(
      `INSERT INTO waitlists (resource_id, user_id, status) VALUES (?, ?, 'waiting')
       ON CONFLICT(resource_id, user_id) DO UPDATE SET status = 'waiting'`
    ).run(resourceId, req.user!.id);
    res.json({ ok: true });
  });

  router.delete('/waitlists/:resourceId', requireAuth, (req: AuthedRequest, res) => {
    const resourceId = Number(req.params.resourceId);
    db.prepare(`DELETE FROM waitlists WHERE resource_id = ? AND user_id = ?`).run(resourceId, req.user!.id);
    res.json({ ok: true });
  });

  router.delete('/recently-viewed', requireAuth, (req: AuthedRequest, res) => {
    db.prepare('DELETE FROM recently_viewed WHERE user_id = ?').run(req.user!.id);
    res.json({ ok: true });
  });

  // ==========================================
  // 5. BORROWING REQUESTS & TRANSACTION LIFECYCLE
  // ==========================================
  router.post('/borrow-requests', requireVerified, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const settings = getPlatformSettings();
    const resourceId = Number(req.body?.resourceId);
    const startDate = sanitizeText(req.body?.startDate, 20);
    const endDate = sanitizeText(req.body?.endDate, 20);
    const intendedUse = sanitizeText(req.body?.intendedUse, 300);
    const message = sanitizeText(req.body?.message, 600);

    const [resource] = hydrateResources('r.id = ?', [resourceId]);
    if (!resource) {
      res.status(404).json({ error: 'Resource not found' });
      return;
    }
    if (resource.ownerId === uid) {
      res.status(400).json({ error: 'You cannot borrow your own resource.' });
      return;
    }
    if (resource.status !== 'available' || resource.availableQty <= 0) {
      res.status(409).json({ error: 'Resource is currently unavailable. You may join the waitlist.' });
      return;
    }

    const startMs = Date.parse(startDate);
    const endMs = Date.parse(endDate);
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) {
      res.status(400).json({ error: 'Select valid borrow and return dates.' });
      return;
    }
    const requestedDays = Math.max(1, Math.ceil((endMs - startMs) / (1000 * 3600 * 24)) + 1);
    const limit = Math.min(resource.maxBorrowDays, settings.maxBorrowDurationDays);
    if (requestedDays > limit) {
      res.status(400).json({ error: `Requested duration (${requestedDays} days) exceeds limit (${limit} days).` });
      return;
    }

    const bookedQty = getBookedQtyForDateRange(resourceId, startDate, endDate);
    if (bookedQty >= resource.quantity) {
      res.status(409).json({
        error: `This resource already has approved bookings overlapping ${startDate} to ${endDate}. Choose different dates or join the waitlist.`,
      });
      return;
    }

    const activeBorrowCount = (
      db
        .prepare(
          `SELECT COUNT(*) as c FROM transactions WHERE borrower_id = ? AND status IN ('reserved','handover_pending','active','return_requested')`
        )
        .get(uid) as { c: number }
    ).c;
    if (activeBorrowCount >= settings.maxActiveBorrowings) {
      res.status(409).json({
        error: `Active borrowing limit (${settings.maxActiveBorrowings}) reached. Return an active item first.`,
      });
      return;
    }

    if (!intendedUse) {
      res.status(400).json({ error: 'Please specify intended academic use.' });
      return;
    }

    const reqId = runInTransaction(() => {
      const r = db
        .prepare(
          `INSERT INTO borrow_requests (resource_id, requester_id, owner_id, start_date, end_date, intended_use, message, status, is_demo)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0)`
        )
        .run(resourceId, uid, resource.ownerId, startDate, endDate, intendedUse, message);
      const id = Number(r.lastInsertRowid);
      createNotification({
        userId: resource.ownerId,
        type: 'new_request',
        title: 'New borrow request',
        body: `${req.user!.fullName} requested "${resource.title}" (${startDate} to ${endDate}).`,
        linkView: 'activity',
        linkId: id,
      });
      writeAuditLog(uid, 'BORROW_REQUEST_CREATED', 'borrow_request', id, { resourceId, requestedDays });
      return id;
    });

    res.status(201).json({ requestId: reqId });
  });

  router.post('/borrow-requests/:id/respond', requireVerified, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const action = sanitizeText(req.body?.action, 30); // accept | reject | suggest_duration | clarify | cancel
    const uid = req.user!.id;

    const br = db.prepare('SELECT * FROM borrow_requests WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!br) {
      res.status(404).json({ error: 'Borrow request not found' });
      return;
    }

    if (action === 'cancel') {
      if (Number(br.requester_id) !== uid) {
        res.status(403).json({ error: 'Only the requester can cancel this pending request.' });
        return;
      }
      if (br.status !== 'pending' && br.status !== 'clarification_requested' && br.status !== 'duration_suggested') {
        res.status(409).json({ error: 'Request has already been finalized and cannot be cancelled.' });
        return;
      }
      db.prepare(
        `UPDATE borrow_requests SET status = 'cancelled', cancellation_reason = ?, cancelled_by = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(sanitizeText(req.body?.reason, 300) || 'Cancelled by borrower', uid, id);
      evaluateAndLogUserFraud(uid);
      res.json({ ok: true });
      return;
    }

    // Owner actions (prevent borrower self-approval!)
    if (Number(br.owner_id) !== uid) {
      res.status(403).json({ error: 'Only the resource owner can approve or respond to this request.' });
      return;
    }
    if (br.status !== 'pending' && br.status !== 'clarification_requested' && br.status !== 'duration_suggested') {
      res.status(409).json({ error: 'Request has already been finalized.' });
      return;
    }

    if (action === 'reject') {
      db.prepare(`UPDATE borrow_requests SET status = 'rejected', updated_at = datetime('now') WHERE id = ?`).run(id);
      createNotification({
        userId: Number(br.requester_id),
        type: 'request_rejected',
        title: 'Borrow request declined',
        body: 'The resource owner declined your borrow request.',
        linkView: 'activity',
        linkId: id,
      });
      res.json({ ok: true });
      return;
    }

    if (action === 'suggest_duration') {
      const suggestedEnd = sanitizeText(req.body?.suggestedEndDate, 20);
      db.prepare(
        `UPDATE borrow_requests SET status = 'duration_suggested', suggested_end_date = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(suggestedEnd, id);
      createNotification({
        userId: Number(br.requester_id),
        type: 'duration_suggested',
        title: 'Owner suggested alternative return date',
        body: `Suggested return date: ${suggestedEnd}.`,
        linkView: 'activity',
        linkId: id,
      });
      res.json({ ok: true });
      return;
    }

    if (action === 'clarify') {
      db.prepare(`UPDATE borrow_requests SET status = 'clarification_requested', updated_at = datetime('now') WHERE id = ?`).run(id);
      createNotification({
        userId: Number(br.requester_id),
        type: 'clarification_requested',
        title: 'Owner requested clarification',
        body: sanitizeText(req.body?.message, 300) || 'Please message the owner with usage details.',
        linkView: 'messages',
        linkId: id,
      });
      res.json({ ok: true });
      return;
    }

    if (action === 'accept') {
      const settings = getPlatformSettings();
      let txResult: { txId: number; txCode: string };
      try {
        txResult = runInTransaction(() => {
          const resource = db.prepare('SELECT * FROM resources WHERE id = ?').get(Number(br.resource_id)) as
            | {
                id: number;
                title: string;
                quantity: number;
                available_qty: number;
                sharing_method: SharingMethod;
                rental_price_per_day: number;
                rental_deposit: number;
              }
            | undefined;
          if (!resource || resource.available_qty < 1) {
            throw new Error('NO_QTY');
          }

          const dueDate = String(br.suggested_end_date || br.end_date);
          const overlappingBooked = getBookedQtyForDateRange(resource.id, String(br.start_date), dueDate);
          if (overlappingBooked >= resource.quantity) {
            throw new Error('DATE_CONFLICT');
          }

          // Atomic decrement prevents concurrent double-reservation
          const dec = db
            .prepare(
              `UPDATE resources
               SET available_qty = available_qty - 1,
                   status = CASE WHEN available_qty - 1 <= 0 THEN 'reserved' ELSE status END,
                   updated_at = datetime('now')
               WHERE id = ? AND available_qty >= 1`
            )
            .run(resource.id);
          if (dec.changes === 0) throw new Error('NO_QTY');

          db.prepare(`UPDATE borrow_requests SET status = 'accepted', updated_at = datetime('now') WHERE id = ?`).run(id);

          const txCode = `TX-${generateShortCode(6)}`;
          const days = Math.max(
            1,
            Math.ceil((Date.parse(dueDate) - Date.parse(String(br.start_date))) / 86_400_000) + 1
          );
          const isRent = resource.sharing_method === 'rent';
          const payAmt = isRent ? resource.rental_price_per_day * days : 0;

          const txRes = db
            .prepare(
              `INSERT INTO transactions (tx_code, type, request_id, resource_id, owner_id, borrower_id, quantity, status, borrow_date, due_date, reservation_expires_at, payment_status, payment_amount, deposit_amount, is_demo)
               VALUES (?, ?, ?, ?, ?, ?, 1, 'reserved', ?, ?, datetime('now', ?), ?, ?, ?, 0)`
            )
            .run(
              txCode,
              resource.sharing_method,
              id,
              resource.id,
              uid,
              Number(br.requester_id),
              String(br.start_date),
              dueDate,
              `+${settings.reservationConfirmationHours} hours`,
              isRent ? 'pending' : 'none',
              payAmt,
              isRent ? resource.rental_deposit : 0
            );
          const txId = Number(txRes.lastInsertRowid);

          db.prepare(
            `INSERT INTO reservations (resource_id, transaction_id, quantity, starts_at, ends_at, confirmation_deadline, status)
             VALUES (?, ?, 1, ?, ?, datetime('now', ?), 'active')`
          ).run(resource.id, txId, String(br.start_date), dueDate, `+${settings.reservationConfirmationHours} hours`);

          createNotification({
            userId: Number(br.requester_id),
            type: 'request_accepted',
            title: 'Borrow request accepted',
            body: `Your request for "${resource.title}" was approved (${txCode}). Complete QR handover within ${settings.reservationConfirmationHours}h.`,
            linkView: 'activity',
            linkId: txId,
          });
          writeAuditLog(uid, 'BORROW_REQUEST_ACCEPTED', 'transaction', txId, { txCode });
          return { txId, txCode };
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg === 'DATE_CONFLICT') {
          res.status(409).json({ error: 'Selected dates conflict with an existing reservation for this resource.' });
          return;
        }
        if (msg === 'NO_QTY') {
          res.status(409).json({ error: 'This resource no longer has available quantity to reserve.' });
          return;
        }
        throw err;
      }

      res.json({ ok: true, ...txResult });
      return;
    }

    res.status(400).json({ error: 'Unknown action' });
  });

  // ==========================================
  // 6. ACTIVITY CENTER, TRANSACTIONS, QR HANDOVER & RETURN
  // ==========================================
  router.get('/activity', requireAuth, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const transactions = hydrateTransactions('t.owner_id = ? OR t.borrower_id = ?', [uid, uid]);
    const incomingRequests = db
      .prepare(
        `SELECT br.*, r.title as resource_title, r.location as resource_location, r.sharing_method,
                u.full_name as requester_name, p.trust_score as requester_trust_score, d.name as requester_department
         FROM borrow_requests br
         JOIN resources r ON r.id = br.resource_id
         JOIN users u ON u.id = br.requester_id
         JOIN user_profiles p ON p.user_id = u.id
         JOIN departments d ON d.id = u.department_id
         WHERE br.owner_id = ?
         ORDER BY br.created_at DESC`
      )
      .all(uid);
    const sentRequests = db
      .prepare(
        `SELECT br.*, r.title as resource_title, r.location as resource_location, r.sharing_method,
                u.full_name as owner_name
         FROM borrow_requests br
         JOIN resources r ON r.id = br.resource_id
         JOIN users u ON u.id = br.owner_id
         WHERE br.requester_id = ?
         ORDER BY br.created_at DESC`
      )
      .all(uid);

    const exchanges = db
      .prepare(
        `SELECT ep.*, rt.title as target_title, up.full_name as proposer_name, uo.full_name as owner_name
         FROM exchange_proposals ep
         JOIN resources rt ON rt.id = ep.target_resource_id
         JOIN users up ON up.id = ep.proposer_id
         JOIN users uo ON uo.id = ep.owner_id
         WHERE ep.proposer_id = ? OR ep.owner_id = ?
         ORDER BY ep.created_at DESC`
      )
      .all(uid, uid);

    const donations = db
      .prepare(
        `SELECT dn.*, r.title as resource_title, r.location, ud.full_name as donor_name, ur.full_name as recipient_name
         FROM donations dn
         JOIN resources r ON r.id = dn.resource_id
         JOIN users ud ON ud.id = dn.donor_id
         JOIN users ur ON ur.id = dn.recipient_id
         WHERE dn.donor_id = ? OR dn.recipient_id = ?
         ORDER BY dn.created_at DESC`
      )
      .all(uid, uid);

    const disputes = db
      .prepare(
        `SELECT dp.*, t.tx_code, r.title as resource_title
         FROM disputes dp
         JOIN transactions t ON t.id = dp.transaction_id
         JOIN resources r ON r.id = t.resource_id
         WHERE dp.opened_by_id = ? OR dp.against_user_id = ?
         ORDER BY dp.created_at DESC`
      )
      .all(uid, uid);

    res.json({ transactions, incomingRequests, sentRequests, exchanges, donations, disputes });
  });

  router.get('/transactions/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const [tx] = hydrateTransactions('t.id = ?', [id]);
    if (!tx) {
      res.status(404).json({ error: 'Transaction not found' });
      return;
    }
    const isAdmin = ['admin', 'super_admin', 'moderator'].includes(req.user!.role);
    if (tx.ownerId !== req.user!.id && tx.borrowerId !== req.user!.id && !isAdmin) {
      res.status(403).json({ error: 'Unauthorized to view this transaction.' });
      return;
    }
    const evidence = db
      .prepare(
        `SELECT te.*, u.full_name as submitted_by_name
         FROM transaction_evidence te JOIN users u ON u.id = te.submitted_by
         WHERE te.transaction_id = ? ORDER BY te.created_at ASC`
      )
      .all(id);
    const extensions = db
      .prepare('SELECT * FROM extensions WHERE transaction_id = ? ORDER BY created_at DESC')
      .all(id);
    const qrHistory = db
      .prepare(
        `SELECT id, purpose, short_code, expires_at, used_at, created_at
         FROM qr_tokens WHERE transaction_id = ? ORDER BY created_at DESC`
      )
      .all(id);
    const reviews = db
      .prepare(
        `SELECT rv.*, u.full_name as reviewer_name
         FROM reviews rv JOIN users u ON u.id = rv.reviewer_id
         WHERE rv.transaction_id = ?`
      )
      .all(id);

    res.json({ transaction: tx, evidence, extensions, qrHistory, reviews });
  });

  // Generate Handover QR (Owner generates -> Borrower scans) OR Return QR (Borrower generates -> Owner scans)
  router.post('/transactions/:id/qr/generate', requireVerified, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const purpose = req.body?.purpose === 'return' ? 'return' : 'handover';
    const uid = req.user!.id;
    const settings = getPlatformSettings();

    const [tx] = hydrateTransactions('t.id = ?', [id]);
    if (!tx) {
      res.status(404).json({ error: 'Transaction not found' });
      return;
    }

    if (purpose === 'handover') {
      if (tx.ownerId !== uid) {
        res.status(403).json({ error: 'Only the resource owner can generate the handover QR code.' });
        return;
      }
      if (tx.status !== 'reserved' && tx.status !== 'handover_pending') {
        res.status(409).json({ error: 'Handover QR can only be generated for reserved transactions.' });
        return;
      }
    } else {
      if (tx.borrowerId !== uid) {
        res.status(403).json({ error: 'Only the borrower can initiate return QR verification.' });
        return;
      }
      if (tx.status !== 'active' && tx.status !== 'return_requested') {
        res.status(409).json({ error: 'Return QR can only be generated for active borrowings.' });
        return;
      }
    }

    const expectedScannerId = purpose === 'handover' ? tx.borrowerId : tx.ownerId;
    const rawToken = generateSecureToken(32);
    const tokenHash = sha256Hex(rawToken);
    const shortCode = generateShortCode(8);
    const expiresMinutes = settings.qrExpirationMinutes || 20;

    runInTransaction(() => {
      // Invalidate any prior unused QR tokens for same transaction & purpose
      db.prepare(
        `UPDATE qr_tokens SET used_at = datetime('now') WHERE transaction_id = ? AND purpose = ? AND used_at IS NULL`
      ).run(id, purpose);

      db.prepare(
        `INSERT INTO qr_tokens (transaction_id, purpose, token_hash, short_code, issued_to_user_id, expected_scanner_id, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, datetime('now', ?))`
      ).run(id, purpose, tokenHash, shortCode, uid, expectedScannerId, `+${expiresMinutes} minutes`);

      if (purpose === 'handover' && tx.status === 'reserved') {
        db.prepare(`UPDATE transactions SET status = 'handover_pending', updated_at = datetime('now') WHERE id = ?`).run(id);
      } else if (purpose === 'return' && tx.status === 'active') {
        db.prepare(`UPDATE transactions SET status = 'return_requested', updated_at = datetime('now') WHERE id = ?`).run(id);
        createNotification({
          userId: tx.ownerId,
          type: 'return_requested',
          title: 'Return requested',
          body: `${tx.borrowerName} initiated QR return for "${tx.resourceTitle}" (${tx.txCode}).`,
          linkView: 'activity',
          linkId: id,
        });
      }

      // Optional handover/return condition checklist saved alongside QR generation
      if (req.body?.conditionRating) {
        db.prepare(
          `INSERT INTO transaction_evidence (transaction_id, phase, submitted_by, condition_rating, defects, accessories_included, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(
          id,
          purpose,
          uid,
          sanitizeText(req.body.conditionRating, 40),
          sanitizeText(req.body.defects, 300),
          sanitizeText(req.body.accessoriesIncluded, 300),
          sanitizeText(req.body.notes, 400)
        );
      }

      writeAuditLog(uid, 'QR_TOKEN_GENERATED', 'transaction', id, { purpose, shortCode });
    });

    // Never encode private PII in QR payload — only opaque token & tx reference
    const qrPayload = JSON.stringify({ v: 1, txId: id, purpose, token: rawToken });
    const qrDataUrl = await QRCode.toDataURL(qrPayload, { width: 240, margin: 2 });
    const expiresAt = new Date(Date.now() + expiresMinutes * 60_000).toISOString();

    res.json({
      txId: id,
      txCode: tx.txCode,
      purpose,
      token: rawToken,
      shortCode,
      qrDataUrl,
      expiresAt,
      expiresMinutes,
    });
  });

  // Verify Handover or Return QR (supports raw QR JSON payload, raw token, or 8-char manual fallback code)
  router.post('/transactions/qr/verify', requireVerified, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    if (!checkRateLimit(`qr-verify:${uid}`, 25, 300_000)) {
      res.status(429).json({ error: 'Too many QR verification attempts. Please wait a few minutes.' });
      return;
    }
    const rawInput = sanitizeText(req.body?.codeOrPayload, 500);
    if (!rawInput) {
      res.status(400).json({ error: 'Provide a scanned QR code or 8-character fallback code.' });
      return;
    }

    let tokenHashToMatch: string | null = null;
    let shortCodeToMatch: string | null = null;

    if (rawInput.toUpperCase().startsWith('CLID-')) {
      res.status(400).json({
        error: 'This is a Public Student ID code, not a single-use handover/return code. Switch to "Add Connection QR" to connect with this peer.',
        errorCode: 'INVALID',
      });
      return;
    }

    if (rawInput.startsWith('{')) {
      try {
        const parsed = JSON.parse(rawInput) as { type?: string; token?: string };
        if (parsed.type === 'CAMPUSLOOP_ID') {
          res.status(400).json({
            error: 'This is a Public Student Profile QR, not a transaction handover/return QR. Switch to "Add Connection QR" to add this classmate.',
            errorCode: 'INVALID',
          });
          return;
        }
        if (parsed.token) tokenHashToMatch = sha256Hex(parsed.token);
      } catch {
        res.status(400).json({ error: 'Malformed QR payload.' });
        return;
      }
    } else if (rawInput.length <= 12) {
      shortCodeToMatch = rawInput.toUpperCase();
    } else {
      tokenHashToMatch = sha256Hex(rawInput);
    }

    const qrRow = (
      tokenHashToMatch
        ? db.prepare('SELECT * FROM qr_tokens WHERE token_hash = ?').get(tokenHashToMatch)
        : db.prepare('SELECT * FROM qr_tokens WHERE short_code = ? ORDER BY id DESC LIMIT 1').get(shortCodeToMatch!)
    ) as Record<string, unknown> | undefined;

    if (!qrRow) {
      writeAuditLog(uid, 'QR_VERIFY_REJECTED_UNKNOWN', 'qr_token', null, { reason: 'Not found' });
      res.status(404).json({ error: 'Invalid QR token or code.', errorCode: 'INVALID' });
      return;
    }

    if (qrRow.used_at) {
      writeAuditLog(uid, 'QR_REPLAY_BLOCKED', 'transaction', Number(qrRow.transaction_id), { qrId: qrRow.id });
      res.status(409).json({
        error: 'This QR code has already been used (single-use replay prevented).',
        errorCode: 'ALREADY_USED',
      });
      return;
    }

    const notExpired = db
      .prepare(`SELECT 1 as ok FROM qr_tokens WHERE id = ? AND datetime(expires_at) > datetime('now')`)
      .get(Number(qrRow.id));
    if (!notExpired) {
      writeAuditLog(uid, 'QR_EXPIRED_REJECTED', 'transaction', Number(qrRow.transaction_id));
      res.status(410).json({
        error: 'QR token has expired. Ask the participant to generate a fresh code.',
        errorCode: 'EXPIRED',
      });
      return;
    }

    if (Number(qrRow.expected_scanner_id) !== uid) {
      writeAuditLog(uid, 'QR_UNAUTHORIZED_SCANNER', 'transaction', Number(qrRow.transaction_id));
      res.status(403).json({
        error: 'You are not the authorized participant to scan this QR code.',
        errorCode: 'UNAUTHORIZED',
      });
      return;
    }

    const txId = Number(qrRow.transaction_id);
    const purpose = String(qrRow.purpose);
    const [tx] = hydrateTransactions('t.id = ?', [txId]);
    if (!tx) {
      res.status(404).json({ error: 'Associated transaction not found.' });
      return;
    }

    const outcome = runInTransaction(() => {
      db.prepare(`UPDATE qr_tokens SET used_at = datetime('now'), used_by_id = ? WHERE id = ?`).run(uid, Number(qrRow.id));

      if (purpose === 'handover') {
        if (tx.status !== 'reserved' && tx.status !== 'handover_pending') {
          throw new Error('INVALID_STATE');
        }
        db.prepare(
          `UPDATE transactions SET status = 'active', handed_over_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
        ).run(txId);
        db.prepare(`UPDATE reservations SET status = 'consumed' WHERE transaction_id = ?`).run(txId);
        db.prepare(
          `UPDATE resources SET status = CASE WHEN available_qty <= 0 THEN 'borrowed' ELSE status END, updated_at = datetime('now') WHERE id = ?`
        ).run(tx.resourceId);

        if (req.body?.conditionRating) {
          db.prepare(
            `INSERT INTO transaction_evidence (transaction_id, phase, submitted_by, condition_rating, defects, accessories_included, notes)
             VALUES (?, 'handover', ?, ?, ?, ?, ?)`
          ).run(
            txId,
            uid,
            sanitizeText(req.body.conditionRating, 40),
            sanitizeText(req.body.defects, 300),
            sanitizeText(req.body.accessoriesIncluded, 300),
            sanitizeText(req.body.notes, 400)
          );
        }

        createNotification({
          userId: tx.ownerId,
          type: 'handover_verified',
          title: 'QR handover verified',
          body: `${tx.borrowerName} verified handover for "${tx.resourceTitle}" (${tx.txCode}).`,
          linkView: 'activity',
          linkId: txId,
        });
        writeAuditLog(uid, 'HANDOVER_VERIFIED', 'transaction', txId, { txCode: tx.txCode });
        return 'active';
      } else {
        if (tx.status !== 'active' && tx.status !== 'return_requested') {
          throw new Error('INVALID_STATE');
        }
        db.prepare(
          `UPDATE transactions
           SET status = 'completed', return_date = date('now'), returned_at = datetime('now'),
               payment_status = CASE WHEN deposit_amount > 0 THEN 'refunded' ELSE payment_status END,
               updated_at = datetime('now')
           WHERE id = ?`
        ).run(txId);
        db.prepare(
          `UPDATE resources
           SET available_qty = MIN(quantity, available_qty + ?),
               status = 'available',
               updated_at = datetime('now')
           WHERE id = ?`
        ).run(tx.quantity, tx.resourceId);

        if (req.body?.conditionRating) {
          db.prepare(
            `INSERT INTO transaction_evidence (transaction_id, phase, submitted_by, condition_rating, defects, accessories_included, notes)
             VALUES (?, 'return', ?, ?, ?, ?, ?)`
          ).run(
            txId,
            uid,
            sanitizeText(req.body.conditionRating, 40),
            sanitizeText(req.body.defects, 300),
            sanitizeText(req.body.accessoriesIncluded, 300),
            sanitizeText(req.body.notes, 400)
          );
        }

        // Notify next waitlisted users
        const waiters = db
          .prepare(`SELECT id, user_id FROM waitlists WHERE resource_id = ? AND status = 'waiting' ORDER BY created_at ASC LIMIT 2`)
          .all(tx.resourceId) as Array<{ id: number; user_id: number }>;
        for (const w of waiters) {
          db.prepare(`UPDATE waitlists SET status = 'notified' WHERE id = ?`).run(w.id);
          createNotification({
            userId: w.user_id,
            type: 'waitlist_available',
            title: 'Waitlisted resource returned',
            body: `"${tx.resourceTitle}" has been returned and is now available.`,
            linkView: 'explore',
            linkId: tx.resourceId,
          });
        }

        recalculateUserTrustScore(tx.borrowerId, `Completed verified return (${tx.txCode})`, 'return', txId);
        recalculateUserTrustScore(tx.ownerId, `Completed lending cycle (${tx.txCode})`, 'activity', txId);

        createNotification({
          userId: tx.borrowerId,
          type: 'return_confirmed',
          title: 'Return verified & completed',
          body: `${tx.ownerName} confirmed return of "${tx.resourceTitle}". Leave a verified review!`,
          linkView: 'activity',
          linkId: txId,
        });
        writeAuditLog(uid, 'RETURN_VERIFIED', 'transaction', txId, { txCode: tx.txCode });
        return 'completed';
      }
    });

    const [updatedTx] = hydrateTransactions('t.id = ?', [txId]);
    res.json({ ok: true, purpose, newStatus: outcome, transaction: updatedTx });
  });

  // Borrowing Extensions
  router.post('/transactions/:id/extensions', requireVerified, (req: AuthedRequest, res) => {
    const txId = Number(req.params.id);
    const newDueDate = sanitizeText(req.body?.newDueDate, 20);
    const reason = sanitizeText(req.body?.reason, 300);
    const settings = getPlatformSettings();
    if (!settings.allowExtensions) {
      res.status(403).json({ error: 'Extensions are currently disabled by campus administration.' });
      return;
    }
    const [tx] = hydrateTransactions('t.id = ?', [txId]);
    if (!tx || tx.borrowerId !== req.user!.id || tx.status !== 'active') {
      res.status(400).json({ error: 'Only the borrower of an active transaction can request an extension.' });
      return;
    }
    if (!newDueDate || newDueDate <= tx.dueDate) {
      res.status(400).json({ error: 'New due date must be after the current due date.' });
      return;
    }

    // Check conflicting future reservations & bookings against total quantity
    const resRow = db.prepare('SELECT quantity FROM resources WHERE id = ?').get(tx.resourceId) as
      | { quantity: number }
      | undefined;
    const totalQty = resRow?.quantity ?? 1;
    const conflictCount = getBookedQtyForDateRange(tx.resourceId, tx.borrowDate, newDueDate, tx.id);
    if (conflictCount >= totalQty) {
      res.status(409).json({ error: 'Extension conflicts with another approved reservation.' });
      return;
    }

    db.prepare(
      `INSERT INTO extensions (transaction_id, requested_by, previous_due_date, new_due_date, reason)
       VALUES (?, ?, ?, ?, ?)`
    ).run(txId, req.user!.id, tx.dueDate, newDueDate, reason || 'Need additional lab/exam time');

    createNotification({
      userId: tx.ownerId,
      type: 'extension_requested',
      title: 'Extension requested',
      body: `${tx.borrowerName} asked to extend "${tx.resourceTitle}" due date to ${newDueDate}.`,
      linkView: 'activity',
      linkId: txId,
    });
    res.status(201).json({ ok: true });
  });

  router.post('/extensions/:extId/respond', requireVerified, (req: AuthedRequest, res) => {
    const extId = Number(req.params.extId);
    const approve = Boolean(req.body?.approve);
    const ext = db.prepare('SELECT * FROM extensions WHERE id = ?').get(extId) as Record<string, unknown> | undefined;
    if (!ext) {
      res.status(404).json({ error: 'Extension request not found.' });
      return;
    }
    const [tx] = hydrateTransactions('t.id = ?', [Number(ext.transaction_id)]);
    if (!tx || tx.ownerId !== req.user!.id) {
      res.status(403).json({ error: 'Only the owner can approve or reject extensions.' });
      return;
    }

    if (approve) {
      const resRow = db.prepare('SELECT quantity FROM resources WHERE id = ?').get(tx.resourceId) as
        | { quantity: number }
        | undefined;
      const totalQty = resRow?.quantity ?? 1;
      const conflictCount = getBookedQtyForDateRange(tx.resourceId, tx.borrowDate, String(ext.new_due_date), tx.id);
      if (conflictCount >= totalQty) {
        res.status(409).json({ error: 'Cannot approve extension because another booking overlaps the requested dates.' });
        return;
      }
    }

    runInTransaction(() => {
      db.prepare(
        `UPDATE extensions SET status = ?, reviewed_by = ?, reviewed_at = datetime('now') WHERE id = ?`
      ).run(approve ? 'approved' : 'rejected', req.user!.id, extId);
      if (approve) {
        db.prepare(`UPDATE transactions SET due_date = ?, updated_at = datetime('now') WHERE id = ?`).run(
          String(ext.new_due_date),
          tx.id
        );
        db.prepare(`UPDATE reservations SET ends_at = ? WHERE transaction_id = ?`).run(String(ext.new_due_date), tx.id);
      }
      createNotification({
        userId: tx.borrowerId,
        type: approve ? 'extension_approved' : 'extension_rejected',
        title: approve ? 'Extension approved' : 'Extension declined',
        body: approve
          ? `Due date for "${tx.resourceTitle}" updated to ${ext.new_due_date}.`
          : `Owner declined extension request for "${tx.resourceTitle}".`,
        linkView: 'activity',
        linkId: tx.id,
      });
    });
    res.json({ ok: true });
  });

  // Cancel active/reserved transaction
  router.post('/transactions/:id/cancel', requireAuth, (req: AuthedRequest, res) => {
    const txId = Number(req.params.id);
    const [tx] = hydrateTransactions('t.id = ?', [txId]);
    if (!tx || (tx.ownerId !== req.user!.id && tx.borrowerId !== req.user!.id)) {
      res.status(403).json({ error: 'Unauthorized.' });
      return;
    }
    if (tx.status !== 'reserved' && tx.status !== 'handover_pending') {
      res.status(409).json({ error: 'Active transactions that have already been handed over must use Return or Dispute.' });
      return;
    }
    runInTransaction(() => {
      db.prepare(`UPDATE transactions SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?`).run(txId);
      db.prepare(`UPDATE reservations SET status = 'released' WHERE transaction_id = ?`).run(txId);
      db.prepare(
        `UPDATE resources SET available_qty = MIN(quantity, available_qty + ?), status = 'available', updated_at = datetime('now') WHERE id = ?`
      ).run(tx.quantity, tx.resourceId);
      writeAuditLog(req.user!.id, 'TRANSACTION_CANCELLED', 'transaction', txId, {
        reason: sanitizeText(req.body?.reason, 200),
      });
    });
    res.json({ ok: true });
  });

  // Sandbox Rental Payment Step (only when rentalsEnabled)
  router.post('/transactions/:id/pay-sandbox', requireVerified, (req: AuthedRequest, res) => {
    const txId = Number(req.params.id);
    const [tx] = hydrateTransactions('t.id = ?', [txId]);
    if (!tx || tx.borrowerId !== req.user!.id) {
      res.status(403).json({ error: 'Only the borrower can confirm sandbox rental deposit.' });
      return;
    }
    db.prepare(`UPDATE transactions SET payment_status = 'successful', updated_at = datetime('now') WHERE id = ?`).run(txId);
    writeAuditLog(req.user!.id, 'SANDBOX_PAYMENT_RECORDED', 'transaction', txId, { amount: tx.paymentAmount + tx.depositAmount });
    res.json({ ok: true });
  });

  // Verified Reviews
  router.post('/transactions/:id/reviews', requireVerified, (req: AuthedRequest, res) => {
    const txId = Number(req.params.id);
    const uid = req.user!.id;
    const [tx] = hydrateTransactions('t.id = ?', [txId]);
    if (!tx || tx.status !== 'completed') {
      res.status(400).json({ error: 'Reviews can only be submitted after transaction completion.' });
      return;
    }
    if (tx.ownerId !== uid && tx.borrowerId !== uid) {
      res.status(403).json({ error: 'Only transaction participants can submit a review.' });
      return;
    }
    const revieweeId = tx.ownerId === uid ? tx.borrowerId : tx.ownerId;
    const communication = Math.max(1, Math.min(5, Number(req.body?.communication || 5)));
    const reliability = Math.max(1, Math.min(5, Number(req.body?.reliability || 5)));
    const accuracy = Math.max(1, Math.min(5, Number(req.body?.accuracy || 5)));
    const overall = Math.max(1, Math.min(5, Number(req.body?.overall || 5)));
    const comment = sanitizeText(req.body?.comment, 500);

    try {
      db.prepare(
        `INSERT INTO reviews (transaction_id, reviewer_id, reviewee_id, communication, reliability, accuracy, overall, comment)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(txId, uid, revieweeId, communication, reliability, accuracy, overall, comment);
    } catch {
      res.status(409).json({ error: 'You have already reviewed this transaction.' });
      return;
    }

    const updatedScore = recalculateUserTrustScore(revieweeId, `Verified review (${overall}/5) on ${tx.txCode}`, 'rating', txId);
    createNotification({
      userId: revieweeId,
      type: 'new_review',
      title: 'New verified review',
      body: `${req.user!.fullName} rated your transaction ${overall}/5.`,
      linkView: 'profile',
      linkId: txId,
    });
    res.status(201).json({ ok: true, revieweeTrustScore: updatedScore });
  });

  // ==========================================
  // 7. EXCHANGES & DONATIONS
  // ==========================================
  router.post('/exchanges/propose', requireVerified, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const targetResourceId = Number(req.body?.targetResourceId);
    const offeredResourceIds = Array.isArray(req.body?.offeredResourceIds)
      ? req.body.offeredResourceIds.map(Number).filter(Boolean)
      : [];
    const message = sanitizeText(req.body?.message, 500);

    const [target] = hydrateResources('r.id = ?', [targetResourceId]);
    if (!target || target.ownerId === uid) {
      res.status(400).json({ error: 'Invalid target resource for exchange.' });
      return;
    }
    if (offeredResourceIds.length === 0) {
      res.status(400).json({ error: 'Select at least one of your resources to offer.' });
      return;
    }

    const r = db
      .prepare(
        `INSERT INTO exchange_proposals (target_resource_id, proposer_id, owner_id, offered_resource_ids_json, message, status, expires_at, is_demo)
         VALUES (?, ?, ?, ?, ?, 'pending', datetime('now', '+7 days'), 0)`
      )
      .run(targetResourceId, uid, target.ownerId, JSON.stringify(offeredResourceIds), message);

    createNotification({
      userId: target.ownerId,
      type: 'exchange_proposal',
      title: 'New exchange proposal',
      body: `${req.user!.fullName} proposed an exchange for "${target.title}".`,
      linkView: 'activity',
      linkId: Number(r.lastInsertRowid),
    });
    res.status(201).json({ proposalId: Number(r.lastInsertRowid) });
  });

  router.post('/exchanges/:id/respond', requireVerified, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const action = sanitizeText(req.body?.action, 30); // accept | reject | counteroffer
    const uid = req.user!.id;
    const prop = db.prepare('SELECT * FROM exchange_proposals WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!prop) {
      res.status(404).json({ error: 'Exchange proposal not found.' });
      return;
    }

    const isOwner = Number(prop.owner_id) === uid;
    const isProposer = Number(prop.proposer_id) === uid;
    if (!isOwner && !isProposer) {
      res.status(403).json({ error: 'Unauthorized.' });
      return;
    }

    if (['accepted', 'rejected'].includes(String(prop.status))) {
      res.status(409).json({ error: 'This exchange proposal has already been finalized.' });
      return;
    }

    if (action === 'reject') {
      db.prepare(`UPDATE exchange_proposals SET status = 'rejected' WHERE id = ?`).run(id);
      res.json({ ok: true });
      return;
    }

    if (action === 'counteroffer') {
      const counterIds = Array.isArray(req.body?.counterResourceIds) ? req.body.counterResourceIds.map(Number) : [];
      const counterMsg = sanitizeText(req.body?.message, 400);
      db.prepare(
        `UPDATE exchange_proposals SET status = 'counteroffered', counter_resource_ids_json = ?, counter_message = ? WHERE id = ?`
      ).run(JSON.stringify(counterIds), counterMsg, id);
      createNotification({
        userId: isOwner ? Number(prop.proposer_id) : Number(prop.owner_id),
        type: 'counteroffer_received',
        title: 'Exchange counteroffer received',
        body: counterMsg || 'Counteroffer details updated.',
        linkView: 'activity',
        linkId: id,
      });
      res.json({ ok: true });
      return;
    }

    if (action === 'accept') {
      if (prop.status === 'pending' && !isOwner) {
        res.status(403).json({ error: 'Only the resource owner can accept a pending exchange proposal.' });
        return;
      }
      const txId = runInTransaction(() => {
        db.prepare(`UPDATE exchange_proposals SET status = 'accepted' WHERE id = ?`).run(id);
        const txCode = `EX-${generateShortCode(6)}`;
        const txRes = db
          .prepare(
            `INSERT INTO transactions (tx_code, type, resource_id, owner_id, borrower_id, quantity, status, borrow_date, due_date, reservation_expires_at, is_demo)
             VALUES (?, 'exchange', ?, ?, ?, 1, 'reserved', date('now'), date('now', '+14 days'), datetime('now', '+24 hours'), 0)`
          )
          .run(txCode, Number(prop.target_resource_id), Number(prop.owner_id), Number(prop.proposer_id));
        const newTxId = Number(txRes.lastInsertRowid);
        db.prepare(
          `INSERT INTO exchanges (proposal_id, transaction_id, initiator_id, counterparty_id, status)
           VALUES (?, ?, ?, ?, 'pending')`
        ).run(id, newTxId, Number(prop.proposer_id), Number(prop.owner_id));
        createNotification({
          userId: isOwner ? Number(prop.proposer_id) : Number(prop.owner_id),
          type: 'exchange_accepted',
          title: 'Exchange accepted',
          body: `Exchange ${txCode} is reserved for QR verification.`,
          linkView: 'activity',
          linkId: newTxId,
        });
        return newTxId;
      });
      res.json({ ok: true, txId });
      return;
    }

    res.status(400).json({ error: 'Unknown action.' });
  });

  router.post('/donations/request', requireVerified, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const resourceId = Number(req.body?.resourceId);
    const [resource] = hydrateResources('r.id = ?', [resourceId]);
    if (!resource || resource.sharingMethod !== 'donate' || resource.availableQty < 1) {
      res.status(400).json({ error: 'Donation item is not available.' });
      return;
    }
    if (resource.ownerId === uid) {
      res.status(400).json({ error: 'Cannot request your own donation.' });
      return;
    }
    const existing = db
      .prepare(`SELECT id FROM donations WHERE resource_id = ? AND status IN ('requested','reserved')`)
      .get(resourceId);
    if (existing) {
      res.status(409).json({ error: 'This donation is already reserved by another student.' });
      return;
    }
    const dRes = db
      .prepare(
        `INSERT INTO donations (resource_id, donor_id, recipient_id, pickup_instructions, acknowledgment, status, is_demo)
         VALUES (?, ?, ?, ?, ?, 'requested', 0)`
      )
      .run(resourceId, resource.ownerId, uid, resource.specialInstructions, sanitizeText(req.body?.message, 300));
    createNotification({
      userId: resource.ownerId,
      type: 'donation_request',
      title: 'Donation request received',
      body: `${req.user!.fullName} requested your free donation "${resource.title}".`,
      linkView: 'activity',
      linkId: Number(dRes.lastInsertRowid),
    });
    res.status(201).json({ donationId: Number(dRes.lastInsertRowid) });
  });

  router.post('/donations/:id/approve', requireVerified, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const dn = db.prepare('SELECT * FROM donations WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!dn || Number(dn.donor_id) !== req.user!.id) {
      res.status(403).json({ error: 'Only the donor can approve this donation.' });
      return;
    }
    const txId = runInTransaction(() => {
      const dec = db
        .prepare(
          `UPDATE resources SET available_qty = available_qty - 1, status = CASE WHEN available_qty - 1 <= 0 THEN 'reserved' ELSE status END WHERE id = ? AND available_qty >= 1`
        )
        .run(Number(dn.resource_id));
      if (dec.changes === 0) throw new Error('NO_QTY');

      const txCode = `DN-${generateShortCode(6)}`;
      const txRes = db
        .prepare(
          `INSERT INTO transactions (tx_code, type, resource_id, owner_id, borrower_id, quantity, status, borrow_date, due_date, reservation_expires_at, is_demo)
           VALUES (?, 'donate', ?, ?, ?, 1, 'reserved', date('now'), date('now', '+30 days'), datetime('now', '+48 hours'), 0)`
        )
        .run(txCode, Number(dn.resource_id), Number(dn.donor_id), Number(dn.recipient_id));
      const newTxId = Number(txRes.lastInsertRowid);
      db.prepare(`UPDATE donations SET status = 'reserved', transaction_id = ? WHERE id = ?`).run(newTxId, id);
      createNotification({
        userId: Number(dn.recipient_id),
        type: 'donation_approved',
        title: 'Donation reserved',
        body: `Your donation pickup (${txCode}) is approved! Complete QR confirmation at pickup.`,
        linkView: 'activity',
        linkId: newTxId,
      });
      return newTxId;
    });
    res.json({ ok: true, txId });
  });

  // ==========================================
  // 8. IN-APP MESSAGING & NOTIFICATIONS
  // ==========================================
  router.get('/conversations', requireAuth, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const convs = db
      .prepare(
        `SELECT c.*, ua.full_name as a_name, ub.full_name as b_name, r.title as resource_title,
                (SELECT body FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) as last_message,
                (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.sender_id != ? AND m.read_at IS NULL) as unread_count
         FROM conversations c
         JOIN users ua ON ua.id = c.participant_a_id
         JOIN users ub ON ub.id = c.participant_b_id
         LEFT JOIN resources r ON r.id = c.resource_id
         WHERE c.participant_a_id = ? OR c.participant_b_id = ?
         ORDER BY c.updated_at DESC`
      )
      .all(uid, uid, uid);
    res.json({ conversations: convs });
  });

  router.post('/conversations/start', requireAuth, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const otherUserId = Number(req.body?.otherUserId);
    const resourceId = req.body?.resourceId ? Number(req.body.resourceId) : null;
    if (!otherUserId || otherUserId === uid) {
      res.status(400).json({ error: 'Invalid recipient.' });
      return;
    }
    const existing = db
      .prepare(
        `SELECT id FROM conversations
         WHERE ((participant_a_id = ? AND participant_b_id = ?) OR (participant_a_id = ? AND participant_b_id = ?))
           AND (resource_id IS ? OR ? IS NULL)`
      )
      .get(uid, otherUserId, otherUserId, uid, resourceId, resourceId) as { id: number } | undefined;

    if (existing) {
      res.json({ conversationId: existing.id });
      return;
    }
    const r = db
      .prepare(
        `INSERT INTO conversations (resource_id, participant_a_id, participant_b_id) VALUES (?, ?, ?)`
      )
      .run(resourceId, uid, otherUserId);
    res.status(201).json({ conversationId: Number(r.lastInsertRowid) });
  });

  router.get('/conversations/:id/messages', requireAuth, (req: AuthedRequest, res) => {
    const convId = Number(req.params.id);
    const uid = req.user!.id;
    const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(convId) as
      | Record<string, unknown>
      | undefined;
    if (!conv || (Number(conv.participant_a_id) !== uid && Number(conv.participant_b_id) !== uid)) {
      res.status(403).json({ error: 'Unauthorized.' });
      return;
    }
    db.prepare(
      `UPDATE messages SET read_at = datetime('now') WHERE conversation_id = ? AND sender_id != ? AND read_at IS NULL`
    ).run(convId, uid);
    const messages = db
      .prepare(
        `SELECT m.*, u.full_name as sender_name
         FROM messages m JOIN users u ON u.id = m.sender_id
         WHERE m.conversation_id = ? ORDER BY m.created_at ASC`
      )
      .all(convId);
    res.json({ conversation: conv, messages });
  });

  router.post('/conversations/:id/messages', requireAuth, (req: AuthedRequest, res) => {
    const convId = Number(req.params.id);
    const uid = req.user!.id;
    if (!checkRateLimit(`msg:${uid}`, 25, 60_000)) {
      res.status(429).json({ error: 'Messaging rate limit exceeded. Please slow down.' });
      return;
    }
    const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(convId) as
      | Record<string, unknown>
      | undefined;
    if (!conv || (Number(conv.participant_a_id) !== uid && Number(conv.participant_b_id) !== uid)) {
      res.status(403).json({ error: 'Unauthorized.' });
      return;
    }
    if (conv.blocked_by_id) {
      res.status(403).json({ error: 'Messaging is disabled in a blocked conversation.' });
      return;
    }
    const body = sanitizeText(req.body?.body, 1500);
    if (!body) {
      res.status(400).json({ error: 'Message body cannot be empty.' });
      return;
    }

    const r = db.prepare('INSERT INTO messages (conversation_id, sender_id, body) VALUES (?, ?, ?)').run(convId, uid, body);
    db.prepare(`UPDATE conversations SET updated_at = datetime('now') WHERE id = ?`).run(convId);

    const otherId = Number(conv.participant_a_id) === uid ? Number(conv.participant_b_id) : Number(conv.participant_a_id);
    createNotification({
      userId: otherId,
      type: 'new_message',
      title: `New message from ${req.user!.fullName}`,
      body: body.slice(0, 110),
      linkView: 'messages',
      linkId: convId,
    });
    res.status(201).json({ id: Number(r.lastInsertRowid) });
  });

  router.post('/conversations/:id/block', requireAuth, (req: AuthedRequest, res) => {
    const convId = Number(req.params.id);
    const uid = req.user!.id;
    const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(convId) as Record<string, unknown> | undefined;
    if (!conv || (Number(conv.participant_a_id) !== uid && Number(conv.participant_b_id) !== uid)) {
      res.status(403).json({ error: 'Unauthorized.' });
      return;
    }
    db.prepare('UPDATE conversations SET blocked_by_id = ? WHERE id = ?').run(uid, convId);
    res.json({ ok: true });
  });

  router.post('/conversations/:id/unblock', requireAuth, (req: AuthedRequest, res) => {
    const convId = Number(req.params.id);
    const uid = req.user!.id;
    const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(convId) as Record<string, unknown> | undefined;
    if (!conv || (Number(conv.participant_a_id) !== uid && Number(conv.participant_b_id) !== uid)) {
      res.status(403).json({ error: 'Unauthorized.' });
      return;
    }
    if (conv.blocked_by_id && Number(conv.blocked_by_id) !== uid) {
      res.status(403).json({ error: 'Only the student who blocked this thread can unblock it.' });
      return;
    }
    db.prepare('UPDATE conversations SET blocked_by_id = NULL WHERE id = ?').run(convId);
    res.json({ ok: true });
  });

  router.get('/notifications', requireAuth, (req: AuthedRequest, res) => {
    const rows = db
      .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(req.user!.id);
    const unread = (
      db.prepare('SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND read_at IS NULL').get(req.user!.id) as {
        c: number;
      }
    ).c;
    const prefsRow = db
      .prepare('SELECT prefs_json FROM notification_preferences WHERE user_id = ?')
      .get(req.user!.id) as { prefs_json: string } | undefined;
    res.json({
      notifications: rows,
      unreadCount: unread,
      preferences: prefsRow
        ? JSON.parse(prefsRow.prefs_json)
        : { requests: true, reminders: true, messages: true, savedSearches: true },
    });
  });

  router.post('/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    db.prepare(`UPDATE notifications SET read_at = datetime('now') WHERE id = ? AND user_id = ? AND read_at IS NULL`).run(
      id,
      req.user!.id
    );
    res.json({ ok: true });
  });

  router.post('/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
    db.prepare(`UPDATE notifications SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL`).run(
      req.user!.id
    );
    res.json({ ok: true });
  });

  router.post('/notifications/preferences', requireAuth, (req: AuthedRequest, res) => {
    db.prepare(
      `INSERT INTO notification_preferences (user_id, prefs_json) VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET prefs_json = excluded.prefs_json`
    ).run(req.user!.id, JSON.stringify(req.body ?? {}));
    res.json({ ok: true });
  });

  // Support Center & Help Tickets
  router.get('/support/tickets', requireAuth, (req: AuthedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT id, user_id as userId, category, subject, message, status, response, created_at as createdAt, updated_at as updatedAt
         FROM support_tickets WHERE user_id = ? ORDER BY created_at DESC LIMIT 30`
      )
      .all(req.user!.id);
    res.json({ tickets: rows });
  });

  router.post('/support/tickets', requireAuth, (req: AuthedRequest, res) => {
    const category = sanitizeText(req.body?.category, 60) || 'general';
    const subject = sanitizeText(req.body?.subject, 140);
    const message = sanitizeText(req.body?.message, 1500);
    if (subject.length < 4 || message.length < 10) {
      res.status(400).json({ error: 'Please provide a clear subject and detailed message (min 10 chars).' });
      return;
    }
    const r = db
      .prepare(
        `INSERT INTO support_tickets (user_id, category, subject, message, status, updated_at)
         VALUES (?, ?, ?, ?, 'open', datetime('now'))`
      )
      .run(req.user!.id, category, subject, message);
    writeAuditLog(req.user!.id, 'SUPPORT_TICKET_CREATED', 'support_ticket', Number(r.lastInsertRowid), { category });
    res.status(201).json({
      ticket: {
        id: Number(r.lastInsertRowid),
        userId: req.user!.id,
        category,
        subject,
        message,
        status: 'open',
        response: '',
      },
    });
  });

  // ==========================================
  // 9. REPORTS, DISPUTES & APPEALS
  // ==========================================
  router.post('/disputes', requireAuth, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const transactionId = Number(req.body?.transactionId);
    const reason = sanitizeText(req.body?.reason, 800);
    const [tx] = hydrateTransactions('t.id = ?', [transactionId]);
    if (!tx || (tx.ownerId !== uid && tx.borrowerId !== uid)) {
      res.status(403).json({ error: 'Only transaction participants can open a dispute.' });
      return;
    }
    if (reason.length < 8) {
      res.status(400).json({ error: 'Please describe the issue (min 8 chars).' });
      return;
    }
    const againstUserId = tx.ownerId === uid ? tx.borrowerId : tx.ownerId;
    const caseCode = `CASE-${new Date().getFullYear()}-${generateShortCode(4)}`;
    const evidence = Array.isArray(req.body?.evidence) ? req.body.evidence.map(String) : [];

    const id = runInTransaction(() => {
      const r = db
        .prepare(
          `INSERT INTO disputes (case_code, transaction_id, opened_by_id, against_user_id, reason, evidence_json, priority, status)
           VALUES (?, ?, ?, ?, ?, ?, 'high', 'open')`
        )
        .run(caseCode, transactionId, uid, againstUserId, reason, JSON.stringify(evidence));
      db.prepare(`UPDATE transactions SET status = 'disputed', updated_at = datetime('now') WHERE id = ?`).run(
        transactionId
      );
      createNotification({
        userId: againstUserId,
        type: 'dispute_opened',
        title: `Dispute opened (${caseCode})`,
        body: `A dispute was filed on transaction ${tx.txCode} and queued for moderator review.`,
        linkView: 'activity',
        linkId: transactionId,
      });
      writeAuditLog(uid, 'DISPUTE_OPENED', 'dispute', Number(r.lastInsertRowid), { caseCode });
      return Number(r.lastInsertRowid);
    });
    res.status(201).json({ disputeId: id, caseCode });
  });

  router.post('/reports', requireAuth, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const subjectType = ['listing', 'user', 'message', 'review', 'transaction'].includes(req.body?.subjectType)
      ? req.body.subjectType
      : 'listing';
    const subjectId = Number(req.body?.subjectId);
    const category = sanitizeText(req.body?.category, 80) || 'General Concern';
    const reason = sanitizeText(req.body?.reason, 800);
    if (!subjectId || reason.length < 8) {
      res.status(400).json({ error: 'Subject ID and detailed reason are required.' });
      return;
    }
    const caseCode = `REP-${new Date().getFullYear()}-${generateShortCode(4)}`;
    const r = db
      .prepare(
        `INSERT INTO reports (case_code, submitted_by_id, subject_type, subject_id, category, reason, status)
         VALUES (?, ?, ?, ?, ?, ?, 'open')`
      )
      .run(caseCode, uid, subjectType, subjectId, category, reason);
    res.status(201).json({ reportId: Number(r.lastInsertRowid), caseCode });
  });

  router.post('/disputes/:id/appeal', requireAuth, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const appealReason = sanitizeText(req.body?.appealReason, 600);
    const dp = db.prepare('SELECT * FROM disputes WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!dp || (Number(dp.opened_by_id) !== req.user!.id && Number(dp.against_user_id) !== req.user!.id)) {
      res.status(403).json({ error: 'Unauthorized to appeal this dispute.' });
      return;
    }
    db.prepare(`UPDATE disputes SET status = 'appealed', appeal_reason = ?, updated_at = datetime('now') WHERE id = ?`).run(
      appealReason,
      id
    );
    res.json({ ok: true });
  });

  // ==========================================
  // 10. MODERATOR & ADMINISTRATOR PORTALS
  // ==========================================
  router.get(
    '/admin/overview',
    requireRoles('admin', 'super_admin', 'moderator', 'dept_coordinator'),
    (_req, res) => {
      const kpis = {
        totalUsers: (db.prepare(`SELECT COUNT(*) as c FROM users`).get() as { c: number }).c,
        registeredStudents: (db.prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'student'`).get() as { c: number }).c,
        verifiedStudents: (
          db.prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'student' AND verification_status = 'verified'`).get() as {
            c: number;
          }
        ).c,
        pendingVerifications: (
          db.prepare(`SELECT COUNT(*) as c FROM users WHERE verification_status IN ('pending','unverified')`).get() as {
            c: number;
          }
        ).c,
        totalResources: (db.prepare(`SELECT COUNT(*) as c FROM resources WHERE status != 'archived'`).get() as { c: number }).c,
        availableResources: (db.prepare(`SELECT COUNT(*) as c FROM resources WHERE status = 'available'`).get() as { c: number }).c,
        activeBorrowings: (
          db
            .prepare(`SELECT COUNT(*) as c FROM transactions WHERE status IN ('reserved','handover_pending','active','return_requested')`)
            .get() as { c: number }
        ).c,
        completedTransactions: (db.prepare(`SELECT COUNT(*) as c FROM transactions WHERE status = 'completed'`).get() as { c: number }).c,
        overdueTransactions: (
          db
            .prepare(`SELECT COUNT(*) as c FROM transactions WHERE status IN ('active','return_requested') AND date(due_date) < date('now')`)
            .get() as { c: number }
        ).c,
        pendingRequests: (db.prepare(`SELECT COUNT(*) as c FROM borrow_requests WHERE status = 'pending'`).get() as { c: number }).c,
        openDisputes: (
          db.prepare(`SELECT COUNT(*) as c FROM disputes WHERE status NOT IN ('resolved','closed')`).get() as { c: number }
        ).c,
        openFraudAlerts: (db.prepare(`SELECT COUNT(*) as c FROM fraud_alerts WHERE status IN ('open','reviewing')`).get() as { c: number }).c,
        openSupportTickets: (db.prepare(`SELECT COUNT(*) as c FROM support_tickets WHERE status != 'resolved'`).get() as { c: number }).c,
      };

      const monthlyActivity = db
        .prepare(
          `SELECT period_date as period,
                  SUM(request_count) as requests,
                  SUM(completed_count) as completed
           FROM demand_records
           GROUP BY period_date
           ORDER BY period_date ASC`
        )
        .all();

      const recentAuditLogs = db
        .prepare(
          `SELECT al.id, al.action, al.target_type, al.created_at, u.full_name as actor_name
           FROM audit_logs al LEFT JOIN users u ON u.id = al.actor_id
           ORDER BY al.id DESC LIMIT 12`
        )
        .all();

      const categoryUtilization = db
        .prepare(
          `SELECT c.name as category, COUNT(r.id) as listings,
                  (SELECT COUNT(*) FROM transactions t JOIN resources r2 ON r2.id = t.resource_id WHERE r2.category_id = c.id) as transactions
           FROM resource_categories c
           LEFT JOIN resources r ON r.category_id = c.id AND r.status != 'archived'
           GROUP BY c.id
           ORDER BY transactions DESC, listings DESC`
        )
        .all();

      const departmentParticipation = db
        .prepare(
          `SELECT d.name as department, COUNT(u.id) as students,
                  (SELECT COUNT(*) FROM resources r JOIN users u2 ON u2.id = r.owner_id WHERE u2.department_id = d.id) as listings
           FROM departments d
           LEFT JOIN users u ON u.department_id = d.id AND u.role = 'student'
           GROUP BY d.id`
        )
        .all();

      // Demand Forecast computed from real historical demand_records
      const categoriesWithHistory = db
        .prepare('SELECT DISTINCT c.id, c.name FROM demand_records dr JOIN resource_categories c ON c.id = dr.category_id')
        .all() as Array<{ id: number; name: string }>;

      const demandForecasts = categoriesWithHistory.map((cat) => {
        const pts = db
          .prepare(
            `SELECT period_date as periodDate, request_count as requestCount, completed_count as completedCount, is_exam_period as isExamPeriod
             FROM demand_records WHERE category_id = ? ORDER BY period_date ASC`
          )
          .all(cat.id) as Array<{ periodDate: string; requestCount: number; completedCount: number; isExamPeriod: number }>;
        const formatted = pts.map((p) => ({
          periodDate: p.periodDate,
          requestCount: Number(p.requestCount),
          completedCount: Number(p.completedCount),
          isExamPeriod: Boolean(p.isExamPeriod),
        }));
        const forecast = forecastDemand(formatted, true);
        return {
          categoryId: cat.id,
          categoryName: cat.name,
          history: formatted,
          forecast,
        };
      });

      // Sustainability & Impact estimate
      const completedDonations = (
        db.prepare(`SELECT COUNT(*) as c FROM transactions WHERE type = 'donate' AND status = 'completed'`).get() as {
          c: number;
        }
      ).c;
      const totalRefVal = (
        db
          .prepare(
            `SELECT COALESCE(SUM(c.reference_price_inr), 0) as total
             FROM transactions t
             JOIN resources r ON r.id = t.resource_id
             JOIN resource_categories c ON c.id = r.category_id
             WHERE t.status = 'completed'`
          )
          .get() as { total: number }
      ).total;
      const sustainability = estimateSustainabilityImpact(kpis.completedTransactions, completedDonations, totalRefVal);

      res.json({
        kpis,
        monthlyActivity,
        recentAuditLogs,
        categoryUtilization,
        departmentParticipation,
        demandForecasts,
        sustainability,
      });
    }
  );

  router.get('/admin/users', requireRoles('admin', 'super_admin', 'moderator', 'dept_coordinator'), (_req, res) => {
    const users = db
      .prepare(
        `SELECT u.id, u.full_name, u.email, u.role, u.verification_status, u.email_verified, u.is_demo, u.created_at,
                d.name as department_name, p.student_id, p.academic_year, p.trust_score
         FROM users u
         JOIN departments d ON d.id = u.department_id
         JOIN user_profiles p ON p.user_id = u.id
         ORDER BY CASE WHEN u.verification_status = 'pending' THEN 0 ELSE 1 END, u.id ASC`
      )
      .all();
    res.json({ users });
  });

  router.post(
    '/admin/users/:id/verification',
    requireRoles('admin', 'super_admin', 'dept_coordinator'),
    (req: AuthedRequest, res) => {
      const targetId = Number(req.params.id);
      const status = ['verified', 'rejected', 'suspended', 'pending'].includes(req.body?.status)
        ? String(req.body.status)
        : null;
      if (!status) {
        res.status(400).json({ error: 'Invalid verification status.' });
        return;
      }
      db.prepare(`UPDATE users SET verification_status = ?, updated_at = datetime('now') WHERE id = ?`).run(
        status,
        targetId
      );
      createNotification({
        userId: targetId,
        type: 'account_verification',
        title: `Account status: ${status}`,
        body: `An administrator updated your campus verification status to "${status}".`,
        linkView: 'profile',
      });
      writeAuditLog(req.user!.id, 'USER_VERIFICATION_UPDATED', 'user', targetId, { status });
      res.json({ ok: true });
    }
  );

  router.get('/admin/transactions', requireRoles('admin', 'super_admin', 'moderator'), (_req, res) => {
    const transactions = hydrateTransactions('1=1', []);
    res.json({ transactions: transactions.slice(0, 200) });
  });

  router.get('/admin/support', requireRoles('admin', 'super_admin', 'moderator'), (_req, res) => {
    const tickets = db
      .prepare(
        `SELECT st.id, st.user_id as userId, u.full_name as userName, u.email as userEmail,
                st.category, st.subject, st.message, st.status, st.response, st.created_at as createdAt, st.updated_at as updatedAt
         FROM support_tickets st JOIN users u ON u.id = st.user_id
         ORDER BY CASE WHEN st.status = 'open' THEN 0 ELSE 1 END, st.created_at DESC`
      )
      .all();
    res.json({ tickets });
  });

  router.post('/admin/support/:id/respond', requireRoles('admin', 'super_admin', 'moderator'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const status = ['open', 'in_progress', 'resolved'].includes(req.body?.status) ? String(req.body.status) : 'resolved';
    const response = sanitizeText(req.body?.response, 1000);
    const ticket = db.prepare('SELECT user_id, subject FROM support_tickets WHERE id = ?').get(id) as
      | { user_id: number; subject: string }
      | undefined;
    if (!ticket) {
      res.status(404).json({ error: 'Support ticket not found.' });
      return;
    }
    db.prepare(`UPDATE support_tickets SET status = ?, response = ?, updated_at = datetime('now') WHERE id = ?`).run(
      status,
      response,
      id
    );
    createNotification({
      userId: ticket.user_id,
      type: 'support_reply',
      title: `Support ticket updated: ${ticket.subject}`,
      body: response || `Your ticket was marked ${status}.`,
      linkView: 'support',
      linkId: id,
    });
    writeAuditLog(req.user!.id, 'SUPPORT_TICKET_RESPONDED', 'support_ticket', id, { status });
    res.json({ ok: true });
  });

  router.get('/admin/moderation', requireRoles('admin', 'super_admin', 'moderator'), (_req, res) => {
    const disputes = db
      .prepare(
        `SELECT dp.*, t.tx_code, r.title as resource_title, u1.full_name as opener_name, u2.full_name as against_name
         FROM disputes dp
         JOIN transactions t ON t.id = dp.transaction_id
         JOIN resources r ON r.id = t.resource_id
         JOIN users u1 ON u1.id = dp.opened_by_id
         JOIN users u2 ON u2.id = dp.against_user_id
         ORDER BY dp.created_at DESC`
      )
      .all();
    const reports = db
      .prepare(
        `SELECT rp.*, u.full_name as submitter_name
         FROM reports rp JOIN users u ON u.id = rp.submitted_by_id
         ORDER BY rp.created_at DESC`
      )
      .all();
    const fraudAlerts = db
      .prepare(
        `SELECT fa.*, u.full_name as user_name, u.email as user_email
         FROM fraud_alerts fa LEFT JOIN users u ON u.id = fa.user_id
         ORDER BY fa.risk_score DESC, fa.created_at DESC`
      )
      .all();
    res.json({ disputes, reports, fraudAlerts });
  });

  router.post(
    '/admin/disputes/:id/resolve',
    requireRoles('admin', 'super_admin', 'moderator'),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      const status = ['investigating', 'clarification_needed', 'resolved', 'escalated', 'closed'].includes(
        req.body?.status
      )
        ? String(req.body.status)
        : 'resolved';
      const resolution = sanitizeText(req.body?.resolution, 800);
      const internalNotes = sanitizeText(req.body?.internalNotes, 800);

      const dp = db.prepare('SELECT * FROM disputes WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!dp) {
        res.status(404).json({ error: 'Dispute not found.' });
        return;
      }

      runInTransaction(() => {
        db.prepare(
          `UPDATE disputes
           SET status = ?, resolution = ?, internal_notes = ?, assigned_moderator_id = ?, updated_at = datetime('now')
           WHERE id = ?`
        ).run(status, resolution, internalNotes, req.user!.id, id);

        if (status === 'resolved' || status === 'closed') {
          db.prepare(`UPDATE transactions SET status = 'completed', updated_at = datetime('now') WHERE id = ?`).run(
            Number(dp.transaction_id)
          );
          if (resolution.toLowerCase().includes('confirmed')) {
            recalculateUserTrustScore(
              Number(dp.against_user_id),
              `Moderator resolution on ${dp.case_code}`,
              'penalty',
              Number(dp.transaction_id)
            );
          }
        }
        createNotification({
          userId: Number(dp.opened_by_id),
          type: 'dispute_update',
          title: `Dispute ${dp.case_code} updated`,
          body: `Moderator marked case as ${status}. ${resolution}`,
          linkView: 'activity',
        });
        createNotification({
          userId: Number(dp.against_user_id),
          type: 'dispute_update',
          title: `Dispute ${dp.case_code} updated`,
          body: `Moderator marked case as ${status}. ${resolution}`,
          linkView: 'activity',
        });
        writeAuditLog(req.user!.id, 'DISPUTE_UPDATED', 'dispute', id, { status, resolution });
      });

      res.json({ ok: true });
    }
  );

  router.post(
    '/admin/reports/:id/resolve',
    requireRoles('admin', 'super_admin', 'moderator'),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      const status = sanitizeText(req.body?.status, 40) || 'resolved';
      const resolution = sanitizeText(req.body?.resolution, 600);
      db.prepare(
        `UPDATE reports SET status = ?, resolution = ?, assigned_moderator_id = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(status, resolution, req.user!.id, id);
      writeAuditLog(req.user!.id, 'REPORT_RESOLVED', 'report', id, { status });
      res.json({ ok: true });
    }
  );

  router.post(
    '/admin/fraud-alerts/:id/review',
    requireRoles('admin', 'super_admin', 'moderator'),
    (req: AuthedRequest, res) => {
      const id = Number(req.params.id);
      const status = ['reviewing', 'dismissed', 'actioned'].includes(req.body?.status)
        ? String(req.body.status)
        : 'reviewing';
      db.prepare(
        `UPDATE fraud_alerts SET status = ?, reviewed_by = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(status, req.user!.id, id);
      writeAuditLog(req.user!.id, 'FRAUD_ALERT_REVIEWED', 'fraud_alert', id, { status });
      res.json({ ok: true });
    }
  );

  // Categories CRUD (Admin)
  router.post('/admin/categories', requireRoles('admin', 'super_admin'), (req: AuthedRequest, res) => {
    const name = sanitizeText(req.body?.name, 80);
    const description = sanitizeText(req.body?.description, 200);
    const price = Math.max(0, Number(req.body?.referencePriceInr || 500));
    if (!name) {
      res.status(400).json({ error: 'Category name required.' });
      return;
    }
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const r = db
      .prepare('INSERT INTO resource_categories (name, slug, description, reference_price_inr) VALUES (?, ?, ?, ?)')
      .run(name, slug, description, price);
    writeAuditLog(req.user!.id, 'CATEGORY_CREATED', 'category', Number(r.lastInsertRowid), { name });
    res.status(201).json({ id: Number(r.lastInsertRowid), name, slug });
  });

  // Announcements (Admin)
  router.post('/admin/announcements', requireRoles('admin', 'super_admin', 'moderator'), (req: AuthedRequest, res) => {
    const title = sanitizeText(req.body?.title, 140);
    const body = sanitizeText(req.body?.body, 800);
    const category = sanitizeText(req.body?.category, 60) || 'Platform Update';
    const isPinned = req.body?.isPinned ? 1 : 0;
    if (!title || !body) {
      res.status(400).json({ error: 'Title and message are required.' });
      return;
    }
    const r = db
      .prepare('INSERT INTO announcements (title, body, category, author_id, is_pinned) VALUES (?, ?, ?, ?, ?)')
      .run(title, body, category, req.user!.id, isPinned);
    writeAuditLog(req.user!.id, 'ANNOUNCEMENT_PUBLISHED', 'announcement', Number(r.lastInsertRowid), { title });
    res.status(201).json({ id: Number(r.lastInsertRowid) });
  });

  // Platform Rules Engine Settings (Admin)
  router.put('/admin/settings', requireRoles('admin', 'super_admin'), (req: AuthedRequest, res) => {
    const current = getPlatformSettings();
    const updated = {
      ...current,
      maxBorrowDurationDays: Math.max(1, Math.min(60, Number(req.body?.maxBorrowDurationDays ?? current.maxBorrowDurationDays))),
      maxActiveBorrowings: Math.max(1, Math.min(20, Number(req.body?.maxActiveBorrowings ?? current.maxActiveBorrowings))),
      qrExpirationMinutes: Math.max(5, Math.min(120, Number(req.body?.qrExpirationMinutes ?? current.qrExpirationMinutes))),
      reservationConfirmationHours: Math.max(
        1,
        Math.min(72, Number(req.body?.reservationConfirmationHours ?? current.reservationConfirmationHours))
      ),
      allowExtensions: req.body?.allowExtensions ?? current.allowExtensions,
      rentalsEnabled: req.body?.rentalsEnabled ?? current.rentalsEnabled,
      requireAdminVerification: req.body?.requireAdminVerification ?? current.requireAdminVerification,
      requireListingModeration: req.body?.requireListingModeration ?? current.requireListingModeration,
      approvedEmailDomains: Array.isArray(req.body?.approvedEmailDomains)
        ? req.body.approvedEmailDomains.map((d: unknown) => sanitizeText(d, 80).toLowerCase()).filter(Boolean)
        : current.approvedEmailDomains,
    };
    db.prepare(
      `INSERT INTO admin_settings (key, value_json, updated_by, updated_at) VALUES ('platform_rules', ?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_by = excluded.updated_by, updated_at = datetime('now')`
    ).run(JSON.stringify(updated), req.user!.id);
    writeAuditLog(req.user!.id, 'PLATFORM_SETTINGS_UPDATED', 'admin_settings', null, updated);
    res.json({ settings: updated });
  });

  router.get('/admin/audit-logs', requireRoles('admin', 'super_admin'), (_req, res) => {
    const logs = db
      .prepare(
        `SELECT al.*, u.full_name as actor_name
         FROM audit_logs al LEFT JOIN users u ON u.id = al.actor_id
         ORDER BY al.id DESC LIMIT 80`
      )
      .all();
    res.json({ logs });
  });

  router.post('/admin/backups', requireRoles('admin', 'super_admin'), (req: AuthedRequest, res) => {
    const integrity = checkDatabaseIntegrity();
    if (!integrity.ok) {
      res.status(500).json({ error: 'Database integrity check failed before backup.', details: integrity.details });
      return;
    }
    const result = createDatabaseBackup();
    const fileName = path.basename(result.backupPath);
    writeAuditLog(req.user!.id, 'DATABASE_BACKUP_CREATED', 'system', null, { fileName, byteSize: result.byteSize });
    res.status(201).json({
      ok: true,
      integrityOk: true,
      fileName,
      byteSize: result.byteSize,
      createdAt: new Date().toISOString(),
    });
  });

  router.post('/admin/demo/reset', requireRoles('admin', 'super_admin'), (req: AuthedRequest, res) => {
    if (!isDemoEnabled()) {
      res.status(403).json({ error: 'Demo reset is disabled when demo mode is off.' });
      return;
    }
    resetDemoDataset();
    writeAuditLog(req.user!.id, 'DEMO_DATASET_RESET', 'system', null);
    res.json({ ok: true, message: 'Demonstration data reset while preserving real user records.' });
  });

  return router;
}
