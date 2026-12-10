// MIT · Copyright (c) 2026 Nivesh Gajengi
// Clip pipeline, step 1: records one REAL 1v1 clash on Solana devnet from both players' phones.
//
// Two fresh device-wallet players (6 test USDC each from the bank, 0 SOL: the sponsor pays every fee) play a 5 test USDC
// crypto clash in two phone-sized contexts of the device-wallet web build: A opens it, B joins through the challenge
// link, MagicBlock VRF rolls the coin, A calls UP and B DOWN (sealed in the TEE), the rollup ticks it and the Magic Action
// settles it on Solana. Chrome's own screencast saves every painted frame of both phones with its wall-clock time, so
// the render can line the two sides up exactly. After the clash it reads the chain (duel account, balances, the settle
// transaction) and sends each player's leftover test USDC back to the bank.
//
// Run by scripts/clips/clip.sh (which starts the web build and a loopback dev-open relay). By hand, from chain/ with
// .devnet.env sourced:
//   unset CLASHY_FAUCET; CLASHY_TEST_USDC_FROM=.keys/devnet-deployer.json CLIP_RELAY_PORT=8796 \
//     npx tsx ../scripts/clips/record.mts <runDir>
// Writes <runDir>/A/<ms>.jpg, <runDir>/B/<ms>.jpg (screencast frames), run.log and record.json (every number the clip
// shows, with the transactions). Exits non-zero, with the reason, when anything fails.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Page } from 'playwright';
import { COINS, P, PRICE_SCALE, PublicKey, USDC, base, baseProgram, programFor, returnUsdc, sleep, sponsor, tokenBalance, usdcOf, usdcPlayer } from '../../chain/tests/common.ts';
import { readDuel, sideName } from './readback.mts';
import * as hiddenNs from '../../app/src/data/hidden.ts';
// app/ has no "type": "module", so tsx may hand the app file over as CommonJS (exports under default)
const { CLIP_CAST } = ((hiddenNs as { default?: typeof hiddenNs }).default ?? hiddenNs) as typeof hiddenNs;

const require = createRequire(new URL('../../chain/package.json', import.meta.url));
const { chromium } = require('playwright') as typeof import('playwright');

const OUT = process.argv[2];
if (!OUT) throw new Error('usage: record.mts <runDir>');
const APP = process.env.CLIP_APP_URL ?? 'http://127.0.0.1:8099';
const RELAY_PORT = Number(process.env.CLIP_RELAY_PORT ?? 0);
if (!RELAY_PORT) throw new Error('Setup required: CLIP_RELAY_PORT (the loopback dev-open relay this run talks to)');
const FUND = Number(process.env.CLIP_USDC ?? 6) * USDC;
const STAKE_LABEL = /^Find a rival · (\$5|5 test USDC)$/;
mkdirSync(OUT, { recursive: true });

const T0 = Date.now();
const log = (m: string) => { const l = `${new Date().toISOString()} +${((Date.now() - T0) / 1000).toFixed(1)}s ${m}`; console.log(l); appendFileSync(`${OUT}/run.log`, `${l}\n`); };
/** Wall-clock times (ms) of each step, for the cut. */
const ev: Record<string, number> = {};
const mark = (k: string) => { ev[k] = Date.now(); };
const id = Date.now().toString(36).slice(-5);

const cfg = await baseProgram.account.config.fetch(P.config);
const rakeBps = Number((cfg as unknown as { rakeBps: number }).rakeBps);
const treasuryBefore = await tokenBalance(cfg.treasury);
log(`config rake ${rakeBps} bps`);

async function mkPlayer(name: string) {
  const kp = await usdcPlayer(FUND);
  await programFor(kp).methods.initPlayer().accountsPartial({ owner: kp.publicKey, payer: sponsor.publicKey }).rpc();
  await programFor(kp).methods.createProfile(name, 0).accountsPartial({ owner: kp.publicKey, payer: sponsor.publicKey, handle: P.handle(name) }).rpc();
  log(`player @${name} ${kp.publicKey.toBase58()} · ${(await usdcOf(kp.publicKey)) / USDC} test USDC · ${await base.getBalance(kp.publicKey)} lamports`);
  return kp;
}
// human handles on camera (not e2e-looking ones): the first pair of the cast nobody holds yet. Handles are unique on
// chain, so each run uses a new pair; app/src/data/hidden.ts keeps the cast off public boards.
const free = async (n: string) => !(await base.getAccountInfo(P.handle(n)));
let pair: readonly [string, string] | undefined;
for (const c of CLIP_CAST) if ((await free(c[0])) && (await free(c[1]))) { pair = c; break; }
if (!pair) throw new Error('Setup required: every clip cast pair in app/src/data/hidden.ts (CLIP_CAST) is taken; add a new pair');
const names = { A: pair[0], B: pair[1] };
const A = await mkPlayer(names.A);
const B = await mkPlayer(names.B);

// headless Chrome's screencast captures the window surface at 1x, not the emulated viewport: size the window to the phone
// and force 2x, or the frames come out 500×757 and cropped (Dec 10 first run)
const browser = await chromium.launch({ channel: 'chrome', args: ['--window-size=390,844', '--force-device-scale-factor=2'] });
async function phone(kp: typeof A, tag: 'A' | 'B') {
  mkdirSync(`${OUT}/${tag}`, { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await ctx.addInitScript(([key, secret]) => {
    localStorage.setItem(key, secret);
    localStorage.setItem('clashy:onboarded', '1');
    // the player has already confirmed the 18+ line once (the money gate, src/ui/money-gate.tsx, since c49363e)
    localStorage.setItem('clashy:age18:v1', JSON.stringify({ version: 'age18-money-v1', at: Date.now() }));
    const g = Storage.prototype.getItem;
    Storage.prototype.getItem = function (k: string) { return String(k).startsWith('clashy:tour:') ? '1' : g.call(this, k); };
  }, ['clashy:chain:wallet', JSON.stringify([...kp.secretKey])] as const);
  // the web build has the default relay address baked in (:8790, used by other sessions): send this run to its own relay
  await ctx.route(/^http:\/\/127\.0\.0\.1:8790\//, (r) => r.continue({ url: r.request().url().replace('127.0.0.1:8790', `127.0.0.1:${RELAY_PORT}`) }));
  const p = await ctx.newPage();
  p.on('pageerror', (e) => log(`${tag} pageerror ${String(e).slice(0, 200)}`));
  p.on('console', (m) => { if (m.type() === 'error') log(`${tag} console.error ${m.text().slice(0, 200)}`); });
  const cdp = await ctx.newCDPSession(p);
  let frames = 0;
  let checked = false;
  cdp.on('Page.screencastFrame', (f) => {
    if (!checked && f.metadata.deviceWidth) {
      checked = true;
      if (Math.round(f.metadata.deviceWidth) !== 390 || Math.round(f.metadata.deviceHeight) !== 844) log(`${tag} WARNING screencast surface is ${f.metadata.deviceWidth}×${f.metadata.deviceHeight}, not 390×844`);
    }
    // metadata.timestamp is when Chrome painted the frame (seconds since epoch): both phones share that clock
    const ms = Math.round((f.metadata.timestamp ?? Date.now() / 1000) * 1000);
    writeFileSync(`${OUT}/${tag}/${ms}.jpg`, Buffer.from(f.data, 'base64'));
    frames++;
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: 780, maxHeight: 1688, everyNthFrame: 1 });
  return { p, cdp, frames: () => frames };
}
/** Awaits `p` for at most `ms`; logs and moves on if it never settles. */
const bounded = (p: Promise<unknown>, ms: number, what: string) => {
  let done = false;
  return Promise.race([p.catch((e) => log(`${what}: ${String(e).slice(0, 120)}`)).finally(() => { done = true; }),
    sleep(ms).then(() => { if (!done) log(`${what} did not finish in ${ms / 1000}s; moving on`); })]);
};
const text = async (p: Page) => (await p.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
async function until(p: Page, re: RegExp, ms: number, tag: string, every = 1000) {
  const t = Date.now();
  while (Date.now() - t < ms) { if (re.test(await text(p))) return Date.now(); await sleep(every); }
  throw new Error(`${tag}: timed out after ${ms / 1000}s waiting for ${re} · screen: ${(await text(p)).slice(0, 400)}`);
}
async function press(p: Page, re: RegExp) {
  const at = await p.evaluate(([s, f]) => {
    const r = new RegExp(s, f);
    const e = Array.from(document.querySelectorAll('[role=button],[tabindex="0"]')).reverse().find((x) => x.getAttribute('aria-disabled') !== 'true' && r.test(((x as HTMLElement).innerText || '').replace(/\s+/g, ' ').trim()));
    if (!e) return null;
    e.scrollIntoView({ block: 'center' });
    const b = e.getBoundingClientRect();
    return [b.x + b.width / 2, b.y + b.height / 2];
  }, [re.source, re.flags] as const);
  if (!at) return false;
  await p.mouse.click(at[0]!, at[1]!);
  return true;
}
const RESULT = /You (won|lost)|Dead heat|Liquidated/;
/** Where the result sits on a phone (CSS px of the 390×844 viewport): the heading, the amount and the price line, so
 *  the render can measure its zoom instead of guessing. */
async function resultBox(p: Page) {
  return p.evaluate(() => {
    const pats = [/^(You (won|lost)|Dead heat|Liquidated)/, /^[+−-]\s?[\d,.]+ (test )?USDC$/, /→/];
    const els = Array.from(document.querySelectorAll('div,span')) as HTMLElement[];
    const boxes: { x: number; y: number; w: number; h: number; text: string }[] = [];
    for (const re of pats) {
      const hit = els.filter((e) => e.offsetParent !== null && re.test((e.innerText || '').trim()) && (e.innerText || '').trim().length < 90)
        .map((e) => ({ e, r: e.getBoundingClientRect() })).filter(({ r }) => r.width > 0 && r.y < 844 && r.y + r.height > 0)
        .sort((a, b) => a.r.width * a.r.height - b.r.width * b.r.height)[0];
      if (hit) boxes.push({ x: hit.r.x, y: hit.r.y, w: hit.r.width, h: hit.r.height, text: hit.e.innerText.trim().replace(/\s+/g, ' ') });
    }
    return boxes;
  });
}

const pa = await phone(A, 'A');
const pb = await phone(B, 'B');
let duel: PublicKey | null = null;
let ok = false;
let failure = '';
const screens: Record<string, string> = {};
const boxes: Record<string, unknown> = {};
const calls: Record<'A' | 'B', 'UP' | 'DOWN' | null> = { A: null, B: null };
try {
  await pa.p.goto(`${APP}/clash`, { waitUntil: 'domcontentloaded' });
  await until(pa.p, /Find a rival · (\$5|5 test USDC)/, 60_000, 'A');
  await sleep(1500);
  mark('aFind');
  if (!(await press(pa.p, STAKE_LABEL))) throw new Error('A: no "Find a rival · 5 test USDC" button');
  log('A pressed Find a rival · 5 test USDC');
  await until(pa.p, /Finding a rival/, 90_000, 'A');
  const k = await pa.p.evaluate(() => localStorage.getItem('clashy:chain:active'));
  if (!k) throw new Error('A: no active duel in storage');
  duel = new PublicKey(k);
  mark('opened');
  log(`A opened duel ${duel.toBase58()}`);

  await pb.p.goto(`${APP}/clash?join=${duel.toBase58()}`, { waitUntil: 'domcontentloaded' });
  ev.bJoinScreen = await until(pb.p, /wants a clash/, 60_000, 'B', 300);
  await sleep(1500);
  mark('bJoin');
  if (!(await press(pb.p, /^Clash$/))) throw new Error('B: no Clash (join) button');
  log('B pressed Clash (join)');

  const [ra, rb] = await Promise.all([until(pa.p, /Where is it in 60 seconds/, 240_000, 'A', 300), until(pb.p, /Where is it in 60 seconds/, 240_000, 'B', 300)]);
  ev.rolled = Math.min(ra, rb);
  const d1 = await baseProgram.account.duel.fetch(duel);
  log(`coin rolled: ${COINS[d1.coin]?.symbol ?? d1.coin} · status ${d1.status}`);
  await sleep(2500);
  if (await press(pa.p, /^(▲ ?)?UP$/i)) { calls.A = 'UP'; mark('aCall'); log('A called UP'); } else throw new Error('A: no UP button');
  await sleep(1200);
  if (await press(pb.p, /^(▼ ?)?DOWN$/i)) { calls.B = 'DOWN'; mark('bCall'); log('B called DOWN'); } else throw new Error('B: no DOWN button');
  await sleep(2500);
  for (const [p, tag] of [[pa.p, 'A'], [pb.p, 'B']] as const) if (await press(p, /^Lock/)) log(`${tag} lock`);

  const [la, lb] = await Promise.all([until(pa.p, /LIVE|You (won|lost)|Dead heat|Liquidated/, 300_000, 'A', 250), until(pb.p, /LIVE|You (won|lost)|Dead heat|Liquidated/, 300_000, 'B', 250)]);
  ev.liveA = la; ev.liveB = lb; ev.live = Math.min(la, lb);
  log('live on the rollup');
  // poll fast near the bell so the cut knows when each result appeared (to ~250 ms)
  const [ea, eb] = await Promise.all([until(pa.p, RESULT, 360_000, 'A', 250), until(pb.p, RESULT, 360_000, 'B', 250)]);
  ev.resultA = ea; ev.resultB = eb;
  log('result on both phones');
  await sleep(4500); // let the result screen settle (count-up, art) on camera
  for (const [p, tag] of [[pa.p, 'A'], [pb.p, 'B']] as const) {
    screens[tag] = (await text(p)).match(RESULT)?.[0] ?? '';
    boxes[tag] = await resultBox(p);
  }
  ev.end = Date.now();
  log(`A screen: ${screens.A} · B screen: ${screens.B}`);
  ok = true;
} catch (e) {
  failure = (e as Error).message;
  log(`FAIL ${failure}`);
} finally {
  for (const ph of [pa, pb]) await bounded(ph.cdp.send('Page.stopScreencast'), 5000, 'stopScreencast');
  log(`frames: A ${pa.frames()} · B ${pb.frames()}`);
  // the Dec 10 run hung forever in browser.close() after the screencast: never let shutdown block the chain readback
  for (const ph of [pa, pb]) await bounded(ph.p.context().close(), 10_000, 'context close');
  await bounded(browser.close(), 10_000, 'browser close');
}


let record: Record<string, unknown> | null = null;
try {
  if (duel) {
    const { d, txs, settle } = await readDuel(duel);
    const aAfter = await usdcOf(A.publicKey), bAfter = await usdcOf(B.publicKey);
    const treasuryDelta = (await tokenBalance(cfg.treasury)) - treasuryBefore;
    const stake = Number(d.stake);
    const coin = COINS[d.coin]?.symbol ?? `coin ${d.coin}`;
    record = {
      duel: duel.toBase58(),
      cluster: 'devnet',
      app: APP,
      coin,
      lenSecs: d.lenSecs,
      stakeUsdc: stake / USDC,
      rakeBps,
      treasuryDeltaUsdc: treasuryDelta / USDC,
      entryPrice: Number(d.entryPrice) / PRICE_SCALE,
      exitPrice: Number(d.exitPrice) / PRICE_SCALE,
      pnlBps: d.pnlBps.map(Number),
      ko: d.ko,
      winner: d.winner, // 1 creator (A), 2 joiner (B), 3 tie
      players: {
        A: { handle: names.A, wallet: A.publicKey.toBase58(), fundedUsdc: FUND / USDC, afterUsdc: aAfter / USDC, call: calls.A, chainSide: sideName(d.side[0]), lev: d.lev[0], screen: screens.A, resultBox: boxes.A },
        B: { handle: names.B, wallet: B.publicKey.toBase58(), fundedUsdc: FUND / USDC, afterUsdc: bAfter / USDC, call: calls.B, chainSide: sideName(d.side[1]), lev: d.lev[1], screen: screens.B, resultBox: boxes.B },
      },
      settle,
      txs,
      events: ev,
      ok,
      failure,
    };
    writeFileSync(`${OUT}/record.json`, JSON.stringify(record, null, 2));
    log(`duel ${duel.toBase58()} settled · ${coin} ${record.entryPrice} → ${record.exitPrice} · winner ${d.winner} · ko ${d.ko} · A ${aAfter / USDC} B ${bAfter / USDC} test USDC · settle ${settle.sig}`);
  }
} catch (e) {
  failure ||= (e as Error).message;
  log(`FAIL ${(e as Error).message}`);
} finally {
  // the bank only holds a few dozen test USDC: always send the leftovers back
  for (const [kp, tag] of [[A, 'A'], [B, 'B']] as const) {
    try { log(`returned ${(await returnUsdc(kp)) / USDC} test USDC from ${tag} to the bank`); } catch (e) { log(`could not return ${tag}'s test USDC: ${(e as Error).message.slice(0, 200)}`); }
  }
}
if (!ok || !record) {
  console.error(`clip record failed: ${failure || 'no duel was opened'}`);
  process.exit(1);
}
console.log(`RECORD=${OUT}/record.json`);
process.exit(0);
