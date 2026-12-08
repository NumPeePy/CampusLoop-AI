import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dataDir = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

export const dbPath = process.env.CAMPUSLOOP_DB_PATH
  ? path.resolve(process.env.CAMPUSLOOP_DB_PATH)
  : path.join(dataDir, 'campusloop.db');
const dbDir = path.dirname(dbPath);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

export const db = new DatabaseSync(dbPath);

db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');

interface MigrationStep {
  version: number;
  name: string;
  apply: () => void;
}

const MIGRATIONS: MigrationStep[] = [
  {
    version: 1,
    name: 'support_tickets_category_updated_at',
    apply: () => {
      const ticketCols = db.prepare('PRAGMA table_info(support_tickets)').all() as Array<{ name: string }>;
      const colNames = new Set(ticketCols.map((c) => c.name));
      if (!colNames.has('category')) {
        db.exec(`ALTER TABLE support_tickets ADD COLUMN category TEXT NOT NULL DEFAULT 'general'`);
      }
      if (!colNames.has('updated_at')) {
        db.exec(`ALTER TABLE support_tickets ADD COLUMN updated_at TEXT`);
      }
    },
  },
  {
    version: 2,
    name: 'verification_tokens_attempt_limits_and_security_tables',
    apply: () => {
      const vtCols = db.prepare('PRAGMA table_info(verification_tokens)').all() as Array<{ name: string }>;
      const vtNames = new Set(vtCols.map((c) => c.name));
      if (!vtNames.has('failed_attempts')) {
        db.exec(`ALTER TABLE verification_tokens ADD COLUMN failed_attempts INTEGER NOT NULL DEFAULT 0`);
      }
      if (!vtNames.has('locked_until')) {
        db.exec(`ALTER TABLE verification_tokens ADD COLUMN locked_until TEXT`);
      }
    },
  },
];

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS colleges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      domain TEXT NOT NULL UNIQUE,
      city TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      college_id INTEGER NOT NULL REFERENCES colleges(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      code TEXT NOT NULL,
      default_zone TEXT NOT NULL,
      UNIQUE(college_id, code)
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      college_id INTEGER NOT NULL REFERENCES colleges(id),
      department_id INTEGER NOT NULL REFERENCES departments(id),
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student','moderator','admin','super_admin','dept_coordinator')),
      verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified','pending','verified','rejected','suspended')),
      email_verified INTEGER NOT NULL DEFAULT 0,
      onboarding_completed INTEGER NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_profiles (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL DEFAULT '',
      academic_year TEXT NOT NULL DEFAULT '2nd Year',
      division TEXT NOT NULL DEFAULT 'A',
      preferred_location TEXT NOT NULL DEFAULT 'Main Library',
      location_sharing_enabled INTEGER NOT NULL DEFAULT 1,
      academic_interests_json TEXT NOT NULL DEFAULT '[]',
      needed_categories_json TEXT NOT NULL DEFAULT '[]',
      trust_score INTEGER NOT NULL DEFAULT 70,
      bio TEXT NOT NULL DEFAULT '',
      public_qr_code TEXT NOT NULL UNIQUE,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS verification_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      purpose TEXT NOT NULL CHECK (purpose IN ('email_otp','password_reset')),
      token_hash TEXT NOT NULL,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS rate_limits (
      bucket_key TEXT PRIMARY KEY,
      hits_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS job_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_name TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('running','success','error')),
      details_json TEXT NOT NULL DEFAULT '{}',
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS resource_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      reference_price_inr INTEGER NOT NULL DEFAULT 500,
      is_restricted INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS resources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      category_id INTEGER NOT NULL REFERENCES resource_categories(id),
      title TEXT NOT NULL,
      subcategory TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL,
      condition TEXT NOT NULL CHECK (condition IN ('like_new','good','fair','worn')),
      status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','reserved','borrowed','paused','draft','archived','expired','suspended')),
      quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
      available_qty INTEGER NOT NULL DEFAULT 1 CHECK (available_qty >= 0),
      location TEXT NOT NULL,
      max_borrow_days INTEGER NOT NULL DEFAULT 7 CHECK (max_borrow_days >= 1),
      sharing_method TEXT NOT NULL DEFAULT 'borrow' CHECK (sharing_method IN ('borrow','exchange','donate','rent')),
      rental_price_per_day INTEGER NOT NULL DEFAULT 0,
      rental_deposit INTEGER NOT NULL DEFAULT 0,
      special_instructions TEXT NOT NULL DEFAULT '',
      views_count INTEGER NOT NULL DEFAULT 0,
      is_bundle INTEGER NOT NULL DEFAULT 0,
      bundle_items_json TEXT NOT NULL DEFAULT '[]',
      expires_at TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS uploads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uploader_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      filename TEXT NOT NULL UNIQUE,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      byte_size INTEGER NOT NULL,
      resource_id INTEGER REFERENCES resources(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS resource_images (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
      image_url TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS resource_tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
      tag TEXT NOT NULL,
      UNIQUE(resource_id, tag)
    );

    CREATE TABLE IF NOT EXISTS borrow_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
      requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      suggested_end_date TEXT,
      intended_use TEXT NOT NULL,
      message TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected','clarification_requested','duration_suggested','cancelled')),
      cancellation_reason TEXT,
      cancelled_by INTEGER REFERENCES users(id),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tx_code TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL DEFAULT 'borrow' CHECK (type IN ('borrow','exchange','donate','rent')),
      request_id INTEGER REFERENCES borrow_requests(id),
      resource_id INTEGER NOT NULL REFERENCES resources(id),
      owner_id INTEGER NOT NULL REFERENCES users(id),
      borrower_id INTEGER NOT NULL REFERENCES users(id),
      quantity INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','handover_pending','active','return_requested','completed','cancelled','disputed')),
      borrow_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      return_date TEXT,
      handed_over_at TEXT,
      returned_at TEXT,
      reservation_expires_at TEXT,
      payment_status TEXT NOT NULL DEFAULT 'none' CHECK (payment_status IN ('none','pending','successful','failed','refund_pending','refunded')),
      payment_amount INTEGER NOT NULL DEFAULT 0,
      deposit_amount INTEGER NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS transaction_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      resource_id INTEGER NOT NULL REFERENCES resources(id),
      item_label TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      handover_condition TEXT,
      return_condition TEXT
    );

    CREATE TABLE IF NOT EXISTS transaction_evidence (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      phase TEXT NOT NULL CHECK (phase IN ('handover','return')),
      submitted_by INTEGER NOT NULL REFERENCES users(id),
      condition_rating TEXT NOT NULL,
      defects TEXT NOT NULL DEFAULT '',
      accessories_included TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      photos_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS reservations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
      transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      quantity INTEGER NOT NULL DEFAULT 1,
      starts_at TEXT NOT NULL,
      ends_at TEXT NOT NULL,
      confirmation_deadline TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','consumed','released','expired')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS qr_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      purpose TEXT NOT NULL CHECK (purpose IN ('handover','return')),
      token_hash TEXT NOT NULL UNIQUE,
      short_code TEXT NOT NULL,
      issued_to_user_id INTEGER NOT NULL REFERENCES users(id),
      expected_scanner_id INTEGER NOT NULL REFERENCES users(id),
      expires_at TEXT NOT NULL,
      used_at TEXT,
      used_by_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS extensions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      requested_by INTEGER NOT NULL REFERENCES users(id),
      previous_due_date TEXT NOT NULL,
      new_due_date TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
      reviewed_by INTEGER REFERENCES users(id),
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS exchange_proposals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      target_resource_id INTEGER NOT NULL REFERENCES resources(id),
      proposer_id INTEGER NOT NULL REFERENCES users(id),
      owner_id INTEGER NOT NULL REFERENCES users(id),
      offered_resource_ids_json TEXT NOT NULL DEFAULT '[]',
      message TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','counteroffered','accepted','rejected','expired')),
      counter_resource_ids_json TEXT NOT NULL DEFAULT '[]',
      counter_message TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS exchanges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      proposal_id INTEGER NOT NULL REFERENCES exchange_proposals(id),
      transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      initiator_id INTEGER NOT NULL REFERENCES users(id),
      counterparty_id INTEGER NOT NULL REFERENCES users(id),
      initiator_confirmed INTEGER NOT NULL DEFAULT 0,
      counterparty_confirmed INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','handover_verified','completed','disputed')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS donations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      resource_id INTEGER NOT NULL REFERENCES resources(id),
      donor_id INTEGER NOT NULL REFERENCES users(id),
      recipient_id INTEGER NOT NULL REFERENCES users(id),
      transaction_id INTEGER REFERENCES transactions(id),
      pickup_instructions TEXT NOT NULL DEFAULT '',
      acknowledgment TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','reserved','completed','cancelled')),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      reviewer_id INTEGER NOT NULL REFERENCES users(id),
      reviewee_id INTEGER NOT NULL REFERENCES users(id),
      communication INTEGER NOT NULL CHECK (communication BETWEEN 1 AND 5),
      reliability INTEGER NOT NULL CHECK (reliability BETWEEN 1 AND 5),
      accuracy INTEGER NOT NULL CHECK (accuracy BETWEEN 1 AND 5),
      overall INTEGER NOT NULL CHECK (overall BETWEEN 1 AND 5),
      comment TEXT NOT NULL DEFAULT '',
      reported INTEGER NOT NULL DEFAULT 0,
      moderation_status TEXT NOT NULL DEFAULT 'published' CHECK (moderation_status IN ('published','flagged','hidden')),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(transaction_id, reviewer_id)
    );

    CREATE TABLE IF NOT EXISTS trust_score_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      previous_score INTEGER NOT NULL,
      new_score INTEGER NOT NULL,
      delta INTEGER NOT NULL,
      reason TEXT NOT NULL,
      category TEXT NOT NULL,
      transaction_id INTEGER REFERENCES transactions(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS wishlists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, name)
    );

    CREATE TABLE IF NOT EXISTS favorites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
      wishlist_id INTEGER REFERENCES wishlists(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, resource_id)
    );

    CREATE TABLE IF NOT EXISTS saved_searches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      query_json TEXT NOT NULL,
      last_matched_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS waitlists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','notified','fulfilled','cancelled')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(resource_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS recently_viewed (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
      viewed_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, resource_id)
    );

    CREATE TABLE IF NOT EXISTS search_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      query_text TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      resource_id INTEGER REFERENCES resources(id) ON DELETE SET NULL,
      request_id INTEGER REFERENCES borrow_requests(id) ON DELETE SET NULL,
      transaction_id INTEGER REFERENCES transactions(id) ON DELETE SET NULL,
      participant_a_id INTEGER NOT NULL REFERENCES users(id),
      participant_b_id INTEGER NOT NULL REFERENCES users(id),
      blocked_by_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      sender_id INTEGER NOT NULL REFERENCES users(id),
      body TEXT NOT NULL,
      image_url TEXT,
      read_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      link_view TEXT NOT NULL DEFAULT 'dashboard',
      link_id INTEGER,
      read_at TEXT,
      channel TEXT NOT NULL DEFAULT 'in_app',
      delivered_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notification_preferences (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      prefs_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      case_code TEXT NOT NULL UNIQUE,
      submitted_by_id INTEGER NOT NULL REFERENCES users(id),
      subject_type TEXT NOT NULL CHECK (subject_type IN ('listing','user','message','review','transaction')),
      subject_id INTEGER NOT NULL,
      category TEXT NOT NULL,
      reason TEXT NOT NULL,
      evidence_json TEXT NOT NULL DEFAULT '[]',
      priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','critical')),
      assigned_moderator_id INTEGER REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','investigating','clarification_needed','resolved','escalated','appealed','closed')),
      internal_notes TEXT NOT NULL DEFAULT '',
      resolution TEXT NOT NULL DEFAULT '',
      appeal_reason TEXT NOT NULL DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS disputes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      case_code TEXT NOT NULL UNIQUE,
      transaction_id INTEGER NOT NULL REFERENCES transactions(id),
      opened_by_id INTEGER NOT NULL REFERENCES users(id),
      against_user_id INTEGER NOT NULL REFERENCES users(id),
      reason TEXT NOT NULL,
      evidence_json TEXT NOT NULL DEFAULT '[]',
      priority TEXT NOT NULL DEFAULT 'high' CHECK (priority IN ('low','medium','high','critical')),
      assigned_moderator_id INTEGER REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','investigating','clarification_needed','resolved','escalated','appealed','closed')),
      internal_notes TEXT NOT NULL DEFAULT '',
      resolution TEXT NOT NULL DEFAULT '',
      appeal_reason TEXT NOT NULL DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS fraud_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL,
      entity_id INTEGER NOT NULL,
      user_id INTEGER REFERENCES users(id),
      risk_score INTEGER NOT NULL,
      severity TEXT NOT NULL CHECK (severity IN ('low','medium','high','critical')),
      signals_json TEXT NOT NULL,
      explanation TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewing','dismissed','actioned')),
      reviewed_by INTEGER REFERENCES users(id),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS demand_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER NOT NULL REFERENCES resource_categories(id),
      department_id INTEGER NOT NULL REFERENCES departments(id),
      period_date TEXT NOT NULL,
      semester TEXT NOT NULL,
      is_exam_period INTEGER NOT NULL DEFAULT 0,
      request_count INTEGER NOT NULL DEFAULT 0,
      completed_count INTEGER NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS ai_recommendations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
      score INTEGER NOT NULL,
      explanation TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      category TEXT NOT NULL,
      author_id INTEGER NOT NULL REFERENCES users(id),
      is_pinned INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved')),
      response TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id INTEGER REFERENCES users(id),
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id INTEGER,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_by INTEGER REFERENCES users(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_connections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      connected_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      source TEXT NOT NULL DEFAULT 'qr_scan',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, connected_user_id),
      CHECK(user_id != connected_user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_resources_cat_status ON resources(category_id, status);
    CREATE INDEX IF NOT EXISTS idx_resources_owner ON resources(owner_id);
    CREATE INDEX IF NOT EXISTS idx_tx_participants ON transactions(owner_id, borrower_id, status);
    CREATE INDEX IF NOT EXISTS idx_tx_resource_dates ON transactions(resource_id, status, borrow_date, due_date);
    CREATE INDEX IF NOT EXISTS idx_borrow_requests_res ON borrow_requests(resource_id, status, start_date, end_date);
    CREATE INDEX IF NOT EXISTS idx_reservations_res_dates ON reservations(resource_id, status, starts_at, ends_at);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at);
    CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_qr_token_hash ON qr_tokens(token_hash);
    CREATE INDEX IF NOT EXISTS idx_user_connections_user ON user_connections(user_id);
    CREATE INDEX IF NOT EXISTS idx_uploads_resource ON uploads(resource_id);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_rate_limits_updated ON rate_limits(updated_at);
  `);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>;
  const appliedVersions = new Set(appliedRows.map((r) => r.version));
  for (const m of MIGRATIONS) {
    if (!appliedVersions.has(m.version)) {
      runInTransaction(() => {
        m.apply();
        db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(m.version, m.name);
      });
    }
  }
}

export function checkDatabaseIntegrity(): { ok: boolean; details: string[] } {
  const rows = db.prepare('PRAGMA integrity_check;').all() as Array<{ integrity_check: string }>;
  const details = rows.map((r) => r.integrity_check);
  const ok = details.length === 1 && details[0] === 'ok';
  return { ok, details };
}

export function createDatabaseBackup(targetDirectory?: string): { backupPath: string; byteSize: number } {
  const backupsDir = path.resolve(targetDirectory ?? path.join(dbDir, 'backups'));
  if (!fs.existsSync(backupsDir)) {
    fs.mkdirSync(backupsDir, { recursive: true });
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `campusloop-backup-${stamp}.db`;
  const targetPath = path.resolve(backupsDir, fileName);
  if (!targetPath.startsWith(backupsDir + path.sep)) {
    throw new Error('Invalid backup target directory.');
  }
  if (fs.existsSync(targetPath)) {
    fs.rmSync(targetPath, { force: true });
  }
  // VACUUM INTO writes a single consistent standalone SQLite file including committed WAL frames
  const escaped = targetPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}';`);
  const stat = fs.statSync(targetPath);
  return { backupPath: targetPath, byteSize: stat.size };
}

export function runInTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}
