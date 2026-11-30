// Checks every internal link in the built site (dist/) points at a page or file that exists. Run after astro build.
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const files = [];
const walk = (d) => readdirSync(d).forEach((f) => { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : p.endsWith('.html') && files.push(p); });
walk(dist);
const bad = new Map();
for (const f of files) {
  const html = readFileSync(f, 'utf8');
  for (const [, href] of html.matchAll(/href="(\/[^"#?]*)(?:[#?][^"]*)?"/g)) {
    if (href.startsWith('//') || href.startsWith('/_astro/') || href.startsWith('/pagefind/')) continue;
    const p = join(dist, decodeURIComponent(href));
    const ok = existsSync(p) && (statSync(p).isFile() || existsSync(join(p, 'index.html')));
    if (!ok) bad.set(href, [...(bad.get(href) ?? []), f.replace(dist, '')]);
  }
}
for (const [href, from] of bad) console.log(`BROKEN ${href}  ← ${[...new Set(from)].slice(0, 3).join(', ')}`);
console.log(`${files.length} pages checked, ${bad.size} broken targets`);
process.exit(bad.size ? 1 : 0);
