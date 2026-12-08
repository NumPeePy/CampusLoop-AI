import type { CampusZone, ResourceCondition, ResourceRecord, SharingMethod, TrustLevel } from './types.ts';

export const CAMPUS_ZONES: CampusZone[] = [
  'Main Library',
  'Electronics Department',
  'Mechanical Block',
  'Computer Department',
  'Central Laboratory',
  'Hostel Common Area',
  'Student Activity Center',
];

// Approximate walking distances (meters) between general campus zones (no private addresses)
const ZONE_COORDS: Record<CampusZone, { x: number; y: number }> = {
  'Main Library': { x: 0, y: 0 },
  'Computer Department': { x: 140, y: 80 },
  'Electronics Department': { x: 210, y: -40 },
  'Central Laboratory': { x: 110, y: -120 },
  'Mechanical Block': { x: 320, y: 120 },
  'Student Activity Center': { x: -120, y: 150 },
  'Hostel Common Area': { x: -240, y: 290 },
};

export function estimateCampusDistance(a?: CampusZone | null, b?: CampusZone | null): number {
  if (!a || !b) return 250;
  const pa = ZONE_COORDS[a] ?? { x: 0, y: 0 };
  const pb = ZONE_COORDS[b] ?? { x: 0, y: 0 };
  return Math.round(Math.hypot(pa.x - pb.x, pa.y - pb.y));
}

export interface TrustScoreInputs {
  completedReturns: number;
  onTimeReturns: number;
  lateReturns: number;
  ratingsAvg: number | null; // 1..5
  ratingCount: number;
  accurateListingsRatio: number; // 0..1
  totalCompletedTx: number;
  confirmedPenalties: number; // proven damage / fraud / verified cancellations
}

export interface TrustScoreBreakdown {
  score: number;
  hasSufficientData: boolean;
  returnReliabilityScore: number; // out of 40
  ratingsScore: number; // out of 25
  listingAccuracyScore: number; // out of 20
  activityScore: number; // out of 15
  penaltyDeduction: number;
  badges: string[];
}

/**
 * Computes transparent student Trust Score (baseline 70/100 for new verified users).
 * Weights: 40% Return Reliability, 25% Transaction Ratings, 20% Listing Accuracy, 15% Platform Activity.
 */
export function computeTrustScore(inputs: TrustScoreInputs): TrustScoreBreakdown {
  const hasActivity = inputs.completedReturns > 0 || inputs.ratingCount > 0 || inputs.totalCompletedTx > 0;
  if (!hasActivity && inputs.confirmedPenalties === 0) {
    return {
      score: 70,
      hasSufficientData: false,
      returnReliabilityScore: 28,
      ratingsScore: 17.5,
      listingAccuracyScore: 14,
      activityScore: 10.5,
      penaltyDeduction: 0,
      badges: ['New Verified Member'],
    };
  }

  const returnRatio =
    inputs.completedReturns > 0
      ? Math.max(0, Math.min(1, inputs.onTimeReturns / inputs.completedReturns))
      : 0.75;
  const returnReliabilityScore = Math.round(returnRatio * 40 * 10) / 10;

  const ratingNormalized =
    inputs.ratingsAvg !== null && inputs.ratingCount > 0
      ? Math.max(0, Math.min(1, inputs.ratingsAvg / 5))
      : 0.75;
  const ratingsScore = Math.round(ratingNormalized * 25 * 10) / 10;

  const accuracyClamped = Math.max(0, Math.min(1, inputs.accurateListingsRatio));
  const listingAccuracyScore = Math.round(accuracyClamped * 20 * 10) / 10;

  const activityNormalized = Math.min(1, inputs.totalCompletedTx / 10);
  const activityScore = Math.round((0.4 + 0.6 * activityNormalized) * 15 * 10) / 10;

  const penaltyDeduction = Math.min(45, inputs.confirmedPenalties * 8 + inputs.lateReturns * 2);
  const raw = returnReliabilityScore + ratingsScore + listingAccuracyScore + activityScore - penaltyDeduction;
  const score = Math.max(10, Math.min(100, Math.round(raw)));

  const badges: string[] = [];
  if (inputs.onTimeReturns >= 3 && inputs.lateReturns === 0) badges.push('Punctual Returner');
  if (inputs.totalCompletedTx >= 5) badges.push('Active Contributor');
  if (inputs.ratingsAvg !== null && inputs.ratingsAvg >= 4.7 && inputs.ratingCount >= 2) {
    badges.push('Top Rated Peer');
  }
  if (badges.length === 0) badges.push('Verified Participant');

  return {
    score,
    hasSufficientData: inputs.totalCompletedTx >= 1 || inputs.ratingCount >= 1,
    returnReliabilityScore,
    ratingsScore,
    listingAccuracyScore,
    activityScore,
    penaltyDeduction,
    badges,
  };
}

export interface SearchIntent {
  keywords: string[];
  categoryHint?: string;
  preferredLocation?: CampusZone;
  desiredDays?: number;
  sharingMethod?: SharingMethod;
}

const CONDITION_WEIGHT: Record<ResourceCondition, number> = {
  like_new: 1.0,
  good: 0.85,
  fair: 0.65,
  worn: 0.45,
};

export function scoreResourceMatch(
  resource: ResourceRecord,
  intent: SearchIntent,
  userZone?: CampusZone | null,
  userInterests: string[] = []
): { score: number; reasons: string[]; distanceMeters: number } {
  const haystack = `${resource.title} ${resource.categoryName} ${resource.subcategory} ${resource.description} ${resource.tags.join(' ')}`.toLowerCase();
  let keywordHits = 0;
  for (const kw of intent.keywords) {
    const clean = kw.trim().toLowerCase();
    if (clean.length >= 2 && haystack.includes(clean)) {
      keywordHits++;
    }
  }

  const relevance =
    intent.keywords.length > 0
      ? Math.min(1, keywordHits / Math.max(1, Math.min(intent.keywords.length, 3)))
      : 0.55;

  const categoryMatch =
    intent.categoryHint &&
    (resource.categoryName.toLowerCase().includes(intent.categoryHint.toLowerCase()) ||
      resource.subcategory.toLowerCase().includes(intent.categoryHint.toLowerCase()))
      ? 1
      : 0;

  const availabilityScore = resource.status === 'available' && resource.availableQty > 0 ? 1 : 0.15;
  const dist = estimateCampusDistance(intent.preferredLocation ?? userZone, resource.location);
  const proximityScore = Math.max(0, 1 - dist / 600);
  const trustScoreNorm = Math.max(0, Math.min(1, resource.ownerTrustScore / 100));
  const conditionScore = CONDITION_WEIGHT[resource.condition] ?? 0.7;
  const durationScore =
    intent.desiredDays && resource.maxBorrowDays < intent.desiredDays ? 0.35 : 1.0;

  const interestBoost = userInterests.some((i) => haystack.includes(i.toLowerCase())) ? 0.08 : 0;
  const sharingMethodBoost =
    intent.sharingMethod && resource.sharingMethod === intent.sharingMethod ? 0.1 : 0;

  const weighted =
    relevance * 0.36 +
    categoryMatch * 0.14 +
    availabilityScore * 0.17 +
    proximityScore * 0.12 +
    trustScoreNorm * 0.09 +
    conditionScore * 0.05 +
    durationScore * 0.03 +
    interestBoost +
    sharingMethodBoost;

  const score = Math.max(5, Math.min(99, Math.round(weighted * 100)));

  const reasons: string[] = [];
  if (keywordHits > 0) reasons.push(`Matches ${keywordHits} search term${keywordHits > 1 ? 's' : ''}`);
  if (categoryMatch > 0) reasons.push(`Category fit: ${resource.categoryName}`);
  if (intent.sharingMethod && resource.sharingMethod === intent.sharingMethod) {
    reasons.push(`Matches ${resource.sharingMethod} mode`);
  }
  if (resource.status === 'available' && resource.availableQty > 0) {
    reasons.push(`Available now (${resource.availableQty} unit${resource.availableQty > 1 ? 's' : ''})`);
  } else {
    reasons.push('Currently unavailable (waitlist open)');
  }
  if (dist <= 160) reasons.push(`Nearby at ${resource.location} (~${dist}m)`);
  if (resource.ownerTrustScore >= 85) reasons.push(`High owner trust (${resource.ownerTrustScore}/100)`);
  if (intent.desiredDays && resource.maxBorrowDays >= intent.desiredDays) {
    reasons.push(`Supports ${intent.desiredDays}-day window`);
  }

  return { score, reasons, distanceMeters: dist };
}

export interface DemandPoint {
  periodDate: string;
  requestCount: number;
  completedCount: number;
  isExamPeriod: boolean;
}

export interface DemandForecastResult {
  sufficientData: boolean;
  historicalAverage: number;
  predictedNextPeriod: number;
  percentageChange: number;
  confidenceLabel: 'High' | 'Moderate' | 'Low' | 'Insufficient Data';
  confidenceScore: number;
  methodology: string;
}

/**
 * Simple ordinary least squares regression + exam-period seasonal adjustment over real demand records.
 */
export function forecastDemand(
  history: DemandPoint[],
  upcomingIsExamPeriod = false
): DemandForecastResult {
  if (history.length < 3) {
    return {
      sufficientData: false,
      historicalAverage: history.length
        ? Math.round(history.reduce((s, p) => s + p.requestCount, 0) / history.length)
        : 0,
      predictedNextPeriod: 0,
      percentageChange: 0,
      confidenceLabel: 'Insufficient Data',
      confidenceScore: 0,
      methodology: 'Requires at least 3 historical periods of platform activity.',
    };
  }

  const n = history.length;
  const xs = history.map((_, idx) => idx);
  const ys = history.map((p) => p.requestCount);

  const sumX = xs.reduce((a, b) => a + b, 0);
  const sumY = ys.reduce((a, b) => a + b, 0);
  const meanX = sumX / n;
  const meanY = sumY / n;

  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - meanX) * (ys[i] - meanY);
    den += (xs[i] - meanX) * (xs[i] - meanX);
  }
  const slope = den === 0 ? 0 : num / den;
  const intercept = meanY - slope * meanX;

  let basePrediction = intercept + slope * n;
  // Exam period multiplier derived from historical ratio when both exam & non-exam data exist
  const examPts = history.filter((h) => h.isExamPeriod);
  const regularPts = history.filter((h) => !h.isExamPeriod);
  if (upcomingIsExamPeriod && examPts.length > 0 && regularPts.length > 0) {
    const examAvg = examPts.reduce((s, p) => s + p.requestCount, 0) / examPts.length;
    const regAvg = regularPts.reduce((s, p) => s + p.requestCount, 0) / regularPts.length;
    if (regAvg > 0) {
      const ratio = Math.min(1.8, Math.max(0.9, examAvg / regAvg));
      basePrediction *= ratio;
    }
  }

  const predictedNextPeriod = Math.max(0, Math.round(basePrediction));
  const latest = ys[ys.length - 1] || meanY || 1;
  const percentageChange = Math.round(((predictedNextPeriod - latest) / Math.max(1, latest)) * 100);

  // R-squared / variance stability for honest confidence reporting
  const ssTot = ys.reduce((s, y) => s + Math.pow(y - meanY, 2), 0);
  const ssRes = ys.reduce((s, y, i) => s + Math.pow(y - (intercept + slope * i), 2), 0);
  const r2 = ssTot === 0 ? 0.65 : Math.max(0, Math.min(1, 1 - ssRes / ssTot));
  const sampleFactor = Math.min(1, n / 8);
  const confidenceScore = Math.round((0.5 * r2 + 0.5 * sampleFactor) * 100);
  const confidenceLabel: DemandForecastResult['confidenceLabel'] =
    confidenceScore >= 70 ? 'High' : confidenceScore >= 45 ? 'Moderate' : 'Low';

  return {
    sufficientData: true,
    historicalAverage: Math.round(meanY * 10) / 10,
    predictedNextPeriod,
    percentageChange,
    confidenceLabel,
    confidenceScore,
    methodology: 'Linear trend regression with exam-schedule seasonal adjustment',
  };
}

export interface FraudSignalInput {
  duplicateTitleCount: number;
  recentListings24h: number;
  cancelledRequestsLast30d: number;
  totalRequestsLast30d: number;
  selfInteractionAttempts: number;
  unusualReviewBurst: boolean;
}

export interface FraudEvaluation {
  riskScore: number; // 0..100
  severity: 'low' | 'medium' | 'high' | 'critical';
  reasons: string[];
}

export function evaluateFraudSignals(input: FraudSignalInput): FraudEvaluation {
  let score = 0;
  const reasons: string[] = [];

  if (input.duplicateTitleCount > 0) {
    score += Math.min(35, input.duplicateTitleCount * 20);
    reasons.push(`${input.duplicateTitleCount} near-duplicate listing(s) detected`);
  }
  if (input.recentListings24h >= 5) {
    score += 25;
    reasons.push(`High posting velocity (${input.recentListings24h} listings in 24h)`);
  }
  if (input.totalRequestsLast30d >= 3) {
    const cancelRate = input.cancelledRequestsLast30d / input.totalRequestsLast30d;
    if (cancelRate >= 0.5) {
      score += 25;
      reasons.push(`Elevated cancellation ratio (${Math.round(cancelRate * 100)}%)`);
    }
  }
  if (input.selfInteractionAttempts > 0) {
    score += 40;
    reasons.push('Attempted self-transaction or circular review pattern');
  }
  if (input.unusualReviewBurst) {
    score += 20;
    reasons.push('Unusual synchronized review timing');
  }

  const riskScore = Math.min(100, score);
  const severity: FraudEvaluation['severity'] =
    riskScore >= 80 ? 'critical' : riskScore >= 55 ? 'high' : riskScore >= 30 ? 'medium' : 'low';

  return { riskScore, severity, reasons };
}

export function estimateSustainabilityImpact(
  completedBorrows: number,
  completedDonations: number,
  totalReferenceValueInr: number
) {
  // Transparent estimation formula: assume 72% of completed borrows/donations prevented a duplicate purchase
  const duplicatePurchasesAvoided = Math.round((completedBorrows + completedDonations) * 0.72);
  const estimatedSavingsInr = Math.round(totalReferenceValueInr * 0.72);
  return {
    duplicatePurchasesAvoided,
    estimatedSavingsInr,
    assumptions: [
      'Estimated duplicate purchases avoided assumes 72% of completed borrows and donations displaced a new purchase.',
      'Estimated student financial savings use administrator-declared category reference prices.',
      'Figures are platform usage estimates, not measured environmental outcomes.',
    ],
  };
}

export function computeProfileCompletion(user: {
  verificationStatus: string;
  academicYear?: string;
  division?: string;
  preferredLocation?: string;
  bio?: string;
  academicInterests?: string[];
  neededCategories?: string[];
}): { percentage: number; completedCount: number; totalCount: number; missingFields: string[] } {
  const checks: Array<{ label: string; done: boolean }> = [
    { label: 'College identity verification', done: user.verificationStatus === 'verified' },
    { label: 'Academic year & division', done: Boolean(user.academicYear?.trim() && user.division?.trim()) },
    { label: 'Preferred campus zone', done: Boolean(user.preferredLocation?.trim()) },
    { label: 'Academic bio', done: Boolean(user.bio && user.bio.trim().length >= 8) },
    { label: 'Academic interests', done: Boolean(user.academicInterests && user.academicInterests.length > 0) },
    { label: 'Needed resource categories', done: Boolean(user.neededCategories && user.neededCategories.length > 0) },
  ];
  const completedCount = checks.filter((c) => c.done).length;
  const totalCount = checks.length;
  const percentage = Math.round((completedCount / totalCount) * 100);
  const missingFields = checks.filter((c) => !c.done).map((c) => c.label);
  return { percentage, completedCount, totalCount, missingFields };
}

export const TRANSACTION_LIFECYCLE_STEPS = [
  'Request Submitted',
  'Approved',
  'Reservation Confirmed',
  'QR Handover',
  'Active Borrowing',
  'Return Requested',
  'QR Return Verified',
  'Completed',
] as const;

export function getTransactionStepIndex(status: string): number {
  switch (status) {
    case 'reserved':
      return 2;
    case 'handover_pending':
      return 3;
    case 'active':
      return 4;
    case 'return_requested':
      return 5;
    case 'completed':
      return 7;
    default:
      return 2;
  }
}

export function computeTrustLevel(trustScore: number): TrustLevel {
  if (trustScore >= 90) return 'Gold';
  if (trustScore >= 75) return 'Silver';
  return 'Bronze';
}

export interface TrustMilestoneProgress {
  currentLevel: TrustLevel;
  nextMilestoneLabel: string;
  currentTx: number;
  targetTx: number;
  targetTrustScore: number;
  pointsRemaining: number;
  progressPct: number;
}

export function computeTrustMilestoneProgress(
  trustScore: number,
  completedTransactionsCount: number
): TrustMilestoneProgress {
  const currentLevel = computeTrustLevel(trustScore);
  const safeTx = Math.max(0, Math.floor(Number.isFinite(completedTransactionsCount) ? completedTransactionsCount : 0));
  const safeScore = Math.max(0, Math.round(Number.isFinite(trustScore) ? trustScore : 0));

  const milestone =
    currentLevel === 'Bronze'
      ? { nextMilestoneLabel: 'Silver', targetTrustScore: 75, targetTx: 3 }
      : currentLevel === 'Silver'
        ? { nextMilestoneLabel: 'Gold', targetTrustScore: 90, targetTx: 6 }
        : { nextMilestoneLabel: 'Gold Peak', targetTrustScore: 100, targetTx: 10 };

  const progressPct = Math.max(0, Math.min(100, Math.round((safeTx / milestone.targetTx) * 100)));
  const pointsRemaining = Math.max(0, milestone.targetTrustScore - safeScore);

  return {
    currentLevel,
    nextMilestoneLabel: milestone.nextMilestoneLabel,
    currentTx: safeTx,
    targetTx: milestone.targetTx,
    targetTrustScore: milestone.targetTrustScore,
    pointsRemaining,
    progressPct,
  };
}

export function extractPublicProfileCode(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { type?: unknown; code?: unknown };
      if (parsed.type === 'CAMPUSLOOP_ID' && typeof parsed.code === 'string') {
        return parsed.code.trim().toUpperCase();
      }
    } catch {
      return '';
    }
  }
  if (trimmed.includes('connect=')) {
    try {
      const parsedUrl = trimmed.startsWith('http')
        ? new URL(trimmed)
        : new URL(trimmed, 'https://campusloop.local');
      const connectParam = parsedUrl.searchParams.get('connect');
      if (connectParam) return connectParam.trim().toUpperCase();
    } catch {
      const match = trimmed.match(/connect=([A-Za-z0-9-]+)/);
      if (match?.[1]) return match[1].trim().toUpperCase();
    }
  }
  return trimmed.toUpperCase();
}

export type SimpleTransactionLabel =
  | 'Requested'
  | 'Approved'
  | 'Ready for Pickup'
  | 'Borrowed'
  | 'Return Requested'
  | 'Completed'
  | 'Cancelled'
  | 'Disputed';

export function formatSimpleTransactionStatus(
  status: string,
  isOverdue = false
): { label: string; tone: 'neutral' | 'indigo' | 'teal' | 'amber' | 'red' | 'green' } {
  if (isOverdue && (status === 'active' || status === 'return_requested')) {
    return { label: status === 'return_requested' ? 'Return Requested (Overdue)' : 'Borrowed (Overdue)', tone: 'red' };
  }
  switch (status) {
    case 'pending':
      return { label: 'Requested', tone: 'amber' };
    case 'accepted':
      return { label: 'Approved', tone: 'teal' };
    case 'reserved':
      return { label: 'Approved', tone: 'indigo' };
    case 'handover_pending':
      return { label: 'Ready for Pickup', tone: 'amber' };
    case 'active':
      return { label: 'Borrowed', tone: 'teal' };
    case 'return_requested':
      return { label: 'Return Requested', tone: 'amber' };
    case 'completed':
      return { label: 'Completed', tone: 'green' };
    case 'cancelled':
    case 'rejected':
      return { label: 'Cancelled', tone: 'neutral' };
    case 'disputed':
      return { label: 'Disputed', tone: 'red' };
    default:
      return { label: status.replace(/_/g, ' '), tone: 'neutral' };
  }
}

export type PrimaryStudentRoute = 'home' | 'explore' | 'list' | 'activity' | 'profile';

export interface ParsedAppRoute {
  area: PrimaryStudentRoute | 'admin' | 'login' | 'not_found';
  resourceId?: number | null;
  transactionId?: number | null;
  exploreSub?: 'browse' | 'saved';
  exploreQuery?: string;
  exploreCategory?: string;
  exploreMode?: string;
  activityTab?: 'borrowing' | 'lending' | 'requests' | 'inbox';
  activityFilter?: string;
  conversationId?: number | null;
  listTab?: 'create' | 'mine';
  profileSection?: string;
  adminSection?: string;
  connectCode?: string;
  autostart?: boolean;
  unknownPath?: string;
}

export function parseAppRoute(pathname: string, search = ''): ParsedAppRoute {
  const cleanPath = (pathname || '/').replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search.startsWith('?') ? search : `?${search}`);
  const connectCode = params.get('connect')?.trim() || undefined;
  const autostart = params.get('autostart') === '1';

  if (cleanPath === '/' || cleanPath === '/login' || cleanPath === '/auth') {
    return { area: cleanPath === '/login' || cleanPath === '/auth' ? 'login' : 'home', connectCode, autostart };
  }
  if (cleanPath === '/home' || cleanPath === '/dashboard') {
    return { area: 'home', connectCode, autostart };
  }
  if (cleanPath === '/explore') {
    return {
      area: 'explore',
      exploreSub: params.get('tab') === 'saved' ? 'saved' : 'browse',
      exploreQuery: params.get('q') ?? undefined,
      exploreCategory: params.get('cat') ?? undefined,
      exploreMode: params.get('mode') ?? undefined,
      connectCode,
    };
  }
  const resMatch = cleanPath.match(/^\/resources\/(\d+)$/);
  if (resMatch) {
    return {
      area: 'explore',
      resourceId: Number(resMatch[1]),
      exploreSub: 'browse',
      connectCode,
    };
  }
  if (cleanPath === '/list') {
    return {
      area: 'list',
      listTab: params.get('tab') === 'mine' ? 'mine' : 'create',
      connectCode,
    };
  }
  if (cleanPath === '/activity') {
    const rawTab = params.get('tab');
    const activityTab =
      rawTab === 'borrowing' || rawTab === 'lending' || rawTab === 'requests' || rawTab === 'inbox'
        ? rawTab
        : 'borrowing';
    const rawConv = params.get('conv');
    return {
      area: 'activity',
      activityTab,
      activityFilter: params.get('filter') ?? undefined,
      conversationId: rawConv && /^\d+$/.test(rawConv) ? Number(rawConv) : undefined,
      connectCode,
    };
  }
  const txMatch = cleanPath.match(/^\/activity\/(\d+)$/);
  if (txMatch) {
    return {
      area: 'activity',
      activityTab: 'borrowing',
      transactionId: Number(txMatch[1]),
      connectCode,
    };
  }
  if (cleanPath === '/messages') {
    const rawConv = params.get('conv');
    return {
      area: 'activity',
      activityTab: 'inbox',
      conversationId: rawConv && /^\d+$/.test(rawConv) ? Number(rawConv) : undefined,
    };
  }
  if (cleanPath === '/saved') {
    return { area: 'explore', exploreSub: 'saved' };
  }
  if (cleanPath === '/profile') {
    return {
      area: 'profile',
      profileSection: params.get('section') ?? 'overview',
      connectCode,
    };
  }
  if (cleanPath === '/support') {
    return { area: 'profile', profileSection: 'support' };
  }
  if (cleanPath === '/admin') {
    return {
      area: 'admin',
      adminSection: params.get('section') ?? 'overview',
    };
  }
  const adminSubMatch = cleanPath.match(/^\/admin\/([a-z-]+)$/);
  if (adminSubMatch) {
    return {
      area: 'admin',
      adminSection: adminSubMatch[1],
    };
  }
  return { area: 'not_found', unknownPath: cleanPath, connectCode };
}

export function buildAppRoute(route: Partial<ParsedAppRoute>): string {
  const params = new URLSearchParams();
  if (route.area === 'login') return '/login';
  if (route.area === 'admin') {
    const sec = route.adminSection && route.adminSection !== 'overview' ? route.adminSection : '';
    return sec ? `/admin/${sec}` : '/admin';
  }
  if (route.area === 'explore') {
    if (route.resourceId) return `/resources/${route.resourceId}`;
    if (route.exploreSub === 'saved') params.set('tab', 'saved');
    if (route.exploreQuery) params.set('q', route.exploreQuery);
    if (route.exploreCategory) params.set('cat', route.exploreCategory);
    if (route.exploreMode) params.set('mode', route.exploreMode);
    const qs = params.toString();
    return qs ? `/explore?${qs}` : '/explore';
  }
  if (route.area === 'list') {
    if (route.listTab === 'mine') params.set('tab', 'mine');
    const qs = params.toString();
    return qs ? `/list?${qs}` : '/list';
  }
  if (route.area === 'activity') {
    if (route.transactionId) return `/activity/${route.transactionId}`;
    if (route.activityTab && route.activityTab !== 'borrowing') params.set('tab', route.activityTab);
    if (route.activityFilter) params.set('filter', route.activityFilter);
    if (route.conversationId) params.set('conv', String(route.conversationId));
    const qs = params.toString();
    return qs ? `/activity?${qs}` : '/activity';
  }
  if (route.area === 'profile') {
    if (route.profileSection && route.profileSection !== 'overview') {
      params.set('section', route.profileSection);
    }
    const qs = params.toString();
    return qs ? `/profile?${qs}` : '/profile';
  }
  return '/home';
}


