#!/usr/bin/env node
// MIT · Copyright (c) 2026 Nivesh Gajengi
// No new large binaries in the tree (judge 3 round 6, N6-L6). Films, decks and PDFs belong in GitHub Releases (or the
// landing's public/ when the site serves them). The files already committed stay (removing them from history would
// need a force-push, which this repo never does); .github/large-files.json lists them with their size cap, and any
// other tracked file over LIMIT fails CI. To ship a new large asset: attach it to a release and link it.
//   node scripts/large-files.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const LIMIT = 1_500_000;
const allow = JSON.parse(readFileSync(join(root, '.github/large-files.json'), 'utf8')).files;
const tree = execFileSync('git', ['ls-tree', '-r', '-l', 'HEAD'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
const bad = [];
let big = 0;
for (const line of tree.split('\n')) {
  const m = /^\d+ blob [0-9a-f]+\s+(\d+)\t(.+)$/.exec(line);
  if (!m) continue;
  const [size, path] = [Number(m[1]), m[2]];
  if (size <= LIMIT) continue;
  big++;
  const cap = allow[path];
  if (cap === undefined) bad.push(`${path}: ${(size / 1e6).toFixed(1)} MB, not in .github/large-files.json (put it in a GitHub release instead)`);
  else if (size > cap) bad.push(`${path}: ${(size / 1e6).toFixed(1)} MB, over its ${(cap / 1e6).toFixed(1)} MB cap`);
}
if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
console.log(`${big} tracked files over ${LIMIT / 1e6} MB, all grandfathered in .github/large-files.json; no new ones`);
