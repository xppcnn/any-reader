#!/usr/bin/env node
/**
 * End-to-end verification against the real local Workers runtime (workerd +
 * @cloudflare/vite-plugin) and the local R2 persistence seeded by
 * `npm run seed:local`.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const viteBin = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const port = Number(process.env.VERIFY_PORT || 5199);
const base = `http://localhost:${port}`;

function fail(message) {
  console.error(`✘ ${message}`);
  process.exitCode = 1;
  throw new Error(message);
}

function assert(condition, message) {
  if (!condition) fail(message);
  console.log(`✔ ${message}`);
}

function readDevVars() {
  const file = join(root, '.dev.vars');
  if (!existsSync(file)) {
    fail('.dev.vars not found: copy .dev.vars.example to .dev.vars and set AUTH_USERNAME / AUTH_PASSWORD');
  }
  const values = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const index = trimmed.indexOf('=');
    if (index < 0) continue;
    values[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim();
  }
  return values;
}

const vars = readDevVars();
const username = process.env.VERIFY_USERNAME || vars.AUTH_USERNAME;
const password = process.env.VERIFY_PASSWORD || vars.AUTH_PASSWORD;
if (!username || !password) fail('.dev.vars must define AUTH_USERNAME and AUTH_PASSWORD');
if (!existsSync(viteBin)) fail('vite is not installed. Run `npm install` first.');

const server = spawn(process.execPath, [viteBin, '--port', String(port), '--strictPort'], {
  cwd: root,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (chunk) => {
  serverLog += String(chunk);
});
server.stderr.on('data', (chunk) => {
  serverLog += String(chunk);
});

async function waitForServer() {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) fail(`vite exited early:\n${serverLog.slice(-2000)}`);
    try {
      const res = await fetch(`${base}/api/auth/me`);
      if (res.ok) return;
    } catch {
      // not ready yet
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 400));
  }
  fail(`timed out waiting for local server on ${base}\n${serverLog.slice(-2000)}`);
}

let cookie = '';

async function api(path, init = {}) {
  const headers = new Headers(init.headers);
  if (cookie) headers.set('Cookie', cookie);
  return fetch(`${base}${path}`, { ...init, headers });
}

function extractSessionCookie(res) {
  const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie') ?? ''];
  const full = cookies.find((value) => value.startsWith('any_reader_session=')) ?? '';
  return { full, pair: full.split(';')[0] ?? '' };
}

async function run() {
  await waitForServer();
  console.log(`Server ready at ${base}`);

  // 1. Unauthenticated state
  const me0 = await api('/api/auth/me');
  assert(me0.status === 200 && (await me0.json()).authenticated === false, 'GET /api/auth/me → 200 authenticated:false before login');
  const tree0 = await api('/api/tree');
  assert(tree0.status === 401, 'GET /api/tree → 401 without session');

  // 2. Login validation and cookie flags
  const bad = await api('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'definitely-wrong' }),
  });
  assert(bad.status === 401 && (await bad.json()).error === '用户名或密码错误', 'POST /api/auth/login rejects wrong password with unified 401');

  const good = await api('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  assert(good.status === 200 && (await good.json()).ok === true, 'POST /api/auth/login → 200 ok');
  const { full, pair } = extractSessionCookie(good);
  assert(
    /^any_reader_session=v1\.\d+\.[A-Za-z0-9_-]+;/.test(full) &&
      full.includes('HttpOnly') &&
      full.includes('SameSite=Strict') &&
      full.includes('Max-Age=604800') &&
      !full.includes('Secure'),
    'session cookie has HttpOnly/SameSite=Strict/Max-Age=604800 and omits Secure on localhost http',
  );
  cookie = pair;

  const me1 = await api('/api/auth/me');
  const me1Body = await me1.json();
  assert(
    me1.status === 200 && me1Body.authenticated === true && me1Body.username === username && me1Body.role === 'owner',
    'GET /api/auth/me → authenticated owner with session cookie',
  );

  // 3. Tree
  const tree = await api('/api/tree');
  const treeBody = await tree.json();
  const rootNames = [...treeBody.folders.map((f) => f.name), ...treeBody.files.map((f) => f.name)];
  assert(
    tree.status === 200 &&
      rootNames.includes('分布式系统') &&
      rootNames.includes('rust') &&
      rootNames.includes('读书笔记') &&
      rootNames.includes('README.md'),
    'GET /api/tree lists seeded root folders and README.md',
  );
  assert(
    !rootNames.includes('.hidden') && !rootNames.includes('.DS_Store') && !rootNames.some((n) => n.startsWith('.')),
    'tree hides dot folders and .DS_Store entries',
  );
  if (!rootNames.includes('分布式系统')) fail('seed data missing: run `npm run seed:local` first');

  const rust = await (await api(`/api/tree?prefix=${encodeURIComponent('rust/')}`)).json();
  assert(
    JSON.stringify(rust.files.map((f) => f.name)) ===
      JSON.stringify(['ch1-所有权与借用.md', 'ch2-生命周期.md', 'ch10-并发安全.md', 'ownership.svg']),
    'rust/ files are listed in natural order (ch1, ch2, ch10)',
  );

  const ds = await (await api(`/api/tree?prefix=${encodeURIComponent('分布式系统/')}`)).json();
  assert(
    JSON.stringify(ds.files.map((f) => f.name)) ===
      JSON.stringify(['01-两阶段提交与三阶段提交.md', '02-raft-共识笔记.md', '03-日志压缩.md']),
    '分布式系统/ lists three docs in natural order',
  );

  const badPrefix = await api(`/api/tree?prefix=${encodeURIComponent('rust')}`);
  assert(badPrefix.status === 400, 'GET /api/tree rejects a prefix without trailing slash (400)');

  // 4. File proxy and headers
  const mdPath = '分布式系统/02-raft-共识笔记.md';
  const mdRes = await api(`/api/file?path=${encodeURIComponent(mdPath)}`);
  const mdText = await mdRes.text();
  assert(
    mdRes.status === 200 &&
      mdRes.headers.get('content-type') === 'text/markdown; charset=utf-8' &&
      mdRes.headers.get('accept-ranges') === 'bytes' &&
      mdRes.headers.get('cache-control') === 'private, max-age=60' &&
      mdRes.headers.get('x-content-type-options') === 'nosniff' &&
      Boolean(mdRes.headers.get('etag')),
    'GET /api/file serves markdown with content-type, ETag, cache-control and nosniff',
  );
  assert(
    mdText.includes('# Raft 共识算法') && mdText.includes('```mermaid') && mdText.includes('$$'),
    'markdown sample contains headings, mermaid fence and block math',
  );

  const svgName = 'assets/图 1 (100%).svg';
  const svgRes = await api(`/api/file?path=${encodeURIComponent(svgName)}`);
  assert(
    svgRes.status === 200 &&
      svgRes.headers.get('content-type') === 'image/svg+xml' &&
      svgRes.headers.get('content-security-policy') === 'sandbox',
    'GET /api/file serves SVG with Content-Security-Policy: sandbox',
  );

  const plainPath = 'notes/plain.txt';
  const fullPlain = await api(`/api/file?path=${encodeURIComponent(plainPath)}`);
  const plainBytes = new Uint8Array(await fullPlain.arrayBuffer());
  const fullSize = plainBytes.length;
  const rangeRes = await api(`/api/file?path=${encodeURIComponent(plainPath)}`, { headers: { Range: 'bytes=0-9' } });
  const rangeBytes = new Uint8Array(await rangeRes.arrayBuffer());
  assert(
    rangeRes.status === 206 &&
      rangeRes.headers.get('content-range') === `bytes 0-9/${fullSize}` &&
      rangeRes.headers.get('content-length') === '10' &&
      rangeBytes.length === 10 &&
      rangeRes.headers.get('accept-ranges') === 'bytes',
    'GET /api/file honors Range bytes=0-9 with 206 + Content-Range',
  );
  const badRange = await api(`/api/file?path=${encodeURIComponent(plainPath)}`, { headers: { Range: 'bytes=999999-' } });
  assert(
    badRange.status === 416 && badRange.headers.get('content-range') === `bytes */${fullSize}`,
    'GET /api/file returns 416 with Content-Range: bytes */size for unsatisfiable ranges',
  );

  const badPath = await api(`/api/file?path=${encodeURIComponent('../secret')}`);
  assert(badPath.status === 400, 'GET /api/file rejects traversal paths (400)');
  const missing = await api('/api/file?path=missing.md');
  assert(missing.status === 404, 'GET /api/file returns 404 for missing objects');

  // 5. SPA shell + no leaked credential
  const indexRes = await fetch(`${base}/`, { headers: { Accept: 'text/html' } });
  const indexHtml = await indexRes.text();
  assert(
    indexRes.status === 200 &&
      indexHtml.includes('name="robots" content="noindex, nofollow"') &&
      !indexHtml.includes(password),
    'SPA shell serves noindex meta and never embeds the password',
  );

  // 6. Logout clears cookie and subsequent API calls are unauthorized
  const logoutRes = await api('/api/auth/logout', { method: 'POST' });
  const logoutCookie = extractSessionCookie(logoutRes);
  assert(
    logoutRes.status === 200 && logoutCookie.full.includes('Max-Age=0') && logoutCookie.full.includes('HttpOnly'),
    'POST /api/auth/logout clears the session cookie (Max-Age=0)',
  );
  cookie = '';
  const treeAfter = await api('/api/tree');
  assert(treeAfter.status === 401, 'GET /api/tree → 401 after logout');
}

let exitCode = 0;
try {
  await run();
  console.log('\nverify-local: all checks passed');
} catch (error) {
  exitCode = 1;
  if (error instanceof Error && !error.message.startsWith('✘')) {
    console.error(error);
  } else if (!(error instanceof Error)) {
    console.error(error);
  }
} finally {
  server.kill('SIGTERM');
  await new Promise((resolvePromise) => {
    const timer = setTimeout(() => {
      server.kill('SIGKILL');
      resolvePromise();
    }, 3000);
    server.once('exit', () => {
      clearTimeout(timer);
      resolvePromise();
    });
  });
}
process.exit(exitCode);
