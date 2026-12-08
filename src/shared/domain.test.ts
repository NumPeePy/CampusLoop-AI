import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAppRoute,
  computeProfileCompletion,
  computeTrustLevel,
  computeTrustMilestoneProgress,
  computeTrustScore,
  estimateCampusDistance,
  estimateSustainabilityImpact,
  evaluateFraudSignals,
  extractPublicProfileCode,
  forecastDemand,
  formatSimpleTransactionStatus,
  getTransactionStepIndex,
  parseAppRoute,
  scoreResourceMatch,
} from './domain';
import type { ResourceRecord } from './types';

test('new user with zero activity gets baseline 70 and insufficient-data flag', () => {
  const result = computeTrustScore({
    completedReturns: 0,
    onTimeReturns: 0,
    lateReturns: 0,
    ratingsAvg: null,
    ratingCount: 0,
    accurateListingsRatio: 1,
    totalCompletedTx: 0,
    confirmedPenalties: 0,
  });
  assert.equal(result.score, 70);
  assert.equal(result.hasSufficientData, false);
});

test('reliable active contributor achieves high trust score', () => {
  const result = computeTrustScore({
    completedReturns: 8,
    onTimeReturns: 8,
    lateReturns: 0,
    ratingsAvg: 4.9,
    ratingCount: 6,
    accurateListingsRatio: 1,
    totalCompletedTx: 10,
    confirmedPenalties: 0,
  });
  assert.equal(result.hasSufficientData, true);
  assert.ok(result.score >= 95);
  assert.ok(result.badges.includes('Punctual Returner'));
});

test('confirmed penalties reduce trust score cleanly within bounds', () => {
  const result = computeTrustScore({
    completedReturns: 4,
    onTimeReturns: 2,
    lateReturns: 2,
    ratingsAvg: 3.0,
    ratingCount: 2,
    accurateListingsRatio: 0.75,
    totalCompletedTx: 4,
    confirmedPenalties: 2,
  });
  assert.ok(result.score < 70);
  assert.ok(result.score >= 10);
});

test('campus distance estimates zero for same zone and positive across zones', () => {
  assert.equal(estimateCampusDistance('Main Library', 'Main Library'), 0);
  assert.ok(estimateCampusDistance('Main Library', 'Hostel Common Area') > 200);
});

test('recommendation scoring ranks relevant available nearby resource higher', () => {
  const base: ResourceRecord = {
    id: 1,
    ownerId: 2,
    ownerName: 'Priya Sharma',
    ownerDepartment: 'Electronics',
    ownerTrustScore: 92,
    ownerVerificationStatus: 'verified',
    title: 'Casio FX-991EX Scientific Calculator',
    categoryId: 3,
    categoryName: 'Scientific Calculators',
    subcategory: 'Non-Programmable',
    description: 'Approved for university engineering mathematics examinations.',
    condition: 'like_new',
    status: 'available',
    quantity: 2,
    availableQty: 2,
    location: 'Electronics Department',
    maxBorrowDays: 7,
    sharingMethod: 'borrow',
    rentalPricePerDay: 0,
    rentalDeposit: 0,
    specialInstructions: '',
    viewsCount: 12,
    images: [],
    tags: ['casio', 'calculator', 'exam'],
    isBundle: false,
    bundleItems: [],
    expiresAt: null,
    createdAt: '2026-12-01T00:00:00Z',
    isDemo: true,
  };
  const unavailableOther: ResourceRecord = {
    ...base,
    id: 2,
    title: 'Wooden T-Square Drafting Scale',
    categoryName: 'Engineering Drawing Instruments',
    status: 'borrowed',
    availableQty: 0,
    location: 'Hostel Common Area',
    ownerTrustScore: 68,
    tags: ['drafting'],
  };

  const matchA = scoreResourceMatch(base, { keywords: ['scientific', 'calculator'], desiredDays: 2 }, 'Electronics Department');
  const matchB = scoreResourceMatch(unavailableOther, { keywords: ['scientific', 'calculator'], desiredDays: 2 }, 'Electronics Department');
  assert.ok(matchA.score > matchB.score);
  assert.ok(matchA.reasons.length > 0);

  const donateItem: ResourceRecord = { ...base, id: 3, sharingMethod: 'donate' };
  const borrowItem: ResourceRecord = { ...base, id: 4, sharingMethod: 'borrow' };
  const donateScore = scoreResourceMatch(donateItem, { keywords: ['calculator'], sharingMethod: 'donate' });
  const borrowScore = scoreResourceMatch(borrowItem, { keywords: ['calculator'], sharingMethod: 'donate' });
  assert.ok(donateScore.score > borrowScore.score);
  assert.ok(donateScore.reasons.some((r) => r.includes('donate mode')));
});

test('demand forecast guards against insufficient history and predicts exam uplift', () => {
  const short = forecastDemand([{ periodDate: '2026-09', requestCount: 10, completedCount: 8, isExamPeriod: false }]);
  assert.equal(short.sufficientData, false);

  const full = forecastDemand(
    [
      { periodDate: '2026-07', requestCount: 10, completedCount: 9, isExamPeriod: false },
      { periodDate: '2026-08', requestCount: 14, completedCount: 12, isExamPeriod: false },
      { periodDate: '2026-09', requestCount: 18, completedCount: 16, isExamPeriod: false },
      { periodDate: '2026-10', requestCount: 28, completedCount: 25, isExamPeriod: true },
    ],
    true
  );
  assert.equal(full.sufficientData, true);
  assert.ok(full.predictedNextPeriod >= 24);
});

test('fraud evaluation escalates duplicate + cancellation + self-loop signals', () => {
  const low = evaluateFraudSignals({
    duplicateTitleCount: 0,
    recentListings24h: 1,
    cancelledRequestsLast30d: 0,
    totalRequestsLast30d: 3,
    selfInteractionAttempts: 0,
    unusualReviewBurst: false,
  });
  assert.equal(low.severity, 'low');

  const critical = evaluateFraudSignals({
    duplicateTitleCount: 2,
    recentListings24h: 6,
    cancelledRequestsLast30d: 4,
    totalRequestsLast30d: 5,
    selfInteractionAttempts: 1,
    unusualReviewBurst: true,
  });
  assert.equal(critical.severity, 'critical');
  assert.ok(critical.reasons.length >= 3);
});

test('sustainability impact computes transparent estimates', () => {
  const impact = estimateSustainabilityImpact(10, 5, 10000);
  assert.equal(impact.duplicatePurchasesAvoided, 11);
  assert.equal(impact.estimatedSavingsInr, 7200);
  assert.ok(impact.assumptions.length >= 2);
});

test('profile completion tracks missing fields and 100% completion accurately', () => {
  const partial = computeProfileCompletion({
    verificationStatus: 'verified',
    academicYear: 'Third Year',
    division: 'A',
    preferredLocation: 'Main Library',
    bio: '',
    academicInterests: [],
    neededCategories: [],
  });
  assert.equal(partial.percentage, 50);
  assert.ok(partial.missingFields.includes('Academic bio'));

  const complete = computeProfileCompletion({
    verificationStatus: 'verified',
    academicYear: 'Third Year',
    division: 'A',
    preferredLocation: 'Main Library',
    bio: 'Electronics student sharing circuit analyzers.',
    academicInterests: ['VLSI'],
    neededCategories: ['Oscilloscopes'],
  });
  assert.equal(complete.percentage, 100);
  assert.equal(complete.missingFields.length, 0);
});

test('transaction lifecycle step index maps all operational states monotonically', () => {
  assert.equal(getTransactionStepIndex('reserved'), 2);
  assert.equal(getTransactionStepIndex('handover_pending'), 3);
  assert.equal(getTransactionStepIndex('active'), 4);
  assert.equal(getTransactionStepIndex('return_requested'), 5);
  assert.equal(getTransactionStepIndex('completed'), 7);
});

test('trust level maps scores to Bronze, Silver, and Gold tiers accurately', () => {
  assert.equal(computeTrustLevel(50), 'Bronze');
  assert.equal(computeTrustLevel(70), 'Bronze');
  assert.equal(computeTrustLevel(74), 'Bronze');
  assert.equal(computeTrustLevel(75), 'Silver');
  assert.equal(computeTrustLevel(89), 'Silver');
  assert.equal(computeTrustLevel(90), 'Gold');
  assert.equal(computeTrustLevel(98), 'Gold');
});

test('extractPublicProfileCode parses raw IDs, JSON QR payloads, and share links', () => {
  assert.equal(extractPublicProfileCode('clid-abc12345'), 'CLID-ABC12345');
  assert.equal(
    extractPublicProfileCode(JSON.stringify({ type: 'CAMPUSLOOP_ID', code: 'CLID-Q9336UMF8E' })),
    'CLID-Q9336UMF8E'
  );
  assert.equal(
    extractPublicProfileCode('https://campusloop.edu/?connect=CLID-XYZ987'),
    'CLID-XYZ987'
  );
  assert.equal(extractPublicProfileCode('{malformed'), '');
});

test('computeTrustMilestoneProgress calculates Bronze, Silver, and Gold activity progress accurately', () => {
  const bronze = computeTrustMilestoneProgress(70, 1);
  assert.equal(bronze.currentLevel, 'Bronze');
  assert.equal(bronze.nextMilestoneLabel, 'Silver');
  assert.equal(bronze.targetTx, 3);
  assert.equal(bronze.pointsRemaining, 5);
  assert.equal(bronze.progressPct, 33);

  const silver = computeTrustMilestoneProgress(80, 3);
  assert.equal(silver.currentLevel, 'Silver');
  assert.equal(silver.nextMilestoneLabel, 'Gold');
  assert.equal(silver.targetTx, 6);
  assert.equal(silver.pointsRemaining, 10);
  assert.equal(silver.progressPct, 50);

  const gold = computeTrustMilestoneProgress(94, 1);
  assert.equal(gold.currentLevel, 'Gold');
  assert.equal(gold.nextMilestoneLabel, 'Gold Peak');
  assert.equal(gold.targetTx, 10);
  assert.equal(gold.progressPct, 10);

  const capped = computeTrustMilestoneProgress(100, 14);
  assert.equal(capped.progressPct, 100);
  assert.equal(capped.pointsRemaining, 0);
});

test('formatSimpleTransactionStatus maps backend lifecycle states to clear user labels', () => {
  assert.deepEqual(formatSimpleTransactionStatus('pending'), { label: 'Requested', tone: 'amber' });
  assert.deepEqual(formatSimpleTransactionStatus('reserved'), { label: 'Approved', tone: 'indigo' });
  assert.deepEqual(formatSimpleTransactionStatus('handover_pending'), { label: 'Ready for Pickup', tone: 'amber' });
  assert.deepEqual(formatSimpleTransactionStatus('active', false), { label: 'Borrowed', tone: 'teal' });
  assert.deepEqual(formatSimpleTransactionStatus('active', true), { label: 'Borrowed (Overdue)', tone: 'red' });
  assert.deepEqual(formatSimpleTransactionStatus('return_requested'), { label: 'Return Requested', tone: 'amber' });
  assert.deepEqual(formatSimpleTransactionStatus('completed'), { label: 'Completed', tone: 'green' });
  assert.deepEqual(formatSimpleTransactionStatus('cancelled'), { label: 'Cancelled', tone: 'neutral' });
  assert.deepEqual(formatSimpleTransactionStatus('disputed'), { label: 'Disputed', tone: 'red' });
});

test('parseAppRoute and buildAppRoute preserve multi-view routes, params, and 404 fallbacks', () => {
  assert.equal(parseAppRoute('/').area, 'home');
  assert.equal(parseAppRoute('/home').area, 'home');
  assert.equal(parseAppRoute('/login').area, 'login');

  const explore = parseAppRoute('/explore', '?tab=saved&q=calc');
  assert.equal(explore.area, 'explore');
  assert.equal(explore.exploreSub, 'saved');
  assert.equal(explore.exploreQuery, 'calc');

  const resDetail = parseAppRoute('/resources/42');
  assert.equal(resDetail.area, 'explore');
  assert.equal(resDetail.resourceId, 42);

  const inbox = parseAppRoute('/activity', '?tab=inbox&conv=7');
  assert.equal(inbox.area, 'activity');
  assert.equal(inbox.activityTab, 'inbox');
  assert.equal(inbox.conversationId, 7);

  const txDetail = parseAppRoute('/activity/19');
  assert.equal(txDetail.area, 'activity');
  assert.equal(txDetail.transactionId, 19);

  const prof = parseAppRoute('/profile', '?section=connections');
  assert.equal(prof.area, 'profile');
  assert.equal(prof.profileSection, 'connections');

  const admin = parseAppRoute('/admin/analytics');
  assert.equal(admin.area, 'admin');
  assert.equal(admin.adminSection, 'analytics');

  const nf = parseAppRoute('/nonexistent-page');
  assert.equal(nf.area, 'not_found');
  assert.equal(nf.unknownPath, '/nonexistent-page');

  assert.equal(buildAppRoute({ area: 'explore', resourceId: 42 }), '/resources/42');
  assert.equal(buildAppRoute({ area: 'explore', exploreSub: 'saved', exploreQuery: 'arduino' }), '/explore?tab=saved&q=arduino');
  assert.equal(buildAppRoute({ area: 'activity', activityTab: 'inbox', conversationId: 9 }), '/activity?tab=inbox&conv=9');
  assert.equal(buildAppRoute({ area: 'activity', transactionId: 19 }), '/activity/19');
  assert.equal(buildAppRoute({ area: 'admin', adminSection: 'analytics' }), '/admin/analytics');
});

