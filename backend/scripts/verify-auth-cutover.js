// Post-deployment / post-cutover check of a RUNNING backend, using one disposable account (deleted again at the end).
//   node scripts/verify-auth-cutover.js [--base http://localhost:5000/api/v1] [--expect-supabase on|off] [--supabase-token-env VAR]
// --expect-supabase off  -> a Supabase token must now be refused (401 INVALID_TOKEN). Needs a throwaway Supabase token in the
//                           environment variable named by --supabase-token-env (never printed); without it, only an unsigned
//                           look-alike token is tried, which proves less.
// --expect-supabase on   -> the supplied Supabase token must still be accepted (200).
// Prints PASS/FAIL lines and counts only: no token, password or e-mail address is ever printed. Exit code 1 if any check fails.
const crypto = require('node:crypto');
const path = require('node:path');
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : d; };
const base = arg('--base', 'http://localhost:5000/api/v1');
const expectSb = arg('--expect-supabase');
const sbToken = arg('--supabase-token-env') ? process.env[arg('--supabase-token-env')] : undefined;
let failed = 0;
const log = (name, ok, extra = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ` (${extra})` : ''}`); };
const call = async (method, p, body, tok) => {
  try {
    const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { s: r.status, b: await r.json().catch(() => ({})) };
  } catch { return { s: 0, b: {} }; }
};

(async () => {
  const email = `nk-smoketest-${crypto.randomBytes(5).toString('hex')}@example.com`;
  const password = `${crypto.randomBytes(18).toString('base64url')}Aa1!`;
  let uid = null;
  try {
    let r = await call('GET', '/health'); log('health reports database up', r.s === 200 && r.b.data?.database === 'up');
    r = await call('GET', '/cms/content'); log('published content served (public)', r.s === 200 && 'version' in (r.b.data || {}));
    r = await call('GET', '/exams/kinds'); log('public content endpoint', r.s === 200);
    r = await call('GET', '/me'); log('protected route refuses no token', r.s === 401);
    r = await call('POST', '/auth/register', { email, password, name: 'Cutover Check' });
    log('register', r.s === 201); if (r.s !== 201) return;
    uid = r.b.data.user.id; let { accessToken, refreshToken } = r.b.data;
    r = await call('GET', '/me', undefined, accessToken); log('backend token accepted on a protected route', r.s === 200 && r.b.data?.id === uid);
    r = await call('POST', '/auth/refresh', { refreshToken }); log('refresh rotation', r.s === 200 && r.b.data.refreshToken !== refreshToken);
    const old = refreshToken; ({ accessToken, refreshToken } = r.b.data);
    r = await call('POST', '/auth/refresh', { refreshToken: old }); log('old refresh token refused', r.s === 401);
    r = await call('GET', '/admin/learners', undefined, accessToken); log('learner refused on admin API', r.s === 403);
    r = await call('POST', '/auth/logout', { refreshToken }); log('logout', r.s === 200);
    r = await call('POST', '/auth/refresh', { refreshToken }); log('refresh after logout refused', r.s === 401);
    const lookalike = `${Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: crypto.randomUUID(), role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url')}.${crypto.randomBytes(32).toString('base64url')}`;
    r = await call('GET', '/me', undefined, lookalike); log('forged Supabase-style token refused', r.s === 401);
    if (expectSb && sbToken) {
      r = await call('GET', '/me', undefined, sbToken);
      if (expectSb === 'off') log('real Supabase token refused (legacy verification is OFF)', r.s === 401 && r.b.error?.code === 'INVALID_TOKEN', `HTTP ${r.s}`);
      else log('real Supabase token still accepted (legacy verification is ON)', r.s === 200, `HTTP ${r.s}`);
    } else if (expectSb) console.log('SKIP  Supabase token check: pass --supabase-token-env <VAR> with a throwaway token to prove it.');
    r = await call('POST', '/auth/login', { email, password }); log('login', r.s === 200);
    if (r.s === 200) { r = await call('DELETE', '/me', { confirm: 'DELETE' }, r.b.data.accessToken); log('account deletion', r.s === 200); }
  } finally {
    if (uid) { // remove the scrubbed leftovers of THIS disposable account only, by its exact id
      try {
        require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
        const db = require('../src/config/database');
        const who = (await db.query('select current_database() d')).rows[0].d;
        if (who === 'nyaya_v3') { const d = await db.query('delete from public.user_profiles where user_id = $1', [uid]); log('disposable account fully removed', d.rowCount <= 1, `${d.rowCount} row`); }
        else console.log('SKIP  cleanup: not the approved database');
      } catch (e) { console.log(`NOTE  could not clean up the disposable account ${uid}: ${e.message}`); failed++; }
    }
    console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
    process.exit(failed ? 1 : 0);
  }
})();
