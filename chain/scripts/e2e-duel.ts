// MIT · Copyright (c) 2026 Nivesh Gajengi
// One real 1v1 clash on devnet (or the local stack), played by two device-wallet players in two browser contexts of the
// web app: A opens a $5 crypto clash on /clash, B joins it through its challenge link, MagicBlock VRF rolls the coin,
// A calls UP and B DOWN (sealed in the TEE), the rollup ticks it, and the Magic Action settles it. Then it checks the
// chain: the duel settled, the vault closed, the two stakes add up and the treasury took exactly the configured rake.
//
// Needs what scripts/e2e-game-trades.ts needs (device-wallet web build on :8098, a loopback relay in dev-open mode), then
// from chain/ with .devnet.env sourced:
//   unset CLASHY_FAUCET; CLASHY_TEST_USDC_FROM=.keys/devnet-deployer.json DUEL_LOG=evidence/duel-<date>.log npx tsx scripts/e2e-duel.ts
// Each player gets 10 test USDC and 0 SOL (the sponsor pays every fee). `scripts/devnet-proof.ts <duel>` prints the trail.
import { appendFileSync } from 'node:fs';
import { chromium, type Page } from 'playwright';
import { P, PublicKey, USDC, base, baseProgram, programFor, returnUsdc, sleep, sponsor, usdcOf, usdcPlayer, tokenBalance } from '../tests/common.ts';
import { HOSTED, HOSTED_APP, HOSTED_RELAY, useHostedRelay } from './e2e-hosted.ts';

// CLASHY_E2E_HOSTED_RELAY=1: both players through the hosted relay with their own SIWS sign-in, at origin play.clashy.fun
const APP = process.env.CLASHY_APP_URL ?? (HOSTED ? HOSTED_APP : 'http://127.0.0.1:8098');
const LOG = process.env.DUEL_LOG ?? new URL(`../evidence/duel-${new Date().toISOString().slice(0, 10)}.log`, import.meta.url);
const T0 = Date.now();
const log = (m: string) => { const l = `${new Date().toISOString()} +${((Date.now() - T0) / 1000).toFixed(0)}s ${m}`; console.log(l); appendFileSync(LOG, `${l}\n`); };
const id = Date.now().toString(36).slice(-5);

const cfg = await baseProgram.account.config.fetch(P.config);
const treasuryBefore = await tokenBalance(cfg.treasury);
const rakeBps = Number((cfg as unknown as { rakeBps: number }).rakeBps);
log(`app ${APP}${HOSTED ? ` · relay ${HOSTED_RELAY} (SIWS sign-in per player)` : ''}`);
log(`config rake ${rakeBps} bps · treasury ${cfg.treasury.toBase58()} holds ${treasuryBefore / USDC} USDC`);

async function mkPlayer(name: string) {
  const kp = await usdcPlayer(10 * USDC);
  await programFor(kp).methods.initPlayer().accountsPartial({ owner: kp.publicKey, payer: sponsor.publicKey }).rpc();
  await programFor(kp).methods.createProfile(name, 0).accountsPartial({ owner: kp.publicKey, payer: sponsor.publicKey, handle: P.handle(name) }).rpc();
  log(`player @${name} ${kp.publicKey.toBase58()} · ${(await usdcOf(kp.publicKey)) / USDC} USDC · ${await base.getBalance(kp.publicKey)} lamports`);
  return kp;
}
const A = await mkPlayer(`ana_${id}`);
const B = await mkPlayer(`ben_${id}`);

const browser = await chromium.launch({ channel: 'chrome' });
async function phone(kp: typeof A, tag: string) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addInitScript(([key, secret]) => {
    localStorage.setItem(key, secret);
    localStorage.setItem('clashy:onboarded', '1');
    // the player has already confirmed the 18+ line once (the money gate, src/ui/money-gate.tsx, since c49363e)
    localStorage.setItem('clashy:age18:v1', JSON.stringify({ version: 'age18-money-v1', at: Date.now() }));
    const g = Storage.prototype.getItem;
    Storage.prototype.getItem = function (k: string) { return String(k).startsWith('clashy:tour:') ? '1' : g.call(this, k); };
  }, ['clashy:chain:wallet', JSON.stringify([...kp.secretKey])] as const);
  if (HOSTED) await useHostedRelay(ctx, kp, (m, path, status, error) => { if (m === 'POST') log(`${tag} hosted relay POST ${path} → ${status}${error ? ` ${error}` : ''}`); });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => log(`${tag} pageerror ${String(e).slice(0, 200)}`));
  p.on('console', (m) => { if (m.type() === 'error') log(`${tag} console.error ${m.text().slice(0, 200)}`); });
  return p;
}
const text = async (p: Page) => (await p.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
async function until(p: Page, re: RegExp, ms: number, tag: string) {
  const t = Date.now();
  while (Date.now() - t < ms) { if (re.test(await text(p))) return; await sleep(1000); }
  throw new Error(`${tag}: timed out after ${ms / 1000}s waiting for ${re} · screen: ${(await text(p)).slice(0, 500)}`);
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

const pa = await phone(A, 'A');
const pb = await phone(B, 'B');
let duel: PublicKey | null = null;
let ok = false;
try {
  await pa.goto(`${APP}/clash`, { waitUntil: 'domcontentloaded' });
  await until(pa, /Find a rival · (\$5|5 test USDC)/, 60_000, 'A');
  await sleep(2000);
  if (!(await press(pa, /^Find a rival · (\$5|5 test USDC)$/))) throw new Error('A: no Find a rival button');
  log('A pressed Find a rival · $5');
  await until(pa, /Finding a rival/, 90_000, 'A');
  const k = await pa.evaluate(() => localStorage.getItem('clashy:chain:active'));
  if (!k) throw new Error('A: no active duel in storage');
  duel = new PublicKey(k);
  log(`A opened duel ${duel.toBase58()}`);

  await pb.goto(`${APP}/clash?join=${duel.toBase58()}`, { waitUntil: 'domcontentloaded' });
  await until(pb, /wants a clash/, 60_000, 'B');
  await sleep(2000);
  if (!(await press(pb, /^Clash$/))) throw new Error('B: no Clash (join) button');
  log('B pressed Clash (join)');

  await Promise.all([until(pa, /Where is it in 60 seconds/, 240_000, 'A'), until(pb, /Where is it in 60 seconds/, 240_000, 'B')]);
  const d1 = await baseProgram.account.duel.fetch(duel);
  log(`coin rolled: coin ${d1.coin} · status ${d1.status} · vrfPending ${d1.vrfPending}`);
  await sleep(3000);
  if (!(await press(pa, /^(▲ ?)?UP$/i))) log('A: no UP button found');
  else log('A called UP');
  await sleep(1500);
  if (!(await press(pb, /^(▼ ?)?DOWN$/i))) log('B: no DOWN button found');
  else log('B called DOWN');
  await sleep(3000);
  for (const [p, tag] of [[pa, 'A'], [pb, 'B']] as const) if (await press(p, /^Lock/)) log(`${tag} lock`);

  await Promise.all([until(pa, /LIVE|You (won|lost)|Dead heat|Liquidated/, 300_000, 'A'), until(pb, /LIVE|You (won|lost)|Dead heat|Liquidated/, 300_000, 'B')]);
  log('live on the rollup');
  await Promise.all([until(pa, /You (won|lost)|Dead heat|Liquidated/, 360_000, 'A'), until(pb, /You (won|lost)|Dead heat|Liquidated/, 360_000, 'B')]);
  log(`A screen: ${(await text(pa)).match(/You (won|lost)|Dead heat|Liquidated/)?.[0]} · B screen: ${(await text(pb)).match(/You (won|lost)|Dead heat|Liquidated/)?.[0]}`);
  ok = true;
} catch (e) {
  log(`FAIL ${(e as Error).message}`);
} finally {
  await browser.close();
}
if (duel) {
  // wait for the duel to be home on Solana and settled
  let d: Awaited<ReturnType<typeof baseProgram.account.duel.fetch>> | null = null;
  for (let i = 0; i < 60; i++) {
    const info = await base.getAccountInfo(duel);
    if (info && info.owner.equals(baseProgram.programId)) { d = await baseProgram.account.duel.fetch(duel); if (d.status === 5) break; }
    if (!info) { log('duel account closed on Solana'); break; }
    await sleep(3000);
  }
  if (d) log(`duel on Solana: status ${d.status} winner ${d.winner} coin ${d.coin} pnlBps ${d.pnlBps.join(',')} ko ${d.ko} stake ${Number(d.stake) / USDC}`);
  const vault = await base.getAccountInfo(P.vault(duel));
  const aU = (await usdcOf(A.publicKey)) / USDC, bU = (await usdcOf(B.publicKey)) / USDC;
  const tAfter = await tokenBalance(cfg.treasury);
  log(`after: A ${aU} USDC · B ${bU} USDC · vault ${vault ? 'still open' : 'closed'} · treasury delta ${(tAfter - treasuryBefore) / USDC} USDC · A lamports ${await base.getBalance(A.publicKey)} · B lamports ${await base.getBalance(B.publicKey)}`);
  const settled = d?.status === 5;
  const sum = aU + bU;
  // a settled clash (a win or a tie, audit M-4) pays the pot minus the rake (math.rs split_rake); a split tie may drop a unit
  const rake = settled ? Math.floor((2 * Number(d!.stake) * rakeBps) / 10_000) : 0;
  const pass = settled && ok && Math.abs(Math.round(sum * USDC) - (20 * USDC - rake)) <= 1 && tAfter - treasuryBefore === rake;
  log(`${pass ? 'PASS' : 'FAIL'}: settled ${settled}, A+B = ${sum} USDC (20 in), rake taken ${(tAfter - treasuryBefore) / USDC} (expected ${rake / USDC} at ${rakeBps} bps)`);
  console.log(`DUEL=${duel.toBase58()}`);
}
// each player's leftover test USDC goes back to the bank (CLASHY_TEST_USDC_FROM); a stake still in an unsettled duel's
// vault comes back to the player's account only when it is refunded
for (const [kp, tag] of [[A, 'A'], [B, 'B']] as const) {
  const back = await returnUsdc(kp).catch((e: Error) => { log(`${tag}: return to the bank failed: ${e.message}`); return 0; });
  if (back) log(`returned ${back / USDC} test USDC from ${tag} to the bank`);
}
process.exit(0);
