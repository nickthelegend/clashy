#!/usr/bin/env node
// The numbers the docs quote, computed from the repo itself. Docs mark each one with a span:
//
//   <!-- n:rust-tests -->25<!-- /n -->
//
// and this script checks every span (default; CI fails on drift) or rewrites them (--write).
//
//   node scripts/doc-numbers.mjs           check README.md, TESTING.md, docs/*.md; exit 1 on any stale number
//   node scripts/doc-numbers.mjs --write   rewrite the spans in place
//   node scripts/doc-numbers.mjs --print   print the facts
//
// Test counts are counted test cases (test(...) / it(...) / #[test]) in the files CI runs, so they need no build and
// no network. `commits` is a floor ("N+ commits"): a doc passes while it says at most the real count, because the
// commit that updates the doc always adds one more.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const list = (dir, re) => readdirSync(join(root, dir)).filter((f) => re.test(f)).sort().map((f) => join(dir, f));
const count = (files, re) => files.reduce((n, f) => n + (read(f).match(re)?.length ?? 0), 0);
const lines = (p) => read(p).split('\n').length - (read(p).endsWith('\n') ? 1 : 0);
const fmt = (n) => n.toLocaleString('en-US');

const RUST_SRC = 'chain/programs/clashy/src';
const rustFiles = list(RUST_SRC, /\.rs$/);
const TEST_CASE = /^\s*(?:test|it)\(/gm;

/** The app's game catalog, loaded the way the app tests load it (Node's TypeScript stripping). */
async function catalog() {
  const { GAMES } = await import(pathToFileURL(join(root, 'app/src/games/catalog.ts')).href);
  return { games: GAMES.length, engines: new Set(GAMES.map((g) => g.engine)).size };
}

async function facts() {
  const { games, engines } = await catalog();
  const idl = JSON.parse(read('app/src/chain/idl.json'));
  return {
    // Anchor's declare_id! also generates one #[test] (test_id), which cargo counts
    'rust-tests': { value: count(rustFiles, /#\[test\]|\bdeclare_id!\(/g), from: `#[test] + declare_id! in ${RUST_SRC}/*.rs (cargo test -p clashy --lib)` },
    'server-tests': { value: count(list('server/test', /\.test\.ts$/), TEST_CASE), from: 'test cases in server/test/*.test.ts (npm test)' },
    'server-live-tests': {
      value: (read('server/test/nft.test.ts').match(/,\s*(?:live|\{\s*\.\.\.live)/g) ?? []).length,
      from: 'server tests that only run with CLASHY_LIVE_TESTS=1 (live.yml)',
    },
    'app-tests': { value: count(list('app/tests', /\.test\.ts$/), TEST_CASE), from: 'test cases in app/tests/*.test.ts' },
    'app-test-files': { value: list('app/tests', /\.test\.ts$/).length, from: 'files in app/tests/*.test.ts' },
    'lib-rs-lines': { value: lines(`${RUST_SRC}/lib.rs`), format: fmt, from: `${RUST_SRC}/lib.rs` },
    'program-lines': { value: rustFiles.reduce((n, f) => n + lines(f), 0), format: fmt, from: `${RUST_SRC}/*.rs` },
    'idl-instructions': { value: idl.instructions.length, from: 'app/src/chain/idl.json (the committed IDL)' },
    games: { value: games, from: 'app/src/games/catalog.ts' },
    engines: { value: engines, from: 'distinct engines in app/src/games/catalog.ts' },
    commits: {
      value: Number(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()),
      floor: true,
      from: 'git rev-list --count HEAD (a floor)',
    },
  };
}

const SPAN = /<!-- n:([a-z0-9-]+) -->([^<]*)<!-- \/n -->/g;
const docs = () => ['README.md', 'TESTING.md', ...list('docs', /\.md$/)].filter((p) => existsSync(join(root, p)));
const parse = (s) => Number(s.replace(/[,\s]/g, ''));

const mode = process.argv[2] ?? '--check';
const F = await facts();
if (mode === '--print') {
  for (const [k, f] of Object.entries(F)) console.log(`${k.padEnd(18)} ${String((f.format ?? String)(f.value)).padStart(7)}  ${f.from}`);
  process.exit(0);
}
if (mode !== '--check' && mode !== '--write') { console.error('usage: node scripts/doc-numbers.mjs [--check|--write|--print]'); process.exit(2); }

let spans = 0;
const problems = [];
for (const doc of docs()) {
  const text = read(doc);
  let changed = false;
  const out = text.replace(SPAN, (whole, key, shown, offset) => {
    spans++;
    const line = text.slice(0, offset).split('\n').length;
    const f = F[key];
    if (!f) { problems.push(`${doc}:${line} unknown number "${key}" (known: ${Object.keys(F).join(', ')})`); return whole; }
    const want = (f.format ?? String)(f.value);
    const ok = f.floor ? parse(shown) <= f.value : shown === want;
    if (ok) return whole;
    if (mode === '--write') { changed = true; return `<!-- n:${key} -->${want}<!-- /n -->`; }
    problems.push(`${doc}:${line} ${key} says ${shown}, the repo says ${want}${f.floor ? ' (or less)' : ''} (${f.from})`);
    return whole;
  });
  if (changed) { writeFileSync(join(root, doc), out); console.log(`updated ${relative(root, join(root, doc))}`); }
}
if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n${problems.length} stale number(s). Run: node scripts/doc-numbers.mjs --write`);
  process.exit(1);
}
console.log(`${spans} marked numbers in ${docs().length} docs match the repo`);
