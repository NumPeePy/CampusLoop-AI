import crypto from 'node:crypto';
import { db, runInTransaction } from './db.ts';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function generateSecureToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function generateOtpCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function hashOtpWithSalt(otp: string, salt = crypto.randomBytes(8).toString('hex')): string {
  return `${salt}:${sha256Hex(`${salt}:${otp}`)}`;
}

export function verifyOtpWithSalt(otp: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) {
    // Backward compatibility with legacy plain sha256 tokens
    const legacy = Buffer.from(sha256Hex(otp), 'hex');
    const target = Buffer.from(stored, 'hex');
    if (legacy.length !== target.length) return false;
    return crypto.timingSafeEqual(legacy, target);
  }
  const [salt, expectedHex] = parts;
  const actualBuf = Buffer.from(sha256Hex(`${salt}:${otp}`), 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function generateShortCode(length = 8): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const rand = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += alphabet[rand[i] % alphabet.length];
  }
  return out;
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function sanitizeText(input: unknown, maxLen = 1000): string {
  if (typeof input !== 'string') return '';
  return input.trim().slice(0, maxLen);
}

export function timingSafeEqualsString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function isProductionMode(): boolean {
  return process.env.NODE_ENV === 'production';
}

export function isDemoEnabled(): boolean {
  if (isProductionMode()) {
    return process.env.ALLOW_DEMO_MODE === 'true';
  }
  return process.env.ALLOW_DEMO_MODE !== 'false';
}

export function isDevOtpPreviewEnabled(): boolean {
  return !isProductionMode() && process.env.ALLOW_DEV_OTP_PREVIEW === 'true';
}

export function getConfiguredAdminBootstrapPasscode(): string {
  return process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim() ?? '';
}

export function getConfiguredApprovedDomains(): string[] {
  const raw = process.env.APPROVED_EMAIL_DOMAINS ?? '';
  return raw
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
}

export interface RateLimiter {
  check: (key: string, maxHits: number, windowSeconds: number) => boolean;
  reset: (keyPrefix?: string) => void;
}

export const persistentRateLimiter: RateLimiter = {
  check(key: string, maxHits: number, windowSeconds: number): boolean {
    const now = Date.now();
    const cutoff = now - windowSeconds * 1000;
    return runInTransaction(() => {
      const row = db.prepare('SELECT hits_json FROM rate_limits WHERE bucket_key = ?').get(key) as
        | { hits_json: string }
        | undefined;
      let hits: number[] = [];
      if (row) {
        try {
          const parsed = JSON.parse(row.hits_json);
          if (Array.isArray(parsed)) {
            hits = parsed.filter((t): t is number => typeof t === 'number' && t > cutoff);
          }
        } catch {
          hits = [];
        }
      }
      if (hits.length >= maxHits) {
        db.prepare(`UPDATE rate_limits SET hits_json = ?, updated_at = datetime('now') WHERE bucket_key = ?`).run(
          JSON.stringify(hits),
          key
        );
        return false;
      }
      hits.push(now);
      db.prepare(
        `INSERT INTO rate_limits (bucket_key, hits_json, updated_at)
         VALUES (?, ?, datetime('now'))
         ON CONFLICT(bucket_key) DO UPDATE SET hits_json = excluded.hits_json, updated_at = datetime('now')`
      ).run(key, JSON.stringify(hits));
      return true;
    });
  },
  reset(keyPrefix?: string): void {
    if (keyPrefix) {
      db.prepare('DELETE FROM rate_limits WHERE bucket_key LIKE ?').run(`${keyPrefix}%`);
    } else {
      db.exec('DELETE FROM rate_limits;');
    }
  },
};
