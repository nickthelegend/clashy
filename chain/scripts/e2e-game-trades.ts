// End to end on devnet (or the local stack): plays one game per engine that trades, in the real web app, and checks
// that each round's trade settled on chain the way the app says.
//
// Needs: the program with game trades deployed, the desk open (scripts/desk-setup.ts), the relay running in dev-open
// mode (CLASHY_RELAY_DEV_OPEN=1, loopback only), and the devnet web build served on :8098
// (cd app && node scripts/serve-web.mjs 8098 dist-devwallet). Then, from chain/ with .devnet.env sourced:
//   npx tsx scripts/e2e-game-trades.ts [game ids…]     → evidence/e2e-game-trades-<date>.log
// Test USDC: since Nov 28 the mint authority is the hosted faucet's key, so fund from a wallet holding test USDC:
//   unset CLASHY_FAUCET; CLASHY_TEST_USDC_FROM=.keys/devnet-deployer.json
//
// The player is a fresh device test wallet with 200 test USDC (CLASHY_E2E_USDC to change; what is left goes back to the bank at the end)
// and 0 SOL (the sponsor pays every fee), loaded into the
// browser the same way the app stores its device wallet. Every check reads the chain, never the page alone.
import { appendFileSync } from 'node:fs';
import { chromium, type Page } from 'playwright';
import { P, PublicKey, USDC, base, baseProgram, programFor, returnUsdc, sleep, sponsor, usdcOf, usdcPlayer, lamports } from '../tests/common.ts';
import { HOSTED, HOSTED_APP, HOSTED_RELAY, useHostedRelay } from './e2e-hosted.ts';

// CLASHY_E2E_HOSTED_RELAY=1: through the hosted relay with a SIWS sign-in, at origin play.clashy.fun (scripts/e2e-hosted.ts)
const APP = process.env.CLASHY_APP_URL ?? (HOSTED ? HOSTED_APP : 'http://127.0.0.1:8098');
// one game per engine that can trade on a round (docs/GAME-TRADES.md); Close Enough and More or Less are practice only
const GAMES = process.argv.slice(2).length ? process.argv.slice(2) : [
  'micro-scalp', 'range-break', 'target-tap', 'liq-line', 'safe-zone', 'hot-streak', 'knockout', 'flip',
  'pyramid', 'exit-plan', 'path-pick', 'price-tower', 'move-roulette',
];
// games whose round trades only for some picks: Path Pick needs a straight path (a turning one has no single direction
// at the bell), Move Roulette one end slot (BIG JUMP = "ends above"; a middle slot alone has no single position)
const STEPS: Record<string, RegExp[]> = {
  'path-pick': [/^UP · UP(?! ·)/, /^Lock path/],
  'move-roulette': [/^BIG JUMP/, /^Spin/],
};
const LOG = process.env.E2E_LOG ?? new URL(`../evidence/e2e-game-trades-${new Date().toISOString().slice(0, 10)}.log`, import.meta.url);
const log = (m: string) => { console.log(m); appendFileSync(LOG, `${m}\n`); };

const player = await usdcPlayer(Number(process.env.CLASHY_E2E_USDC ?? 200) * USDC); // 13 rounds at $5 need at most 65, but a new player's on-chain daily limit is 50 USDC: run the last games with a fresh player
await programFor(player).methods.initPlayer().accountsPartial({ owner: player.publicKey, payer: sponsor.publicKey }).rpc();
const name = `e2e_${player.publicKey.toBase58().slice(0, 8).toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
await programFor(player).methods.createProfile(name, 0).accountsPartial({ owner: player.publicKey, payer: sponsor.publicKey, handle: P.handle(name) }).rpc();
log(`${new Date().toISOString()} player ${player.publicKey.toBase58()} @${name} · ${(await usdcOf(player.publicKey)) / USDC} USDC · app ${APP}${HOSTED ? ` · relay ${HOSTED_RELAY} (SIWS sign-in)` : ''}`);

const tradesOf = async () => (await baseProgram.account.gameTrade.all([{ memcmp: { offset: 8, bytes: player.publicKey.toBase58() } }]))
  .map((x) => ({ key: x.publicKey, t: x.account }));

const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
await ctx.addInitScript(([key, secret]) => {
  localStorage.setItem(key, secret);
  localStorage.setItem('clashy:onboarded', '1');
  // the player has already confirmed the 18+ line once (the money gate, src/ui/money-gate.tsx, since c49363e)
  localStorage.setItem('clashy:age18:v1', JSON.stringify({ version: 'age18-money-v1', at: Date.now() }));
  const g = Storage.prototype.getItem;
  Storage.prototype.getItem = function (k: string) { return String(k).startsWith('clashy:tour:') ? '1' : g.call(this, k); };
}, ['clashy:chain:wallet', JSON.stringify([...player.secretKey])] as const);
const relayCalls: string[] = [];
if (HOSTED) await useHostedRelay(ctx, player, (m, path, status, error) => { if (m === 'POST') relayCalls.push(`${path} ${status}${error ? ` (${error})` : ''}`); });

/** Presses the first enabled button whose text matches, skipping the buttons (by position) already pressed this round,
 *  so a game that wants two picks (Price Tower's lanes, More or Less's lines) gets two different ones. */
async function press(p: Page, re: RegExp, skip: number[] = []) {
  const at = await p.evaluate(([s, f, sk]) => {
    const r = new RegExp(s, f);
    const all = Array.from(document.querySelectorAll('[role=button],[tabindex="0"]'));
    const i = all.findIndex((x, j) => !sk.includes(j) && x.getAttribute('aria-disabled') !== 'true' && r.test(((x as HTMLElement).innerText || '').replace(/\s+/g, ' ').trim()));
    if (i < 0) return null;
    const e = all[i]!;
    e.scrollIntoView({ block: 'center' });
    const b = e.getBoundingClientRect();
    return [b.x + b.width / 2, b.y + b.height / 2, i];
  }, [re.source, re.flags, skip] as const);
  if (!at) return null;
  await p.mouse.click(at[0]!, at[1]!);
  return at[2]!;
}

const results: { id: string; ok: boolean; why: string }[] = [];
for (const id of GAMES) {
  const before = new Set((await tradesOf()).map((x) => x.key.toBase58()));
  const p = await ctx.newPage();
  try {
    await p.goto(`${APP}/games/${id}`, { waitUntil: 'domcontentloaded' });
    await p.waitForFunction(() => document.body.innerText.length > 200, null, { timeout: 20_000 });
    await sleep(2_500);
    await press(p, /^\$5$/);
    // play like a player: the first call button, then a lock/go button if the game has one (up to 4 presses)
    const steps: number[] = [];
    for (const re of STEPS[id] ?? []) {
      const hit = await press(p, re, steps);
      if (hit === null) { log(`${id}: no button matching ${re}`); break; }
      steps.push(hit);
      await sleep(1_200);
    }
    for (let i = 0; i < 4 && !STEPS[id] && !(await p.evaluate(() => !!document.querySelector('[data-testid="round-strip"]'))); i++) {
      // a call (▲, UP, a ▲ target, a lane, a pick), then the game's go button (Go for…, Lock path…, Climb…, Spin…)
      const hit = await press(p, /^(▲|▬|\d+(\.\d+)?× ▲|UP\b|LONG|MORE|STAY|CALM|RISE|Start|Go\b|Lock|Spin|Climb|Call|Ride|Play|Enter|Open|Pick)/i, steps);
      if (hit === null) break;
      steps.push(hit);
      await sleep(1_200);
    }
    // the round's trade strip (TradeStrip, testID round-strip): "ROUND TRADE · DEVNET", the call, then the net once settled
    // (only the trade's own lines: the venue line under it, "Real venue: …", is the Phoenix hedger's, not the trade's)
    const strip = async () => p.evaluate(() => {
      const el = document.querySelector('[data-testid="round-strip"]') as HTMLElement | null;
      if (!el) return '';
      const failed = el.querySelector(':scope > [data-testid="failed-leg"]') ? 'APP FAILED · ' : '';
      return failed + el.innerText.replace(/\s+/g, ' ').split(/ ?Real venue:/)[0]!;
    });
    // wait for the strip to finish: settled (Net), no trade (a reason), or failed
    let s = '';
    const t0 = Date.now();
    while (Date.now() - t0 < 6 * 60_000) {
      s = await strip();
      if (!s && Date.now() - t0 > 30_000) break; // no trade strip at all: the presses didn't start a round
      if (/APP FAILED|Net [+−]|No trade|Practice money|NO VENUE|UNCONFIRMED|can't|isn't|Setup required|Sign in|failed|Error/i.test(s) && !/opening|settling|live on/i.test(s)) break;
      await sleep(2_000);
    }
    // the settled numbers (entry, exit, stake, Paid to you) sit behind the strip's Details toggle
    if (/Net [+−]/.test(s)) {
      const at = await p.evaluate(() => {
        const d = Array.from(document.querySelectorAll('[data-testid="round-strip"] [role=button]')).find((x) => /^Details/.test((x as HTMLElement).innerText.trim()));
        if (!d) return null;
        d.scrollIntoView({ block: 'center' });
        const b = d.getBoundingClientRect();
        return [b.x + b.width / 2, b.y + b.height / 2];
      });
      if (at) await p.mouse.click(at[0]!, at[1]!);
      await sleep(800);
      s = await strip();
    }
    // the chain's own outcome: the round's trade back on Solana and settled (or refunded), whatever the page says
    let fresh = (await tradesOf()).filter((x) => !before.has(x.key.toBase58()));
    for (let i = 0; s && i < 90 && !(fresh.length && fresh[0]!.t.status >= 3); i++) {
      await sleep(2_000);
      fresh = (await tradesOf()).filter((x) => !before.has(x.key.toBase58()));
    }
    if (!fresh.length) { results.push({ id, ok: false, why: `no trade on chain · strip: ${s.slice(0, 160)}` }); log(`${id}: FAIL no trade on chain · ${s.slice(0, 200)}`); continue; }
    const { key, t } = fresh[0]!;
    const settled = t.status === 3;
    const vaultGone = !(await base.getAccountInfo(PublicKey.findProgramAddressSync([Buffer.from('gtvault'), key.toBuffer()], baseProgram.programId)[0]));
    const shown = /Paid to you/.test(s);
    const payoutTxt = (Number(t.payout.toString()) / USDC).toFixed(2);
    const ok = settled && vaultGone && shown && new RegExp(`Paid to you ${payoutTxt.replace('.', '\\.')} (test )?USDC`).test(s);
    results.push({ id, ok, why: ok ? '' : `status ${t.status}, vault closed ${vaultGone}, strip shows payout ${shown}` });
    if (!ok) log(`${id}: app strip: ${s.slice(0, 240)}`);
    if (HOSTED) { log(`${id}: hosted relay POSTs ${relayCalls.join(', ') || 'none'}`); relayCalls.length = 0; }
    log(`${id}: ${ok ? 'PASS' : 'FAIL'} trade ${key.toBase58()} kind ${t.kind} market ${t.market} side ${t.side} lev ${t.lev} entry ${t.entryPrice} exit ${t.exitPrice} payout ${payoutTxt} USDC status ${t.status}`);
  } catch (e) {
    results.push({ id, ok: false, why: (e as Error).message.split('\n')[0]! });
    log(`${id}: ERROR ${(e as Error).message.split('\n')[0]}`);
  } finally { await p.close(); }
}
await browser.close();
const pass = results.filter((r) => r.ok).length;
log(`${new Date().toISOString()} ${pass}/${results.length} games settled a real trade that matches the app · player SOL ${await lamports(player.publicKey)} lamports · USDC ${(await usdcOf(player.publicKey)) / USDC}`);
const back = await returnUsdc(player);
if (back) log(`returned ${back / USDC} test USDC to the bank (CLASHY_TEST_USDC_FROM)`);
process.exit(pass === results.length ? 0 : 1);
