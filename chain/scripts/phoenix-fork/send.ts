// MIT · Copyright (c) 2026 Nivesh Gajengi
// Phoenix on a LOCAL mainnet fork, step 2 of 2: register -> deposit 50 USDC -> the hedge's market buy -> reduce-only
// close, as real transactions on the local validator only (refuses mainnet). Writes ../../docs/proof/phoenix-fork.json.
import fs from 'node:fs';
const PROOF = `${process.env.PHOENIX_FORK_DIR}/../../docs/proof/phoenix-fork.json`;
process.chdir(process.env.PHOENIX_FORK_DIR!);
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
import * as R from '@ellipsis-labs/rise';
const URL = 'http://127.0.0.1:8960';
const c = new Connection(URL, 'confirmed');
if ((await c.getGenesisHash()) === '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d') throw new Error('refusing: this is mainnet');
const kp = (f: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f, 'utf8'))));
const trader = kp('trader.json'), onb = kp('onboarder.json'), player = kp('player.json');
const meta = JSON.parse(fs.readFileSync('meta.json', 'utf8'));
const flows = JSON.parse(fs.readFileSync('flows.json', 'utf8'));
const de = (ixs: any[]) => ixs.map(i => new TransactionInstruction({ programId: new PublicKey(i.programId), data: Buffer.from(i.data, 'base64'), keys: i.keys.map((k: any) => ({ ...k, pubkey: new PublicKey(k.pubkey) })) }));
const lrs = await c.getAccountInfo(new PublicKey('SysvarLastRestartS1ot1111111111111111111111'));
console.log('fork slot', await c.getSlot(), 'LastRestartSlot sysvar', lrs ? Buffer.from(lrs.data).readBigUInt64LE(0) : 'none');
for (const k of [trader.publicKey, onb.publicKey, player.publicKey]) { const s = await c.requestAirdrop(k, 2e9); await c.confirmTransaction(s, 'confirmed'); }
const traderState = async (pda = meta.traderPda) => {
  const a = await c.getAccountInfo(new PublicKey(pda)); if (!a) return 'no trader account';
  const t: any = R.decodeTrader(a.data);
  return JSON.stringify({ authority: t.authority, collateralQuoteLots: t.state.quoteLotCollateral, flags: t.state.flags, positions: t.positions.entries }, (_k, v) => typeof v === 'bigint' ? v.toString() : v);
};
const usdc = async () => (await c.getTokenAccountBalance(new PublicKey(meta.ata)).catch(() => ({ value: { uiAmountString: '?' } }))).value.uiAmountString;
async function step(name: string, ixs: TransactionInstruction[], signers: Keypair[]) {
  const { blockhash } = await c.getLatestBlockhash('confirmed');
  const msg = new TransactionMessage({ payerKey: trader.publicKey, recentBlockhash: blockhash, instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }), ...ixs] }).compileToV0Message();
  const tx = new VersionedTransaction(msg); tx.sign(signers);
  try {
    const sig = await c.sendTransaction(tx, { skipPreflight: true });
    const conf = await c.confirmTransaction(sig, 'confirmed');
    const got = await c.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
    const logs = got?.meta?.logMessages ?? [];
    console.log(`\n== ${name}: ${conf.value.err ? 'FAILED ' + JSON.stringify(conf.value.err) : 'OK'} sig ${sig} CU ${got?.meta?.computeUnitsConsumed}`);
    console.log(logs.filter(l => !/^Program (ComputeBudget|11111|Tokenkeg|ATokenGP)/.test(l)).slice(-14).map(l => '  ' + l.slice(0, 220)).join('\n'));
    steps.push({ step: name, ok: !conf.value.err, err: conf.value.err, signature: sig, computeUnits: got?.meta?.computeUnitsConsumed ?? null, slot: got?.slot ?? null });
    return !conf.value.err;
  } catch (e: any) { console.log(`\n== ${name}: SEND ERROR ${e.message}`); return false; }
}
const steps: any[] = [];
const only = process.argv[2];
const order: [string, any[], Keypair[]][] = [['register', flows.register, [trader, onb]], ['deposit the house collateral', flows.deposit, [trader]], ['market buy SOL', flows.buy, [trader]], ['reduce-only close', flows.close, [trader]],
  ['register Clashy as a Flight builder', flows.registerBuilder, [trader]], ['register a player', flows.registerPlayer, [trader, player, onb]], ['player deposits 50 USDC', flows.depositPlayer, [trader, player]],
  ['player buys SOL through Flight', flows.flightBuy, [trader, player]], ['player closes through Flight', flows.flightClose, [trader, player]]];
const collateral = async () => { const a = await c.getAccountInfo(new PublicKey(meta.traderPda)); return a ? BigInt((R.decodeTrader(a.data) as any).state.quoteLotCollateral) : null; };
const builderFees: any[] = [];
for (const [n, ixs, s] of order) {
  if (only === '--setup-only') {
    if (!n.startsWith('register') && !n.startsWith('deposit') && !n.startsWith('player deposits')) continue;
  } else if (only && !n.startsWith(only)) continue;
  const before = await collateral();
  const ok = await step(n, de(ixs), s);
  const after = await collateral();
  if (n.includes('through Flight') && before !== null && after !== null) { builderFees.push({ step: n, builderCollateralBefore: before.toString(), builderCollateralAfter: after.toString(), feeQuoteLots: (after - before).toString() }); console.log(`  builder (house trader) collateral ${before} -> ${after} quote lots (+${after - before})`); }
  console.log('  trader:', await traderState(), '| wallet USDC', await usdc());
  if (n.startsWith('player')) console.log('  player:', await traderState(meta.playerTraderPda));
  if (!ok && only === '--setup-only') throw new Error('Fork setup failed at ' + n);
  if (!ok && !process.env.KEEP_GOING) break;
}

if (only === '--setup-only') process.exit(0);
const proof = { kind: 'Phoenix perps on a local mainnet fork: the house hedge of a real game trade, and a player order through Flight that pays Clashy its builder fee, as real transactions (no real money)',
  at: new Date().toISOString(), forkedFromSlot: meta.slot, hedge: meta.hedge, trader: meta.trader, traderPda: meta.traderPda,
  patches: ['global configuration acknowledged restart slot -> 0 (local LastRestartSlot sysvar)', 'Phoenix onboarder Permission copied to a throwaway onboarder key', 'house and player USDC token accounts written with 50 USDC each'],
  steps, flight: { ...meta.flight, builder: meta.trader, builderFees }, finalTrader: await traderState(), finalPlayer: await traderState(meta.playerTraderPda), walletUsdc: await usdc() };
fs.writeFileSync(PROOF, JSON.stringify(proof, null, 2) + '\n');
console.log(`\n${steps.filter((s) => s.ok).length}/${steps.length} OK -> docs/proof/phoenix-fork.json`);
