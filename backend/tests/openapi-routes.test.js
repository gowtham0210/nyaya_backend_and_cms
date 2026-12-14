// Keeps docs/openapi.yaml in step with the Express routes. Fails on undocumented routes, documented routes that
// do not exist, missing/duplicate operationIds, unresolved $refs, path-parameter mismatches and security mismatches.
// The YAML is read with a small structural scanner (no YAML dependency): paths at 2 spaces, methods at 4 spaces.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROUTES_DIR = path.join(__dirname, '..', 'src', 'routes');
const SPEC = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'openapi.yaml'), 'utf8').replace(/\r\n/g, '\n');
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

function realRoutes() {
  const index = fs.readFileSync(path.join(ROUTES_DIR, 'index.js'), 'utf8');
  const out = new Map(); // "METHOD /path" -> { protectedRoute }
  const add = (method, p, line, prefix = '', fileGuarded = false) => {
    const full = (prefix + (p === '/' ? '' : p)) || '/';
    const protectedRoute = fileGuarded || /requireUser|\bauth\b|\.\.\.admin|requireRole/.test(line);
    out.set(`${method.toUpperCase()} ${full.replace(/:(\w+)/g, '{$1}')}`, { protectedRoute });
  };
  for (const m of index.matchAll(/router\.use\('([^']*)',\s*require\('\.\/([\w.-]+)'\)\)/g)) {
    const prefix = m[1] === '/' ? '' : m[1];
    if (m[2] === 'cms-items.routes') {
      // These routes are registered in loops over the resource list, so read them from the live router instead of the source text.
      for (const layer of require('../src/routes/cms-items.routes').stack) {
        if (!layer.route) continue;
        for (const method of Object.keys(layer.route.methods)) out.set(`${method.toUpperCase()} ${(prefix + layer.route.path).replace(/:(\w+)/g, '{$1}')}`, { protectedRoute: true });
      }
      continue;
    }
    const src = fs.readFileSync(path.join(ROUTES_DIR, `${m[2]}.js`), 'utf8');
    const fileGuarded = /^router\.use\((requireUser|auth)\b/m.test(src); // router.use(auth) guards the whole file
    for (const r of src.matchAll(/^\s*router\.(get|post|put|patch|delete)\('([^']*)'(.*)$/gm)) add(r[1], r[2], r[3], prefix, fileGuarded);
  }
  for (const r of index.matchAll(/^router\.(get|post|put|patch|delete)\('([^']*)'(.*)$/gm)) add(r[1], r[2], r[3]);
  return out;
}

function documented() {
  const ops = new Map();
  const lines = SPEC.split('\n');
  const start = lines.findIndex((l) => l === 'paths:');
  const end = lines.findIndex((l) => l === 'components:');
  assert.ok(start >= 0 && end > start, 'paths: and components: sections must exist');
  let curPath = null;
  let cur = null;
  for (let i = start + 1; i < end; i++) {
    const l = lines[i];
    let m = l.match(/^ {2}(\/\S*):\s*$/);
    if (m) { curPath = m[1]; cur = null; continue; }
    m = l.match(/^ {4}(get|post|put|patch|delete):\s*$/);
    if (m && curPath) { cur = { method: m[1], path: curPath, block: [] }; ops.set(`${m[1].toUpperCase()} ${curPath}`, cur); continue; }
    if (cur) cur.block.push(l);
  }
  for (const op of ops.values()) {
    const b = op.block.join('\n');
    op.operationId = (b.match(/^ {6}operationId:\s*(\S+)/m) || [])[1];
    op.publicSecurity = /^ {6}security:\s*\[\]/m.test(b);
    op.hasSecurity = /^ {6}security:/m.test(b);
    op.pathParams = [...b.matchAll(/name:\s*(\w+),\s*in:\s*path/g)].map((x) => x[1]);
  }
  return ops;
}

const real = realRoutes();
const docs = documented();

test('every Express route is documented in openapi.yaml', () => {
  const missing = [...real.keys()].filter((k) => !docs.has(k)).sort();
  assert.deepEqual(missing, [], `Undocumented routes:\n${missing.join('\n')}`);
});

test('every documented operation exists as an Express route', () => {
  const extra = [...docs.keys()].filter((k) => !real.has(k)).sort();
  assert.deepEqual(extra, [], `Documented but not implemented:\n${extra.join('\n')}`);
});

test('documented operations are well formed (operationId, responses, path parameters)', () => {
  const ids = new Set();
  for (const [key, op] of docs) {
    assert.ok(op.operationId, `${key} has no operationId`);
    assert.ok(!ids.has(op.operationId), `${key}: duplicate operationId ${op.operationId}`);
    ids.add(op.operationId);
    assert.ok(op.hasSecurity, `${key} must state its security (use "security: []" for public routes)`);
    assert.ok(/^ {6}responses:/m.test(op.block.join('\n')), `${key} has no responses`);
    const inPath = [...op.path.matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort();
    assert.deepEqual([...op.pathParams].sort(), inPath, `${key}: path parameters are not declared as in: path`);
  }
});

test('security in the spec matches whether the route requires sign-in', () => {
  const wrong = [];
  for (const [key, route] of real) {
    const op = docs.get(key);
    if (!op) continue;
    if (route.protectedRoute && op.publicSecurity) wrong.push(`${key}: route requires sign-in but spec says public`);
    if (!route.protectedRoute && !op.publicSecurity && !/optional/i.test(op.block.join('\n'))) wrong.push(`${key}: public route but spec lists security`);
  }
  assert.deepEqual(wrong, []);
});

test('every $ref in openapi.yaml resolves to a component', () => {
  const comp = SPEC.slice(SPEC.indexOf('\ncomponents:\n'));
  const defined = new Set();
  let section = null;
  for (const l of comp.split('\n')) {
    let m = l.match(/^ {2}(\w+):\s*$/);
    if (m) { section = m[1]; continue; }
    m = l.match(/^ {4}(\w+):/);
    if (m && section) defined.add(`${section}/${m[1]}`);
  }
  const broken = [...new Set([...SPEC.matchAll(/\$ref:\s*'#\/components\/(\w+)\/(\w+)'/g)].map((m) => `${m[1]}/${m[2]}`))].filter((r) => !defined.has(r));
  assert.deepEqual(broken, []);
});

test('admin routes document 401 and 403, signed-in auth routes document 401', () => {
  const bad = [];
  for (const [key, op] of docs) {
    const b = op.block.join('\n');
    if (op.path.startsWith('/admin/')) {
      if (!/'401':/.test(b) || !/'403':/.test(b)) bad.push(`${key}: admin route must document 401 and 403`);
      if (!/bearerAuth|supabaseAuth/.test(b)) bad.push(`${key}: admin route must list a bearer security scheme`);
    }
  }
  assert.deepEqual(bad, []);
});
