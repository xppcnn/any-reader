#!/usr/bin/env node
/**
 * Seeds the R2 bucket with the sample notebook in ./seed.
 *
 * Default: writes to the local Miniflare R2 persistence used by `vite dev`.
 * Pass --remote (or SEED_REMOTE=1) to upload to the real R2 bucket instead.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const seedDir = resolve(root, process.env.SEED_DIR || 'seed');
const bucket = process.env.R2_BUCKET || 'any-reader-files';
const remote = process.argv.includes('--remote') || process.env.SEED_REMOTE === '1';
const wranglerBin = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

if (!existsSync(wranglerBin)) {
  console.error('wrangler is not installed. Run `npm install` first.');
  process.exit(1);
}
if (!existsSync(seedDir)) {
  console.error(`seed directory not found: ${seedDir}`);
  process.exit(1);
}

function runWrangler(args) {
  return spawnSync(process.execPath, [wranglerBin, ...args], {
    cwd: root,
    encoding: 'utf8',
  });
}

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir).sort()) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

const targetFlag = remote ? '--remote' : '--local';

const files = walk(seedDir);
let uploaded = 0;
for (const file of files) {
  const key = relative(seedDir, file).split(/[\\/]/).join('/');
  const result = runWrangler([
    'r2',
    'object',
    'put',
    `${bucket}/${key}`,
    '--file',
    file,
    targetFlag,
    '--force',
  ]);
  if (result.status !== 0) {
    console.error(`Failed to upload ${key}:\n${result.stderr || result.stdout}`);
    process.exit(1);
  }
  uploaded += 1;
}

console.log(
  `Seeded ${uploaded} objects into ${remote ? 'remote' : 'local'} R2 bucket "${bucket}" from ${relative(root, seedDir)}/`,
);
