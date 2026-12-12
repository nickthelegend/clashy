/**
 * Read-only check of Phoenix's production onboarding for a new trader (the path /lite/register uses). Nothing is signed
 * or sent: the registration Phoenix's API builds is simulated against mainnet with signature checks off.
 *
 * It answers three questions from mainnet's own state:
 *   1. Does the no-referral API (build-register-ixs) hand a brand-new wallet the instructions? (No invite code asked.)
 *   2. What does the player's wallet pay? (The fee payer's lamports before and after, from the simulation.)
 *   3. Can the new trader deposit right away? (The trader account's capability flags after the simulated transaction:
 *      Phoenix's SDK calls a trader "activated" when TRADER_CAPABILITY_CAN_DEPOSIT is set, else only "registered".)
 *
 *   CLASHY_LITE_RPC=<mainnet RPC> npx tsx scripts/mainnet-lite/register-check.ts [wallet]
 *
 * The wallet must hold some SOL (it pays the rent in the simulation) and have no Phoenix trader yet. Without one, the
 * script picks a recent Jupiter Perps fee payer that has none: a public address, used only to simulate.
 */
import { Connection, PublicKey, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
import * as R from '@ellipsis-labs/rise';
import { API, buildRegister, exchange } from '../phoenix/venue.ts';
import { rpc } from './legs.ts';

const url = process.env.CLASHY_LITE_RPC || process.env.CLASHY_PHOENIX_RPC;
if (!url) { console.error('Setup required: CLASHY_LITE_RPC or CLASHY_PHOENIX_RPC (a Solana mainnet RPC; read only)'); process.exit(1); }
const conn = new Connection(url, 'confirmed');
const PHOENIX = new PublicKey('EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih');
const JUPITER_PERPS = 'PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu'; // a busy program whose fee payers are real wallets
const CAN_DEPOSIT = 16; // TRADER_CAPABILITY_CAN_DEPOSIT in @ellipsis-labs/rise

const traderPda = async (w: PublicKey) => new PublicKey(String(await (R as any).getPhoenixTraderSubaccountAddress({
  authority: w.toBase58(), traderPdaIndex: 0, subaccountIndex: 0, phoenixProgramAddress: PHOENIX.toBase58() })));

async function hasTrader(w: PublicKey) {
  const a = await conn.getAccountInfo(await traderPda(w));
  return !!a && a.data.length > 0;
}

async function pickWallet(): Promise<PublicKey> {
  const sigs = await rpc<{ signature: string; err: unknown }[]>(url!, 'getSignaturesForAddress', [JUPITER_PERPS, { limit: 25 }]);
  for (const s of sigs) {
    if (s.err) continue;
    const tx = await rpc<{ transaction: { message: { accountKeys: string[] } } } | null>(url!, 'getTransaction',
      [s.signature, { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 1 }]);
    const payer = tx?.transaction.message.accountKeys[0];
    if (!payer) continue;
    const w = new PublicKey(payer);
    if ((await conn.getBalance(w)) > 20_000_000 && !(await hasTrader(w))) return w;
  }
  throw new Error('no recent fee payer without a Phoenix trader; pass a wallet');
}

const w = process.argv[2] ? new PublicKey(process.argv[2]) : await pickWallet();
const pda = await traderPda(w);
if (await hasTrader(w)) throw new Error(`${w.toBase58()} already has a Phoenix trader; pick a wallet without one`);
const ex = await exchange();
const invite = await fetch(`${API}/v1/invite/check/${w.toBase58()}`, { signal: AbortSignal.timeout(20000) }).then(r => r.json()).catch(e => ({ error: String(e) }));
const built = await buildRegister(w.toBase58(), 32);
if (built.traderPda && built.traderPda !== pda.toBase58()) throw new Error(`Phoenix's trader address ${built.traderPda} is not the derived ${pda.toBase58()}`);

const { blockhash } = await conn.getLatestBlockhash();
const msg = new TransactionMessage({ payerKey: w, recentBlockhash: blockhash, instructions: built.instructions }).compileToV0Message();
const tx = new VersionedTransaction(msg);
const signers = msg.staticAccountKeys.slice(0, msg.header.numRequiredSignatures).map(k => k.toBase58());
const before = await conn.getBalance(w);
const sim = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true,
  accounts: { encoding: 'base64', addresses: [w.toBase58(), pda.toBase58()] } });
const [payerAfter, traderAfter] = sim.value.accounts ?? [];
let flags: number | null = null;
if (traderAfter?.data) {
  const data = Buffer.from((traderAfter.data as string[])[0], 'base64');
  flags = (R as any).getTraderDecoder().decode(new Uint8Array(data)).state.flags as number;
}
const programs = [...new Set(built.instructions.map(i => i.programId.toBase58()))];

console.log(JSON.stringify({
  checkedAt: new Date().toISOString(), wallet: w.toBase58(), traderPda: pda.toBase58(),
  exchange: { gated: ex.gated, active: ex.active }, inviteCheck: invite,
  instructions: built.instructions.length, programs, signers,
  simulation: { err: sim.value.err, unitsConsumed: sim.value.unitsConsumed, logsTail: (sim.value.logs ?? []).slice(-6) },
  payerDebitSol: payerAfter ? (before - payerAfter.lamports) / 1e9 : null,
  traderAccount: traderAfter ? { bytes: Buffer.from((traderAfter.data as string[])[0], 'base64').length, lamports: traderAfter.lamports } : null,
  traderFlags: flags, canDeposit: flags === null ? null : (flags & CAN_DEPOSIT) === CAN_DEPOSIT,
}, null, 1));
