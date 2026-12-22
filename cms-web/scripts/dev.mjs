// `npm run dev`: starts the CMS and, if nothing is answering on port 5000 yet, a throw-away local backend with sample data
// (backend/scripts/isolated-dev-server.js: in-memory PostgreSQL, nothing is saved, never touches a real or production database).
// If a backend is already running on port 5000 it is used as it is and nothing extra is started.
//   npm run dev:cms     starts only the CMS (original behaviour)
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(here, '../../backend');
const children = [];
const stopAll = () => { for (const c of children) { try { c.kill(); } catch { /* already gone */ } } };
process.on('exit', stopAll);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stopAll(); process.exit(0); });

const inUse = (port) => new Promise((resolve) => {
  const s = net.connect({ port, host: '127.0.0.1' });
  s.once('connect', () => { s.destroy(); resolve(true); });
  s.once('error', () => resolve(false));
});

if (await inUse(5000)) {
  console.log('[dev] A backend is already answering on http://localhost:5000, using it. No test backend started.');
} else {
  console.log('[dev] Starting a throw-away test backend on http://localhost:5000 (in-memory data, lost when you stop) ...');
  const be = spawn(process.execPath, ['scripts/isolated-dev-server.js', '5000'], { cwd: backendDir, stdio: ['ignore', 'inherit', 'inherit'] });
  children.push(be);
  be.on('exit', (code) => { if (code) console.error(`[dev] The test backend stopped (exit ${code}).`); });
  for (let i = 0; i < 120 && !(await inUse(5000)); i++) await new Promise((r) => setTimeout(r, 500));
  if (!(await inUse(5000))) { console.error('[dev] The test backend did not start in 60 seconds. Is port 5000 blocked?'); stopAll(); process.exit(1); }
}

const vite = spawn(process.execPath, [path.resolve(here, '../node_modules/vite/bin/vite.js'), '--port', '8100', '--host', 'localhost'], { cwd: path.resolve(here, '..'), stdio: 'inherit' });
children.push(vite);
vite.on('exit', (code) => { stopAll(); process.exit(code ?? 0); });
