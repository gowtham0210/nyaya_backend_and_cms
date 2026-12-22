// Legal FAQs backend APIs (migration 011) on the in-memory PostgreSQL with the real migrations. No real database is touched.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');
const { setupDatabase } = require('./helpers/db');
const { resetState, uniqueEmail, PASSWORD } = require('./helpers/backend-auth');
const app = require('../src/app');
const db = require('../src/config/database');

let pg; let admin; let learner;
const call = (method, p, body, token, headers = {}) => {
  let r = request(app)[method](`/api/v1${p}`);
  if (token) r = r.set('Authorization', `Bearer ${token}`);
  for (const [k, v] of Object.entries(headers)) r = r.set(k, v);
  return body === undefined ? r : r.send(body);
};
const make = async (role = 'learner') => {
  const email = uniqueEmail();
  const d = (await call('post', '/auth/register', { email, password: PASSWORD, name: 'Test Person' })).body.data;
  if (role === 'admin') {
    await pg.query('update public.auth_accounts set role = \'admin\' where user_id = $1', [d.user.id]);
    d.accessToken = (await call('post', '/auth/login', { email, password: PASSWORD })).body.data.accessToken;
  }
  return { email, ...d };
};
const A = (m, p, body, h) => call(m, p, body, admin.accessToken, h);
const rows = async (sql, p) => (await pg.query(sql, p)).rows;

// ---- direct data helpers (SQL, for the learner-visibility tests); the admin tests use the API
const cat = async (name, { active = true, order = 0, slug } = {}) => (await rows(
  'insert into public.legal_faq_categories (name, slug, sort_order, is_active, description) values ($1,$2,$3,$4,$5) returning id',
  [name, slug || name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), order, active, `About ${name}`]))[0].id;
const faq = async (categoryId, question, { status = 'published', answer = 'An **answer** text.', order = 0 } = {}) => (await rows(
  'insert into public.legal_faqs (category_id, question, answer, status, sort_order) values ($1,$2,$3,$4,$5) returning id',
  [categoryId, question, answer, status, order]))[0].id;

before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });
beforeEach(async () => {
  resetState();
  await pg.exec('delete from public.legal_faqs; delete from public.legal_faq_categories; delete from public.cms_audit_log;');
  admin = await make('admin'); learner = await make();
});

const ids = (res) => res.body.data.map((x) => x.id);

// ---------------------------------------------------------------- 1. public categories
test('public categories: every ACTIVE category (also with zero published FAQs), in order, with a published-only count and no internal fields', async () => {
  const consumer = await cat('Consumer rights', { order: 2 });
  const tenancy = await cat('Tenancy', { order: 1 });
  const inactive = await cat('Hidden topic', { active: false });
  const empty = await cat('Only drafts');
  await faq(consumer, 'Where do I file a consumer complaint?'); await faq(consumer, 'What is a consumer?'); await faq(consumer, 'Draft one', { status: 'draft' });
  await faq(tenancy, 'Can a landlord evict me?');
  await faq(inactive, 'Inactive question?'); await faq(empty, 'Draft only', { status: 'draft' });
  const r = await call('get', '/legal-faqs/categories');
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.success, true);
  assert.deepStrictEqual(r.body.data.map((c) => [c.name, c.faqCount]), [['Only drafts', 0], ['Tenancy', 1], ['Consumer rights', 2]], 'active categories only; drafts are not counted');
  assert.deepStrictEqual(Object.keys(r.body.data[0]).sort(), ['description', 'faqCount', 'id', 'name', 'slug', 'sortOrder']);
  assert.ok(!JSON.stringify(r.body).includes(inactive), 'an inactive category is never listed');
  assert.ok(r.body.data.some((c) => c.id === empty), 'an active category with only drafts is listed');
  assert.strictEqual((await call('get', '/legal-faqs/categories?x=1')).status, 400, 'unknown query parameter');
});

// ---------------------------------------------------------------- 2-4. list and detail, visibility, category filter
test('public list and detail: published only, inactive category hidden, the list carries the answer too, no sign-in needed', async () => {
  const a = await cat('Alpha'); const b = await cat('Beta'); const off = await cat('Off', { active: false });
  const pub = await faq(a, 'Published question?', { answer: 'Full **answer**' });
  const draft = await faq(a, 'Draft question?', { status: 'draft' });
  const inOff = await faq(off, 'Question in an inactive category?');
  const inB = await faq(b, 'Question in beta?');
  const list = await call('get', '/legal-faqs');
  assert.strictEqual(list.status, 200);
  assert.deepStrictEqual(ids(list).sort(), [pub, inB].sort());
  assert.deepStrictEqual(Object.keys(list.body.data[0]).sort(), ['answer', 'categoryId', 'categoryName', 'categorySlug', 'id', 'question']);
  assert.strictEqual(list.body.data.find((x) => x.id === pub).answer, 'Full **answer**', 'the list carries the answer');
  const one = await call('get', `/legal-faqs/${pub}`);
  assert.strictEqual(one.status, 200);
  assert.strictEqual(one.body.data.answer, 'Full **answer**');
  assert.deepStrictEqual(Object.keys(one.body.data).sort(), ['answer', 'categoryId', 'categoryName', 'categorySlug', 'id', 'question', 'updatedAt']);
  for (const hidden of [draft, inOff, crypto.randomUUID()]) assert.strictEqual((await call('get', `/legal-faqs/${hidden}`)).status, 404, 'draft, inactive category and unknown id all look the same');
  // category filter, and an unknown or inactive category gives an empty page (not an error)
  assert.deepStrictEqual(ids(await call('get', `/legal-faqs?category_id=${b}`)), [inB]);
  assert.deepStrictEqual(ids(await call('get', `/legal-faqs?category_id=${off}`)), []);
  assert.deepStrictEqual(ids(await call('get', `/legal-faqs?category_id=${crypto.randomUUID()}`)), []);
  // unpublishing and deactivating take effect at once
  await pg.query('update public.legal_faqs set status = \'draft\' where id = $1', [pub]);
  assert.strictEqual((await call('get', `/legal-faqs/${pub}`)).status, 404);
  await pg.query('update public.legal_faq_categories set is_active = false where id = $1', [b]);
  assert.deepStrictEqual(ids(await call('get', '/legal-faqs')), []);
});

// ---------------------------------------------------------------- 5-7. search
test('search: question titles only, case-insensitive, partial, optionally inside one category', async () => {
  const a = await cat('Alpha'); const b = await cat('Beta');
  const rti = await faq(a, 'What is the Right to Information Act 2005?', { answer: 'Mentions zebra and 1999 only here.' });
  const rti2 = await faq(b, 'How do I file under the RTI Act 2005 online?');
  await faq(a, 'Unrelated question');
  const s = async (q) => ids(await call('get', `/legal-faqs?search=${encodeURIComponent(q)}`));
  assert.deepStrictEqual((await s('2005')).sort(), [rti, rti2].sort(), '"2005" finds both titles');
  assert.deepStrictEqual((await s('rti act')).sort(), [rti2].sort(), 'partial and case-insensitive');
  assert.deepStrictEqual(await s('RIGHT TO INFORMATION'), [rti]);
  assert.deepStrictEqual(await s('zebra'), [], 'text that is only in an ANSWER is never found');
  assert.deepStrictEqual(await s('1999'), []);
  assert.deepStrictEqual(await s('answer'), [], 'not even the word "answer"');
  assert.deepStrictEqual(await ids(await call('get', `/legal-faqs?search=2005&category_id=${b}`)), [rti2], 'search inside one category');
  assert.strictEqual((await call('get', '/legal-faqs?search=')).body.meta.total, 3, 'an empty search means no search');
  assert.strictEqual((await call('get', '/legal-faqs?search=%20%20')).body.meta.total, 3, 'blank is no search either');
  // a draft title is not searchable
  await faq(a, 'Secret draft 2005 title', { status: 'draft' });
  assert.strictEqual((await s('secret')).length, 0);
});

test('search treats % _ and \\ as plain characters, never as wildcards, and survives SQL-looking input', async () => {
  const a = await cat('Alpha');
  const pct = await faq(a, 'Is a 100% refund possible?');
  const und = await faq(a, 'What is the snake_case rule?');
  const bs = await faq(a, 'Path C:\\law\\notes explained');
  await faq(a, 'Plain question about snakeXcase');
  const s = async (q) => ids(await call('get', `/legal-faqs?search=${encodeURIComponent(q)}`));
  assert.deepStrictEqual(await s('%'), [pct], '% is only the percent sign');
  assert.deepStrictEqual(await s('100%'), [pct]);
  assert.deepStrictEqual(await s('_'), [und], '_ is only the underscore');
  assert.deepStrictEqual(await s('snake_case'), [und], 'does not also match snakeXcase');
  assert.deepStrictEqual(await s('\\'), [bs], 'a backslash is only a backslash');
  assert.deepStrictEqual(await s('C:\\law'), [bs]);
  assert.deepStrictEqual(await s('%%'), []);
  assert.deepStrictEqual(await s('a%e'), [], '% between letters is not "anything"');
  const evil = await call('get', `/legal-faqs?search=${encodeURIComponent("'; drop table public.legal_faqs; --")}`);
  assert.strictEqual(evil.status, 200); assert.strictEqual(evil.body.meta.total, 0);
  assert.strictEqual((await rows('select count(*)::int n from public.legal_faqs'))[0].n, 4, 'nothing was dropped');
});

// ---------------------------------------------------------------- 8-10. pagination and seeded order
async function bulk(n) { const c = await cat('Bulk'); const out = []; for (let i = 1; i <= n; i++) out.push(await faq(c, `Question number ${i}?`)); return out; }

test('pagination: pages cover every FAQ once (no duplicates, none missing) and the meta is consistent', async () => {
  const all = await bulk(25);
  const seed = 'page-test';
  const seen = [];
  for (const [page, expectLen] of [[1, 10], [2, 10], [3, 5], [4, 0]]) {
    const r = await call('get', `/legal-faqs?limit=10&page=${page}&seed=${seed}`);
    assert.strictEqual(r.status, 200); assert.strictEqual(r.body.data.length, expectLen);
    assert.deepStrictEqual(r.body.meta, { page, limit: 10, total: 25, totalPages: 3, seed });
    seen.push(...ids(r));
  }
  assert.strictEqual(new Set(seen).size, 25, 'no duplicates');
  assert.deepStrictEqual([...seen].sort(), [...all].sort(), 'none missing');
  const defaults = await call('get', '/legal-faqs');
  assert.strictEqual(defaults.body.meta.limit, 20); assert.strictEqual(defaults.body.meta.page, 1); assert.strictEqual(defaults.body.data.length, 20);
  assert.strictEqual((await call('get', '/legal-faqs?limit=51')).status, 400, 'limit is at most 50');
  const none = await call('get', `/legal-faqs?category_id=${crypto.randomUUID()}`);
  assert.deepStrictEqual(none.body.meta.total, 0); assert.strictEqual(none.body.meta.totalPages, 1);
});

test('seeded order: same seed and filters = same order on every page and every call; another seed = another order; no seed = a new seed is returned', async () => {
  await bulk(25);
  const full = async (seed, extra = '') => ids(await call('get', `/legal-faqs?limit=50&seed=${seed}${extra}`));
  const base = await full('alpha');
  assert.deepStrictEqual(await full('alpha'), base, 'repeatable');
  const paged = [];
  for (const page of [1, 2, 3]) paged.push(...ids(await call('get', `/legal-faqs?limit=10&page=${page}&seed=alpha`)));
  assert.deepStrictEqual(paged, base, 'pages of 10 are slices of the very same sequence');
  const paged7 = [];
  for (const page of [1, 2, 3, 4]) paged7.push(...ids(await call('get', `/legal-faqs?limit=7&page=${page}&seed=alpha`)));
  assert.deepStrictEqual(paged7, base, 'a different page size gives the same sequence');
  const other = await full('beta');
  assert.notDeepStrictEqual(other, base, 'a different seed gives a different order');
  assert.deepStrictEqual([...other].sort(), [...base].sort(), 'same FAQs, different order');
  // filters: the filtered sequence is stable too
  const f1 = await full('alpha', '&search=number%201'); const f2 = await full('alpha', '&search=number%201');
  assert.deepStrictEqual(f1, f2);
  // no seed: a fresh seed comes back in meta, and sending it reproduces the order
  const first = await call('get', '/legal-faqs?limit=50'); const second = await call('get', '/legal-faqs?limit=50');
  assert.match(first.body.meta.seed, /^[0-9a-f]{16}$/);
  assert.notStrictEqual(first.body.meta.seed, second.body.meta.seed, 'a fresh session gets a new seed');
  assert.deepStrictEqual(await full(first.body.meta.seed), ids(first), 'the returned seed reproduces the session');
});

// ---------------------------------------------------------------- 11. validation
test('invalid query parameters and ids are refused with 400 (never a server error)', async () => {
  const c = await cat('Alpha'); const f = await faq(c, 'Valid question?');
  for (const q of ['page=0', 'page=-1', 'page=abc', 'limit=0', 'limit=abc', 'limit=1.5', 'category_id=not-a-uuid', 'category_id=123', 'seed=has%20space', 'seed=' + 'x'.repeat(65),
    'seed=semi;colon', 'search=' + 'x'.repeat(101), 'search=a&search=b', 'sort=question', 'answer=x', 'status=draft', 'page=99999999999999999999']) {
    const r = await call('get', `/legal-faqs?${q}`);
    assert.strictEqual(r.status, 400, `${q}: ${JSON.stringify(r.body).slice(0, 120)}`);
    assert.strictEqual(r.body.error.code, 'VALIDATION_ERROR');
  }
  for (const id of ['abc', '1', 'categories-x', f + 'x', f.slice(0, 35)]) assert.strictEqual((await call('get', `/legal-faqs/${id}`)).status, 400, `id ${id}`);
  assert.strictEqual((await call('get', `/legal-faqs/${crypto.randomUUID()}`)).status, 404);
  assert.strictEqual((await call('get', '/legal-faqs/00000000-0000-0000-0000-000000000000')).status, 404, 'a well-formed id that does not exist');
  assert.strictEqual((await call('get', `/legal-faqs/${f}`)).status, 200);
  assert.strictEqual((await call('get', '/legal-faqs?page=2')).status, 200, 'a page past the end is an empty page, not an error');
});

// ---------------------------------------------------------------- 12. admin only
test('every admin endpoint needs an admin: 401 without a token, 403 for a learner (role read from the database)', async () => {
  const c = await cat('Alpha'); const f = await faq(c, 'Question here?');
  const calls = [
    ['get', '/admin/cms/legal-faq-categories'], ['post', '/admin/cms/legal-faq-categories', { name: 'X', slug: 'x' }],
    ['get', `/admin/cms/legal-faq-categories/${c}`], ['put', `/admin/cms/legal-faq-categories/${c}`, { name: 'X', slug: 'x', rowVersion: 1 }],
    ['patch', `/admin/cms/legal-faq-categories/${c}`, { name: 'X', rowVersion: 1 }], ['delete', `/admin/cms/legal-faq-categories/${c}`],
    ['get', '/admin/cms/legal-faqs'], ['post', '/admin/cms/legal-faqs', { categoryId: c, question: 'Why not?', answer: 'Because.' }],
    ['get', `/admin/cms/legal-faqs/${f}`], ['put', `/admin/cms/legal-faqs/${f}`, { categoryId: c, question: 'Why not?', answer: 'Because.', rowVersion: 1 }],
    ['patch', `/admin/cms/legal-faqs/${f}`, { answer: 'Because.', rowVersion: 1 }], ['post', `/admin/cms/legal-faqs/${f}/publish`, {}],
    ['post', `/admin/cms/legal-faqs/${f}/unpublish`, {}], ['delete', `/admin/cms/legal-faqs/${f}`],
  ];
  for (const [m, p, body] of calls) {
    assert.strictEqual((await call(m, p, body)).status, 401, `${m} ${p} without token`);
    assert.strictEqual((await call(m, p, body, learner.accessToken)).status, 403, `${m} ${p} as learner`);
  }
  assert.strictEqual((await rows('select count(*)::int n from public.legal_faqs'))[0].n, 1, 'nothing changed');
  assert.strictEqual((await rows('select count(*)::int n from public.cms_audit_log'))[0].n, 0, 'and nothing was audited');
  // a token claim cannot make someone an admin: only auth_accounts.role counts
  assert.strictEqual((await A('get', '/admin/cms/legal-faqs')).status, 200);
});

// ---------------------------------------------------------------- 13-14. CRUD, duplicates, delete rules
test('admin categories: create, read, replace, patch, list; duplicate slug and name are refused; slug format is checked', async () => {
  const c = await A('post', '/admin/cms/legal-faq-categories', { name: 'Consumer rights', slug: 'consumer-rights', description: 'Buying and selling', sortOrder: 3 });
  assert.strictEqual(c.status, 201, JSON.stringify(c.body));
  assert.strictEqual(c.headers.etag, '"1"'); assert.match(c.headers.location, /\/admin\/cms\/legal-faq-categories\/[0-9a-f-]{36}$/);
  assert.deepStrictEqual([c.body.data.rowVersion, c.body.data.isActive, c.body.data.sortOrder], [1, true, 3]);
  const id = c.body.data.id;
  assert.strictEqual((await A('post', '/admin/cms/legal-faq-categories', { name: 'Other', slug: 'consumer-rights' })).body.error.code, 'DUPLICATE_SLUG');
  assert.strictEqual((await A('post', '/admin/cms/legal-faq-categories', { name: '  CONSUMER RIGHTS ', slug: 'other' })).body.error.code, 'DUPLICATE_NAME');
  for (const bad of [{ name: 'X', slug: 'Bad Slug' }, { name: 'X', slug: 'a--b' }, { name: '', slug: 'x' }, { name: 'X', slug: 'x', extra: 1 }, { name: 'X', slug: 'x', sortOrder: -1 }, { name: 'X', slug: 'x', isActive: 'yes' }, { slug: 'x' }]) {
    assert.strictEqual((await A('post', '/admin/cms/legal-faq-categories', bad)).status, 400, JSON.stringify(bad));
  }
  const patched = await A('patch', `/admin/cms/legal-faq-categories/${id}`, { isActive: false }, { 'If-Match': '1' });
  assert.strictEqual(patched.status, 200); assert.strictEqual(patched.body.data.isActive, false); assert.strictEqual(patched.body.data.rowVersion, 2);
  assert.strictEqual(patched.body.data.name, 'Consumer rights', 'PATCH leaves the other fields alone');
  const replaced = await A('put', `/admin/cms/legal-faq-categories/${id}`, { name: 'Consumer law', slug: 'consumer-law' }, { 'If-Match': '2' });
  assert.deepStrictEqual([replaced.body.data.name, replaced.body.data.isActive, replaced.body.data.description, replaced.body.data.rowVersion], ['Consumer law', true, '', 3], 'PUT replaces: omitted fields go back to their defaults');
  const list = await A('get', '/admin/cms/legal-faq-categories?q=law');
  assert.strictEqual(list.status, 200); assert.strictEqual(list.body.meta.total, 1); assert.strictEqual(list.body.data[0].faqCount, 0);
  assert.strictEqual((await A('get', `/admin/cms/legal-faq-categories/${crypto.randomUUID()}`)).status, 404);
  assert.strictEqual((await A('get', '/admin/cms/legal-faq-categories/not-a-uuid')).status, 400);
});

test('admin FAQs: always created as a draft; same question twice in a category is refused (case and spaces ignored), other category allowed; bad input refused', async () => {
  const c1 = (await A('post', '/admin/cms/legal-faq-categories', { name: 'One', slug: 'one' })).body.data.id;
  const c2 = (await A('post', '/admin/cms/legal-faq-categories', { name: 'Two', slug: 'two' })).body.data.id;
  const r = await A('post', '/admin/cms/legal-faqs', { categoryId: c1, question: 'What is bail?', answer: 'Release of an **accused** person.' });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  assert.deepStrictEqual([r.body.data.status, r.body.data.publishedAt, r.body.data.rowVersion, r.body.data.categoryName], ['draft', null, 1, 'One']);
  assert.strictEqual((await A('post', '/admin/cms/legal-faqs', { categoryId: c1, question: '  WHAT IS BAIL?  ', answer: 'x' })).body.error.code, 'DUPLICATE_QUESTION');
  assert.strictEqual((await A('post', '/admin/cms/legal-faqs', { categoryId: c2, question: 'What is bail?', answer: 'Same question, other category' })).status, 201);
  for (const bad of [
    { categoryId: crypto.randomUUID(), question: 'Valid question?', answer: 'a' },            // category does not exist
    { categoryId: 'nope', question: 'Valid question?', answer: 'a' }, { categoryId: c1, question: 'ab', answer: 'a' }, { categoryId: c1, question: 'Valid question?', answer: '' },
    { categoryId: c1, question: 'Valid question?', answer: 'a', status: 'published' },          // status only through publish
    { categoryId: c1, question: 'Valid question?', answer: 'a', publishedAt: '2020-01-01' },     // the database owns published_at
    { categoryId: c1, question: 'Valid question?', answer: 'a', rowVersion: 5 },                // not a create field
  ]) assert.strictEqual((await A('post', '/admin/cms/legal-faqs', bad)).status, 400, JSON.stringify(bad));
  // answer format: **bold** only, no HTML
  const base = { categoryId: c1, question: 'Format question?' };
  for (const answer of ['<script>alert(1)</script>', 'Click <b>here</b>', '<img src=x onerror=1>', '</p>', 'Unbalanced **bold', 'bell\u0007char']) {
    assert.strictEqual((await A('post', '/admin/cms/legal-faqs', { ...base, answer })).status, 400, answer);
  }
  assert.strictEqual((await A('post', '/admin/cms/legal-faqs', { ...base, question: 'Bold **in title**?', answer: 'ok' })).status, 400, 'the question is plain text');
  const ok = await A('post', '/admin/cms/legal-faqs', { ...base, answer: 'Two **important** words and **another**. If a < b and b > c that is fine.' });
  assert.strictEqual(ok.status, 201, JSON.stringify(ok.body));
  assert.strictEqual(ok.body.data.answer, 'Two **important** words and **another**. If a < b and b > c that is fine.', 'stored exactly as written');
  const list = await A('get', `/admin/cms/legal-faqs?category_id=${c1}&status=draft&q=bail`);
  assert.strictEqual(list.status, 200); assert.strictEqual(list.body.meta.total, 1);
});

test('deleting a category that still has FAQs is refused (409 HAS_FAQS); it works once the FAQs are gone; unknown category on a FAQ is refused', async () => {
  const c = (await A('post', '/admin/cms/legal-faq-categories', { name: 'Keep', slug: 'keep' })).body.data;
  const f = (await A('post', '/admin/cms/legal-faqs', { categoryId: c.id, question: 'Anything at all?', answer: 'x' })).body.data;
  const refused = await A('delete', `/admin/cms/legal-faq-categories/${c.id}`, undefined, { 'If-Match': '1' });
  assert.strictEqual(refused.status, 409); assert.strictEqual(refused.body.error.code, 'HAS_FAQS'); assert.deepStrictEqual(refused.body.error.details, { faqCount: 1 });
  assert.strictEqual((await rows('select count(*)::int n from public.legal_faq_categories'))[0].n, 1);
  assert.strictEqual((await A('delete', `/admin/cms/legal-faqs/${f.id}`, undefined, { 'If-Match': '1' })).status, 200);
  assert.strictEqual((await A('delete', `/admin/cms/legal-faq-categories/${c.id}`, undefined, { 'If-Match': '1' })).status, 200);
  assert.strictEqual((await A('get', `/admin/cms/legal-faq-categories/${c.id}`)).status, 404);
  // moving a FAQ to a category that does not exist
  const c2 = (await A('post', '/admin/cms/legal-faq-categories', { name: 'Two', slug: 'two' })).body.data.id;
  const f2 = (await A('post', '/admin/cms/legal-faqs', { categoryId: c2, question: 'Moveable question?', answer: 'x' })).body.data;
  assert.strictEqual((await A('patch', `/admin/cms/legal-faqs/${f2.id}`, { categoryId: crypto.randomUUID() }, { 'If-Match': '1' })).status, 400);
});

// ---------------------------------------------------------------- 15. row version
test('row_version: required (428), stale = 409 with the current row, accepted as If-Match or body rowVersion; a concurrent pair cannot both win', async () => {
  const c = (await A('post', '/admin/cms/legal-faq-categories', { name: 'Ver', slug: 'ver' })).body.data;
  const f = (await A('post', '/admin/cms/legal-faqs', { categoryId: c.id, question: 'Versioned question?', answer: 'v1' })).body.data;
  const url = `/admin/cms/legal-faqs/${f.id}`;
  const put = (extra, h) => A('put', url, { categoryId: c.id, question: 'Versioned question?', answer: 'next', ...extra }, h);
  const noVersion = await put({});
  assert.strictEqual(noVersion.status, 428); assert.strictEqual(noVersion.body.error.code, 'PRECONDITION_REQUIRED');
  assert.strictEqual((await A('patch', url, { answer: 'x' })).status, 428);
  assert.strictEqual((await A('delete', url)).status, 428);
  assert.strictEqual((await A('post', `${url}/publish`, {})).status, 428);
  assert.strictEqual((await put({}, { 'If-Match': 'abc' })).status, 400, 'a malformed If-Match');
  const ok = await put({}, { 'If-Match': '1' });
  assert.strictEqual(ok.status, 200); assert.strictEqual(ok.body.data.rowVersion, 2); assert.strictEqual(ok.headers.etag, '"2"');
  const stale = await put({ answer: 'late edit' }, { 'If-Match': '1' });
  assert.strictEqual(stale.status, 409); assert.strictEqual(stale.body.error.code, 'VERSION_CONFLICT');
  assert.strictEqual(stale.body.error.details.currentRowVersion, 2); assert.strictEqual(stale.body.error.details.current.answer, 'next');
  assert.strictEqual((await A('get', url)).body.data.answer, 'next', 'the stale save changed nothing');
  assert.strictEqual((await put({ rowVersion: 2, answer: 'via body' })).status, 200, 'rowVersion in the body works too');
  assert.strictEqual((await A('patch', url, { answer: 'x', rowVersion: 1 })).status, 409);
  assert.strictEqual((await A('post', `${url}/publish`, { rowVersion: 1 })).status, 409);
  assert.strictEqual((await A('delete', url, undefined, { 'If-Match': '1' })).status, 409);
  assert.strictEqual((await A('get', url)).body.data.rowVersion, 3);
  // two editors save at the same time with the same version: exactly one wins
  const [x, y] = await Promise.all([A('patch', url, { answer: 'editor one' }, { 'If-Match': '3' }), A('patch', url, { answer: 'editor two' }, { 'If-Match': '3' })]);
  assert.deepStrictEqual([x.status, y.status].sort(), [200, 409]);
  assert.strictEqual((await A('get', url)).body.data.rowVersion, 4);
  // categories use the same rule
  assert.strictEqual((await A('patch', `/admin/cms/legal-faq-categories/${c.id}`, { name: 'No version' })).status, 428);
  assert.strictEqual((await A('patch', `/admin/cms/legal-faq-categories/${c.id}`, { name: 'Stale' }, { 'If-Match': '9' })).status, 409);
});

// ---------------------------------------------------------------- 16. publish / unpublish
test('publish and unpublish: learner visibility follows, published_at is set by the database, kept on edits, cleared and renewed', async () => {
  const c = (await A('post', '/admin/cms/legal-faq-categories', { name: 'Pub', slug: 'pub' })).body.data;
  const f = (await A('post', '/admin/cms/legal-faqs', { categoryId: c.id, question: 'Will this show up?', answer: 'Yes **after** publishing.' })).body.data;
  const url = `/admin/cms/legal-faqs/${f.id}`;
  assert.strictEqual((await call('get', `/legal-faqs/${f.id}`)).status, 404, 'a draft is invisible');
  assert.deepStrictEqual(ids(await call('get', '/legal-faqs')), []);
  const pub = await A('post', `${url}/publish`, {}, { 'If-Match': '1' });
  assert.strictEqual(pub.status, 200, JSON.stringify(pub.body));
  assert.deepStrictEqual([pub.body.data.status, pub.body.data.rowVersion], ['published', 2]);
  const firstAt = pub.body.data.publishedAt; assert.ok(firstAt);
  assert.strictEqual((await call('get', `/legal-faqs/${f.id}`)).body.data.answer, 'Yes **after** publishing.');
  assert.deepStrictEqual(ids(await call('get', '/legal-faqs')), [f.id]);
  // repeating the action changes nothing (no new version, same date)
  const again = await A('post', `${url}/publish`, {}, { 'If-Match': '2' });
  assert.deepStrictEqual([again.body.data.rowVersion, again.body.data.publishedAt], [2, firstAt]);
  // editing a published FAQ keeps its first publication time and it stays visible
  const edited = await A('patch', url, { answer: 'Edited **text**' }, { 'If-Match': '2' });
  assert.strictEqual(edited.body.data.publishedAt, firstAt); assert.strictEqual(edited.body.data.status, 'published');
  assert.strictEqual((await call('get', `/legal-faqs/${f.id}`)).body.data.answer, 'Edited **text**');
  // the status cannot be changed through PUT/PATCH, nor published_at set by the client
  assert.strictEqual((await A('patch', url, { status: 'draft' }, { 'If-Match': '3' })).status, 400);
  assert.strictEqual((await A('put', url, { categoryId: c.id, question: 'Will this show up?', answer: 'x', publishedAt: '1999-01-01T00:00:00Z' }, { 'If-Match': '3' })).status, 400);
  // unpublish: gone from the app at once, date cleared
  const un = await A('post', `${url}/unpublish`, {}, { 'If-Match': '3' });
  assert.deepStrictEqual([un.status, un.body.data.status, un.body.data.publishedAt, un.body.data.rowVersion], [200, 'draft', null, 4]);
  assert.strictEqual((await call('get', `/legal-faqs/${f.id}`)).status, 404);
  assert.deepStrictEqual(ids(await call('get', '/legal-faqs')), []);
  // republish: a NEW publication time
  await new Promise((r) => setTimeout(r, 25));
  const re = await A('post', `${url}/publish`, {}, { 'If-Match': '4' });
  assert.strictEqual(re.body.data.status, 'published'); assert.ok(new Date(re.body.data.publishedAt) > new Date(firstAt), 'republishing sets a newer published_at');
  assert.strictEqual((await rows('select count(*)::int n from public.legal_faqs where status = \'published\' and published_at is not null'))[0].n, 1);
  // a category switched off hides its published FAQs, switching it on brings them back
  await A('patch', `/admin/cms/legal-faq-categories/${c.id}`, { isActive: false }, { 'If-Match': '1' });
  assert.strictEqual((await call('get', `/legal-faqs/${f.id}`)).status, 404);
  assert.deepStrictEqual((await call('get', '/legal-faqs/categories')).body.data, []);
  await A('patch', `/admin/cms/legal-faq-categories/${c.id}`, { isActive: true }, { 'If-Match': '2' });
  assert.strictEqual((await call('get', `/legal-faqs/${f.id}`)).status, 200);
  assert.strictEqual((await A('post', `/admin/cms/legal-faqs/${crypto.randomUUID()}/publish`, {}, { 'If-Match': '1' })).status, 404);
});

// ---------------------------------------------------------------- 17. audit log
test('audit log: create, update, publish, unpublish and delete of categories and FAQs are recorded with who, what, before and after', async () => {
  const c = (await A('post', '/admin/cms/legal-faq-categories', { name: 'Audited', slug: 'audited' })).body.data;
  await A('patch', `/admin/cms/legal-faq-categories/${c.id}`, { description: 'changed' }, { 'If-Match': '1' });
  const f = (await A('post', '/admin/cms/legal-faqs', { categoryId: c.id, question: 'Audited question?', answer: 'first' })).body.data;
  await A('patch', `/admin/cms/legal-faqs/${f.id}`, { answer: 'second' }, { 'If-Match': '1' });
  await A('post', `/admin/cms/legal-faqs/${f.id}/publish`, {}, { 'If-Match': '2' });
  await A('post', `/admin/cms/legal-faqs/${f.id}/unpublish`, {}, { 'If-Match': '3' });
  await A('delete', `/admin/cms/legal-faqs/${f.id}`, undefined, { 'If-Match': '4' });
  await A('delete', `/admin/cms/legal-faq-categories/${c.id}`, undefined, { 'If-Match': '2' });
  const log = await rows('select entity, entity_id, action, actor_id, actor_email, before, after from public.cms_audit_log order by id');
  assert.deepStrictEqual(log.map((r) => `${r.entity}:${r.action}`), [
    'legal_faq_category:create', 'legal_faq_category:update', 'legal_faq:create', 'legal_faq:update', 'legal_faq:update', 'legal_faq:update', 'legal_faq:delete', 'legal_faq_category:delete']);
  for (const r of log) { assert.strictEqual(r.actor_id, admin.user.id); assert.strictEqual(r.actor_email, admin.email); }
  assert.strictEqual(log[0].before, null); assert.strictEqual(log[0].after.name, 'Audited');
  assert.deepStrictEqual([log[3].before.answer, log[3].after.answer], ['first', 'second']);
  assert.deepStrictEqual([log[4].before.status, log[4].after.status], ['draft', 'published'], 'publish');
  assert.deepStrictEqual([log[5].before.status, log[5].after.status], ['published', 'draft'], 'unpublish');
  assert.strictEqual(log[6].after, null); assert.strictEqual(log[6].before.question, 'Audited question?');
  assert.strictEqual(log[2].entity_id, f.id);
  // failed or refused changes leave no audit row
  const before = (await rows('select count(*)::int n from public.cms_audit_log'))[0].n;
  await A('post', '/admin/cms/legal-faq-categories', { name: 'Audited', slug: 'audited-2' }); // creates (name freed by the delete above)
  await A('post', '/admin/cms/legal-faq-categories', { name: 'Audited', slug: 'audited-3' }); // duplicate name: refused
  await A('patch', '/admin/cms/legal-faq-categories/' + crypto.randomUUID(), { name: 'Nope' }, { 'If-Match': '1' });
  assert.strictEqual((await rows('select count(*)::int n from public.cms_audit_log'))[0].n, before + 1, 'only the successful change was audited');
  // the existing audit viewer shows them
  const viewer = await A('get', '/admin/cms/audit?entity=legal_faq');
  assert.strictEqual(viewer.status, 200); assert.ok(viewer.body.meta.total >= 5);
});

// ---------------------------------------------------------------- 18. learner code never reads the FAQ tables
test('learner-facing code reads only the published view: no base FAQ table in the learner files, and none in the SQL actually sent by the public endpoints', async () => {
  const strip = (s) => s.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n').replace(/\/\/.*$/gm, '');
  for (const rel of ['src/repositories/legal-faq.repository.js', 'src/services/legal-faq.service.js', 'src/controllers/legal-faq.controller.js', 'src/routes/legal-faq.routes.js']) {
    const code = strip(fs.readFileSync(path.join(__dirname, '..', rel), 'utf8'));
    assert.ok(!/legal_faqs(?!_published)/.test(code), `${rel} must not name the base table legal_faqs`);
    assert.ok(!/legal-faq-admin|legal_faq_admin/.test(code), `${rel} must not use admin code`);
    assert.ok(!/\b(insert|update|delete)\b/i.test(code.replace(/legal_faq_categories_/g, '')), `${rel} is read-only`);
  }
  const repo = strip(fs.readFileSync(path.join(__dirname, '..', 'src/repositories/legal-faq.repository.js'), 'utf8'));
  assert.ok(repo.includes('legal_faqs_published'), 'the view is the learner read path');
  assert.ok(!/\banswer\b[^;]*ilike|ilike[^;]*\banswer\b/i.test(repo), 'the answer column is never searched');
  assert.strictEqual((repo.match(/ilike/g) || []).length, 1, 'one search condition, on question');
  assert.ok(/question ilike/.test(repo));
  // at run time: capture every statement the public endpoints send
  const sent = [];
  const original = db.query;
  const spy = (sql, params) => { sent.push(String(sql)); return original(sql, params); };
  const c = await cat('Spy'); const f = await faq(c, 'Spied question?');
  const live = require('../src/config/database');
  const adapterQuery = live.query;
  live.query = spy; // repositories call db.query(...) through this module object
  try {
    await call('get', '/legal-faqs/categories'); await call('get', '/legal-faqs?search=spied&category_id=' + c); await call('get', `/legal-faqs/${f}`);
  } finally { live.query = adapterQuery; }
  assert.ok(sent.length >= 4, `captured ${sent.length} statements`);
  for (const sql of sent) {
    assert.ok(!/legal_faqs(?!_published)/.test(sql), `learner SQL must not touch public.legal_faqs: ${sql.slice(0, 90)}`);
    assert.ok(/legal_faqs_published|legal_faq_categories/.test(sql));
  }
  assert.ok(sent.filter((s) => /legal_faq_categories/.test(s)).every((s) => /is_active/.test(s) && /legal_faqs_published/.test(s)), 'the category read is active-only and joined to the view');
});

// ---------------------------------------------------------------- review round: categories with no published FAQ, answers in the list
test('categories: an active category with zero published FAQs is listed with faqCount 0 and starts counting when a FAQ is published; an inactive one never appears', async () => {
  const empty = await cat('Brand new topic', { order: 5 });
  const off = await cat('Switched off', { active: false, order: 1 });
  await faq(off, 'Published but the category is off?');
  let r = await call('get', '/legal-faqs/categories');
  assert.deepStrictEqual(r.body.data.map((c) => [c.id, c.faqCount]), [[empty, 0]]);
  const d = await faq(empty, 'Starts as a draft?', { status: 'draft' });
  assert.strictEqual((await call('get', '/legal-faqs/categories')).body.data[0].faqCount, 0, 'a draft does not count');
  await pg.query('update public.legal_faqs set status = \'published\' where id = $1', [d]);
  assert.strictEqual((await call('get', '/legal-faqs/categories')).body.data[0].faqCount, 1);
  await pg.query('update public.legal_faq_categories set is_active = false where id = $1', [empty]);
  r = await call('get', '/legal-faqs/categories');
  assert.deepStrictEqual(r.body.data, [], 'deactivating hides it');
  // the learner list of an empty active category is simply empty
  await pg.query('update public.legal_faq_categories set is_active = true where id = $1', [empty]);
  await pg.query('update public.legal_faqs set status = \'draft\' where id = $1', [d]);
  assert.deepStrictEqual(ids(await call('get', `/legal-faqs?category_id=${empty}`)), []);
});

test('the list returns each answer (same text as the detail) but never searches it, and draft answers never leak', async () => {
  const c = await cat('Answers');
  const a = await faq(c, 'How long does a trial take?', { answer: 'It can take **many years** because of pendency; the keyword ostrich is only here.' });
  const b = await faq(c, 'What is a summons?', { answer: 'A court order. Contains the word pendency too.' });
  const hidden = await faq(c, 'A draft title', { status: 'draft', answer: 'DRAFT-SECRET answer' });
  const list = await call('get', '/legal-faqs?seed=s1');
  assert.strictEqual(list.body.data.length, 2);
  for (const item of list.body.data) {
    const one = await call('get', `/legal-faqs/${item.id}`);
    assert.strictEqual(item.answer, one.body.data.answer, 'list answer = detail answer');
    assert.strictEqual(item.question, one.body.data.question);
  }
  assert.ok(!JSON.stringify(list.body).includes('DRAFT-SECRET') && !ids(list).includes(hidden));
  const s = async (q) => ids(await call('get', `/legal-faqs?search=${encodeURIComponent(q)}`));
  assert.deepStrictEqual(await s('ostrich'), [], 'words that exist only in an answer find nothing, although the answers are returned');
  assert.deepStrictEqual(await s('pendency'), []);
  assert.deepStrictEqual(await s('many years'), []);
  assert.deepStrictEqual(await s('trial'), [a], 'a question word still finds it, and the answer comes with it');
  assert.strictEqual((await call('get', `/legal-faqs?search=trial`)).body.data[0].answer.includes('many years'), true);
  assert.deepStrictEqual(await s('summons'), [b]);
});

test('seeded order and pagination are unchanged by the answer field: pages of a seed are slices of one sequence', async () => {
  const c = await cat('Seeded');
  for (let i = 1; i <= 23; i++) await faq(c, `Seeded question ${i}?`, { answer: `Answer ${i}` });
  const full = ids(await call('get', '/legal-faqs?limit=50&seed=z9'));
  const paged = [];
  for (const page of [1, 2, 3]) { const r = await call('get', `/legal-faqs?limit=10&page=${page}&seed=z9`); paged.push(...ids(r)); assert.ok(r.body.data.every((x) => typeof x.answer === 'string' && x.answer.length)); }
  assert.deepStrictEqual(paged, full); assert.strictEqual(new Set(paged).size, 23);
  assert.notDeepStrictEqual(ids(await call('get', '/legal-faqs?limit=50&seed=other')), full);
});

test('learner SQL still reads only the approved view and the category list never selects the FAQ table or the answer text for searching', async () => {
  const c = await cat('Spy2'); await faq(c, 'Observed question?');
  const sent = []; const live = require('../src/config/database'); const realQuery = live.query;
  live.query = (sql, params) => { sent.push(String(sql)); return realQuery(sql, params); };
  try { await call('get', '/legal-faqs/categories'); await call('get', '/legal-faqs?search=observed'); await call('get', '/legal-faqs'); } finally { live.query = realQuery; }
  for (const sql of sent) {
    assert.ok(!/legal_faqs(?!_published)/.test(sql), `base FAQ table in learner SQL: ${sql.slice(0, 80)}`);
    assert.ok(!/answer\s+ilike|ilike[^,)]*answer/i.test(sql), 'the answer is never in a search condition');
  }
  assert.ok(sent.some((s) => /question ilike/.test(s)));
});

// ---------------------------------------------------------------- bulk upload (drafts only)
const BULK = '/admin/cms/legal-faqs/bulk';
const item = (category, question, answer = 'A **plain** answer.', extra = {}) => ({ category, question, answer, ...extra });

test('bulk: creates drafts, makes missing categories only when asked, keeps the order, never publishes, audits every row', async () => {
  const known = await cat('RTI Act', { slug: 'rti-act', order: 10 });
  const items = [item('RTI Act', 'What is the RTI Act 2005?', 'The **Right to Information Act**.'), item('rti act ', 'Who can file an RTI application?'), item('Cyber Law', 'What is hacking?'), item('Cyber Law', 'What is identity theft?', 'x', { sortOrder: 5 })];
  const refused = await A('post', BULK, { items });
  assert.strictEqual(refused.status, 400); assert.strictEqual(refused.body.error.code, 'VALIDATION_ERROR');
  assert.deepStrictEqual(refused.body.error.details.errors.map((e) => e.index), [2, 3]);
  assert.strictEqual((await rows('select count(*)::int n from public.legal_faqs'))[0].n, 0, 'atomic: nothing saved');
  assert.strictEqual((await rows('select count(*)::int n from public.legal_faq_categories'))[0].n, 1);

  const r = await A('post', BULK, { items, createMissingCategories: true });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.deepStrictEqual({ created: r.body.data.created, skipped: r.body.data.skipped, failed: r.body.data.failed, categoriesCreated: r.body.data.categoriesCreated, mode: r.body.data.mode }, { created: 4, skipped: 0, failed: 0, categoriesCreated: 1, mode: 'atomic' });
  assert.deepStrictEqual(r.body.data.results.map((x) => x.status), ['created', 'created', 'created', 'created']);
  const saved = await rows(`select f.question, f.answer, f.status, f.published_at, f.sort_order, c.name from public.legal_faqs f join public.legal_faq_categories c on c.id = f.category_id order by c.name, f.sort_order`);
  assert.ok(saved.every((x) => x.status === 'draft' && x.published_at === null));
  assert.deepStrictEqual(saved.filter((x) => x.name === 'RTI Act').map((x) => x.sort_order), [10, 20], 'no sortOrder: appended in file order');
  assert.strictEqual(saved.find((x) => x.question === 'What is the RTI Act 2005?').answer, 'The **Right to Information Act**.', 'wording and bold kept exactly');
  assert.strictEqual(saved.find((x) => x.question === 'What is identity theft?').sort_order, 5);
  assert.deepStrictEqual((await call('get', '/legal-faqs')).body.data, [], 'drafts are invisible to learners');
  assert.strictEqual((await rows(`select count(*)::int n from public.cms_audit_log where entity = 'legal_faq' and action = 'create'`))[0].n, 4);
  assert.strictEqual((await rows(`select count(*)::int n from public.cms_audit_log where entity = 'legal_faq_category' and action = 'create'`))[0].n, 1);
  assert.strictEqual((await rows('select slug from public.legal_faq_categories where name = $1', ['Cyber Law']))[0].slug, 'cyber-law');
  assert.ok(known);
});

test('bulk: running the same file again changes nothing (existing questions are skipped, never overwritten)', async () => {
  const items = [item('Tenancy', 'Can a landlord evict me?'), item('Tenancy', 'What is a rent agreement?')];
  assert.strictEqual((await A('post', BULK, { items, createMissingCategories: true })).body.data.created, 2);
  await pg.query(`update public.legal_faqs set answer = 'Edited by an admin' where question = 'What is a rent agreement?'`);
  const again = await A('post', BULK, { items: [...items, item('Tenancy', ' CAN a landlord evict me?  ', 'different text')], createMissingCategories: true });
  assert.strictEqual(again.status, 200);
  assert.deepStrictEqual({ c: again.body.data.created, s: again.body.data.skipped, cc: again.body.data.categoriesCreated }, { c: 0, s: 3, cc: 0 });
  assert.match(again.body.data.results[0].reason, /already exists/);
  assert.strictEqual((await rows('select count(*)::int n from public.legal_faqs'))[0].n, 2);
  assert.strictEqual((await rows(`select answer from public.legal_faqs where question = 'What is a rent agreement?'`))[0].answer, 'Edited by an admin');
});

test('bulk: a duplicate inside the file is skipped, and the same question may exist in two categories', async () => {
  const r = await A('post', BULK, { items: [item('A topic', 'Is this a question?'), item('A topic', 'is this a QUESTION?'), item('Another topic', 'Is this a question?')], createMissingCategories: true });
  assert.deepStrictEqual(r.body.data.results.map((x) => x.status), ['created', 'skipped', 'created']);
});

test('bulk: invalid rows are named; atomic saves nothing, partial saves the good rows and reports the rest', async () => {
  const c = await cat('Consumer');
  const bad = [item('Consumer', 'A fine question?'), item('Consumer', 'Bad html?', 'Click <b>here</b>'), item('Consumer', 'Unbalanced bold?', 'Some **bold'), item('Consumer', 'ab'), item('Consumer', 'Empty answer?', '   '),
    { categoryId: c, category: 'Consumer', question: 'Both given?', answer: 'x' }, { question: 'No category?', answer: 'x' }, item('Consumer', 'Extra field?', 'x', { status: 'published' }), item('Missing topic', 'Unknown category?', 'x'), 'not an object'];
  const atomic = await A('post', BULK, { items: bad });
  assert.strictEqual(atomic.status, 400);
  assert.deepStrictEqual(atomic.body.error.details.errors.map((e) => e.index), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.strictEqual((await rows('select count(*)::int n from public.legal_faqs'))[0].n, 0);
  const part = await A('post', `${BULK}?partial=true`, { items: bad });
  assert.strictEqual(part.status, 200);
  assert.deepStrictEqual({ created: part.body.data.created, failed: part.body.data.failed, success: part.body.data.success, mode: part.body.data.mode }, { created: 1, failed: 9, success: false, mode: 'partial' });
  assert.strictEqual(part.body.data.results[8].code, 'UNKNOWN_CATEGORY');
  assert.strictEqual(part.body.data.results.length, 10);
  assert.strictEqual((await rows('select count(*)::int n from public.legal_faqs'))[0].n, 1);
  assert.strictEqual((await rows('select status from public.legal_faqs'))[0].status, 'draft');
});

test('bulk: by categoryId, limits (1 to 500), unknown top-level fields, and who may call it', async () => {
  const c = await cat('Property');
  const byId = await A('post', BULK, { items: [{ categoryId: c, question: 'What is a sale deed?', answer: 'x' }] });
  assert.strictEqual(byId.body.data.created, 1);
  assert.strictEqual((await A('post', BULK, { items: [{ categoryId: crypto.randomUUID(), question: 'Ghost category?', answer: 'x' }] })).status, 400);
  assert.strictEqual((await A('post', BULK, { items: [] })).status, 400);
  assert.strictEqual((await A('post', BULK, { items: Array.from({ length: 501 }, (_, i) => item('Property', `Question number ${i}?`)) })).status, 400);
  assert.strictEqual((await A('post', BULK, { items: [item('Property', 'Fine one?')], publish: true })).status, 400);
  assert.strictEqual((await call('post', BULK, { items: [item('Property', 'Learner try?')] }, learner.accessToken)).status, 403);
  assert.strictEqual((await call('post', BULK, { items: [item('Property', 'Anonymous try?')] })).status, 401);
  assert.strictEqual((await rows('select count(*)::int n from public.legal_faqs'))[0].n, 1);
});

test('bulk: 500 rows in one request all land, in one transaction', async () => {
  const items = Array.from({ length: 500 }, (_, i) => item('Big topic', `Generated question number ${i}?`, `Answer **${i}**`));
  const r = await A('post', BULK, { items, createMissingCategories: true });
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.data.created, 500);
  assert.strictEqual((await rows('select count(*)::int n from public.legal_faqs'))[0].n, 500);
});

test('bulk: the real 61 Legal FAQs from the Flutter preview import as drafts through this endpoint', async () => {
  const s = require('../src/data/seed/legal-faq-samples.json');
  const r = await A('post', BULK, { items: s.faqs.map((f) => ({ category: f.category, question: f.question, answer: f.answer, sortOrder: f.sortOrder })), createMissingCategories: true });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body).slice(0, 300));
  assert.deepStrictEqual({ created: r.body.data.created, cats: r.body.data.categoriesCreated, failed: r.body.data.failed }, { created: 61, cats: 10, failed: 0 });
  assert.strictEqual((await rows(`select count(*)::int n from public.legal_faqs where status = 'draft'`))[0].n, 61);
});
