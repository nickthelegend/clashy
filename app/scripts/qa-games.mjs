// Plays the practice games in real Chrome at phone size, the way a person taps: picks, starts, plays, reads the result.
//   node scripts/qa-games.mjs <base url> <out dir> [engines | all | id,id…]     PW=<path to playwright-core's index.mjs>  TABS=8
//   SIZE=1440x900 plays with a mouse at that size instead of a phone's fingers.
// One game per engine by default. Fails on a console error, a round that never starts or never ends, sideways scroll, text
// under 13 px, or a setup or live screen that needs scrolling. Start it with node --experimental-strip-types.
import { mkdirSync, writeFileSync } from 'node:fs';
const { chromium } = await import(process.env.PW ?? 'playwright-core');
const { GAMES } = await import(process.env.CATALOG ?? '../src/games/catalog.ts');
const [base = 'http://localhost:8099', out = 'qa-games', which = 'engines'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const first = [...new Map([...GAMES].reverse().map((g) => [g.engine, g])).values()].reverse();
const list = which === 'all' ? GAMES : which === 'engines' ? first : which.split(',').map((x) => GAMES.find((g) => g.id === x) ?? first.find((g) => g.engine === x)).filter(Boolean);
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] });
const [W, H] = (process.env.SIZE ?? '').split('x').map(Number), phone = !W;
const words = (t) => (t.match(/[A-Za-z]{2,}/g) ?? []).length;
const NOT = /^(Back|How to play|Roll again|Roll another market|New board|New cards|Practice balance|More games|Play again|Share.*|Challenge.*|See the round|Hide the round|Skip|Next|Done|\$?\d+( test USDC)?|Got it|All games)$/i;
async function play(g) {
  const ctx = await b.newContext(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5, hasTouch: true, isMobile: true } : { viewport: { width: W, height: H } }), p = await ctx.newPage(), errs = [], r = { id: g.id, engine: g.engine, secs: g.secs };
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|blocked by CORS|WebSocket connection/.test(m.text())) errs.push(m.text().slice(0, 200)); });
  const shot = (n) => p.screenshot({ path: `${out}/${g.engine}-${g.id}-${n}.jpg`, type: 'jpeg', quality: 80 }).catch(() => {});
  const phase = () => p.evaluate((id) => document.querySelector(`[data-testid^="game-${id}-"]`)?.dataset.testid.split('-').pop() ?? null, g.id).catch(() => null);
  const box = p.locator(`[data-testid^="game-${g.id}-"]`), bar = p.locator('[data-testid="game-bar"]'), buttons = async (...where) => { const o = []; for (const w of where) for (const x of await w.locator('[role=button],[role=radio],[role=adjustable],button').all()) { const n = ((await x.getAttribute('aria-label').catch(() => null)) ?? (await x.textContent().catch(() => '')) ?? '').trim(); if (await x.getAttribute('aria-disabled').catch(() => 'true') !== 'true' && !NOT.test(n)) o.push({ x, n }); } return o; };
  // what the bar hides at the bottom of the screen (0: everything fits), and the smallest text anybody has to read
  const fit = () => p.evaluate((id) => {
    const box = document.querySelector(`[data-testid^="game-${id}-"]`), bar = document.querySelector('[data-testid="game-bar"]'); if (!box) return { over: 0, small: '' };
    const end = bar ? bar.getBoundingClientRect().top : innerHeight, over = Math.round(box.getBoundingClientRect().bottom + scrollY - end); let small = '';
    for (const e of [...box.querySelectorAll('*'), ...(bar?.querySelectorAll('*') ?? [])]) if (!small && e.children.length === 0 && e.textContent.trim() && !e.closest('svg') && parseFloat(getComputedStyle(e).fontSize) < 13) small = `${getComputedStyle(e).fontSize} "${e.textContent.trim().slice(0, 24)}"`;
    return { over: Math.max(0, over), small };
  }, g.id).catch(() => ({ over: 0, small: '' }));
  const tap = async (x) => { await (phone ? x.tap({ timeout: 1500, force: true }) : x.click({ timeout: 1500, force: true })).catch(() => {}); };
  const drag = async (pts) => {
    if (!phone) { await p.mouse.move(...pts[0]); await p.mouse.down(); for (const q of pts.slice(1)) { await p.mouse.move(...q); await p.waitForTimeout(30); } return p.mouse.up(); }
    const c = await ctx.newCDPSession(p), send = (type, q) => c.send('Input.dispatchTouchEvent', { type, touchPoints: q ? [{ x: q[0], y: q[1] }] : [] });
    await send('touchStart', pts[0]); for (const q of pts.slice(1)) { await send('touchMove', q); await p.waitForTimeout(30); } await send('touchEnd'); await c.detach();
  };
  try {
    await p.goto(`${base}/games/${g.id}`); await box.waitFor({ timeout: 40_000 }); await p.waitForTimeout(3500);
    for (let i = 0; i < 5; i++) { const s = p.getByRole('button', { name: 'Skip', exact: true }); if (await s.count()) await tap(s.first()); else break; await p.waitForTimeout(300); }
    await p.waitForTimeout(400); await shot('1-setup'); r.setup = await fit();
    r.words = words(await p.evaluate(() => { const o = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) { const e = n.parentElement, q = e.getBoundingClientRect(); if (q.top < innerHeight && q.bottom > 0 && q.width && getComputedStyle(e).visibility !== 'hidden') o.push(n.textContent); } return o.join(' '); }));
    const t0 = Date.now(); let ph = await phase(), n = 0;
    // like a person: one pick after another until the button in the bar can be pressed, then that button
    while (ph === 'setup' && Date.now() - t0 < 45_000) {
      // Draw the Line starts from a drawing: a slow finger (or mouse) across the right side of its canvas
      if (g.engine === 'drawline' && n % 4 === 0) { const q = await box.boundingBox(); if (q) { const x = (k) => q.x + q.width * (0.4 + 0.56 * k / 14), y = (k) => q.y + 200 + 45 * Math.sin(k / 2.2); await drag(Array.from({ length: 15 }, (_, k) => [x(k), y(k)])); r.last = 'drawing'; } }
      const inBar = await buttons(bar), go = inBar.at(-1), stuck = go && go.n === r.last;   // the same button twice: it is a choice, not the start
      const picks = stuck ? [...await buttons(box), ...inBar] : go && n > 0 ? [] : await buttons(box), c = picks.length ? picks[n % picks.length] : go;
      if (c) { r.last = c.n; await tap(c.x); } n++; await p.waitForTimeout(350); ph = await phase();
    }
    r.startTaps = n; if (ph === 'setup') r.bad = `never started (last tap: ${r.last})`;
    const t1 = Date.now(), max = (g.secs || (g.engine === 'royale' ? 300 : 90)) * 1000 + 60_000; let mid = false;
    while (ph === 'live' && Date.now() - t1 < max) {
      const el = Date.now() - t1; if (!mid && el > Math.min(9000, (g.secs || 12) * 450)) { mid = true; r.live = await fit(); await shot('2-live'); }
      const bs = await buttons(box, bar); if (bs.length && (el < 14_000 || Math.random() < 0.25)) { const c = bs[Math.floor(Math.random() * bs.length)]; await tap(c.x); }
      await p.waitForTimeout(g.secs ? 1400 : 800); ph = await phase();
    }
    if (ph === 'live') r.bad = `never ended after ${Math.round((Date.now() - t1) / 1000)} s`;
    if (ph === 'done') { r.took = Math.round((Date.now() - t1) / 1000); if (!mid) await shot('2-live'); await p.waitForTimeout(1600); await shot('3-end'); r.again = await p.getByRole('button', { name: 'Play again' }).count(); if (!r.again) r.bad = 'no Play again'; }
    r.wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (r.wide > 0) r.bad = `${r.wide}px sideways scroll`;
    const small = r.setup?.small || r.live?.small; r.look = [r.words > 45 && `${r.words} words`, r.setup?.over > 8 && `setup ${r.setup.over} px too tall`, r.live?.over > 8 && `live ${r.live.over} px too tall`, small && `text ${small}`].filter(Boolean).join(', ');
  } catch (e) { r.bad = String(e.message).split('\n')[0].slice(0, 160); await shot('x-stuck'); }
  if (errs.length) r.errs = [...new Set(errs)].slice(0, 3);
  await ctx.close(); console.log(`${r.bad || r.errs ? 'BAD ' : r.look ? 'look' : 'ok  '} ${g.engine.padEnd(9)} ${g.id.padEnd(18)} words ${String(r.words).padStart(3)} · ${r.startTaps ?? '?'} taps to start · ${r.took ?? '-'} s ${r.bad ?? ''} ${r.look ?? ''} ${(r.errs ?? []).join(' | ')}`); return r;
}
const q = [...list].sort((a, c) => (c.secs || 60) - (a.secs || 60)), res = [];
await Promise.all(Array.from({ length: Number(process.env.TABS ?? 8) }, async () => { for (let g; (g = q.shift());) res.push(await play(g)); }));
writeFileSync(`${out}/result.json`, JSON.stringify(res, null, 1)); const bad = res.filter((r) => r.bad || r.errs || r.look), stuck = res.filter((r) => r.bad || r.errs);
console.log(`${res.length - stuck.length} of ${res.length} played to the end, ${res.length - bad.length} with nothing to fix`); await b.close(); process.exit(bad.length ? 1 : 0);
