// Plays one round of each of the six Long Tail edition games the way a newcomer would: a phone-width browser, no wallet, a tap on a
// coin or pool, then the minute on live CoinGecko data until the result card. It fails if a round doesn't settle or the
// page throws. Nothing is mocked: the rounds settle on the proxy's real quotes and candles.
//
//   npm i --no-save playwright@1.63.0 && npx playwright install chromium
//   node scripts/longtail-play.mjs http://127.0.0.1:8083        # a running web build (expo start --web, or an export)
//
// Keyless CoinGecko limits are shared per IP: if a game shows "rate limit", wait a minute and rerun, or use a Demo key.
import { chromium } from 'playwright';

const base = (process.argv[2] ?? 'http://127.0.0.1:8081').replace(/\/$/, '');
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// PW_CHANNEL=chrome uses an installed Chrome instead of Playwright's Chromium
const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
// skip the first-run tours, so the taps land on the game and not on a spotlight card
await context.addInitScript(() => {
  localStorage.setItem('clashy:onboarded', '1');
  const get = Storage.prototype.getItem;
  Storage.prototype.getItem = function (k) { return typeof k === 'string' && k.includes('tour') ? '1' : get.call(this, k); };
});

async function tap(page, re) {
  const el = page.getByText(re).first();
  await el.waitFor({ timeout: 60_000 });
  await el.scrollIntoViewIfNeeded();
  await el.click();
}

async function play(path, steps, timeout = 240_000) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(base + path, { waitUntil: 'domcontentloaded' });
  await steps(page);
  // one minute of play plus the wait for that minute's candle to close upstream
  await page.getByText(/^(YOU WON|YOU LOST|TIE|STAKE BACK)$|Your stake is back/i).first().waitFor({ timeout });
  const verdict = (await page.evaluate(() => document.body.innerText)).match(/YOU WON|YOU LOST|TIE|STAKE BACK|Your stake is back/i)?.[0];
  await page.close();
  if (errors.length) throw new Error(`${path}: ${errors.join(' | ')}`);
  console.log(`${path}: ${verdict}`);
}

// one game at a time: keyless CoinGecko limits are per IP, and three games at once triple the reads
const games = [
  // Trending War: back one of the two trending coins
  () => play('/games/trending-war', async (page) => {
    const coin = page.getByText(/^[A-Z0-9]{2,10}$/).first();
    await coin.waitFor({ timeout: 60_000 });
    const sym = (await coin.textContent()).trim();
    await coin.click();
    await tap(page, new RegExp(`^Back ${escape(sym)}$`));
  }),
  // Fresh Pool: call the next candle up
  () => play('/games/fresh-pool', async (page) => { await tap(page, /^Up$/); }),
  // Pick the Pump: take the first of the three pools
  () => play('/games/pick-the-pump', async (page) => {
    const pool = page.getByText(/ \/ SOL$/).first();
    await pool.waitFor({ timeout: 60_000 });
    const name = (await pool.textContent()).trim();
    await pool.click();
    await tap(page, new RegExp(`^Pick ${escape(name.split(' / ')[0])}$`));
  }),
  // Category War (Dec 12): back the first narrative; five minutes plus CoinGecko's first quotes after the bell
  () => play('/games/category-war', async (page) => {
    const card = page.getByRole('button', { name: /^Back / }).first();
    await card.waitFor({ timeout: 60_000 });
    await card.click();
    // the start button is the last "Back …" on the screen; the cards above it carry the same words
    const start = page.getByText(/^Back .+/).last();
    await start.waitFor({ timeout: 60_000 });
    await start.click();
  }, 9 * 60_000),
  // Whale Call (Dec 12): follow the latest whale over the next minute
  () => play('/games/whale-call', async (page) => { await tap(page, /^Follow$/); }),
  // Survive Ten (Dec 12): call HOLDS at the default floor; ten minutes plus the last candle
  () => play('/games/survive-ten', async (page) => { await tap(page, /^Holds$/); }, 14 * 60_000),
];
// ONLY=whale-call,survive-ten plays just those
const only = process.env.ONLY?.split(',');
const picked = only ? games.filter((_, i) => only.includes(['trending-war', 'fresh-pool', 'pick-the-pump', 'category-war', 'whale-call', 'survive-ten'][i])) : games;
try {
  for (const game of picked) await game();
} finally {
  await browser.close();
}
