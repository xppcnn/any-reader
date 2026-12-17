#!/usr/bin/env node
/**
 * Copies pdf.js runtime assets (cmaps, standard fonts, wasm decoders, ICC profiles)
 * from node_modules into public/pdf so the viewer never depends on a CDN.
 */
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'node_modules', 'pdfjs-dist');
const target = join(root, 'public', 'pdf');

if (!existsSync(source)) {
  console.error('pdfjs-dist is not installed. Run `npm install` first.');
  process.exit(1);
}

mkdirSync(target, { recursive: true });
for (const name of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  const from = join(source, name);
  if (!existsSync(from)) continue;
  const to = join(target, name);
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true });
}
const license = join(source, 'LICENSE');
if (existsSync(license)) cpSync(license, join(target, 'LICENSE'));
console.log(`pdf.js assets copied to ${target}`);
