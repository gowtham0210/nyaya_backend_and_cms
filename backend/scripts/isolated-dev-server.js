// Development only: the real Express app on a throw-away, in-memory PostgreSQL (PGlite), for trying the React CMS or
// the apps by hand without touching any real or shared database. Everything is lost when the process stops.
//
//   node scripts/isolated-dev-server.js [port]        (default 5055)
//
// It blanks every database/secret variable first (same as the test suite), applies the migrations, creates one admin
// account with a random password (printed once, here), and publishes the bundled content as version 1.
require('../tests/setup-env.js');
const crypto = require('node:crypto');
const { setupDatabase } = require('../tests/helpers/db');
const config = require('../src/config/env');

config.jwt.secret = crypto.randomBytes(32).toString('hex');
config.auth.allowSupabase = false;
// Development only: any page served from this computer (any port) may call this throw-away API, so Flutter web (random port) and the CMS both work.
config.corsOrigins = { includes: (origin) => /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(String(origin)) };
for (const k of Object.keys(config.security.rateLimits)) config.security.rateLimits[k].max = 100000;

const port = Number(process.argv[2]) || 5055;

(async () => {
  const pg = await setupDatabase();
  const app = require('../src/app');
  const server = app.listen(port, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${port}/api/v1`;
  const call = async (method, path, body, token, extra = {}) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...extra, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  };

  const email = 'admin@isolated.test';
  const password = `Iso-${crypto.randomBytes(9).toString('base64url')}!1`;
  const reg = await call('POST', '/auth/register', { email, password, name: 'Isolated Admin' });
  if (reg.status !== 201) throw new Error(`could not create the admin: ${JSON.stringify(reg.body)}`);
  await pg.query(`update public.auth_accounts set role = 'admin' where user_id = $1`, [reg.body.data.user.id]);
  const login = await call('POST', '/auth/login', { email, password });
  const pub = await call('PUT', '/admin/cms/content', { data: require('../src/data/seed/cms-content.json'), note: 'isolated seed' }, login.body.data.accessToken);
  if (pub.status !== 200) throw new Error(`could not publish the bundled content: ${JSON.stringify(pub.body)}`);

  // Sample Legal FAQs (copied from the Flutter preview), created through the real admin API so the server's own rules apply.
  const token = login.body.data.accessToken;
  const samples = require('../src/data/seed/legal-faq-samples.json');
  const catId = {};
  for (const c of samples.categories) {
    const r = await call('POST', '/admin/cms/legal-faq-categories', c, token);
    if (r.status !== 201) throw new Error(`sample category failed: ${JSON.stringify(r.body)}`);
    catId[c.name] = r.body.data.id;
  }
  let faqCount = 0;
  for (const f of samples.faqs) {
    const r = await call('POST', '/admin/cms/legal-faqs', { categoryId: catId[f.category], question: f.question, answer: f.answer, sortOrder: f.sortOrder }, token);
    if (r.status !== 201) throw new Error(`sample FAQ failed: ${JSON.stringify(r.body)}`);
    const pr = await call('POST', `/admin/cms/legal-faqs/${r.body.data.id}/publish`, {}, token, { 'If-Match': String(r.body.data.rowVersion) });
    if (pr.status !== 200) throw new Error(`sample FAQ publish failed: ${JSON.stringify(pr.body)}`);
    faqCount++;
  }

  console.log('ISOLATED backend (in-memory PostgreSQL, nothing is saved) is ready');
  console.log(`  API:       ${base}`);
  console.log(`  Admin:     ${email}`);
  console.log(`  Password:  ${password}`);
  console.log(`  Content:   version ${pub.body.data.version} published`);
  console.log(`  Legal FAQs: ${samples.categories.length} categories, ${faqCount} sample FAQs (published)`);
  console.log(`  CMS:       cd cms-web && VITE_API_BASE_URL=${base} npm run dev   (http://localhost:8100)`);
  const stop = async () => { server.close(); await pg.close(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
})().catch((e) => { console.error(e); process.exit(1); });
