// Excel file upload to the bulk APIs (multipart field "file"): same templates and duplicate rules as the CMS, same result as the JSON bulk call.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { setupDatabase, CMS_RESET_SQL } = require('./helpers/db');
const { resetState, uniqueEmail, PASSWORD } = require('./helpers/backend-auth');
const app = require('../src/app');
const db = require('../src/config/database');
const seed = require('../src/data/seed/cms-content.json');
const { createPostgresContentRepository } = require('../src/repositories/postgres-content.repository');

let pg; let admin;
const call = (method, p, body, token, headers = {}) => {
  let r = request(app)[method](`/api/v1${p}`);
  if (token) r = r.set('Authorization', `Bearer ${token}`);
  for (const [k, v] of Object.entries(headers)) r = r.set(k, v);
  return body === undefined ? r : r.send(body);
};
const register = async (role = 'learner') => {
  const email = uniqueEmail();
  const d = (await call('post', '/auth/register', { email, password: PASSWORD, name: 'Test Person' })).body.data;
  if (role === 'admin') {
    await pg.query(`update public.auth_accounts set role = 'admin' where user_id = $1`, [d.user.id]);
    d.accessToken = (await call('post', '/auth/login', { email, password: PASSWORD })).body.data.accessToken;
  }
  return { email, ...d };
};
const A = (m, p, body, h) => call(m, p, body, admin.accessToken, h);
const n = async (sql, p) => (await pg.query(sql, p)).rows[0].n;

const rowVersion = async (p) => (await A('get', p)).body.data.rowVersion;

before(async () => { pg = await setupDatabase(); });
const XLSX = require('xlsx');

const book = (sheets) => {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of sheets) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
};
const Q_H = ['Question ID', 'Subject', 'Topic', 'Question', 'Option A', 'Option B', 'Option C', 'Option D', 'Correct (A-D)', 'Explanation', 'Difficulty (1-3)', 'References', 'Memory trick'];
const qrow = (id, stem, extra = {}) => [id, extra.subject ?? 'COI', 'Rights', stem, 'one', 'two', 'three', 'four', extra.correct ?? 'B', `Because ${stem}`, '2', 'Art. 14', ''];
const upload = (resource, buf, { name = 'upload.xlsx', query = '', token = admin.accessToken } = {}) => {
  let r = request(app).post(`/api/v1/admin/cms/${resource}/bulk-file${query}`);
  if (token) r = r.set('Authorization', `Bearer ${token}`);
  return buf === undefined ? r : r.attach('file', buf, name);
};
const content = async () => (await A('get', '/admin/cms/content')).body.data;

before(async () => { pg = await setupDatabase(); });
after(async () => { await pg.close(); });
beforeEach(async () => { resetState(); await pg.exec(CMS_RESET_SQL); admin = await register('admin'); });

test('questions: an Excel file creates the questions and returns the same result shape as the JSON call, with Excel row numbers', async () => {
  const buf = book([['Questions', [Q_H, qrow('xq1', 'First question?'), qrow('xq2', 'Second question?', { correct: 'C' })]]]);
  const r = await upload('questions', buf);
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  const d = r.body.data;
  assert.deepStrictEqual([d.success, d.mode, d.total, d.created, d.updated, d.skipped, d.failed], [true, 'atomic', 2, 2, 0, 0, 0]);
  assert.deepStrictEqual(d.results.map((x) => [x.row, x.id, x.status]), [[2, 'xq1', 'created'], [3, 'xq2', 'created']]);
  assert.strictEqual(d.file.name, 'upload.xlsx');
  const got = (await A('get', '/admin/cms/questions/xq2')).body.data;
  assert.deepStrictEqual([got.subjectId, got.answer, got.options.length, got.difficulty], ['coi', 2, 4, 2]);
});

test('atomic: one bad row refuses the whole file; partial saves the good rows and lists the bad ones', async () => {
  const buf = book([['Questions', [Q_H, qrow('xa1', 'Good one?'), qrow('xa2', 'Bad subject?', { subject: 'nope' }), qrow('xa3', 'Bad letter?', { correct: 'Z' }), qrow('xa4', 'Another good?')]]]);
  const refused = await upload('questions', buf);
  assert.deepStrictEqual([refused.status, refused.body.error.code, refused.body.error.details.errorCount], [400, 'VALIDATION_ERROR', 2]);
  assert.deepStrictEqual(refused.body.error.details.errors.map((e) => e.row), [3, 4]);
  assert.strictEqual(await n('select count(*)::int n from public.cms_questions'), 0, 'nothing saved');
  const part = await upload('questions', buf, { query: '?partial=true' });
  const d = part.body.data;
  assert.deepStrictEqual([part.status, d.success, d.mode, d.total, d.created, d.failed], [200, false, 'partial', 4, 2, 2]);
  assert.deepStrictEqual(d.results.filter((x) => x.status === 'failed').map((x) => x.row).sort(), [3, 4]);
  assert.ok(d.results.every((x) => x.status !== 'failed' || x.reason));
});

test('retry and duplicates: the same file again creates nothing (rows without an id are duplicates by content); an existing id is updated', async () => {
  const buf = book([['Questions', [Q_H, qrow('', 'No id question?')]]]);
  assert.strictEqual((await upload('questions', buf)).body.data.created, 1);
  const again = await upload('questions', buf);
  assert.deepStrictEqual([again.status, again.body.data.created, again.body.data.skipped], [200, 0, 1]);
  assert.match(again.body.data.results[0].reason, /Duplicate/);
  assert.strictEqual(await n('select count(*)::int n from public.cms_questions'), 1);
  assert.strictEqual(again.body.data.version, (await content()).version, 'nothing written, no new version');
  // an existing id is replaced by the file's content (a file has no rowVersion)
  await upload('questions', book([['Questions', [Q_H, qrow('xu1', 'Original text?')]]]));
  const upd = await upload('questions', book([['Questions', [Q_H, qrow('xu1', 'Changed text entirely?')]]]));
  assert.deepStrictEqual([upd.body.data.created, upd.body.data.updated], [0, 1]);
  assert.strictEqual((await A('get', '/admin/cms/questions/xu1')).body.data.stem, 'Changed text entirely?');
});

test('every other kind: flashcards, tips, old-new, updates, judgments, daily quizzes, opponents, league', async () => {
  await upload('questions', book([['Questions', [Q_H, qrow('jq1', 'Judgment quiz?')]]]));
  const cases = {
    flashcards: [['Flashcard ID', 'Subject', 'Front', 'Back', 'Reference'], ['', 'coi', 'Front text', 'Back text', 'Art. 21']],
    tips: [['Tip ID', 'Title', 'Text', 'Reference', 'Category', 'Date shown', 'Example'], ['', 'A tip', 'Tip body', 'Ref', 'Cat', 'Today', 'Ex']],
    'old-new': [['Old reference', 'New reference', 'Topic', 'What changed'], ['IPC 302', 'BNS 103', 'Murder', 'renumbered']],
    feed: [['Update ID', 'Type', 'Headline', 'Summary', 'Full text', 'Court', 'Date', 'Read', 'Source', 'Tags', 'Takeaway'], ['', 'Legal news', 'News head', 'News summary', 'Para one\n\nPara two', '', 'Today', '2', 'Src', 'a, b', 'take']],
    judgments: [['Judgment ID', 'Case title', 'Court', 'Date', 'Bench', 'Citation', 'Outcome', 'Summary', 'Facts', 'Issue', 'Held', 'Why', 'Read', 'Quiz question IDs'], ['', 'A v. B', 'SC', '2020', '3', '(2020) 1 SCC 1', 'Allowed', 'One line', 'f', 'i', 'h', 'w', '60', 'jq1']],
    'daily-quizzes': [['Quiz ID', 'Date', 'Title', 'Chip', 'Question IDs', 'Minutes', 'XP'], ['', '2026-12-25', 'Daily', 'chip', 'jq1', '4', '50']],
    opponents: [['Name', 'City', 'XP', 'Won', 'Lost'], ['Rahul', 'Pune', '2400', '30', '12']],
    league: [['Name', 'City', 'Weekly XP'], ['Ishita', 'Delhi', '2140'], ['Zoya', '', '3000']],
  };
  for (const [resource, rows] of Object.entries(cases)) {
    const r = await upload(resource, book([['Sheet', rows]]));
    assert.strictEqual(r.status, 200, `${resource}: ${JSON.stringify(r.body)}`);
    assert.deepStrictEqual([r.body.data.success, r.body.data.created, r.body.data.failed], [true, rows.length - 1, 0], resource);
  }
  const doc = (await content()).data;
  assert.strictEqual(doc.judgments[0].questionIds[0], 'jq1');
  assert.deepStrictEqual(doc.league.map((x) => x.name), ['Zoya', 'Ishita']);
  assert.strictEqual(doc.opponents[0].name, 'Rahul');
  // unknown references are reported per row
  const bad = await upload('daily-quizzes', book([['Sheet', [cases['daily-quizzes'][0], ['', '2026-12-26', 'Other', 'c', 'ghost', '4', '50']]]]));
  assert.strictEqual(bad.status, 400);
  assert.match(bad.body.error.details.errors[0].errors[0].message, /not found in the question bank/);
});

test('law sections: rows are added to the act named in the file', async () => {
  await A('post', '/admin/cms/acts', { id: 'xa1', code: 'XACT', title: 'X Act', sections: [] });
  const buf = book([['Law sections', [['Act', 'No', 'Title', 'Plain', 'Part', 'Text', 'Old', 'Example', 'Keywords'], ['XACT', '5', 'Five', 'plain five', '', '', '', '', 'a, b'], ['nope', '6', 'Six', '', '', '', '', '', '']]]]);
  assert.strictEqual((await upload('act-sections', buf)).status, 400);
  const r = await upload('act-sections', buf, { query: '?partial=true' });
  assert.deepStrictEqual([r.body.data.created, r.body.data.failed], [1, 1]);
  assert.strictEqual((await A('get', '/admin/cms/acts/xa1')).body.data.sections[0].id, 'xa1-5');
});

test('exam: the exam and its new questions are saved together', async () => {
  const buf = book([
    ['Exam', [['Field', 'Value'], ['Title', 'Mini Mock'], ['Exam (CLAT / AIBE / Judiciary)', 'CLAT'], ['Subtitle', 'Two sections'], ['Duration (minutes)', '45']]],
    ['Questions', [['Section', ...Q_H], ['Sec A', ...qrow('', 'Exam question one?')], ['Sec B', ...qrow('', 'Exam question two?')]]],
  ]);
  const r = await upload('exams', buf);
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.deepStrictEqual([r.body.data.created, r.body.data.questions.created], [1, 2]);
  const exam = (await content()).data.exams[0];
  assert.deepStrictEqual([exam.title, exam.sections.length, exam.durationMin], ['Mini Mock', 2, 45]);
  assert.strictEqual(await n('select count(*)::int n from public.cms_questions'), 2);
  const again = await upload('exams', buf);
  assert.deepStrictEqual([again.status, again.body.data.created, again.body.data.skipped], [200, 0, 3], 'the same mock test is a duplicate (the exam and its two questions)');
});

test('file checks and authorization', async () => {
  const good = book([['Questions', [Q_H, qrow('fa1', 'Auth question?')]]]);
  assert.strictEqual((await upload('questions', good, { token: null })).status, 401);
  const learner = await register();
  assert.strictEqual((await upload('questions', good, { token: learner.accessToken })).status, 403);
  assert.strictEqual((await upload('questions')).status, 400, 'no file');
  const csv = await upload('questions', Buffer.from('a,b'), { name: 'x.csv' });
  assert.deepStrictEqual([csv.status, csv.body.error.code], [400, 'INVALID_FILE']);
  const fake = await upload('questions', Buffer.from('this is not a workbook'), { name: 'x.xlsx' });
  assert.strictEqual(fake.status, 400);
  const empty = await upload('questions', book([['Questions', [Q_H]]]));
  assert.deepStrictEqual([empty.status, empty.body.error.code], [400, 'VALIDATION_ERROR']);
  const big = await upload('questions', Buffer.alloc(5 * 1024 * 1024 + 10, 1), { name: 'big.xlsx' });
  assert.deepStrictEqual([big.status, big.body.error.code], [413, 'PAYLOAD_TOO_LARGE']);
  assert.strictEqual(await n('select count(*)::int n from public.cms_questions'), 0);
  assert.strictEqual((await upload('questions', good, { query: '?partial=maybe' })).status, 400);
});

test('a large file (500 rows) is imported in one request', async () => {
  const rows = Array.from({ length: 500 }, (_, i) => qrow(`big${i}`, `Large question number ${i}?`));
  const r = await upload('questions', book([['Questions', [Q_H, ...rows]]]));
  assert.deepStrictEqual([r.status, r.body.data.created], [200, 500]);
});

test('upload mistakes get a precise message: wrong field name, or a hand-set Content-Type', async () => {
  const buf = book([['Questions', [Q_H, qrow('m1', 'Message question?')]]]);
  const wrongField = await request(app).post('/api/v1/admin/cms/questions/bulk-file').set('Authorization', `Bearer ${admin.accessToken}`).attach('document', buf, 'a.xlsx');
  assert.strictEqual(wrongField.status, 400);
  assert.match(wrongField.body.error.message, /named exactly "file"/);
  const noBoundary = await request(app).post('/api/v1/admin/cms/questions/bulk-file').set('Authorization', `Bearer ${admin.accessToken}`).set('Content-Type', 'multipart/form-data').send('abc');
  assert.strictEqual(noBoundary.status, 400);
  assert.match(noBoundary.body.error.message, /multipart/i);
});
