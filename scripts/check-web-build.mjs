// Refuses a web export the host would serve broken: every /assets/… file the bundles and index.html name must exist in
// the folder, and nothing may sit under a node_modules folder (Vercel drops those from uploads).
//   node scripts/check-web-build.mjs <export dir> [--fix]     --fix first renames every node_modules folder to nm
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, fix] = process.argv.slice(2);
if (!dir || !existsSync(join(dir, 'index.html'))) { console.error('usage: check-web-build.mjs <export dir with index.html> [--fix]'); process.exit(2); }
const list = (folders) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => (folders ? e.isDirectory() : e.isFile()))
  .map((e) => join(e.parentPath, e.name).slice(dir.replace(/\/+$/, '').length + 1));
const texts = () => list(false).filter((f) => /\.(js|html|css)$/.test(f));
if (fix) {
  // deepest first, so a parent's path is still right when its turn comes
  for (const d of list(true).filter((x) => x.startsWith('assets/') && x.endsWith('/node_modules')).sort((a, b) => b.length - a.length)) renameSync(join(dir, d), join(dir, d.replace(/node_modules$/, 'nm')));
  for (const f of texts()) {
    const was = readFileSync(join(dir, f), 'utf8');
    const now = was.replace(/assets\/[^"'`\s?#]*/g, (p) => p.replaceAll('/node_modules/', '/nm/').replace(/\/node_modules$/, '/nm'));
    if (now !== was) writeFileSync(join(dir, f), now);
  }
}
const files = list(false);
const have = new Set(files);
const bad = files.filter((f) => /(^|\/)node_modules\//.test(f)).map((f) => `the host drops ${f}`);
let named = 0;
for (const f of texts())
  for (const [, a] of readFileSync(join(dir, f), 'utf8').matchAll(/["'`]\/?(assets\/[^"'`\s?#]+\.[0-9a-f]{32}\.[a-z0-9]+)["'`?#]/g)) { named++; if (!have.has(a)) bad.push(`${f} names ${a}, which isn't in the build`); }
if (!named) bad.push("no bundle names an asset: the export format changed, so this check needs a look");
if (bad.length) { console.error(`web build refused:\n${[...new Set(bad)].slice(0, 20).join('\n')}`); process.exit(1); }
console.log(`web build ok: ${files.length} files, ${named} asset references all present`);
