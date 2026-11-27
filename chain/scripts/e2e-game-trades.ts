// End to end on devnet (or the local stack): plays one game per engine that trades, in the real web app, and checks
// that each round's trade settled on chain the way the app says.
//
// Needs: the program with game trades deployed, the desk open (scripts/desk-setup.ts), the relay running in dev-open
// mode (CLASHY_RELAY_DEV_OPEN=1, loopback only), and the devnet web build served on :8098
// (cd app && node scripts/serve-web.mjs 8098 dist-devwallet). Then, from chain/ with .devnet.env sourced:
//   npx tsx scripts/e2e-game-trades.ts [game ids…]     → evidence/e2e-game-trades-<date>.log
//
// The player is a fresh device test wallet with 200 test USDC and 0 SOL (the sponsor pays every fee), loaded into the
// browser the same way the app stores its device wallet. Every check reads the chain, never the page alone.
import { appendFileSync } from 'node:fs';
import { chromium, type Page } from 'playwright';
import { P, PublicKey, USDC, base, baseProgram, programFor, sleep, sponsor, usdcOf, usdcPlayer, lamports } from '../tests/common.ts';

const APP = process.env.CLASHY_APP_URL ?? 'http://127.0.0.1:8098';
// one game per engine that can trade on every round (docs/GAME-TRADES.md), plus a single More or Less line
const GAMES = process.argv.slice(2).length ? process.argv.slice(2) : [
  'micro-scalp', 'range-break', 'target-tap', 'liq-line', 'safe-zone', 'price-is-close', 'hot-streak', 'knockout', 'flip',
  'pyramid', 'exit-plan', 'path-pick', 'price-tower', 'move-roulette', 'more-or-less',
];
const LOG = new URL(`../evidence/e2e-game-trades-${new Date().toISOString().slice(0, 10)}.log`, import.meta.url);
const log = (m: string) => { console.log(m); appendFileSync(LOG, `${m}\n`); };

const player = await usdcPlayer(200 * USDC);
await programFor(player).methods.initPlayer().accountsPartial({ owner: player.publicKey, payer: sponsor.publicKey }).rpc();
const name = `e2e_${player.publicKey.toBase58().slice(0, 8).toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
await programFor(player).methods.createProfile(name, 0).accountsPartial({ owner: player.publicKey, payer: sponsor.publicKey, handle: P.handle(name) }).rpc();
log(`${new Date().toISOString()} player ${player.publicKey.toBase58()} @${name} · ${(await usdcOf(player.publicKey)) / USDC} USDC · app ${APP}`);

const tradesOf = async () => (await baseProgram.account.gameTrade.all([{ memcmp: { offset: 8, bytes: player.publicKey.toBase58() } }]))
  .map((x) => ({ key: x.publicKey, t: x.account }));

const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
await ctx.addInitScript(([key, secret]) => {
  localStorage.setItem(key, secret);
  localStorage.setItem('clashy:onboarded', '1');
  const g = Storage.prototype.getItem;
  Storage.prototype.getItem = function (k: string) { return String(k).startsWith('clashy:tour:') ? '1' : g.call(this, k); };
}, ['clashy:chain:wallet', JSON.stringify([...player.secretKey])] as const);

/** Presses the first enabled button whose text matches. */
async function press(p: Page, re: RegExp) {
  const at = await p.evaluate(([s, f]) => {
    const r = new RegExp(s, f);
    const e = Array.from(document.querySelectorAll('[role=button],[tabindex="0"]')).find((x) => x.getAttribute('aria-disabled') !== 'true' && r.test(((x as HTMLElement).innerText || '').replace(/\s+/g, ' ').trim()));
    if (!e) return null;
    e.scrollIntoView({ block: 'center' });
    const b = e.getBoundingClientRect();
    return [b.x + b.width / 2, b.y + b.height / 2];
  }, [re.source, re.flags] as const);
  if (!at) return false;
  await p.mouse.click(at[0]!, at[1]!);
  return true;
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
    const steps: string[] = [];
    for (let i = 0; i < 4 && !(await p.evaluate(() => document.body.innerText.includes('REAL TRADE'))); i++) {
      const hit = await press(p, /^(▲|UP\b|LONG|MORE|STAY|CALM|RISE|Start|Go$|Lock|Spin|Climb|Call|Ride|Play|Enter|Open|Pick)/i);
      if (!hit) break;
      steps.push(String(i));
      await sleep(1_200);
    }
    const strip = async () => p.evaluate(() => {
      const t = document.body.innerText;
      const i = t.indexOf('REAL TRADE');
      return i < 0 ? '' : t.slice(i, i + 400).replace(/\s+/g, ' ');
    });
    // wait for the strip to finish: settled (Paid to you), no trade (a reason), or failed
    let s = '';
    const t0 = Date.now();
    while (Date.now() - t0 < 6 * 60_000) {
      s = await strip();
      if (/Paid to you|No trade|can't|isn't|Setup required|Sign in|failed|Error/i.test(s) && !/opening|settling|live on/i.test(s)) break;
      await sleep(2_000);
    }
    const fresh = (await tradesOf()).filter((x) => !before.has(x.key.toBase58()));
    if (!fresh.length) { results.push({ id, ok: false, why: `no trade on chain · strip: ${s.slice(0, 160)}` }); log(`${id}: FAIL no trade on chain · ${s.slice(0, 200)}`); continue; }
    const { key, t } = fresh[0]!;
    const settled = t.status === 3;
    const vaultGone = !(await base.getAccountInfo(PublicKey.findProgramAddressSync([Buffer.from('gtvault'), key.toBuffer()], baseProgram.programId)[0]));
    const shown = /Paid to you/.test(s);
    const payoutTxt = (Number(t.payout.toString()) / USDC).toFixed(2);
    const ok = settled && vaultGone && shown && s.includes(`Paid to you ${payoutTxt} USDC`);
    results.push({ id, ok, why: ok ? '' : `status ${t.status}, vault closed ${vaultGone}, strip shows payout ${shown}` });
    log(`${id}: ${ok ? 'PASS' : 'FAIL'} trade ${key.toBase58()} kind ${t.kind} market ${t.market} side ${t.side} lev ${t.lev} entry ${t.entryPrice} exit ${t.exitPrice} payout ${payoutTxt} USDC status ${t.status}`);
  } catch (e) {
    results.push({ id, ok: false, why: (e as Error).message.split('\n')[0]! });
    log(`${id}: ERROR ${(e as Error).message.split('\n')[0]}`);
  } finally { await p.close(); }
}
await browser.close();
const pass = results.filter((r) => r.ok).length;
log(`${new Date().toISOString()} ${pass}/${results.length} games settled a real trade that matches the app · player SOL ${await lamports(player.publicKey)} lamports · USDC ${(await usdcOf(player.publicKey)) / USDC}`);
process.exit(pass === results.length ? 0 : 1);
