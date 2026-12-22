// Loads the sample Legal FAQs (src/data/seed/legal-faq-samples.json) into a running backend, through the admin API,
// so the server's own validation, audit log and row-version rules apply. It never touches a database directly.
//
//   LEGAL_FAQ_API=http://localhost:5000/api/v1  LEGAL_FAQ_ADMIN_EMAIL=...  LEGAL_FAQ_ADMIN_PASSWORD=...  \
//     node scripts/import-legal-faq-samples.js [--publish] [--dry-run] [--allow-remote]
//
// - Safe to run twice: categories (by slug) and FAQs (by category + question) that already exist are skipped.
// - FAQs are created as drafts unless --publish is given.
// - It refuses any API address that is not this computer unless --allow-remote is given (so a typo cannot hit production).
// - The password is read from the environment only and is never printed.
const samples = require('../src/data/seed/legal-faq-samples.json');

const api = (process.env.LEGAL_FAQ_API || '').replace(/\/+$/, '');
const email = process.env.LEGAL_FAQ_ADMIN_EMAIL;
const password = process.env.LEGAL_FAQ_ADMIN_PASSWORD;
const flags = new Set(process.argv.slice(2));
class Stop extends Error {}
const die = (m) => { console.error(m); process.exitCode = 1; throw new Stop(m); };


function precheck() {
  if (!api || !email || !password) die('Set LEGAL_FAQ_API, LEGAL_FAQ_ADMIN_EMAIL and LEGAL_FAQ_ADMIN_PASSWORD first.');
  let host;
  try { host = new URL(api).hostname; } catch { die('LEGAL_FAQ_API is not a valid URL.'); }
  const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(host);
  if (!local && !flags.has('--allow-remote')) die(`Refusing to write to ${host}: it is not this computer. Add --allow-remote only if you really mean it.`);
}

let token = '';
async function call(method, path, body, extra = {}) {
  const r = await fetch(api + path, { method, headers: { 'Content-Type': 'application/json', ...extra, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let json = null;
  try { json = await r.json(); } catch { /* not JSON */ }
  return { status: r.status, body: json };
}
const fail = (what, r) => die(`${what} failed (HTTP ${r.status}): ${r.body?.error?.code || ''} ${r.body?.error?.message || ''}`);

(async () => {
  precheck();
  const login = await call('POST', '/auth/login', { email, password });
  if (login.status !== 200) fail('Sign-in', login);
  token = login.body.data.accessToken;
  const me = await call('GET', '/me/account');
  if (me.status !== 200 || !me.body?.data?.roles?.includes('admin')) die('This account is not an admin.');

  const existingCats = await call('GET', '/admin/cms/legal-faq-categories?limit=200');
  if (existingCats.status !== 200) fail('Reading categories', existingCats);
  const catBySlug = new Map(existingCats.body.data.map((c) => [c.slug, c]));
  const stats = { catNew: 0, catSkip: 0, faqNew: 0, faqSkip: 0, published: 0 };
  const dry = flags.has('--dry-run');
  const idByName = {};

  for (const c of samples.categories) {
    const have = catBySlug.get(c.slug);
    if (have) { idByName[c.name] = have.id; stats.catSkip++; continue; }
    stats.catNew++;
    if (dry) { idByName[c.name] = `dry-${c.slug}`; continue; }
    const r = await call('POST', '/admin/cms/legal-faq-categories', c);
    if (r.status !== 201) fail(`Creating category "${c.name}"`, r);
    idByName[c.name] = r.body.data.id;
  }

  for (const f of samples.faqs) {
    const categoryId = idByName[f.category];
    if (!categoryId.startsWith('dry-')) {
      const found = await call('GET', `/admin/cms/legal-faqs?limit=50&category_id=${categoryId}&q=${encodeURIComponent(f.question)}`);
      if (found.status !== 200) fail('Searching FAQs', found);
      if (found.body.data.some((x) => x.question.trim().toLowerCase() === f.question.trim().toLowerCase())) { stats.faqSkip++; continue; }
    }
    stats.faqNew++;
    if (dry) continue;
    const r = await call('POST', '/admin/cms/legal-faqs', { categoryId, question: f.question, answer: f.answer, sortOrder: f.sortOrder });
    if (r.status !== 201) fail(`Creating FAQ "${f.question}"`, r);
    if (flags.has('--publish')) {
      const p = await call('POST', `/admin/cms/legal-faqs/${r.body.data.id}/publish`, {}, { 'If-Match': String(r.body.data.rowVersion) });
      if (p.status !== 200) fail(`Publishing FAQ "${f.question}"`, p);
      stats.published++;
    }
  }
  console.log(`${dry ? 'DRY RUN (nothing written) - would create' : 'Created'}: ${stats.catNew} categories, ${stats.faqNew} FAQs${stats.published ? ` (${stats.published} published)` : dry ? '' : ' (as drafts)'}`);
  console.log(`Skipped, already present: ${stats.catSkip} categories, ${stats.faqSkip} FAQs   -> ${api}`);
})().catch((e) => { if (!(e instanceof Stop)) { console.error(`Unexpected error: ${e.message}`); process.exitCode = 1; } });
