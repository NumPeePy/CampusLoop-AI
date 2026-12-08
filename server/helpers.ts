import { db } from './db.ts';
import {
  computeTrustLevel,
  computeTrustScore,
  evaluateFraudSignals,
  type TrustScoreBreakdown,
} from '../src/shared/domain.ts';
import { getConfiguredApprovedDomains, isDemoEnabled } from './security.ts';
import type {
  CampusZone,
  PlatformSettings,
  ResourceRecord,
  TransactionRecord,
  UserRole,
  UserSummary,
} from '../src/shared/types.ts';

export function getDefaultPlatformSettings(): PlatformSettings {
  const envDomains = getConfiguredApprovedDomains();
  return {
    approvedEmailDomains: envDomains.length > 0 ? envDomains : isDemoEnabled() ? ['campusloop.edu'] : [],
    maxBorrowDurationDays: 14,
    maxActiveBorrowings: 4,
    qrExpirationMinutes: 20,
    reservationConfirmationHours: 24,
    returnGraceHours: 12,
    allowExtensions: true,
    rentalsEnabled: false,
    requireAdminVerification: envDomains.length === 0 && !isDemoEnabled(),
    requireListingModeration: false,
    trustWeights: {
      returnReliability: 40,
      transactionRatings: 25,
      listingAccuracy: 20,
      platformActivity: 15,
    },
  };
}

export function getPlatformSettings(): PlatformSettings {
  const defaults = getDefaultPlatformSettings();
  const row = db.prepare('SELECT value_json FROM admin_settings WHERE key = ?').get('platform_rules') as
    | { value_json: string }
    | undefined;
  if (!row) return defaults;
  try {
    const parsed = JSON.parse(row.value_json) as Partial<PlatformSettings>;
    const envDomains = getConfiguredApprovedDomains();
    return {
      ...defaults,
      ...parsed,
      approvedEmailDomains:
        envDomains.length > 0
          ? envDomains
          : Array.isArray(parsed.approvedEmailDomains)
            ? parsed.approvedEmailDomains
            : defaults.approvedEmailDomains,
    };
  } catch {
    return defaults;
  }
}

export function writeAuditLog(
  actorId: number | null,
  action: string,
  targetType: string,
  targetId: number | null,
  details: Record<string, unknown> = {}
): void {
  db.prepare(
    `INSERT INTO audit_logs (actor_id, action, target_type, target_id, details_json)
     VALUES (?, ?, ?, ?, ?)`
  ).run(actorId, action, targetType, targetId, JSON.stringify(details));
}

export function createNotification(params: {
  userId: number;
  type: string;
  title: string;
  body: string;
  linkView?: string;
  linkId?: number | null;
}): void {
  db.prepare(
    `INSERT INTO notifications (user_id, type, title, body, link_view, link_id)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    params.userId,
    params.type,
    params.title,
    params.body,
    params.linkView ?? 'dashboard',
    params.linkId ?? null
  );
}

export function computeUserTrustDetails(userId: number): TrustScoreBreakdown & {
  completedReturns: number;
  onTimeReturns: number;
  lateReturns: number;
  totalCompletedTx: number;
  confirmedPenalties: number;
} {
  const returnStats = db
    .prepare(
      `SELECT COUNT(*) as total,
              SUM(CASE WHEN return_date IS NOT NULL AND date(return_date) <= date(due_date) THEN 1 ELSE 0 END) as on_time,
              SUM(CASE WHEN return_date IS NOT NULL AND date(return_date) > date(due_date) THEN 1 ELSE 0 END) as late
       FROM transactions
       WHERE borrower_id = ? AND status = 'completed'`
    )
    .get(userId) as { total: number; on_time: number | null; late: number | null };

  const txTotal = db
    .prepare(
      `SELECT COUNT(*) as c FROM transactions WHERE (owner_id = ? OR borrower_id = ?) AND status = 'completed'`
    )
    .get(userId, userId) as { c: number };

  const reviewStats = db
    .prepare(
      `SELECT AVG(overall) as avg_rating, COUNT(*) as cnt
       FROM reviews
       WHERE reviewee_id = ? AND moderation_status = 'published'`
    )
    .get(userId) as { avg_rating: number | null; cnt: number };

  const accuracyAvg = db
    .prepare(
      `SELECT AVG(accuracy) as avg_acc FROM reviews WHERE reviewee_id = ? AND moderation_status = 'published'`
    )
    .get(userId) as { avg_acc: number | null };

  // Only count confirmed resolved disputes (never penalize unresolved complaints)
  const penalties = db
    .prepare(
      `SELECT COUNT(*) as c FROM disputes
       WHERE against_user_id = ? AND status = 'resolved' AND lower(resolution) LIKE '%confirmed%'`
    )
    .get(userId) as { c: number };

  const completedReturns = returnStats.total ?? 0;
  const onTimeReturns = returnStats.on_time ?? 0;
  const lateReturns = returnStats.late ?? 0;
  const totalCompletedTx = txTotal.c ?? 0;
  const confirmedPenalties = penalties.c ?? 0;

  const breakdown = computeTrustScore({
    completedReturns,
    onTimeReturns,
    lateReturns,
    ratingsAvg: reviewStats.avg_rating,
    ratingCount: reviewStats.cnt ?? 0,
    accurateListingsRatio: accuracyAvg.avg_acc ? accuracyAvg.avg_acc / 5 : 1,
    totalCompletedTx,
    confirmedPenalties,
  });

  return {
    ...breakdown,
    completedReturns,
    onTimeReturns,
    lateReturns,
    totalCompletedTx,
    confirmedPenalties,
  };
}

export function getUserSummaryById(userId: number): UserSummary | null {
  const row = db
    .prepare(
      `SELECT u.id, u.full_name, u.email, u.role, u.verification_status, u.department_id,
              u.onboarding_completed, u.is_demo, d.name as department_name,
              p.student_id, p.academic_year, p.division, p.preferred_location,
              p.location_sharing_enabled, p.academic_interests_json, p.needed_categories_json,
              p.trust_score, p.bio, p.public_qr_code
       FROM users u
       JOIN departments d ON d.id = u.department_id
       JOIN user_profiles p ON p.user_id = u.id
       WHERE u.id = ?`
    )
    .get(userId) as Record<string, unknown> | undefined;

  if (!row) return null;
  const trustDetails = computeUserTrustDetails(userId);
  const storedScore = Number(row.trust_score);
  const trustScore = trustDetails.score;
  if (storedScore !== trustScore) {
    db.prepare(`UPDATE user_profiles SET trust_score = ?, updated_at = datetime('now') WHERE user_id = ?`).run(
      trustScore,
      userId
    );
  }

  return {
    id: Number(row.id),
    fullName: String(row.full_name),
    email: String(row.email),
    studentId: String(row.student_id),
    role: row.role as UserRole,
    verificationStatus: row.verification_status as UserSummary['verificationStatus'],
    departmentId: Number(row.department_id),
    departmentName: String(row.department_name),
    academicYear: String(row.academic_year),
    division: String(row.division),
    preferredLocation: row.preferred_location as CampusZone,
    trustScore,
    level: computeTrustLevel(trustScore),
    hasSufficientTrustData: trustDetails.hasSufficientData,
    completedTransactionsCount: trustDetails.totalCompletedTx,
    onboardingCompleted: Boolean(row.onboarding_completed),
    locationSharingEnabled: Boolean(row.location_sharing_enabled),
    academicInterests: safeParseStringArray(row.academic_interests_json),
    neededCategories: safeParseStringArray(row.needed_categories_json),
    bio: String(row.bio ?? ''),
    publicQrCode: String(row.public_qr_code),
    isDemo: Boolean(row.is_demo),
  };
}

function safeParseStringArray(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map(String) : [];
  } catch {
    return [];
  }
}

export function hydrateResources(whereClause = '1=1', params: Array<string | number> = []): ResourceRecord[] {
  const rows = db
    .prepare(
      `SELECT r.*, c.name as category_name, u.full_name as owner_name, u.verification_status as owner_verification_status,
              d.name as owner_department, p.trust_score as owner_trust_score,
              (SELECT COUNT(*) FROM favorites f WHERE f.resource_id = r.id) as saves_count,
              (SELECT COUNT(*) FROM transactions t WHERE t.resource_id = r.id AND t.status = 'completed') as tx_count
       FROM resources r
       JOIN resource_categories c ON c.id = r.category_id
       JOIN users u ON u.id = r.owner_id
       JOIN departments d ON d.id = u.department_id
       JOIN user_profiles p ON p.user_id = u.id
       WHERE ${whereClause}
       ORDER BY r.created_at DESC, r.id DESC`
    )
    .all(...params) as Array<Record<string, unknown>>;

  const imgStmt = db.prepare('SELECT image_url FROM resource_images WHERE resource_id = ? ORDER BY sort_order ASC');
  const tagStmt = db.prepare('SELECT tag FROM resource_tags WHERE resource_id = ?');

  return rows.map((row) => {
    const rid = Number(row.id);
    const images = (imgStmt.all(rid) as Array<{ image_url: string }>).map((i) => i.image_url);
    const tags = (tagStmt.all(rid) as Array<{ tag: string }>).map((t) => t.tag);
    return {
      id: rid,
      ownerId: Number(row.owner_id),
      ownerName: String(row.owner_name),
      ownerDepartment: String(row.owner_department),
      ownerTrustScore: Number(row.owner_trust_score),
      ownerVerificationStatus: row.owner_verification_status as ResourceRecord['ownerVerificationStatus'],
      title: String(row.title),
      categoryId: Number(row.category_id),
      categoryName: String(row.category_name),
      subcategory: String(row.subcategory ?? ''),
      description: String(row.description),
      condition: row.condition as ResourceRecord['condition'],
      status: row.status as ResourceRecord['status'],
      quantity: Number(row.quantity),
      availableQty: Number(row.available_qty),
      location: row.location as CampusZone,
      maxBorrowDays: Number(row.max_borrow_days),
      sharingMethod: row.sharing_method as ResourceRecord['sharingMethod'],
      rentalPricePerDay: Number(row.rental_price_per_day ?? 0),
      rentalDeposit: Number(row.rental_deposit ?? 0),
      specialInstructions: String(row.special_instructions ?? ''),
      viewsCount: Number(row.views_count ?? 0),
      savesCount: Number(row.saves_count ?? 0),
      txCount: Number(row.tx_count ?? 0),
      images,
      tags,
      isBundle: Boolean(row.is_bundle),
      bundleItems: safeParseStringArray(row.bundle_items_json),
      expiresAt: row.expires_at ? String(row.expires_at) : null,
      createdAt: String(row.created_at),
      isDemo: Boolean(row.is_demo),
    };
  });
}

export function hydrateTransactions(whereClause = '1=1', params: Array<string | number> = []): TransactionRecord[] {
  const rows = db
    .prepare(
      `SELECT t.*, r.title as resource_title, r.location as resource_location,
              c.name as resource_category,
              (SELECT image_url FROM resource_images ri WHERE ri.resource_id = r.id ORDER BY sort_order ASC LIMIT 1) as resource_image,
              uo.full_name as owner_name, ub.full_name as borrower_name
       FROM transactions t
       JOIN resources r ON r.id = t.resource_id
       JOIN resource_categories c ON c.id = r.category_id
       JOIN users uo ON uo.id = t.owner_id
       JOIN users ub ON ub.id = t.borrower_id
       WHERE ${whereClause}
       ORDER BY t.created_at DESC, t.id DESC`
    )
    .all(...params) as Array<Record<string, unknown>>;

  const today = new Date().toISOString().slice(0, 10);
  return rows.map((row) => {
    const status = String(row.status) as TransactionRecord['status'];
    const dueDate = String(row.due_date);
    const isOverdue = (status === 'active' || status === 'return_requested') && dueDate < today;
    return {
      id: Number(row.id),
      txCode: String(row.tx_code),
      type: row.type as TransactionRecord['type'],
      requestId: row.request_id ? Number(row.request_id) : null,
      resourceId: Number(row.resource_id),
      resourceTitle: String(row.resource_title),
      resourceCategory: String(row.resource_category),
      resourceLocation: row.resource_location as CampusZone,
      resourceImage: row.resource_image ? String(row.resource_image) : '',
      ownerId: Number(row.owner_id),
      ownerName: String(row.owner_name),
      borrowerId: Number(row.borrower_id),
      borrowerName: String(row.borrower_name),
      quantity: Number(row.quantity),
      status,
      borrowDate: String(row.borrow_date),
      dueDate,
      returnDate: row.return_date ? String(row.return_date) : null,
      handedOverAt: row.handed_over_at ? String(row.handed_over_at) : null,
      returnedAt: row.returned_at ? String(row.returned_at) : null,
      reservationExpiresAt: row.reservation_expires_at ? String(row.reservation_expires_at) : null,
      paymentStatus: String(row.payment_status) as TransactionRecord['paymentStatus'],
      paymentAmount: Number(row.payment_amount ?? 0),
      depositAmount: Number(row.deposit_amount ?? 0),
      isOverdue,
      createdAt: String(row.created_at),
      isDemo: Boolean(row.is_demo),
    };
  });
}

export function recalculateUserTrustScore(
  userId: number,
  reason: string,
  category: 'return' | 'rating' | 'accuracy' | 'activity' | 'penalty',
  transactionId: number | null = null
): number {
  const profile = db.prepare('SELECT trust_score FROM user_profiles WHERE user_id = ?').get(userId) as
    | { trust_score: number }
    | undefined;
  const previousScore = profile?.trust_score ?? 70;
  const details = computeUserTrustDetails(userId);

  if (details.score !== previousScore) {
    db.prepare(`UPDATE user_profiles SET trust_score = ?, updated_at = datetime('now') WHERE user_id = ?`).run(
      details.score,
      userId
    );
    db.prepare(
      `INSERT INTO trust_score_history (user_id, previous_score, new_score, delta, reason, category, transaction_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      userId,
      previousScore,
      details.score,
      details.score - previousScore,
      reason,
      category,
      transactionId
    );
  }
  return details.score;
}

export function evaluateAndLogUserFraud(userId: number, contextTitle = ''): void {
  const dupCount = contextTitle
    ? ((
        db
          .prepare(
            `SELECT COUNT(*) as c FROM resources WHERE owner_id = ? AND lower(title) = lower(?) AND status != 'archived'`
          )
          .get(userId, contextTitle) as { c: number }
      ).c ?? 0) - 1
    : 0;

  const recentListings = (
    db
      .prepare(
        `SELECT COUNT(*) as c FROM resources WHERE owner_id = ? AND datetime(created_at) > datetime('now', '-24 hours')`
      )
      .get(userId) as { c: number }
  ).c;

  const reqCounts = db
    .prepare(
      `SELECT COUNT(*) as total,
              SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) as cancelled
       FROM borrow_requests
       WHERE requester_id = ? AND datetime(created_at) > datetime('now', '-30 days')`
    )
    .get(userId) as { total: number; cancelled: number | null };

  const evaluation = evaluateFraudSignals({
    duplicateTitleCount: Math.max(0, dupCount),
    recentListings24h: recentListings,
    cancelledRequestsLast30d: reqCounts.cancelled ?? 0,
    totalRequestsLast30d: reqCounts.total ?? 0,
    selfInteractionAttempts: 0,
    unusualReviewBurst: false,
  });

  if (evaluation.riskScore >= 30) {
    db.prepare(
      `INSERT INTO fraud_alerts (entity_type, entity_id, user_id, risk_score, severity, signals_json, explanation, status)
       VALUES ('user', ?, ?, ?, ?, ?, ?, 'open')`
    ).run(
      userId,
      userId,
      evaluation.riskScore,
      evaluation.severity,
      JSON.stringify(evaluation.reasons),
      evaluation.reasons.join('; ')
    );
  }
}

export function getBookedQtyForDateRange(
  resourceId: number,
  startDate: string,
  endDate: string,
  excludeTransactionId?: number
): number {
  const excl = excludeTransactionId ? ' AND t.id != ?' : '';
  const params = excludeTransactionId
    ? [resourceId, endDate, startDate, excludeTransactionId]
    : [resourceId, endDate, startDate];

  const row = db
    .prepare(
      `SELECT COALESCE(SUM(t.quantity), 0) as booked_qty
       FROM transactions t
       WHERE t.resource_id = ?
         AND t.status IN ('reserved', 'handover_pending', 'active', 'return_requested')
         AND date(t.borrow_date) <= date(?)
         AND date(t.due_date) >= date(?)
         ${excl}`
    )
    .get(...params) as { booked_qty: number } | undefined;

  return Number(row?.booked_qty ?? 0);
}
