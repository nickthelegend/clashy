#!/usr/bin/env node
// Production dependency gate: fails on any high or critical npm advisory in <dir> that .github/audit-allowlist.json
// doesn't name for that dir, with a reason. An allowlisted advisory that has gone away is reported so the list
// shrinks. Advisories are matched by their GitHub advisory id (GHSA-…), not by package, so a new advisory in an
// allowlisted package still fails.
//
//   node scripts/audit-gate.mjs chain            (run from the repo root; CI runs it for chain, bot, server, landing)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = process.argv[2];
if (!dir) { console.error('usage: node scripts/audit-gate.mjs <dir>'); process.exit(2); }
const FAIL_ON = new Set(['high', 'critical']);

const allow = JSON.parse(readFileSync(join(root, '.github/audit-allowlist.json'), 'utf8'))[dir] ?? [];
for (const a of allow) {
  if (!/^GHSA-/.test(a.id ?? '') || !a.reason) throw new Error(`audit-allowlist.json: every ${dir} entry needs an id (GHSA-…) and a reason`);
}

let raw;
try {
  raw = execFileSync('npm', ['audit', '--omit=dev', '--json'], { cwd: join(root, dir), encoding: 'utf8', maxBuffer: 64 << 20 });
} catch (e) {
  raw = e.stdout; // npm audit exits 1 when it finds anything; the JSON is still on stdout
  if (!raw) throw e;
}
const report = JSON.parse(raw);
if (report.error) throw new Error(`npm audit failed in ${dir}: ${report.error.summary ?? JSON.stringify(report.error)}`);

/** Every advisory (not the packages that merely depend on one), once. */
const advisories = new Map();
for (const v of Object.values(report.vulnerabilities ?? {})) {
  for (const via of v.via) {
    if (typeof via !== 'object') continue;
    const id = via.url?.split('/').pop() ?? String(via.source);
    if (!advisories.has(id)) advisories.set(id, { id, name: via.name, range: via.range, severity: via.severity, title: via.title });
  }
}
const blocking = [...advisories.values()].filter((a) => FAIL_ON.has(a.severity));
const allowed = new Set(allow.map((a) => a.id));
const unlisted = blocking.filter((a) => !allowed.has(a.id));
const stale = allow.filter((a) => !blocking.some((b) => b.id === a.id));

const counts = report.metadata?.vulnerabilities ?? {};
console.log(`${dir}: ${counts.critical ?? 0} critical, ${counts.high ?? 0} high, ${counts.moderate ?? 0} moderate, ${counts.low ?? 0} low (packages)`);
for (const a of blocking) console.log(`  ${allowed.has(a.id) ? 'allowed ' : 'BLOCKING'} ${a.severity} ${a.id} ${a.name} ${a.range}: ${a.title}`);
for (const a of stale) console.log(`  stale allowlist entry ${a.id} (${a.package ?? '?'}): no longer reported, remove it`);
if (unlisted.length) {
  console.error(`\n${unlisted.length} high/critical advisory(ies) in ${dir} are not in .github/audit-allowlist.json: upgrade, or allowlist with a reason.`);
  process.exit(1);
}
console.log(`${dir}: no unlisted high or critical advisory`);
