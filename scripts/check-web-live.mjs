// Is the deployed web app alive? Opens it in Chrome with an empty profile and passes only when the first screen's text
// is on the page, the boot mark is gone, and none of the app's own files failed to load.
//   node scripts/check-web-live.mjs <url> [commit]
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const [url, commit] = process.argv.slice(2);
if (!url) { console.error('usage: check-web-live.mjs <url> [commit]'); process.exit(2); }
const { chromium } = createRequire(fileURLToPath(new URL('../chain/package.json', import.meta.url)))('playwright-core');
if (commit) {
  let live = '';
  for (let i = 0; i < 10 && live !== commit; i++) { if (i) await new Promise((r) => setTimeout(r, 3000)); live = (await (await fetch(`${url}/version.json`, { cache: 'no-store' })).json()).commit; }
  if (live !== commit) { console.error(`${url} still serves ${live}, not ${commit}`); process.exit(1); }
}
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const broken = [];
page.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith(url) && !r.url().includes('/x/') && !r.url().includes('/api/')) broken.push(`${r.status()} ${r.url()}`); });
page.on('pageerror', (e) => broken.push(`script error: ${e.message}`));
await page.goto(url, { waitUntil: 'domcontentloaded' });
const drew = await page.waitForFunction(() => (document.getElementById('clashy-stack')?.innerText.trim().length ?? 0) > 10, null, { timeout: 20_000 }).then(() => true, () => false);
await page.waitForTimeout(1500);
const text = await page.evaluate(() => document.body.innerText.trim().replace(/\s+/g, ' ').slice(0, 80));
await browser.close();
if (!drew || broken.length) { console.error(`${url} is broken: ${drew ? 'it draws, but' : 'nothing drew in 20 s;'}\n${broken.slice(0, 12).join('\n') || '(no failed file)'}`); process.exit(1); }
console.log(`${url} draws: "${text}"`);
