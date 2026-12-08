import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const tempDbPath = path.join(os.tmpdir(), `campusloop-test-${process.pid}-${Date.now()}.db`);
process.env.CAMPUSLOOP_DB_PATH = tempDbPath;
process.env.ALLOW_DEV_OTP_PREVIEW = 'false';

let server: http.Server;
let baseUrl = '';
const createdBackupFiles: string[] = [];

class CookieClient {
  private cookies = new Map<string, string>();

  private captureCookies(res: globalThis.Response) {
    const headersObj = res.headers as unknown as { getSetCookie?: () => string[] };
    const setCookies =
      typeof headersObj.getSetCookie === 'function'
        ? headersObj.getSetCookie()
        : res.headers.get('set-cookie')
          ? [res.headers.get('set-cookie') as string]
          : [];
    for (const raw of setCookies) {
      const firstPart = raw.split(';')[0] ?? '';
      const eq = firstPart.indexOf('=');
      if (eq > 0) {
        const k = firstPart.slice(0, eq).trim();
        const v = firstPart.slice(eq + 1).trim();
        if (!v) this.cookies.delete(k);
        else this.cookies.set(k, v);
      }
    }
  }

  private cookieHeader(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  async request<T = Record<string, unknown>>(
    urlPath: string,
    opts: { method?: string; body?: unknown; formData?: FormData } = {}
  ): Promise<{ status: number; data: T }> {
    const headers: Record<string, string> = {
      'X-Requested-With': 'CampusLoop',
    };
    const cookieStr = this.cookieHeader();
    if (cookieStr) headers['Cookie'] = cookieStr;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';

    const res = await fetch(`${baseUrl}${urlPath}`, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.formData ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
    });
    this.captureCookies(res);
    const text = await res.text();
    let data = {} as T;
    if (text) {
      try {
        data = JSON.parse(text) as T;
      } catch {
        data = { raw: text } as unknown as T;
      }
    }
    return { status: res.status, data };
  }

  async rawGet(urlPath: string): Promise<globalThis.Response> {
    const headers: Record<string, string> = {};
    const cookieStr = this.cookieHeader();
    if (cookieStr) headers['Cookie'] = cookieStr;
    return fetch(`${baseUrl}${urlPath}`, { headers });
  }
}

async function loginAs(email: string): Promise<{ client: CookieClient; user: Record<string, unknown> }> {
  const client = new CookieClient();
  const res = await client.request<{ user: Record<string, unknown>; token?: string }>('/api/auth/demo-login', {
    method: 'POST',
    body: { email },
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.token, undefined, 'Session token must only be set via HttpOnly cookie');
  return { client, user: res.data.user };
}

test.before(async () => {
  const { initSchema } = await import('./db');
  const { ensureBaseConfigAndSeed } = await import('./seed');
  const { createApiRouter } = await import('./routes');
  initSchema();
  ensureBaseConfigAndSeed();
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', createApiRouter());
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

test.after(async () => {
  server?.close();
  const { db } = await import('./db');
  db.close();
  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${tempDbPath}${suffix}`;
    if (fs.existsSync(file)) fs.rmSync(file, { force: true });
  }
  const backupDir = path.join(path.dirname(tempDbPath), 'backups');
  for (const name of createdBackupFiles) {
    const p = path.join(backupDir, name);
    if (fs.existsSync(p)) fs.rmSync(p, { force: true });
  }
});

test('student cannot access admin overview or verify their own account', async () => {
  const { client: arjun } = await loginAs('arjun.mehta@campusloop.edu');

  const adminRes = await arjun.request('/api/admin/overview');
  assert.equal(adminRes.status, 403);

  const verifySelf = await arjun.request('/api/admin/users/1/verification', {
    method: 'POST',
    body: { status: 'verified' },
  });
  assert.equal(verifySelf.status, 403);
});

test('complete borrow -> accept -> QR handover -> replay protection -> QR return -> review lifecycle', async () => {
  const { client: priya } = await loginAs('priya.sharma@campusloop.edu');
  const { client: arjun } = await loginAs('arjun.mehta@campusloop.edu');
  const { client: mod } = await loginAs('vikram.nair@campusloop.edu');

  // Create a fresh resource as Priya
  const created = await priya.request<{ resource: { id: number } }>('/api/resources', {
    method: 'POST',
    body: {
      title: 'Test Logic Probe Analyzer ' + Date.now(),
      categoryId: 4,
      subcategory: 'Diagnostics',
      description: 'Clean 8-channel USB logic analyzer for lab verification testing.',
      condition: 'like_new',
      quantity: 1,
      location: 'Electronics Department',
      maxBorrowDays: 7,
      sharingMethod: 'borrow',
    },
  });
  assert.equal(created.status, 201);
  const resourceId = created.data.resource.id;

  // Arjun requests borrow
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const borrowReq = await arjun.request<{ requestId: number }>('/api/borrow-requests', {
    method: 'POST',
    body: {
      resourceId,
      startDate: today,
      endDate: tomorrow,
      intendedUse: 'Digital Logic Verification Lab',
    },
  });
  assert.equal(borrowReq.status, 201);
  const requestId = borrowReq.data.requestId;

  // Arjun cannot approve his own borrow request
  const selfApprove = await arjun.request(`/api/borrow-requests/${requestId}/respond`, {
    method: 'POST',
    body: { action: 'accept' },
  });
  assert.equal(selfApprove.status, 403);

  // Priya approves request -> creates reserved transaction
  const approve = await priya.request<{ txId: number }>(`/api/borrow-requests/${requestId}/respond`, {
    method: 'POST',
    body: { action: 'accept' },
  });
  assert.equal(approve.status, 200);
  const txId = approve.data.txId;

  // Overlapping date-range borrow request on the same unit must be blocked with 409
  const overlapReq = await arjun.request('/api/borrow-requests', {
    method: 'POST',
    body: {
      resourceId,
      startDate: today,
      endDate: tomorrow,
      intendedUse: 'Overlapping reservation attempt',
    },
  });
  assert.equal(overlapReq.status, 409);

  // Priya generates Handover QR
  const qrGen = await priya.request<{ shortCode: string }>(`/api/transactions/${txId}/qr/generate`, {
    method: 'POST',
    body: { purpose: 'handover', conditionRating: 'like_new', accessoriesIncluded: 'USB cable + probes' },
  });
  assert.equal(qrGen.status, 200);
  const handoverCode = qrGen.data.shortCode;

  // Unauthorized third party (moderator) cannot scan handover QR
  const wrongScan = await mod.request<{ errorCode: string }>('/api/transactions/qr/verify', {
    method: 'POST',
    body: { codeOrPayload: handoverCode },
  });
  assert.equal(wrongScan.status, 403);
  assert.equal(wrongScan.data.errorCode, 'UNAUTHORIZED');

  const invalidScan = await arjun.request<{ errorCode: string }>('/api/transactions/qr/verify', {
    method: 'POST',
    body: { codeOrPayload: 'BADCODE0' },
  });
  assert.equal(invalidScan.status, 404);
  assert.equal(invalidScan.data.errorCode, 'INVALID');

  // Arjun scans handover QR -> transaction becomes active
  const handoverVerify = await arjun.request<{ newStatus: string }>('/api/transactions/qr/verify', {
    method: 'POST',
    body: { codeOrPayload: handoverCode },
  });
  assert.equal(handoverVerify.status, 200);
  assert.equal(handoverVerify.data.newStatus, 'active');

  // Replay attempt must fail with 409 ALREADY_USED
  const replay = await arjun.request<{ errorCode: string }>('/api/transactions/qr/verify', {
    method: 'POST',
    body: { codeOrPayload: handoverCode },
  });
  assert.equal(replay.status, 409);
  assert.equal(replay.data.errorCode, 'ALREADY_USED');

  // Arjun requests return -> generates Return QR
  const returnQr = await arjun.request<{ shortCode: string }>(`/api/transactions/${txId}/qr/generate`, {
    method: 'POST',
    body: { purpose: 'return', conditionRating: 'like_new' },
  });
  assert.equal(returnQr.status, 200);

  // Priya scans Return QR -> transaction completes
  const returnVerify = await priya.request<{ newStatus: string }>('/api/transactions/qr/verify', {
    method: 'POST',
    body: { codeOrPayload: returnQr.data.shortCode, conditionRating: 'like_new' },
  });
  assert.equal(returnVerify.status, 200);
  assert.equal(returnVerify.data.newStatus, 'completed');

  // Arjun leaves verified review & duplicate review is blocked
  const rev1 = await arjun.request(`/api/transactions/${txId}/reviews`, {
    method: 'POST',
    body: { communication: 5, reliability: 5, accuracy: 5, overall: 5, comment: 'Smooth handover!' },
  });
  assert.equal(rev1.status, 201);

  const revDup = await arjun.request(`/api/transactions/${txId}/reviews`, {
    method: 'POST',
    body: { communication: 5, reliability: 5, accuracy: 5, overall: 5 },
  });
  assert.equal(revDup.status, 409);
});

test('listing edit, wishlist organization, support tickets, profile update, and unified trust score work end-to-end', async () => {
  const { client: priya } = await loginAs('priya.sharma@campusloop.edu');
  const { client: arjun } = await loginAs('arjun.mehta@campusloop.edu');
  const { client: admin } = await loginAs('admin@campusloop.edu');

  // Priya creates & edits her listing; Arjun is forbidden from editing it
  const created = await priya.request<{ resource: { id: number } }>('/api/resources', {
    method: 'POST',
    body: {
      title: 'Editable Oscilloscope Probe ' + Date.now(),
      categoryId: 4,
      description: '100MHz passive probe pair with ground springs.',
      condition: 'good',
      quantity: 1,
      location: 'Electronics Department',
      maxBorrowDays: 5,
      sharingMethod: 'borrow',
    },
  });
  assert.equal(created.status, 201);
  const rid = created.data.resource.id;

  const forbiddenEdit = await arjun.request(`/api/resources/${rid}`, {
    method: 'PATCH',
    body: { title: 'Hijacked' },
  });
  assert.equal(forbiddenEdit.status, 403);

  const validEdit = await priya.request<{ resource: { condition: string; maxBorrowDays: number } }>(
    `/api/resources/${rid}`,
    {
      method: 'PATCH',
      body: { condition: 'like_new', maxBorrowDays: 10, tags: ['probe', 'lab'] },
    }
  );
  assert.equal(validEdit.status, 200);
  assert.equal(validEdit.data.resource.condition, 'like_new');
  assert.equal(validEdit.data.resource.maxBorrowDays, 10);

  // Arjun saves resource, creates a wishlist, assigns resource to wishlist
  const toggleSave = await arjun.request('/api/favorites/toggle', {
    method: 'POST',
    body: { resourceId: rid },
  });
  assert.equal(toggleSave.status, 200);
  const wl = await arjun.request<{ id: number }>('/api/wishlists', {
    method: 'POST',
    body: { name: 'VLSI Lab Gear' },
  });
  assert.equal(wl.status, 201);
  const assign = await arjun.request('/api/favorites/wishlist', {
    method: 'POST',
    body: { resourceId: rid, wishlistId: wl.data.id },
  });
  assert.equal(assign.status, 200);

  const savedRes = await arjun.request<{ favoriteWishlistMap: Record<number, number | null> }>('/api/saved');
  assert.equal(savedRes.status, 200);
  assert.equal(savedRes.data.favoriteWishlistMap[rid], wl.data.id);

  // Profile PATCH + Unified Trust Score across /auth/me, /profile/me, /dashboard/student
  const patchProf = await arjun.request<{ user: { bio: string; trustScore: number } }>('/api/profile/me', {
    method: 'PATCH',
    body: { bio: 'Building microcontroller instrumentation rigs for embedded lab.' },
  });
  assert.equal(patchProf.status, 200);
  assert.ok(patchProf.data.user.bio.includes('instrumentation'));

  const [meRes, profRes, dashRes] = await Promise.all([
    arjun.request<{ user: { trustScore: number } }>('/api/auth/me'),
    arjun.request<{ user: { trustScore: number }; trustBreakdown: { score: number } }>('/api/profile/me'),
    arjun.request<{
      trending: unknown[];
      profileCompletion: { percentage: number };
      trustBreakdown: { score: number };
    }>('/api/dashboard/student'),
  ]);
  assert.equal(dashRes.status, 200);
  assert.ok(Array.isArray(dashRes.data.trending));
  assert.ok(typeof dashRes.data.profileCompletion?.percentage === 'number');
  assert.equal(meRes.data.user.trustScore, profRes.data.trustBreakdown.score);
  assert.equal(profRes.data.user.trustScore, profRes.data.trustBreakdown.score);
  assert.equal(dashRes.data.trustBreakdown.score, profRes.data.trustBreakdown.score);

  // Support ticket submission & admin reply
  const ticketRes = await arjun.request<{ ticket: { id: number } }>('/api/support/tickets', {
    method: 'POST',
    body: {
      category: 'qr',
      subject: 'Question about handover window',
      message: 'Can an owner regenerate a QR code if the 20 minute window expires?',
    },
  });
  assert.equal(ticketRes.status, 201);
  const ticketId = ticketRes.data.ticket.id;

  const adminReply = await admin.request(`/api/admin/support/${ticketId}/respond`, {
    method: 'POST',
    body: { status: 'resolved', response: 'Yes, the owner can generate a fresh QR code anytime before handover.' },
  });
  assert.equal(adminReply.status, 200);

  const ticketsAfter = await arjun.request<{ tickets: Array<{ id: number; status: string; response: string }> }>(
    '/api/support/tickets'
  );
  assert.equal(ticketsAfter.status, 200);
  const resolvedTicket = ticketsAfter.data.tickets.find((t) => t.id === ticketId);
  assert.equal(resolvedTicket?.status, 'resolved');
  assert.ok(resolvedTicket?.response.includes('fresh QR code'));
});

test('user level, share profile QR, and peer connections work end-to-end with privacy safeguards', async () => {
  const { client: arjun, user: arjunUser } = await loginAs('arjun.mehta@campusloop.edu');
  const { client: priya, user: priyaUser } = await loginAs('priya.sharma@campusloop.edu');
  const { client: riya, user: riyaUser } = await loginAs('riya.patel@campusloop.edu');

  const { computeTrustLevel } = await import('../src/shared/domain.ts');
  assert.equal(arjunUser.level, computeTrustLevel(Number(arjunUser.trustScore)));
  assert.equal(priyaUser.level, computeTrustLevel(Number(priyaUser.trustScore)));
  assert.equal(riyaUser.level, computeTrustLevel(Number(riyaUser.trustScore)));

  const shareRes = await priya.request<{
    qrDataUrl: string;
    sharePayload: string;
    publicQrCode: string;
    user: { level: string };
  }>('/api/profile/share');
  assert.equal(shareRes.status, 200);
  assert.ok(shareRes.data.qrDataUrl.startsWith('data:image/png;base64,'));
  assert.equal(shareRes.data.user.level, priyaUser.level);

  const txReject = await arjun.request('/api/transactions/qr/verify', {
    method: 'POST',
    body: { codeOrPayload: shareRes.data.sharePayload },
  });
  assert.equal(txReject.status, 400);

  const connectRes = await riya.request<{
    alreadyConnected: boolean;
    connection: { publicQrCode: string; level: string };
  }>('/api/connections/connect', {
    method: 'POST',
    body: { codeOrPayload: shareRes.data.sharePayload },
  });
  assert.equal(connectRes.status, 201);
  assert.equal(connectRes.data.alreadyConnected, false);
  assert.equal(connectRes.data.connection.publicQrCode, shareRes.data.publicQrCode);

  const dupRes = await riya.request<{ alreadyConnected: boolean }>('/api/connections/connect', {
    method: 'POST',
    body: { codeOrPayload: shareRes.data.publicQrCode },
  });
  assert.equal(dupRes.status, 200);
  assert.equal(dupRes.data.alreadyConnected, true);

  const selfRes = await priya.request('/api/connections/connect', {
    method: 'POST',
    body: { codeOrPayload: shareRes.data.publicQrCode },
  });
  assert.equal(selfRes.status, 400);

  const listRes = await riya.request<{ connections: Array<Record<string, unknown>> }>('/api/connections');
  assert.equal(listRes.status, 200);
  const peer = listRes.data.connections.find((c) => c.publicQrCode === shareRes.data.publicQrCode);
  assert.ok(peer);
  assert.equal(peer.email, undefined);
  assert.equal(peer.phone, undefined);

  const delRes = await riya.request(`/api/connections/${peer.id}`, { method: 'DELETE' });
  assert.equal(delRes.status, 200);
});

test('real email/password login, multipart image upload storage, OTP lockout, and AI endpoints work cleanly', async () => {
  const anon = new CookieClient();
  const badLogin = await anon.request('/api/auth/login', {
    method: 'POST',
    body: { email: 'arjun.mehta@campusloop.edu', password: 'WrongPassword123' },
  });
  assert.equal(badLogin.status, 401);

  const realLogin = await anon.request<{ user: { completedTransactionsCount: number }; token?: string }>(
    '/api/auth/login',
    {
      method: 'POST',
      body: { email: 'arjun.mehta@campusloop.edu', password: 'CampusLoop@2026' },
    }
  );
  assert.equal(realLogin.status, 200);
  assert.equal(realLogin.data.token, undefined);
  assert.ok(realLogin.data.user.completedTransactionsCount >= 1);

  // OTP preview must stay hidden when ALLOW_DEV_OTP_PREVIEW=false & 5 wrong attempts lock out with 429
  const otpReq = await anon.request<{ verificationOtpPreview?: string; message: string }>('/api/auth/request-otp', {
    method: 'POST',
  });
  assert.equal(otpReq.status, 200);
  assert.equal(otpReq.data.verificationOtpPreview, undefined);

  for (let i = 0; i < 5; i++) {
    const attempt = await anon.request('/api/auth/verify-email', {
      method: 'POST',
      body: { otp: '000000' },
    });
    assert.ok(attempt.status === 400 || attempt.status === 429);
  }
  const lockedAttempt = await anon.request('/api/auth/verify-email', {
    method: 'POST',
    body: { otp: '000000' },
  });
  assert.equal(lockedAttempt.status, 429);

  // Multipart upload rejects invalid magic bytes (400)
  const badForm = new FormData();
  badForm.append('images', new Blob(['not a real png'], { type: 'image/png' }), 'fake.png');
  const badUpload = await anon.request('/api/uploads/images', { method: 'POST', formData: badForm });
  assert.equal(badUpload.status, 400);

  // Multipart upload accepts valid PNG magic bytes -> GET serves image -> DELETE cleans up unlinked upload
  const pngBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=',
    'base64'
  );
  const validForm = new FormData();
  validForm.append('images', new Blob([pngBytes], { type: 'image/png' }), 'probe.png');
  const uploadRes = await anon.request<{ uploads: Array<{ filename: string; url: string }> }>('/api/uploads/images', {
    method: 'POST',
    formData: validForm,
  });
  assert.equal(uploadRes.status, 201);
  assert.equal(uploadRes.data.uploads.length, 1);
  const uploaded = uploadRes.data.uploads[0];

  const fetchedImg = await anon.rawGet(uploaded.url);
  assert.equal(fetchedImg.status, 200);
  assert.equal(fetchedImg.headers.get('content-type'), 'image/png');

  const deletedUpload = await anon.request(`/api/uploads/${uploaded.filename}`, { method: 'DELETE' });
  assert.equal(deletedUpload.status, 200);

  // Creating a resource without uploading custom photos still attaches its category studio image
  const created = await anon.request<{ resource: { images: string[] } }>('/api/resources', {
    method: 'POST',
    body: {
      title: 'Chemistry Lab Safety Goggles ' + Date.now(),
      categoryId: 7,
      subcategory: 'Protective Gear',
      description: 'Clean anti-fog splash goggles for chemistry lab.',
      condition: 'good',
      quantity: 1,
      location: 'Central Laboratory',
      maxBorrowDays: 7,
      sharingMethod: 'borrow',
    },
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.resource.images.length, 1);
  assert.ok(created.data.resource.images[0].includes('/assets/images/'));

  const semantic = await anon.request<{ extracted: { sharingMethod: string }; resources: unknown[] }>(
    '/api/ai/semantic-search',
    {
      method: 'POST',
      body: { query: 'free notes or lab coat near Central Laboratory' },
    }
  );
  assert.equal(semantic.status, 200);
  assert.equal(semantic.data.extracted.sharingMethod, 'donate');
  assert.ok(semantic.data.resources.length > 0);

  const assist = await anon.request<{ category: string; description: string }>('/api/ai/listing-assist', {
    method: 'POST',
    body: { title: 'Casio fx-991EX Scientific Calculator', notes: 'Good condition with slide cover' },
  });
  assert.equal(assist.status, 200);
  assert.equal(assist.data.category, 'Scientific Calculators');
  assert.ok(assist.data.description.length >= 10);

  const trustAsk = await anon.request<{ reply: string; suggestedResources: unknown[] }>('/api/ai/assistant', {
    method: 'POST',
    body: { question: 'Explain my trust score and level', history: [] },
  });
  assert.equal(trustAsk.status, 200);
  assert.ok(trustAsk.data.reply.length > 10);
  assert.equal(trustAsk.data.suggestedResources.length, 0);

  const itemAsk = await anon.request<{ suggestedResources: unknown[] }>('/api/ai/assistant', {
    method: 'POST',
    body: {
      question: 'Find me an Arduino board',
      history: [
        { role: 'user', text: 'Explain my trust score and level' },
        { role: 'assistant', text: trustAsk.data.reply },
      ],
    },
  });
  assert.equal(itemAsk.status, 200);
  assert.ok(itemAsk.data.suggestedResources.length > 0);
});

test('bootstrap-admin lock, admin SQLite backup, wishlist delete, block/unblock, and exchange counteroffer work cleanly', async () => {
  const { client: priya, user: priyaUser } = await loginAs('priya.sharma@campusloop.edu');
  const { client: arjun } = await loginAs('arjun.mehta@campusloop.edu');
  const { client: admin } = await loginAs('admin@campusloop.edu');

  // Bootstrap-admin must reject once an administrator account exists
  const lockedBootstrap = await new CookieClient().request('/api/auth/bootstrap-admin', {
    method: 'POST',
    body: { fullName: 'Rogue Admin', email: 'rogue@campusloop.edu', password: 'Password123!' },
  });
  assert.equal(lockedBootstrap.status, 409);

  // Admin can trigger verified SQLite backup
  const backupRes = await admin.request<{ ok: boolean; integrityOk: boolean; fileName: string; byteSize: number }>(
    '/api/admin/backups',
    { method: 'POST' }
  );
  assert.equal(backupRes.status, 201);
  assert.equal(backupRes.data.ok, true);
  assert.equal(backupRes.data.integrityOk, true);
  assert.ok(backupRes.data.byteSize > 0);
  createdBackupFiles.push(backupRes.data.fileName);

  // Resources, wishlist delete, conversation block/unblock, exchange, and cancellation
  const priyaItem = await priya.request<{ resource: { id: number } }>('/api/resources', {
    method: 'POST',
    body: {
      title: 'Precision Vernier Caliper ' + Date.now(),
      categoryId: 4,
      description: 'Stainless steel mechanical vernier caliper in hard case.',
      condition: 'like_new',
      quantity: 1,
      location: 'Mechanical Block',
      maxBorrowDays: 7,
      sharingMethod: 'borrow',
    },
  });
  assert.equal(priyaItem.status, 201);
  const priyaResId = priyaItem.data.resource.id;

  const arjunItem = await arjun.request<{ resource: { id: number } }>('/api/resources', {
    method: 'POST',
    body: {
      title: 'Breadboard Jumper Wire Kit ' + Date.now(),
      categoryId: 4,
      description: 'Assorted solderless breadboard jumper cables and power rail.',
      condition: 'good',
      quantity: 1,
      location: 'Electronics Department',
      maxBorrowDays: 7,
      sharingMethod: 'exchange',
    },
  });
  assert.equal(arjunItem.status, 201);
  const arjunResId = arjunItem.data.resource.id;

  await arjun.request('/api/favorites/toggle', { method: 'POST', body: { resourceId: priyaResId } });
  const wl = await arjun.request<{ id: number }>('/api/wishlists', {
    method: 'POST',
    body: { name: 'Temp Delete List ' + Date.now() },
  });
  assert.equal(wl.status, 201);
  await arjun.request('/api/favorites/wishlist', {
    method: 'POST',
    body: { resourceId: priyaResId, wishlistId: wl.data.id },
  });
  const delWl = await arjun.request(`/api/wishlists/${wl.data.id}`, { method: 'DELETE' });
  assert.equal(delWl.status, 200);
  const savedAfterDel = await arjun.request<{
    favorites: Array<{ id: number }>;
    favoriteWishlistMap: Record<number, number | null>;
  }>('/api/saved');
  assert.equal(savedAfterDel.status, 200);
  assert.ok(savedAfterDel.data.favorites.some((f) => f.id === priyaResId));
  assert.equal(savedAfterDel.data.favoriteWishlistMap[priyaResId], null);

  const convStart = await arjun.request<{ conversationId: number }>('/api/conversations/start', {
    method: 'POST',
    body: { otherUserId: Number(priyaUser.id), resourceId: priyaResId },
  });
  assert.ok(convStart.status === 200 || convStart.status === 201);
  const convId = convStart.data.conversationId;

  assert.equal((await arjun.request(`/api/conversations/${convId}/block`, { method: 'POST' })).status, 200);
  assert.equal((await priya.request(`/api/conversations/${convId}/unblock`, { method: 'POST' })).status, 403);
  assert.equal((await arjun.request(`/api/conversations/${convId}/unblock`, { method: 'POST' })).status, 200);

  const propRes = await arjun.request<{ proposalId: number }>('/api/exchanges/propose', {
    method: 'POST',
    body: { targetResourceId: priyaResId, offeredResourceIds: [arjunResId], message: 'Swap for 5 days?' },
  });
  assert.equal(propRes.status, 201);
  const proposalId = propRes.data.proposalId;

  assert.equal(
    (await arjun.request(`/api/exchanges/${proposalId}/respond`, { method: 'POST', body: { action: 'accept' } })).status,
    403
  );
  assert.equal(
    (
      await priya.request(`/api/exchanges/${proposalId}/respond`, {
        method: 'POST',
        body: { action: 'counteroffer', message: 'Works for 3 days near Library Gate.' },
      })
    ).status,
    200
  );
  const acceptCounter = await arjun.request<{ txId: number }>(`/api/exchanges/${proposalId}/respond`, {
    method: 'POST',
    body: { action: 'accept' },
  });
  assert.equal(acceptCounter.status, 200);
  assert.ok(typeof acceptCounter.data.txId === 'number');
  assert.equal(
    (await priya.request(`/api/exchanges/${proposalId}/respond`, { method: 'POST', body: { action: 'reject' } })).status,
    409
  );

  // Reservation cancellation restores item quantity (use a dedicated unreserved listing)
  const cancelTargetItem = await priya.request<{ resource: { id: number } }>('/api/resources', {
    method: 'POST',
    body: {
      title: 'Cancel Test Micrometer ' + Date.now(),
      categoryId: 4,
      description: 'Digital outside micrometer for reservation cancellation check.',
      condition: 'good',
      quantity: 1,
      location: 'Mechanical Block',
      maxBorrowDays: 5,
      sharingMethod: 'borrow',
    },
  });
  assert.equal(cancelTargetItem.status, 201);
  const cancelResId = cancelTargetItem.data.resource.id;

  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const borrowReq = await arjun.request<{ requestId: number }>('/api/borrow-requests', {
    method: 'POST',
    body: {
      resourceId: cancelResId,
      startDate: today,
      endDate: tomorrow,
      intendedUse: 'Workshop calibration check',
    },
  });
  assert.equal(borrowReq.status, 201);
  const approve = await priya.request<{ txId: number }>(`/api/borrow-requests/${borrowReq.data.requestId}/respond`, {
    method: 'POST',
    body: { action: 'accept' },
  });
  assert.equal(approve.status, 200);
  const cancelTxId = approve.data.txId;

  assert.equal((await arjun.request(`/api/transactions/${cancelTxId}/cancel`, { method: 'POST' })).status, 200);
  const resAfterCancel = await arjun.request<{ resource: { availableQty: number } }>(`/api/resources/${cancelResId}`);
  assert.equal(resAfterCancel.status, 200);
  assert.equal(resAfterCancel.data.resource.availableQty, 1);

  const onboard = await arjun.request<{ user: { onboardingCompleted: boolean } }>('/api/auth/onboarding', {
    method: 'POST',
    body: { bio: 'Completed campus onboarding.' },
  });
  assert.equal(onboard.status, 200);
  assert.equal(onboard.data.user.onboardingCompleted, true);
});

test('authenticated change-password, finalized borrow-request cancel guard, and inclusive borrow duration work properly', async () => {
  const { client: priya } = await loginAs('priya.sharma@campusloop.edu');
  const { client: arjun } = await loginAs('arjun.mehta@campusloop.edu');

  // Inclusive borrow duration boundary check (maxBorrowDays = 5 allows startDate + 4 calendar days)
  const itemRes = await priya.request<{ resource: { id: number } }>('/api/resources', {
    method: 'POST',
    body: {
      title: 'Duration Boundary Logic Kit ' + Date.now(),
      categoryId: 4,
      description: 'Lab logic board to verify inclusive borrow day boundaries.',
      condition: 'good',
      quantity: 1,
      location: 'Electronics Department',
      maxBorrowDays: 5,
      sharingMethod: 'borrow',
    },
  });
  assert.equal(itemRes.status, 201);
  const resId = itemRes.data.resource.id;

  const startStr = new Date().toISOString().slice(0, 10);
  const maxAllowedEnd = new Date(Date.now() + 4 * 86_400_000).toISOString().slice(0, 10);
  const overMaxEnd = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);

  const tooLong = await arjun.request('/api/borrow-requests', {
    method: 'POST',
    body: { resourceId: resId, startDate: startStr, endDate: overMaxEnd, intendedUse: '6 inclusive days test' },
  });
  assert.equal(tooLong.status, 400);

  const exactMax = await arjun.request<{ requestId: number }>('/api/borrow-requests', {
    method: 'POST',
    body: { resourceId: resId, startDate: startStr, endDate: maxAllowedEnd, intendedUse: '5 inclusive days test' },
  });
  assert.equal(exactMax.status, 201);

  const acceptRes = await priya.request(`/api/borrow-requests/${exactMax.data.requestId}/respond`, {
    method: 'POST',
    body: { action: 'accept' },
  });
  assert.equal(acceptRes.status, 200);

  // Requester cannot cancel an already-accepted borrow request (must return 409)
  const lateCancel = await arjun.request(`/api/borrow-requests/${exactMax.data.requestId}/respond`, {
    method: 'POST',
    body: { action: 'cancel' },
  });
  assert.equal(lateCancel.status, 409);

  // Authenticated password change updates password and enforces current password check
  const wrongCur = await priya.request('/api/auth/change-password', {
    method: 'POST',
    body: { currentPassword: 'WrongCurrentPassword', newPassword: 'NewCampusPassword@99' },
  });
  assert.equal(wrongCur.status, 401);

  const changed = await priya.request('/api/auth/change-password', {
    method: 'POST',
    body: { currentPassword: 'CampusLoop@2026', newPassword: 'NewCampusPassword@99' },
  });
  assert.equal(changed.status, 200);

  // Restore original password so any subsequent demo login expectation remains clean
  const restored = await priya.request('/api/auth/change-password', {
    method: 'POST',
    body: { currentPassword: 'NewCampusPassword@99', newPassword: 'CampusLoop@2026' },
  });
  assert.equal(restored.status, 200);
});

