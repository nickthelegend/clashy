// MIT · Copyright (c) 2026 Nivesh Gajengi
// Clashy watchdog (audit M6: the crank was down for two days and nobody noticed; the sponsor sat under its alert line).
// Every CLASHY_WATCH_EVERY seconds (default 60) it checks, read-only and with no keys:
//   - the relay's /health (up, not paused by its SOL budget) and the sponsor's SOL against CLASHY_SPONSOR_ALERT_SOL;
//   - the crank's /health (or its heartbeat file): prices pushed in the last 30 s, its SOL for fees;
//   - the indexer's and the social server's /health;
//   - on chain: every Solana-side price feed written in the last 60 s (chain time), the keeper's Magic Action escrow;
// and sends what fails to the ops chat (CLASHY_ALERT_TELEGRAM_TOKEN, an alert-only bot, + CLASHY_TG_OPS_CHAT; "Setup required" is
// logged when they are missing), once an hour per problem, plus a note when it recovers.
//
//   npx tsx scripts/watchdog.ts            (loop)
//   npx tsx scripts/watchdog.ts --once     (one pass; exit code 1 if anything is wrong: for cron)
import * as anchor from '@coral-xyz/anchor';
import { Program } from '@coral-xyz/anchor';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { escrowPdaFromEscrowAuthority } from '@magicblock-labs/ephemeral-rollups-sdk';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Clashy } from '../target/types/clashy.ts';
import { alert } from './relay-guard.ts';
try { process.loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url))); } catch { /* no chain/.env */ }

const env = process.env;
const BASE = env.CLASHY_BASE ?? 'http://127.0.0.1:8999';
const RELAY = env.CLASHY_RELAY_URL ?? 'http://127.0.0.1:8790';
const CRANK = env.CLASHY_CRANK_HEALTH_URL ?? 'http://127.0.0.1:8789';
const INDEXER = env.CLASHY_INDEXER_HEALTH_URL ?? '';
const SOCIAL = env.CLASHY_SOCIAL_URL ?? '';
const HEARTBEAT = env.CLASHY_CRANK_HEARTBEAT ?? fileURLToPath(new URL('../.localnet/crank-heartbeat.json', import.meta.url));
const SPONSOR_ALERT_SOL = Number(env.CLASHY_SPONSOR_ALERT_SOL ?? 1);
const CRANK_ALERT_SOL = Number(env.CLASHY_CRANK_ALERT_SOL ?? 0.05);
const ESCROW_ALERT_SOL = Number(env.CLASHY_KEEPER_ALERT_SOL ?? 0.05);
const EVERY = Math.max(15, Number(env.CLASHY_WATCH_EVERY ?? 60)) * 1000;

const idl = JSON.parse(readFileSync(new URL('../target/idl/clashy.json', import.meta.url), 'utf8')) as Clashy;
const base = new Connection(BASE, 'confirmed');
const baseP = new Program<Clashy>(idl, new anchor.AnchorProvider(base, new anchor.Wallet(Keypair.generate()), { commitment: 'confirmed' }));
const pda = (...s: Buffer[]) => PublicKey.findProgramAddressSync(s, baseP.programId)[0];

type Check = { key: string; ok: boolean; detail: string };
async function getJson(url: string): Promise<{ status: number; body: Record<string, unknown> | null; error?: string }> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(8_000) });
    return { status: r.status, body: (await r.json().catch(() => null)) as Record<string, unknown> | null };
  } catch (e) { return { status: 0, body: null, error: (e as Error).message }; }
}

export async function checks(): Promise<Check[]> {
  const out: Check[] = [];
  // relay
  const relay = await getJson(`${RELAY}/health`);
  if (relay.status === 0) out.push({ key: 'relay-down', ok: false, detail: `relay unreachable at ${RELAY}: ${relay.error}` });
  else {
    out.push({ key: 'relay-paused', ok: relay.status === 200, detail: relay.status === 200 ? 'relay paying' : `relay paused: ${String(relay.body?.paused ?? relay.status)}` });
    const sol = Number(relay.body?.sponsorSol ?? NaN);
    out.push({ key: 'sponsor-low', ok: sol >= SPONSOR_ALERT_SOL, detail: `sponsor holds ${sol.toFixed(3)} SOL (alert under ${SPONSOR_ALERT_SOL})` });
  }
  // crank: its endpoint, else its heartbeat file
  let crank = (await getJson(`${CRANK}/health`)).body;
  if (!crank && existsSync(HEARTBEAT)) {
    try {
      const hb = JSON.parse(readFileSync(HEARTBEAT, 'utf8')) as Record<string, unknown>;
      const age = (Date.now() - Date.parse(String(hb.at))) / 1000;
      crank = age < 90 ? hb : { ...hb, ok: false, pushAgeSecs: Math.round(age) };
    } catch { crank = null; }
  }
  if (!crank) out.push({ key: 'crank-down', ok: false, detail: `crank unreachable at ${CRANK} and no fresh heartbeat in ${HEARTBEAT}` });
  else {
    out.push({ key: 'crank-stale', ok: crank.ok === true, detail: `crank last pushed ${String(crank.pushAgeSecs ?? '?')} s ago${crank.lastError ? ` (last error: ${String(crank.lastError)})` : ''}` });
    const sol = Number(crank.crankSol ?? NaN);
    out.push({ key: 'crank-low', ok: sol >= CRANK_ALERT_SOL, detail: `crank key holds ${sol.toFixed(3)} SOL (alert under ${CRANK_ALERT_SOL})` });
    const src = crank.sources as { refused?: number; lastRefusal?: string } | undefined;
    if (src?.lastRefusal) out.push({ key: 'price-sources', ok: Date.now() - Date.parse(src.lastRefusal.split(' ')[0]) > EVERY * 2, detail: `price sources disagreed: ${src.lastRefusal}` });
  }
  for (const [key, url] of [['indexer-down', INDEXER], ['social-down', SOCIAL]] as const) {
    if (!url) continue;
    const r = await getJson(`${url}/health`);
    out.push({ key, ok: r.status === 200, detail: r.status === 200 ? `${key.split('-')[0]} ok` : `${key.split('-')[0]} unhealthy (${r.status || r.error}): ${JSON.stringify(r.body ?? {}).slice(0, 200)}` });
  }
  // on chain: the Solana-side feeds the crank writes every 5 s, and the keeper's Magic Action escrow
  try {
    const clock = await base.getAccountInfo(new PublicKey('SysvarC1ock11111111111111111111111111111111'), 'confirmed');
    const now = Number(clock!.data.readBigInt64LE(32));
    const cfg = await baseP.account.config.fetch(pda(Buffer.from('config')));
    const stale: string[] = [];
    for (let i = 0; i < cfg.coinCount; i++) {
      const f = await baseP.account.priceFeed.fetch(pda(Buffer.from('bfeed'), Buffer.from([i]))).catch(() => null);
      if (f && now - f.updatedAt.toNumber() > 60) stale.push(`${Buffer.from(cfg.coins[i].symbol).toString('utf8').replace(/\0+$/, '')} ${now - f.updatedAt.toNumber()} s`);
    }
    out.push({ key: 'feeds-stale', ok: !stale.length, detail: stale.length ? `Solana-side prices stale: ${stale.join(', ')}` : 'feeds fresh' });
    const keeper = pda(Buffer.from('keeper'));
    if (await base.getAccountInfo(keeper)) {
      const escrow = (await base.getBalance(escrowPdaFromEscrowAuthority(keeper, 255))) / 1e9;
      out.push({ key: 'keeper-escrow-low', ok: escrow >= ESCROW_ALERT_SOL, detail: `keeper action escrow holds ${escrow.toFixed(3)} SOL (alert under ${ESCROW_ALERT_SOL})` });
    }
    const guard = await baseP.account.guard.fetch(pda(Buffer.from('guard'))).catch(() => null);
    if (!guard) out.push({ key: 'guard-missing', ok: false, detail: 'the program has no admin guard yet: run init_guard (docs/MAINNET.md)' });
    else for (const c of guard.changes) {
      // a queued admin change is public on chain; the ops chat hears about it the day it is queued, not when it lands
      if (c.kind !== 0) out.push({ key: `change-${c.kind}-${c.index}-${c.eta.toString()}`, ok: false, detail: `admin change kind ${c.kind} (index ${c.index}) queued, lands ${new Date(c.eta.toNumber() * 1000).toISOString()}` });
    }
  } catch (e) {
    out.push({ key: 'chain-unreachable', ok: false, detail: `cannot read the program on ${BASE}: ${(e as Error).message.split('\n')[0]}` });
  }
  return out;
}

const failing = new Set<string>();
async function pass() {
  const res = await checks();
  for (const c of res) {
    if (!c.ok) { failing.add(c.key); await alert(c.key, c.detail); }
    else if (failing.delete(c.key)) await alert(`${c.key}-ok-${Date.now()}`, `recovered: ${c.detail}`);
  }
  const bad = res.filter((c) => !c.ok);
  console.log(`${new Date().toISOString()} watchdog: ${bad.length ? bad.map((c) => c.detail).join(' | ') : `all ${res.length} checks ok`}`);
  return bad.length;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop()!)) {
  if (process.argv.includes('--once')) process.exit((await pass()) ? 1 : 0);
  for (;;) {
    await pass().catch((e: Error) => console.error(`watchdog: ${e.message}`));
    await new Promise((r) => setTimeout(r, EVERY));
  }
}
