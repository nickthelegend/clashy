// Writes static /terms, /privacy and /responsible pages into landing/public from the app's own legal text
// (app/src/data/legal.ts), so the store listing and wallets can link to plain pages that need no JavaScript.
// Runs before every landing build (see package.json "prebuild").
import { existsSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
// Vercel builds landing/ alone, without app/: the committed pages in public/ are then served as they are.
if (!existsSync(join(root, 'app', 'src', 'data', 'legal.ts'))) {
  console.log('legal pages: app/ not present, keeping the committed pages in public/');
  process.exit(0);
}
const count = Number(/GAME_COUNT = (\d+)/.exec(readFileSync(join(here, '..', 'src', 'facts.ts'), 'utf8'))[1]);
// legal.ts imports the whole game catalog only for its length; swap that import for the landing's checked count
const src = readFileSync(join(root, 'app', 'src', 'data', 'legal.ts'), 'utf8')
  .replace(/^import \{ GAMES \} from '@\/games\/catalog';$/m, `const GAMES = { length: ${count} };`);
if (src.includes("'@/")) throw new Error('legal.ts gained an app import; teach legal-pages.mjs about it');
const tmp = mkdtempSync(join(tmpdir(), 'clashy-legal-'));
writeFileSync(join(tmp, 'legal.ts'), src);
const { LEGAL, LEGAL_ORDER, CONTACT, DRAFT_NOTICE, UPDATED } = await import(pathToFileURL(join(tmp, 'legal.ts')).href);
rmSync(tmp, { recursive: true });

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const block = (b) => Array.isArray(b) ? `<ul>${b.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : `<p>${esc(b)}</p>`;
for (const key of LEGAL_ORDER) {
  const d = LEGAL[key];
  const nav = LEGAL_ORDER.map((k) => k === key ? `<b>${LEGAL[k].title}</b>` : `<a href="/${k}">${LEGAL[k].title}</a>`).join(' · ');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(d.title)} · Clashy</title><meta name="description" content="${esc(d.lead)}"><meta name="theme-color" content="#000000">
<link rel="icon" type="image/png" href="/art/icon-64.png">
<style>
:root{color-scheme:dark}body{margin:0;background:#000;color:#e8e6f0;font:16px/1.6 Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:720px;margin:0 auto;padding:48px 20px 80px}a{color:#b9a7ff}h1{font:700 40px/1.1 "Readex Pro",Inter,system-ui,sans-serif;margin:16px 0 8px;color:#fff}
h2{font:600 20px/1.3 "Readex Pro",Inter,system-ui,sans-serif;margin:32px 0 8px;color:#fff}.lead{font-size:18px;color:#c9c4dc}
.note{border:1px solid #3a3450;border-radius:12px;padding:12px 14px;color:#c9c4dc;font-size:14px}nav{font-size:14px;color:#9b95b0}
ul{padding-left:20px}li{margin:4px 0}footer{margin-top:48px;font-size:14px;color:#9b95b0}
</style></head><body><main>
<nav><a href="/">clashy.fun</a> · ${nav}</nav>
<h1>${esc(d.title)}</h1><p class="lead">${esc(d.lead)}</p>
<p class="note">${esc(DRAFT_NOTICE)} Last updated ${esc(UPDATED)}.</p>
${d.sections.map((s) => `<h2>${esc(s.h)}</h2>${s.body.map(block).join('')}`).join('\n')}
<footer>Questions: <a href="mailto:${CONTACT}">${CONTACT}</a></footer>
</main></body></html>
`;
  mkdirSync(join(here, '..', 'public', key), { recursive: true });
  writeFileSync(join(here, '..', 'public', key, 'index.html'), html);
}
console.log(`legal pages: ${LEGAL_ORDER.join(', ')} (${count} games)`);
