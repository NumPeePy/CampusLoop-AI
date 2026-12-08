import test from 'node:test';
import assert from 'node:assert/strict';
import { askCampusAssistant } from './ai.ts';

const sampleContext = {
  question: 'Find a scientific calculator',
  history: [{ role: 'user' as const, text: 'Hello' }],
  userName: 'Demo Student',
  userZone: 'Main Library',
  trustScore: 84,
  userLevel: 'Silver',
  completedTransactionsCount: 3,
  connectionsCount: 2,
  activeTransactionsSummary: 'None.',
  matchingResourcesSummary: '- [ID #7] Scientific Calculator (Scientific Calculators, borrow) at Main Library.',
  trendingSummary: 'None.',
  rulesSummary: 'Maximum borrow period: 14 days.',
};

const envKeys = [
  'OPENROUTER_API_KEY',
  'OPENROUTER_BASE_URL',
  'OPENROUTER_MODEL',
  'QWEN_API_KEY',
  'QWEN_BASE_URL',
  'QWEN_MODEL',
  'GEMINI_API_KEY',
  'APP_URL',
] as const;

function snapshotEnv(): Record<string, string | undefined> {
  return Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
}

function restoreEnv(original: Record<string, string | undefined>): void {
  for (const key of envKeys) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key]!;
  }
}

test('CampusLoop assistant calls OpenRouter using the configured GPT-OSS model', async () => {
  const original = snapshotEnv();
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedHeaders: HeadersInit | undefined;
  let capturedBody: Record<string, unknown> | undefined;

  try {
    process.env.OPENROUTER_API_KEY = 'test-openrouter-secret';
    process.env.OPENROUTER_BASE_URL = 'https://openrouter.example.test/api/v1/';
    process.env.OPENROUTER_MODEL = 'openai/gpt-oss-120b';
    process.env.APP_URL = 'https://campusloop.example.test';
    delete process.env.QWEN_API_KEY;
    delete process.env.GEMINI_API_KEY;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = init?.headers;
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ choices: [{ message: { content: 'I found a calculator listing.' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const result = await askCampusAssistant(sampleContext);
    assert.equal(result.reply, 'I found a calculator listing.');
    assert.equal(result.aiPowered, true);
    assert.equal(result.aiProvider, 'OpenRouter');
    assert.equal(capturedUrl, 'https://openrouter.example.test/api/v1/chat/completions');
    assert.equal((capturedHeaders as Record<string, string>).Authorization, 'Bearer test-openrouter-secret');
    assert.equal((capturedHeaders as Record<string, string>)['HTTP-Referer'], 'https://campusloop.example.test');
    assert.equal((capturedHeaders as Record<string, string>)['X-Title'], 'CampusLoop AI');
    assert.equal(capturedBody?.model, 'openai/gpt-oss-120b');
    const messages = capturedBody?.messages as Array<{ role: string; content: string }>;
    assert.ok(messages.some((message) => message.content.includes('ID #7')));
    assert.ok(messages.some((message) => message.content.includes('Find a scientific calculator')));
  } finally {
    restoreEnv(original);
    globalThis.fetch = originalFetch;
  }
});

test('CampusLoop assistant preserves legacy Qwen endpoint configuration', async () => {
  const original = snapshotEnv();
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  try {
    for (const key of ['OPENROUTER_API_KEY', 'OPENROUTER_BASE_URL', 'OPENROUTER_MODEL', 'GEMINI_API_KEY']) delete process.env[key];
    process.env.QWEN_API_KEY = 'legacy-secret';
    process.env.QWEN_BASE_URL = 'https://qwen.example.test/compatible-mode/v1/';
    process.env.QWEN_MODEL = 'qwen-test-model';
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      capturedUrl = String(input);
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Legacy provider works.' } }] }), { status: 200 });
    }) as typeof fetch;

    const result = await askCampusAssistant(sampleContext);
    assert.equal(result.reply, 'Legacy provider works.');
    assert.equal(result.aiPowered, true);
    assert.equal(result.aiProvider, 'Qwen');
    assert.equal(capturedUrl, 'https://qwen.example.test/compatible-mode/v1/chat/completions');
  } finally {
    restoreEnv(original);
    globalThis.fetch = originalFetch;
  }
});

test('CampusLoop assistant uses its campus-index fallback when no AI key is configured', async () => {
  const original = snapshotEnv();
  try {
    for (const key of envKeys) delete process.env[key];
    const result = await askCampusAssistant(sampleContext);
    assert.equal(result.aiPowered, false);
    assert.equal(result.aiProvider, 'Campus Index');
    assert.ok(result.reply.length > 0);
    assert.match(result.warning ?? '', /OPENROUTER_API_KEY/);
  } finally {
    restoreEnv(original);
  }
});
