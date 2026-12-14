const { test } = require('node:test');
const assert = require('node:assert');
const { createSupabaseContentRepository } = require('../src/repositories/supabase-content.repository');
const { createContentRepository } = require('../src/repositories');

const make = (fetchImpl, cacheSeconds = 60) => createSupabaseContentRepository({ url: 'https://example.invalid', key: 'test-key', cacheSeconds, fetchImpl });
const ok = (rows) => async () => ({ ok: true, status: 200, json: async () => rows });

test('maps the CMS document onto the snapshot and keeps built-in content', async () => {
  const repo = make(ok([{ data: { tips: [{ id: 't1', title: 'T' }], featuredJudgmentId: 'x' } }]));
  const s = await repo.getSnapshot();
  assert.strictEqual(s.tips.length, 1);
  assert.strictEqual(s.featuredJudgmentId, 'x');
  assert.ok(s.subjects.length > 0, 'built-in subjects present');
  assert.deepStrictEqual(s.feed, []);
});

test('nothing published yet gives empty CMS lists, not invented content', async () => {
  const s = await make(ok([])).getSnapshot();
  assert.deepStrictEqual(s.questions, []);
  assert.deepStrictEqual(s.acts, []);
});

test('caches within the TTL and refetches after it', async () => {
  let calls = 0;
  const f = async () => (calls++, { ok: true, status: 200, json: async () => [{ data: {} }] });
  const cached = make(f, 60);
  await cached.getSnapshot(); await cached.getSnapshot();
  assert.strictEqual(calls, 1);
  calls = 0;
  const fresh = make(f, 0);
  await fresh.getSnapshot(); await fresh.getSnapshot();
  assert.strictEqual(calls, 2);
});

test('upstream failure becomes 503 CONTENT_SOURCE_UNAVAILABLE', async () => {
  await assert.rejects(make(async () => { throw new Error('down'); }).getSnapshot(), { code: 'CONTENT_SOURCE_UNAVAILABLE', statusCode: 503 });
  await assert.rejects(make(async () => ({ ok: false, status: 401 })).getSnapshot(), { statusCode: 503 });
});

test('sends the configured key and requires credentials', async () => {
  let seen;
  await make(async (url, opts) => { seen = { url, opts }; return { ok: true, json: async () => [] }; }).getSnapshot();
  assert.match(seen.url, /rest\/v1\/cms_content\?id=eq\.1/);
  assert.strictEqual(seen.opts.headers.apikey, 'test-key');
  assert.throws(() => createContentRepository({ source: 'supabase', supabaseUrl: '', supabaseKey: '' }), /SUPABASE_URL/);
  assert.strictEqual(createContentRepository({ source: 'mock' }).name, 'mock');
});
