// MIT · Copyright (c) 2026 Nivesh Gajengi
// Round 4 (R4-4) on the hosted relay: two real requests a cheater could send, each expected to be refused before the
// relay signs anything.
//   1. A second, throwaway wallet signs in (SIWS, the same message a wallet app signs) and asks the relay to sponsor a
//      sponsor-only step (cancel_trade, no player signs it) on another player's trade. Expected: 403 "… is not yours".
//      The trade must already be settled, so even a relay without the guard could not move its money: the chain would
//      refuse the cancel (that would come back as 422, not 403).
//   2. The same throwaway wallet signs its own init_player with a compute-unit price of 145,000 micro-lamports a unit.
//      Expected: 400 "compute budget: only a capped unit limit and price" (the cap is 1,000).
// The throwaway wallet holds nothing and is never funded. From chain/ with .devnet.env sourced:
//   npx tsx scripts/e2e-relay-guard-hosted.ts <a settled trade of another player> → evidence/relay-guard-<date>.log
import { appendFileSync } from 'node:fs';
import { ComputeBudgetProgram, Keypair, PublicKey, Transaction } from '@solana/web3.js';
import { base, baseProgram, usdcAta } from '../tests/common.ts';
import { HOSTED_APP, HOSTED_RELAY, siwsToken } from './e2e-hosted.ts';

const LOG = process.env.GUARD_LOG ?? new URL(`../evidence/relay-guard-${new Date().toISOString().slice(0, 10)}.log`, import.meta.url);
const log = (m: string) => { const l = `${new Date().toISOString()} ${m}`; console.log(l); appendFileSync(LOG, `${l}\n`); };
const victimTrade = new PublicKey(process.argv[2] ?? (() => { throw new Error('usage: e2e-relay-guard-hosted.ts <settled trade of another player>'); })());

const info = await fetch(`${HOSTED_RELAY}/info`).then((r) => r.json()) as { sponsor: string; authRequired?: boolean; siws?: { domain: string } };
if (!info.authRequired || info.siws?.domain !== 'play.clashy.fun') throw new Error(`${HOSTED_RELAY} is not the signed-in hosted relay: ${JSON.stringify(info)}`);
const hostedSponsor = new PublicKey(info.sponsor);
const health = await fetch(`${HOSTED_RELAY}/health`).then((r) => r.json()) as { commit?: string };
log(`relay ${HOSTED_RELAY} · commit ${health.commit ?? '?'} · sponsor ${hostedSponsor.toBase58()}`);

const thrower = Keypair.generate();
const token = siwsToken(thrower);
log(`throwaway wallet ${thrower.publicKey.toBase58()} signed in (SIWS, domain play.clashy.fun, solana:devnet); 0 SOL, 0 USDC, never funded`);

async function post(what: string, tx: Transaction) {
  const r = await fetch(`${HOSTED_RELAY}/relay`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: HOSTED_APP, authorization: `Bearer ${token}` },
    body: JSON.stringify({ tx: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'), layer: 'base' }),
  });
  const body = await r.json().catch(() => ({})) as { error?: string; sig?: string };
  log(`${what}: POST /relay → ${r.status} ${body.error ? JSON.stringify(body.error) : JSON.stringify(body)}`);
  return { status: r.status, error: body.error ?? '', sig: body.sig };
}

let ok = true;
// 1. a sponsor-only step on someone else's trade
const t = await baseProgram.account.gameTrade.fetch(victimTrade);
if (t.player.equals(thrower.publicKey)) throw new Error('the trade must be another player\'s');
if (t.status !== 3) throw new Error(`pick a settled trade (status 3): ${victimTrade.toBase58()} has status ${t.status}`);
log(`victim trade ${victimTrade.toBase58()} · player ${t.player.toBase58()} · status ${t.status} (settled)`);
const { blockhash } = await base.getLatestBlockhash('confirmed');
const cancel = new Transaction({ feePayer: hostedSponsor, recentBlockhash: blockhash }).add(
  await baseProgram.methods.cancelTrade().accountsPartial({ trade: victimTrade, playerUsdc: usdcAta(t.player), rentPayer: t.rentPayer }).instruction(),
);
const a = await post('cancel_trade on the victim\'s trade, signed in as the throwaway wallet', cancel);
const aOk = a.status === 403 && /not yours/.test(a.error) && !a.sig;
log(`check 1 (sponsor-only step bound to the signed-in wallet): ${aOk ? 'PASS' : 'FAIL'} (expected 403 "… is not yours")`);
ok &&= aOk;

// 2. a compute-unit price over the cap on the wallet's own, otherwise honest, transaction
const init = new Transaction({ feePayer: hostedSponsor, recentBlockhash: blockhash }).add(
  ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 145_000 }),
  await baseProgram.methods.initPlayer().accountsPartial({ owner: thrower.publicKey, payer: hostedSponsor }).instruction(),
);
init.partialSign(thrower);
const b = await post('init_player for the throwaway wallet with compute-unit price 145,000 µlamports/CU', init);
const bOk = b.status === 400 && /compute budget/.test(b.error) && !b.sig;
log(`check 2 (compute-unit price capped at 1,000): ${bOk ? 'PASS' : 'FAIL'} (expected 400 "compute budget: only a capped unit limit and price")`);
ok &&= bOk;

const landed = await base.getAccountInfo(PublicKey.findProgramAddressSync([Buffer.from('player'), thrower.publicKey.toBuffer()], baseProgram.programId)[0]);
log(`throwaway wallet's player account on chain: ${landed ? 'EXISTS (the relay sponsored it)' : 'none (nothing was sponsored)'} · victim trade status now ${(await baseProgram.account.gameTrade.fetch(victimTrade)).status}`);
process.exit(ok && !landed ? 0 : 1);
