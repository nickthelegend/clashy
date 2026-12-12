// MIT · Copyright (c) 2026 Nivesh Gajengi
// Clip pipeline, step 2: renders the 20 s vertical (1080×1920, 30 fps) KO clip from a recorded run.
//
//   node scripts/clips/render.mjs <runDir> <outDir>
//
// Deterministic: each output frame is a pure function of its time, record.json and the recorded screencast frames
// (re-renders match to within Chrome's raster noise, about 62 dB PSNR).
// compositor.html lays the frame out (Clashy's fonts and clay art from the repo), Playwright screenshots it, and
// ffmpeg encodes the frames (H.264, yuv420p, silent AAC track for apps that insist on audio). Nothing is typed in:
// handles, coin, prices, calls, payout and the settle transaction all come from the chain reads in record.json, and the
// phones are the real recorded screens, only sped up, slowed or held (each speed is labelled on screen).
//
// Cut (seconds): 0-1.5 hook, on the product: the winner's real call screen (coin rolled, UP / DOWN) at real time,
// big · 1.5-4.5 the sealed calls and lock · 4.5-13.5 the live minute · 13.5-16 the finish on the winner's phone (0.5x, then held, measured
// zoom <= 1.35) · 16-18.2 result card · 18.2-20 end card. From 1.5 s to the finish the winner's phone fills most of the
// frame (720 px wide, readable on a phone) with the rival's phone as a picture-in-picture beside it (Dec 10). Writes clip.mp4, poster.jpg, meta.json, caption.txt and stills/ (8 check frames) to <outDir>.
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const require = createRequire(join(ROOT, 'chain', 'package.json'));
const { chromium } = require('playwright');

const [RUN, OUT] = process.argv.slice(2);
if (!RUN || !OUT) throw new Error('usage: render.mjs <runDir> <outDir>');
if (!existsSync(join(RUN, 'record.json'))) throw new Error(`no record.json in ${RUN}: run record.mts first`);
const rec = JSON.parse(readFileSync(join(RUN, 'record.json'), 'utf8'));
if (!rec.ok || !rec.settle?.sig) throw new Error(`the recorded clash did not finish and settle: ${rec.failure || 'no settle transaction'}`);
mkdirSync(join(OUT, 'stills'), { recursive: true });

const FPS = 30, DUR = 20;
const W = 1080, H = 1920;
const SC = { hook: [0, 1.5], setup: [1.5, 4.5], live: [4.5, 13.5], ko: [13.5, 16], result: [16, 18.2], end: [18.2, 20] };

// ---------- the recorded frames ----------
const frames = {};
for (const k of ['A', 'B']) {
  const dir = join(RUN, k);
  frames[k] = readdirSync(dir).filter((f) => f.endsWith('.jpg')).map((f) => ({ ms: Number(f.slice(0, -4)), path: join(dir, f) })).sort((a, b) => a.ms - b.ms);
  if (frames[k].length < 30) throw new Error(`phone ${k} has only ${frames[k].length} recorded frames`);
  const probe = readFileSync(frames[k][Math.floor(frames[k].length / 2)].path);
  for (let i = 2; i < probe.length - 9;) { // JPEG SOF: refuse frames that are not the 780×1688 phone (a cropped 1x screencast)
    if (probe[i] !== 0xff) break;
    const m = probe[i + 1], len = probe.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xc2) { const w = probe.readUInt16BE(i + 7), h = probe.readUInt16BE(i + 5); if (Math.abs(w / h - 390 / 844) > 0.01) throw new Error(`phone ${k} frames are ${w}×${h}, not the 390×844 phone (see record.mts window flags)`); break; }
    i += 2 + len;
  }
}
/** The frame on screen at wall time `ms`: the latest painted at or before it. */
function frameAt(k, ms) {
  const fs = frames[k];
  let lo = 0, hi = fs.length - 1;
  if (ms <= fs[0].ms) return fs[0].path;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (fs[mid].ms <= ms) lo = mid; else hi = mid - 1; }
  return fs[lo].path;
}

// ---------- what happened ----------
const ev = rec.events;
const winnerKey = rec.winner === 1 ? 'A' : rec.winner === 2 ? 'B' : null;
const focus = winnerKey ?? 'A';
const loserKey = winnerKey === 'A' ? 'B' : winnerKey === 'B' ? 'A' : null;
// the finish follows the focus phone's own result (the two phones can show it over a second apart)
const resultAt = focus === 'A' ? ev.resultA : ev.resultB;
// the hook opens on the call screen itself (coin rolled, UP / DOWN, both players), in real time
const HOOK_FROM = ev.rolled + 600;
const src = {
  setup: [HOOK_FROM + 1500, ev.live],
  live: [ev.live, resultAt - 400],
};
const speed = (k) => (src[k][1] - src[k][0]) / 1000 / (SC[k][1] - SC[k][0]);
for (const k of ['setup', 'live']) if (!(speed(k) > 0)) throw new Error(`bad ${k} timing in record.json`);
// the finish: 0.5x up to the result, then real time; [clip seconds into the scene, wall ms]
const KO_SLOW = 0.8;
const koSrc = (u) => (u < KO_SLOW ? resultAt - 400 + u * 500 : resultAt + (u - KO_SLOW) * 1000);

const pct = ((rec.exitPrice - rec.entryPrice) / rec.entryPrice) * 100;
const fmtPrice = (p) => (p >= 1000 ? p.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 }) : p.toFixed(4));
const fmtPct = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(3)}%`;
const usd = (x) => x.toFixed(2);
const A = rec.players.A, B = rec.players.B;
const Wp = winnerKey ? rec.players[winnerKey] : null;
// what the winner got back from the vault: their balance after, minus what they held after staking
const payout = Wp ? Wp.afterUsdc - (Wp.fundedUsdc - rec.stakeUsdc) : 0;
const pot = 2 * rec.stakeUsdc;
const ko = rec.ko !== 0;
const short = (s) => `${s.slice(0, 6)}…${s.slice(-4)}`;
const sideOf = (p) => p.chainSide !== 'none' ? p.chainSide : p.call;
const arrow = (c) => (c === 'UP' ? '<span class="up">▲ UP</span>' : '<span class="down">▼ DOWN</span>');

// default pfp: the app picks one of its 48 from the wallet address (app/src/ui/kit.tsx InitialsDisc, ui/pfp-art.ts)
const hash = (s) => [...s].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
const pfpFile = (wallet) => { const i = hash(wallet) % 48; return pathToFileURL(join(ROOT, 'app/assets/pfp', `${['ape', 'furry', 'mila'][i % 3]}-${String(Math.floor(i / 3)).padStart(2, '0')}.webp`)).href; };
const sprites = JSON.parse(readFileSync(join(ROOT, 'app/assets/sprites/sprites.json'), 'utf8'));
const spriteOf = (name) => ({ ...sprites[name], url: pathToFileURL(join(ROOT, 'app/assets/sprites', `${name}.webp`)).href });

const other = focus === 'A' ? 'B' : 'A';
// ---------- layout ----------
const MAIN = { x: 30, y: 190, w: 720, h: 720 * (844 / 390) };
const PIP = { x: 770, y: 1090, w: 290, h: 290 * (844 / 390) };
const HOOK = { x: 190, y: 250, w: 700, h: 700 * (844 / 390) };
const BIG = { x: 170, y: 230, w: 740, h: 740 * (844 / 390) };
const plan = {
  rec,
  coin: rec.coin,
  winnerKey,
  mainKey: focus,
  pipKey: other,
  layout: { mainLab: { x: MAIN.x, y: 118, w: MAIN.w }, pipLab: { x: PIP.x, y: PIP.y - 52, w: PIP.w } },
  pfp: { A: pfpFile(A.wallet), B: pfpFile(B.wallet) },
  sprites: { win: spriteOf(winnerKey ? 'bo-win' : 'bo-shrug'), end: spriteOf('bo-wave') },
  headline: winnerKey ? (ko ? '<span style="color:var(--gold)">K.O.</span>' : `@${Wp.handle} <span class="accent">wins</span>`) : 'Dead heat',
  koSub: winnerKey ? (ko ? `@${Wp.handle} knocks out @${rec.players[loserKey].handle}` : `${rec.coin} ${fmtPct(pct)} in ${rec.lenSecs} s · won at the bell`) : 'Both stakes back',
  how: winnerKey ? (ko ? `wins by knockout in ${rec.lenSecs} s` : `wins at the bell · ${rec.lenSecs} s clash`) : 'both refunded',
  amount: winnerKey ? `+${usd(payout)}` : `${usd(rec.stakeUsdc)}`,
  amountUnit: winnerKey ? 'test USDC paid out on chain' : 'test USDC back to each, on chain',
  priceLine: `${rec.coin} ${fmtPrice(rec.entryPrice)} → ${fmtPrice(rec.exitPrice)} · ${fmtPct(pct)}`,
  callsLine: `@${A.handle} ${arrow(sideOf(A))} &nbsp;·&nbsp; @${B.handle} ${arrow(sideOf(B))}`,
  potLine: `stake ${usd(rec.stakeUsdc)} each · pot ${usd(pot)} · rake ${usd(rec.treasuryDeltaUsdc)}`,
  txLine: `settle tx ${short(rec.settle.sig)}`,
};

for (const [n, b] of Object.entries({ MAIN, PIP, HOOK, BIG })) if (b.y + b.h > 1880 || b.x + b.w > W) throw new Error(`layout: ${n} runs off the frame`);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const ease = (x) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);
const lerpBox = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, w: a.w + (b.w - a.w) * k, h: a.h + (b.h - a.h) * k });

// measured zoom for the finish: fit the result heading + amount + price line (CSS px of the 390×844 phone), cap 1.35
const MAX_Z = 1.35;
const boxes = (rec.players[focus].resultBox ?? []);
let zoomTarget = { z: 1, ox: 0, oy: 0, box: null };
if (boxes.length) {
  const x0 = Math.min(...boxes.map((b) => b.x)), y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w)), y1 = Math.max(...boxes.map((b) => b.y + b.h));
  const pad = 14;
  const bx = { x: x0 - pad, y: y0 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
  const z = clamp(Math.min(MAX_Z, 390 / bx.w, 844 / bx.h), 1, MAX_Z);
  // offsets as fractions of the phone: centre the box, never show past the screen's edge
  const cx = (bx.x + bx.w / 2) / 390, cy = (bx.y + bx.h / 2) / 844;
  const ox = clamp(z * cx - 0.5, 0, z - 1), oy = clamp(z * cy - 0.5, 0, z - 1);
  // check the measured box is fully inside the zoomed view
  const vx0 = (z * bx.x) / 390 - ox, vx1 = (z * (bx.x + bx.w)) / 390 - ox;
  const vy0 = (z * bx.y) / 844 - oy, vy1 = (z * (bx.y + bx.h)) / 844 - oy;
  if (vx0 < -0.001 || vx1 > 1.001 || vy0 < -0.001 || vy1 > 1.001) zoomTarget = { z: 1, ox: 0, oy: 0, box: bx, note: 'box does not fit zoomed: no zoom' };
  else zoomTarget = { z, ox, oy, box: bx };
}

function state(t) {
  const s = { t, frames: {}, phones: {}, calls: { A: null, B: null } };
  const inS = (k) => t >= SC[k][0] && t < SC[k][1];
  const u = (k) => t - SC[k][0];
  if (inS('hook')) {
    const ms = HOOK_FROM + u('hook') * 1000; // real time
    s.frames = { A: pathToFileURL(frameAt('A', ms)).href, B: pathToFileURL(frameAt('B', ms)).href };
    s.phones = { [focus]: HOOK, [other]: { ...PIP, op: 0 } };
    return { ...s, scene: 'hook', u: u('hook') };
  }
  if (inS('result')) return { ...s, scene: 'result', u: u('result') };
  if (t >= SC.end[0]) return { ...s, scene: 'end', u: u('end') };
  if (inS('setup') || inS('live')) {
    const k = inS('setup') ? 'setup' : 'live';
    const ms = src[k][0] + (u(k) / (SC[k][1] - SC[k][0])) * (src[k][1] - src[k][0]);
    s.frames = { A: pathToFileURL(frameAt('A', ms)).href, B: pathToFileURL(frameAt('B', ms)).href };
    const kIn = k === 'setup' ? ease(u(k) / 0.4) : 1;
    s.phones = { [focus]: lerpBox(HOOK, MAIN, kIn), [other]: { ...PIP, op: kIn } };
    s.calls = { A: ev.aCall && ms >= ev.aCall ? A.call : null, B: ev.bCall && ms >= ev.bCall ? B.call : null };
    if (k === 'setup') s.caption = '<span class="accent">Sealed</span> calls. Opened at the start.';
    else s.caption = `${rec.lenSecs} seconds of the real <span class="accent">${rec.coin}</span> price`;
    s.speed = `real screens · ${speed(k).toFixed(1)}× speed`;
    s.capOp = ease(u(k) / 0.3);
    return { ...s, scene: 'duo', u: u(k) };
  }
  // the finish
  const uk = u('ko');
  const ms = koSrc(uk);
  s.frames = { A: pathToFileURL(frameAt('A', ms)).href, B: pathToFileURL(frameAt('B', ms)).href };
  const kMove = ease(uk / 0.5);
  s.phones[focus] = { ...lerpBox(MAIN, BIG, kMove), op: 1 };
  s.phones[other] = { ...PIP, op: 1 - ease(uk / 0.3) };
  const kz = ease((uk - KO_SLOW) / 0.8);
  s.zoom = { [focus]: { z: 1 + (zoomTarget.z - 1) * kz, ox: zoomTarget.ox * kz, oy: zoomTarget.oy * kz } };
  s.caption = null;
  s.speed = uk < KO_SLOW ? 'real screen · 0.5× slow motion' : 'real screen · real time';
  s.capOp = 1;
  return { ...s, scene: 'ko', u: uk };
}
// the KO scene puts the speed line under the big phone
const BIG_BOTTOM = BIG.y + BIG.h;
if (BIG_BOTTOM > 1880) throw new Error(`layout: the finish phone runs off the frame (${BIG_BOTTOM}px)`);

// ---------- render ----------
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => { throw e; });
await page.goto(pathToFileURL(join(HERE, 'compositor.html')).href);
await page.evaluate((p) => window.setup(p), plan);
await page.addStyleTag({ content: `#speed.ko { top: ${BIG_BOTTOM + 14}px !important; left: 0 !important; width: 100% !important; text-align: center; }` });

const clip = join(OUT, 'clip.mp4');
const ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
  '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-shortest', '-map', '0:v', '-map', '1:a',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-r', String(FPS), '-threads', '2',
  '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', clip], { stdio: ['pipe', 'inherit', 'inherit'] });
const ffDone = new Promise((ok, no) => ff.on('close', (c) => (c === 0 ? ok() : no(new Error(`ffmpeg exited ${c}`)))));

const STILLS = [0.7, 3.0, 6.0, 11.0, 14.2, 15.8, 17.6, 19.5];
const total = FPS * DUR;
for (let i = 0; i < total; i++) {
  const t = i / FPS;
  const s = state(t);
  await page.evaluate(async (st) => {
    await window.frame(st);
    document.getElementById('speed').classList.toggle('ko', st.scene === 'ko');
  }, s);
  const jpg = await page.screenshot({ type: 'jpeg', quality: 94 });
  if (!ff.stdin.write(jpg)) await new Promise((ok) => ff.stdin.once('drain', ok));
  for (const st of STILLS) if (Math.abs(t - st) < 0.5 / FPS) writeFileSync(join(OUT, 'stills', `${st.toFixed(1).padStart(4, '0')}s.jpg`), jpg);
  if (Math.abs(t - 17.6) < 0.5 / FPS) writeFileSync(join(OUT, 'poster.jpg'), jpg);
  if (i % 60 === 0) process.stdout.write(`render ${t.toFixed(0)}s/${DUR}s\n`);
}
ff.stdin.end();
await ffDone;
await browser.close();

// ---------- meta + caption draft ----------
const meta = {
  clip: 'clip.mp4', size: `${W}x${H}`, fps: FPS, seconds: DUR, audio: 'silent track (no music or sound effects)',
  duel: rec.duel, cluster: 'devnet', coin: rec.coin, lenSecs: rec.lenSecs,
  stakeTestUsdc: rec.stakeUsdc, potTestUsdc: pot, rakeTestUsdc: rec.treasuryDeltaUsdc, rakeBps: rec.rakeBps,
  entryPrice: rec.entryPrice, exitPrice: rec.exitPrice, movePct: Number(pct.toFixed(4)), pnlBps: rec.pnlBps, ko: rec.ko,
  winner: winnerKey ? { player: winnerKey, handle: Wp.handle, wallet: Wp.wallet, payoutTestUsdc: Number(payout.toFixed(6)) } : 'tie',
  players: { A: { handle: A.handle, wallet: A.wallet, call: sideOf(A), screen: A.screen }, B: { handle: B.handle, wallet: B.wallet, call: sideOf(B), screen: B.screen } },
  settle: { sig: rec.settle.sig, ix: rec.settle.ix, url: rec.settle.url },
  transactions: rec.txs,
  cut: {
    hook: SC.hook, setup: { clip: SC.setup, speed: Number(speed('setup').toFixed(2)) }, live: { clip: SC.live, speed: Number(speed('live').toFixed(2)) },
    finish: { clip: SC.ko, slowMo: 0.5, zoom: Number(zoomTarget.z.toFixed(3)), zoomBoxCssPx: zoomTarget.box, zoomNote: zoomTarget.note ?? null },
    result: SC.result, end: SC.end,
  },
  frames: { A: frames.A.length, B: frames.B.length },
  renderedAt: new Date().toISOString(),
};
writeFileSync(join(OUT, 'meta.json'), JSON.stringify(meta, null, 2));
const caption = winnerKey
  ? `${A.handle} called ${rec.coin} ${sideOf(A)}. ${B.handle} called ${sideOf(B)}.\n${rec.lenSecs} seconds later ${rec.coin} moved ${fmtPct(pct)}${ko ? ' and it was a knockout' : ''}: ${Wp.handle} takes ${usd(payout)} test USDC.\n\nA real 1v1 clash, settled on Solana devnet: ${rec.settle.url}\n\nPlay: https://play.clashy.fun`
  : `${A.handle} called ${rec.coin} ${sideOf(A)}. ${B.handle} called ${sideOf(B)}.\n${rec.lenSecs} seconds later: a dead heat, both stakes back.\n\nA real 1v1 clash, settled on Solana devnet: ${rec.settle.url}\n\nPlay: https://play.clashy.fun`;
writeFileSync(join(OUT, 'caption.txt'), `${caption}\n`);
copyFileSync(join(RUN, 'record.json'), join(OUT, 'record.json'));
console.log(`CLIP=${clip}`);
