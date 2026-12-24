// The web search adapter without a network: the exact requests, the shapes it reads, and that every failure becomes "no hits".
const { test } = require('node:test');
const assert = require('node:assert');
const { createWebSearch } = require('../src/chat/web-search');
const { runTool } = require('../src/chat/tools');

const reply = (body, ok = true, status = 200) => async (url, init) => { reply.last = { url, init }; return { ok, status, json: async () => body }; };

test('off unless a provider and a key are both set', () => {
  assert.strictEqual(createWebSearch({ cfg: { provider: '', apiKey: 'k' } }), null);
  assert.strictEqual(createWebSearch({ cfg: { provider: 'tavily', apiKey: '' } }), null);
  assert.strictEqual(createWebSearch({ cfg: { provider: 'google', apiKey: 'k' } }), null);
});

test('tavily: the key goes in a header, only the query is sent, results are cleaned and dated', async () => {
  const ws = createWebSearch({ cfg: { provider: 'tavily', apiKey: 'secret-key' }, fetchImpl: reply({ results: [
    { title: '<b>SC</b> rules on privacy', url: 'https://news.example/a', content: 'The   Supreme Court <i>held</i> today.', published_date: '2026-12-20' },
    { title: 'bad link', url: 'javascript:alert(1)', content: 'x' }, { title: '', url: 'https://x.example', content: 'no title' },
  ] }) });
  const hits = await ws('supreme court privacy judgment');
  assert.deepStrictEqual(hits, [{ title: 'SC rules on privacy', url: 'https://news.example/a', snippet: 'The Supreme Court held today.', date: '2026-12-20' }]);
  const { url, init } = reply.last;
  assert.strictEqual(url, 'https://api.tavily.com/search');
  assert.strictEqual(init.headers.Authorization, 'Bearer secret-key');
  assert.deepStrictEqual(Object.keys(JSON.parse(init.body)).sort(), ['include_answer', 'max_results', 'query', 'search_depth', 'topic']);
  assert.ok(!init.body.includes('secret-key'));
});

test('brave: the query is in the URL, the key in a header, the description is the snippet', async () => {
  const ws = createWebSearch({ cfg: { provider: 'brave', apiKey: 'k2' }, fetchImpl: reply({ results: [{ title: 'T', url: 'https://n.example/b', description: 'Desc', page_age: '2026-12-21T10:00:00' }] }) });
  const hits = await ws('bail ruling');
  assert.strictEqual(hits[0].snippet, 'Desc');
  assert.strictEqual(hits[0].date, '2026-12-21');
  assert.match(reply.last.url, /news\/search\?q=bail\+ruling&count=4/);
  assert.strictEqual(reply.last.init.headers['X-Subscription-Token'], 'k2');
  assert.ok(!reply.last.url.includes('k2'));
});

test('a provider error, a bad reply, a timeout or a thrown error all give no hits and never leak the key', async () => {
  const logs = []; const orig = console.error; console.error = (m) => logs.push(String(m));
  try {
    for (const f of [reply({}, false, 429), reply({ results: 'nope' }), async () => { throw Object.assign(new Error('secret-key leaked?'), { name: 'TimeoutError' }); }]) {
      assert.deepStrictEqual(await createWebSearch({ cfg: { provider: 'tavily', apiKey: 'secret-key' }, fetchImpl: f })('anything here'), []);
    }
  } finally { console.error = orig; }
  assert.ok(logs.length >= 2);
  assert.ok(!logs.join('\n').includes('secret-key'));
});

test('through the web_search tool: hits become labelled news-report passages; no service or no hits says so', async () => {
  const ws = createWebSearch({ cfg: { provider: 'tavily', apiKey: 'k' }, fetchImpl: reply({ results: [{ title: 'Ruling', url: 'https://n.example/c', content: 'Report text.', published_date: '2026-12-19' }] }) });
  const out = await runTool('web_search', { query: 'privacy ruling this week' }, { webSearch: ws });
  assert.strictEqual(out.passages[0].kind, 'web');
  assert.match(out.passages[0].meta.note, /news report/i);
  assert.strictEqual((await runTool('web_search', { query: 'privacy ruling this week' }, {})).notFound.reason, 'web_unavailable');
  const empty = createWebSearch({ cfg: { provider: 'tavily', apiKey: 'k' }, fetchImpl: reply({ results: [] }) });
  assert.strictEqual((await runTool('web_search', { query: 'privacy ruling this week' }, { webSearch: empty })).notFound.reason, 'no_match');
});
