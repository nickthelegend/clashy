// Plays the fight in real Chrome with real touches (phone) or keys (desktop), on the live price, and looks at it.
//   node scripts/qa-fight.mjs <base url> phone|desktop [out dir]     needs playwright-core: PW=<path to its index.mjs>
// It fails if a mechanic doesn't answer: holding, blows, the shot, ducking, power, the end screen, or a console error.
import { mkdirSync } from 'node:fs';
const { chromium } = await import(process.env.PW ?? 'playwright-core');
const [base = 'http://localhost:8099', kind = 'phone', out = 'qa'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const phone = kind === 'phone', view = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=user-gesture-required', '--mute-audio'] });
const ctx = await b.newContext({ viewport: view, deviceScaleFactor: 2, hasTouch: phone, isMobile: phone });
const p = await ctx.newPage(), cdp = await ctx.newCDPSession(p), errs = [];
p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|from origin 'http:\/\/localhost:\d+' has been blocked by CORS|WebSocket connection to 'ws:\/\/localhost/.test(m.text())) errs.push(m.text().slice(0, 200)); });
await p.addInitScript(() => { window.__clashyQa = { frames: [] }; });
const shot = async (n) => { await p.screenshot({ path: `${out}/${kind}-${n}.png` }); };
await p.goto(`${base}/fight`); await p.getByRole('button', { name: 'Fight', exact: true }).waitFor({ timeout: 60_000 }); await p.waitForTimeout(1200); await shot('1-start');
await p.getByRole('button', { name: 'Fight', exact: true }).click(); await p.waitForTimeout(900); await shot('2-count');
const spot = async (n) => { const r = await p.getByRole('button', { name: n }).boundingBox(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
const at = phone ? { 1: await spot('Hold for higher'), [-1]: await spot('Hold for lower') } : null;
let held = 0;
const go = async (d) => {
  if (d === held) return;
  if (phone) { if (held) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); if (d) await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at[d]] }); }
  else { const k = { 1: 'ArrowUp', [-1]: 'ArrowDown' }; if (held) await p.keyboard.up(k[held]); if (d) await p.keyboard.down(k[d]); }
  held = d;
};
await p.waitForFunction(() => window.__clashyQa.fight, null, { timeout: 8000 });
await p.evaluate(() => { window.__clashyQa.frames.length = 0; });
const seen = {}, hist = [], t0 = Date.now(), lag = []; let burn = 0, full = 0;
const once = async (k) => { if (!seen[k]) { seen[k] = 1; await shot(k); } };
while (Date.now() - t0 < 95_000) {
  const s = await p.evaluate(() => { const f = window.__clashyQa.fight; return { t: f.t, you: f.you, laser: f.laser, side: f.side, fireIn: f.fireAt === null ? null : f.fireAt - f.t, price: f.price, landed: f.landed, taken: f.taken, combo: f.combo, ducks: f.ducks, perfects: f.perfects, power: f.power, on: f.t < f.powerUntil, over: f.over, quiet: f.quiet }; });
  if (s.over) { seen.end = s; break; }
  hist.push([Date.now(), s.price]); const old = hist.findLast((x) => x[0] < Date.now() - 1300), last = hist.at(-1);
  // reads the line like a person would: with the last second and a half, a little late
  let d = !old || old[1] === last[1] ? held || 1 : last[1] > old[1] ? 1 : -1;
  if (s.fireIn !== null) { if (burn === 0 && seen['3-hold']) { await once('5-aim'); if (s.fireIn < 60) burn = 1; } else if (s.fireIn < 300) d = 0; else if (burn === 1) burn = 2; }
  if (s.fireIn !== null && s.fireIn < 200 && !held && s.side === 0) await once('6-duck');
  const was = held, t = Date.now(); await go(d); if (d && d !== was && lag.length < 6) { await p.waitForFunction((x) => window.__clashyQa.fight.side === x, d, { timeout: 2000 }); lag.push(Date.now() - t); }
  if (s.landed >= 1 && held) await once('3-hold'); if (s.combo >= 3) await once('4-combo');
  if (s.power === 100 && !full) { full = 1; await shot('7-full'); if (phone) { await go(0); const q = await spot('Double blows'); await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...q, id: 2 }] }); await p.waitForTimeout(60); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });   /* it pulses, so the tool's own tap never finds it still */ } else await p.keyboard.press('Space'); await p.waitForTimeout(150); await shot('8-power'); }
  if (s.t > 51_000) await once('9-last');
  await p.waitForTimeout(40);
}
await go(0).catch(() => {}); await p.waitForTimeout(500); await shot('a-finish'); await p.waitForTimeout(2300); await shot('b-end');
const fr = (await p.evaluate(() => window.__clashyQa.frames)).filter((x) => x < 1000).sort((a, c) => a - c), q = (k) => fr[Math.floor(fr.length * k)]?.toFixed(1), s = seen.end;
const again = await p.getByRole('button', { name: /^Fight (level \d+|again)$/ }).count(), wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
console.log(`${kind}: ${s ? `${s.over.win ? 'won' : 'lost'}${s.over.ko ? ' by knockout' : ' at the bell'} after ${(s.t / 1000).toFixed(1)} s · you ${s.you} LASER ${s.laser} · landed ${s.landed} taken ${s.taken} ducked ${s.ducks} perfect ${s.perfects} · power ${full ? 'used' : 'never full'}` : 'never ended'}`);
console.log(`frames: median ${q(0.5)} ms, 95% ${q(0.95)} ms, worst ${fr.at(-1)?.toFixed(0)} ms (${fr.length}) · hold answered in ${lag.join(', ')} ms (with the test's own round trip)`);
const bad = [!s && 'the fight never ended', s && s.landed + s.taken < 4 && 'hardly any blows', s && !s.ducks && !s.over.ko && 'no shot was ducked', !again && 'no way to fight again', wide > 0 && `${wide}px sideways scroll`, ...errs.map((e) => `console: ${e}`)].filter(Boolean);
console.log(bad.length ? `PROBLEMS\n- ${[...new Set(bad)].join('\n- ')}` : 'every check passed'); await b.close(); process.exit(bad.length ? 1 : 0);
