#!/usr/bin/env node
/**
 * 通用 R2 目录上传脚本：把本地任意目录（或按 glob 筛选的部分文件）并发上传到 Cloudflare R2 桶，
 * 保持相对路径作为对象 Key；支持前缀、包含/排除 glob、隐藏文件开关、并发与重试、dry-run 与回读校验。
 *
 * 用法见 README「上传本地目录到 R2」一节，或运行 `node scripts/upload-to-r2.mjs --help`。
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const wranglerBin = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const DEFAULT_BUCKET = process.env.R2_BUCKET || 'any-reader-files';

function escapeRegexChar(ch) {
  return /[.+^${}()|[\]\\]/.test(ch) ? `\\${ch}` : ch;
}

/**
 * 把 glob 编译成正则：`*` 匹配单段内任意字符，`?` 匹配单段内一个字符，`**` 跨段匹配。
 * 其余字符（含 `[` `]` `(` `)` `+`）一律按字面量匹配；匹配对象是相对源目录的 POSIX 路径。
 */
export function globToRegExp(glob) {
  let out = '^';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          out += '(?:.*/)?';
          i += 2;
        } else {
          out += '.*';
          i += 1;
        }
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else {
      out += escapeRegexChar(ch);
    }
  }
  out += '$';
  return new RegExp(out);
}

function compileGlobs(patterns) {
  return patterns.map((p) => globToRegExp(p.replace(/\\/g, '/')));
}

/** 规范化桶内前缀：去掉首尾空白与斜杠、折叠重复斜杠；拒绝 `..`、反斜杠与控制字符。 */
export function normalizePrefix(raw) {
  if (typeof raw !== 'string') throw new Error('--prefix 必须是字符串');
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) throw new Error('--prefix 不能包含反斜杠或控制字符');
  const trimmed = raw.trim();
  const segments = trimmed.split('/').filter((s) => s.length > 0);
  for (const segment of segments) {
    if (segment === '.' || segment === '..') throw new Error('--prefix 不能包含 . 或 .. 路径段');
  }
  return segments.join('/');
}

/** 解析 CLI 参数；纯函数，方便测试。未知参数、缺值、非法数值会抛错。 */
export function parseUploadArgs(argv) {
  const opts = {
    sourceDir: null,
    prefix: '',
    bucket: DEFAULT_BUCKET,
    remote: true,
    include: ['**'],
    exclude: [],
    hidden: false,
    concurrency: 6,
    retries: 1,
    dryRun: false,
    verify: false,
    help: false,
  };

  const takeValue = (flag, index) => {
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`${flag} 需要一个参数值`);
    return value;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
      continue;
    }
    if (!arg.startsWith('-')) {
      if (opts.sourceDir !== null) throw new Error(`多余的位置参数：${arg}`);
      opts.sourceDir = arg;
      continue;
    }
    switch (arg) {
      case '--prefix':
        opts.prefix = normalizePrefix(takeValue(arg, i));
        i += 1;
        break;
      case '--bucket': {
        const value = takeValue(arg, i).trim();
        if (!value) throw new Error('--bucket 不能为空');
        opts.bucket = value;
        i += 1;
        break;
      }
      case '--include': {
        if (opts.include.length === 1 && opts.include[0] === '**') opts.include = [];
        const value = takeValue(arg, i).replace(/\\/g, '/');
        if (!value) throw new Error('--include 不能为空');
        opts.include.push(value);
        i += 1;
        break;
      }
      case '--exclude': {
        const value = takeValue(arg, i).replace(/\\/g, '/');
        if (!value) throw new Error('--exclude 不能为空');
        opts.exclude.push(value);
        i += 1;
        break;
      }
      case '--concurrency': {
        const value = Number(takeValue(arg, i));
        if (!Number.isInteger(value) || value < 1 || value > 64) throw new Error('--concurrency 需为 1–64 的整数');
        opts.concurrency = value;
        i += 1;
        break;
      }
      case '--retries': {
        const value = Number(takeValue(arg, i));
        if (!Number.isInteger(value) || value < 0 || value > 10) throw new Error('--retries 需为 0–10 的整数');
        opts.retries = value;
        i += 1;
        break;
      }
      case '--local':
        opts.remote = false;
        break;
      case '--hidden':
        opts.hidden = true;
        break;
      case '--dry-run':
        opts.dryRun = true;
        break;
      case '--verify':
        opts.verify = true;
        break;
      default:
        throw new Error(`未知参数：${arg}（用 --help 查看用法）`);
    }
  }

  if (opts.help) return opts;
  if (opts.sourceDir === null) throw new Error('缺少源目录参数：node scripts/upload-to-r2.mjs <目录> [选项]');
  if (opts.include.length === 0) opts.include = ['**'];
  return opts;
}

/** 递归收集源目录下的文件（相对 POSIX 路径、字典序），按 hidden/include/exclude 过滤。 */
export function collectFiles(sourceDir, { include = ['**'], exclude = [], hidden = false } = {}) {
  const includeRes = compileGlobs(include.length ? include : ['**']);
  const excludeRes = compileGlobs(exclude);
  const results = [];

  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (!hidden && name.startsWith('.')) continue;
      const full = join(dir, name);
      const stat = statSync(full);
      if (stat.isDirectory()) {
        walk(full);
        continue;
      }
      if (!stat.isFile()) continue;
      const rel = relative(sourceDir, full).split(sep).join('/');
      if (!includeRes.some((re) => re.test(rel))) continue;
      if (excludeRes.some((re) => re.test(rel))) continue;
      results.push(rel);
    }
  };

  walk(sourceDir);
  results.sort();
  return results;
}

/** 生成上传计划：把相对路径映射为桶内 key 与 `bucket/key` 对象路径。 */
export function planUpload({ sourceDir, files, prefix = '', bucket = DEFAULT_BUCKET }) {
  const normalized = normalizePrefix(prefix);
  return files.map((rel) => {
    const key = normalized ? `${normalized}/${rel}` : rel;
    return { rel, abs: join(sourceDir, rel), key, objectPath: `${bucket}/${key}` };
  });
}

function sha256File(path) {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash('sha256');
    createReadStream(path)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolvePromise(hash.digest('hex')));
  });
}

function runWrangler(args) {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [wranglerBin, ...args], {
      cwd: root,
      env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += String(chunk)));
    child.stderr.on('data', (chunk) => (stderr += String(chunk)));
    child.on('error', (error) => resolvePromise({ code: 1, stdout, stderr: `${stderr}${error.message}` }));
    child.on('close', (code) => resolvePromise({ code: code ?? 1, stdout, stderr }));
  });
}

async function uploadOne(item, opts, attempt = 0) {
  const modeFlag = opts.remote ? '--remote' : '--local';
  const result = await runWrangler(['r2', 'object', 'put', item.objectPath, '--file', item.abs, modeFlag, '--force']);
  if (result.code === 0) return { ok: true };
  if (attempt < opts.retries) {
    await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    return uploadOne(item, opts, attempt + 1);
  }
  return { ok: false, error: (result.stderr || result.stdout).trim().split('\n').slice(-3).join(' | ') };
}

async function verifyOne(item, opts) {
  const modeFlag = opts.remote ? '--remote' : '--local';
  const expected = await sha256File(item.abs);
  const actual = await new Promise((resolvePromise) => {
    const hash = createHash('sha256');
    const child = spawn(process.execPath, [wranglerBin, 'r2', 'object', 'get', item.objectPath, modeFlag, '--pipe'], {
      cwd: root,
      env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stdout.on('data', (chunk) => hash.update(chunk));
    child.stderr.on('data', (chunk) => (stderr += String(chunk)));
    child.on('error', () => resolvePromise({ ok: false, error: 'spawn failed' }));
    child.on('close', (code) => {
      if (code !== 0) resolvePromise({ ok: false, error: stderr.trim().split('\n').slice(-2).join(' | ') });
      else resolvePromise({ ok: true, digest: hash.digest('hex') });
    });
  });
  if (!actual.ok) return { ok: false, error: actual.error };
  if (actual.digest !== expected) return { ok: false, error: 'sha256 mismatch' };
  return { ok: true };
}

function printHelp() {
  console.log(`用法：node scripts/upload-to-r2.mjs <源目录> [选项]

把本地目录并发上传到 Cloudflare R2 桶，保持相对路径为对象 Key。

选项：
  --prefix <路径>        桶内前缀目录（默认空，直接放在桶根）
  --bucket <名称>        目标桶（默认 $R2_BUCKET 或 any-reader-files）
  --local                写入本地模拟 R2（默认上传到远程 R2）
  --include <glob>       只上传匹配的文件；可重复，默认 **（全部）
                         例：--include '*.md' --include 'images/**'
  --exclude <glob>       排除匹配的文件；可重复
  --hidden               包含点开头的隐藏文件/目录（默认跳过）
  --concurrency <n>      并发上传数（默认 6）
  --retries <n>          单文件失败重试次数（默认 1）
  --dry-run              只列出将要上传的对象，不实际上传
  --verify               上传后逐个从桶里回读并核对 sha256（较慢）
  -h, --help             显示本帮助`);
}

async function main() {
  let opts;
  try {
    opts = parseUploadArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`✘ ${error.message}`);
    process.exitCode = 2;
    return;
  }
  if (opts.help) {
    printHelp();
    return;
  }

  const sourceDir = resolve(process.cwd(), opts.sourceDir);
  if (!existsSync(sourceDir) || !statSync(sourceDir).isDirectory()) {
    console.error(`✘ 源目录不存在或不是目录：${sourceDir}`);
    process.exitCode = 2;
    return;
  }
  if (!existsSync(wranglerBin)) {
    console.error('✘ wrangler 未安装，请先运行 npm install');
    process.exitCode = 2;
    return;
  }

  const files = collectFiles(sourceDir, { include: opts.include, exclude: opts.exclude, hidden: opts.hidden });
  if (files.length === 0) {
    console.log('没有匹配的文件，退出。');
    return;
  }
  const plan = planUpload({ sourceDir, files, prefix: opts.prefix, bucket: opts.bucket });
  const modeLabel = opts.remote ? '远程 R2' : '本地模拟 R2';
  console.log(
    `准备上传 ${plan.length} 个对象 → ${modeLabel} 桶 "${opts.bucket}"${opts.prefix ? ` 前缀 "${opts.prefix}/"` : ''}`,
  );

  if (opts.dryRun) {
    for (const item of plan) console.log(`  ${item.objectPath}`);
    console.log(`dry-run：共 ${plan.length} 个对象，未上传。`);
    return;
  }

  const started = Date.now();
  const failures = [];
  let done = 0;
  let verified = 0;
  let next = 0;

  const worker = async () => {
    while (next < plan.length) {
      const item = plan[next++];
      const uploaded = await uploadOne(item, opts);
      if (!uploaded.ok) {
        failures.push(`${item.rel}: ${uploaded.error}`);
        console.error(`✘ 上传失败 ${item.objectPath}: ${uploaded.error}`);
      } else if (opts.verify) {
        const checked = await verifyOne(item, opts);
        if (!checked.ok) {
          failures.push(`${item.rel}: verify ${checked.error}`);
          console.error(`✘ 校验失败 ${item.objectPath}: ${checked.error}`);
        } else {
          verified += 1;
        }
      }
      done += 1;
      if (done % 25 === 0 || done === plan.length) {
        console.log(`进度 ${done}/${plan.length}（${((Date.now() - started) / 1000).toFixed(0)}s）`);
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(opts.concurrency, plan.length) }, worker));

  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (failures.length > 0) {
    console.error(`\n✘ 完成但有 ${failures.length} 个失败（${plan.length - failures.length}/${plan.length} 成功，${seconds}s）：`);
    for (const line of failures.slice(0, 20)) console.error(`  - ${line}`);
    process.exitCode = 1;
    return;
  }
  console.log(
    `✔ 全部上传成功：${plan.length} 个对象 → ${modeLabel} "${opts.bucket}"，耗时 ${seconds}s${opts.verify ? `，校验 ${verified} 个通过` : ''}`,
  );
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  await main();
}
