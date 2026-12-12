// MIT · Copyright (c) 2026 Nivesh Gajengi
// Clashy watchdog: checks production every minute and alerts the founders' ops chat on Telegram when a check starts
// failing and again when it recovers (no repeats in between). Without a token it logs only. Read-only: it signs nothing.
//
//   CLASHY_ALERT_TELEGRAM_TOKEN + CLASHY_TG_OPS_CHAT   where alerts go (optional; logs only without them). An alert-only
//     bot's token, not ClashyBot's public CLASHY_TELEGRAM_TOKEN (judge 3 round 6, N6-L2: the watch and the relay never
//     hold the public bot's token)
//   CLASHY_WATCH_WALLETS   "crank=Pubkey,sponsor=Pubkey,..." hot wallets to keep funded
//   CLASHY_WATCH_MIN_SOL   alert below this balance (default 0.3)
//   CLASHY_WATCH_URLS      "app=https://…,relay=https://…/info,…" (GET must answer 2xx)
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PublicKey, LAMPORTS_PER_SOL } from '@solana/web3.js';
import * as chain from './chain.ts';
import { Telegram, esc } from './telegram.ts';

const EVERY_MS = Number(process.env.CLASHY_WATCH_EVERY_MS ?? 60_000);
const MIN_SOL = Number(process.env.CLASHY_WATCH_MIN_SOL ?? 0.3);
const STALE_PRICE_SECS = 60;
const STUCK_AFTER_SECS = 300; // the crank's backup voids at bell + 120 s; anything past 5 min means the backup failed
const DATA = process.env.CLASHY_BOT_DATA ?? fileURLToPath(new URL('../data', import.meta.url));
const pairs = (s: string | undefined) => (s ?? '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => { const i = x.indexOf('='); return [x.slice(0, i), x.slice(i + 1)] as const; });
const WALLETS = pairs(process.env.CLASHY_WATCH_WALLETS);
const URLS = pairs(process.env.CLASHY_WATCH_URLS ?? 'app=https://play.clashy.fun,site=https://clashy.fun,relay=https://clashy-relay.201-18-198-162.sslip.io/info,social=https://clashy-social.201-18-198-162.sslip.io/health,hedger=https://clashy-phoenix.201-18-198-162.sslip.io/status');
// the commit the image was built from (bot/Dockerfile GIT_SHA), so the log and watch.json say which code is watching
const COMMIT = process.env.CLASHY_GIT_SHA || null;
const token = process.env.CLASHY_ALERT_TELEGRAM_TOKEN, ops = process.env.CLASHY_TG_OPS_CHAT;
const tg = token && ops ? new Telegram(token) : null;
mkdirSync(DATA, { recursive: true });

export type Check = { name: string; ok: boolean; detail: string };

export async function runChecks(): Promise<Check[]> {
  const out: Check[] = [];
  const now = Date.now() / 1000;
  try {
    const p = await chain.prices();
    const age = p.length ? Math.max(...p.map((x) => x.ageSecs)) : Infinity;
    out.push({ name: 'price crank', ok: p.length === chain.COINS.length && age < STALE_PRICE_SECS, detail: p.length ? `oldest feed ${age}s` : 'no feeds' });
  } catch (e) { out.push({ name: 'price crank', ok: false, detail: (e as Error).message }); }
  try {
    const acc = chain.program.account as any;
    const [duels, trades] = await Promise.all([acc.duel.all(), acc.gameTrade.all()]);
    const stuckDuels = duels.filter(({ account: d }: any) => d.status === 3 && Number(d.startTs) > 0 && now > Number(d.startTs) + d.lenSecs + STUCK_AFTER_SECS);
    const stuckTrades = trades.filter(({ account: t }: any) => (t.status === 1 && now > Number(t.startTs) + t.lenSecs + STUCK_AFTER_SECS) || (t.status === 0 && now > Number(t.openedAt) + STUCK_AFTER_SECS));
    const n = stuckDuels.length + stuckTrades.length;
    out.push({ name: 'stuck rounds', ok: n === 0, detail: n ? `${stuckDuels.length} duels, ${stuckTrades.length} game trades past bell + ${STUCK_AFTER_SECS}s (run scripts/sweep-trades.ts)` : 'none' });
  } catch (e) { out.push({ name: 'stuck rounds', ok: false, detail: (e as Error).message }); }
  for (const [name, key] of WALLETS) {
    try {
      const sol = (await chain.connection.getBalance(new PublicKey(key))) / LAMPORTS_PER_SOL;
      out.push({ name: `${name} wallet`, ok: sol >= MIN_SOL, detail: `${sol.toFixed(3)} SOL (min ${MIN_SOL})` });
    } catch (e) { out.push({ name: `${name} wallet`, ok: false, detail: (e as Error).message }); }
  }
  for (const [name, url] of URLS) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      let detail = `HTTP ${r.status}`, ok = r.ok;
      if (ok && name === 'hedger') { const h = await r.json(); ok = !h.setupRequired && !h.lastError; detail = h.lastError ?? h.setupRequired ?? `${h.mode}, ${h.open} open`; }
      out.push({ name, ok, detail });
    } catch (e) { out.push({ name, ok: false, detail: (e as Error).message }); }
  }
  return out;
}

const was = new Map<string, boolean>();
async function tick() {
  const checks = await runChecks();
  writeFileSync(`${DATA}/watch.json`, JSON.stringify({ at: new Date().toISOString(), commit: COMMIT, idlInstructions: chain.IDL_INSTRUCTIONS, checks }, null, 1));
  const changed = checks.filter((c) => was.has(c.name) ? was.get(c.name) !== c.ok : !c.ok);
  for (const c of checks) was.set(c.name, c.ok);
  const bad = checks.filter((c) => !c.ok);
  console.log(`[watch] ${new Date().toISOString()} ${bad.length ? `${bad.length} failing: ${bad.map((c) => `${c.name} (${c.detail})`).join('; ')}` : `all ${checks.length} ok`}`);
  if (!changed.length || !tg) return;
  const text = changed.map((c) => `${c.ok ? '✅ <b>Recovered</b>' : '🚨 <b>Down</b>'} ${esc(c.name)}: ${esc(c.detail)}`).join('\n');
  await tg.send(ops!, { text }).catch((e) => console.error(`[watch] alert not sent: ${e.message}`));
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('watch.ts')) {
  console.log(`[watch] commit ${COMMIT ?? 'unstamped'} · IDL ${chain.IDL_INSTRUCTIONS} instructions · every ${EVERY_MS / 1000}s · ${WALLETS.length} wallets · ${URLS.length} URLs · alerts ${tg ? 'to Telegram' : 'off (log only: set CLASHY_ALERT_TELEGRAM_TOKEN and CLASHY_TG_OPS_CHAT)'}`);
  for (;;) { await tick().catch((e) => console.error(`[watch] ${e.message}`)); await new Promise((r) => setTimeout(r, EVERY_MS)); }
}
