// After a devnet program upgrade: create the admin guard (init_guard) if the program has none, and lower the rake to
// the devnet showcase value (0 by default). Both are admin instructions the program applies at once: init_guard only
// creates the timelock queue, and lowering the rake is immediate (raising it would wait 15 days, so this refuses).
// Prints the config before and after; never prints a key.
//
//   cd chain && CLASHY_BASE=<devnet RPC> CLASHY_AUTHORITY=<admin keypair file> npx tsx ../scripts/devnet-post-upgrade.mts
//   ... npx tsx ../scripts/devnet-post-upgrade.mts --check     (read-only; exit 1 unless the guard exists and the rake is the target)
//
// CLASHY_RAKE_BPS sets the target rake (default 0). Refuses mainnet: this is the devnet showcase setup, not a mainnet step.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

// the chain workspace holds the Solana packages; this script lives at the repo root
const require = createRequire(new URL('../chain/package.json', import.meta.url));
const anchor = require('@coral-xyz/anchor') as typeof import('@coral-xyz/anchor');
const { Connection, Keypair, PublicKey } = require('@solana/web3.js') as typeof import('@solana/web3.js');

const fail = (msg: string): never => { console.error(msg); process.exit(1); };
const BASE = process.env.CLASHY_BASE ?? fail('Setup required: set CLASHY_BASE to the devnet RPC URL');
if (/mainnet/i.test(BASE) || process.env.CLASHY_NET === 'mainnet') fail('Refusing: this script is for devnet (mainnet keeps its rake and runs init_guard in mainnet-deploy.sh)');
const CHECK = process.argv.includes('--check');
const TARGET = Number(process.env.CLASHY_RAKE_BPS ?? 0);
if (!Number.isInteger(TARGET) || TARGET < 0 || TARGET > 1000) fail('CLASHY_RAKE_BPS must be an integer from 0 to 1000');
/** The program's MIN_TIMELOCK_SECS (constants.rs): feed, market, validator, treasury and VRF-off changes wait this long. */
const TIMELOCK_SECS = 2 * 86_400;

const idl = JSON.parse(readFileSync(new URL('../app/src/chain/idl.json', import.meta.url), 'utf8'));
const conn = new Connection(BASE, 'confirmed');
const admin = CHECK
  ? Keypair.generate() // read-only: nothing is signed
  : Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(process.env.CLASHY_AUTHORITY ?? fail('Setup required: set CLASHY_AUTHORITY (path to the admin keypair file)'), 'utf8'))));
const program = new anchor.Program(idl, new anchor.AnchorProvider(conn, new anchor.Wallet(admin), { commitment: 'confirmed' }));
const pda = (seed: string) => PublicKey.findProgramAddressSync([Buffer.from(seed)], program.programId)[0];
const configPda = pda('config');
const guardPda = pda('guard');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const accounts = program.account as any;
const exe = await conn.getAccountInfo(program.programId);
if (!exe?.executable) fail(`program ${program.programId.toBase58()} is not deployed on ${new URL(BASE).host}`);
const config = await accounts.config.fetch(configPda).catch(() => fail('no config: the program was never initialized on this network'));
const show = (c: { rakeBps: number; vrfRequired: boolean; authority: InstanceType<typeof PublicKey> }, guard: boolean) =>
  `rake ${c.rakeBps} bps · VRF required ${c.vrfRequired} · admin ${c.authority.toBase58().slice(0, 6)}… · guard ${guard ? 'yes' : 'MISSING'}`;
let hasGuard = !!(await conn.getAccountInfo(guardPda));
console.log(`program ${program.programId.toBase58()} on ${new URL(BASE).host}`);
console.log(`before: ${show(config, hasGuard)}`);

if (CHECK) {
  const ok = hasGuard && config.rakeBps === TARGET;
  console.log(ok ? `ok: guard in place, rake ${TARGET} bps` : `not done: ${hasGuard ? '' : 'run init_guard; '}${config.rakeBps === TARGET ? '' : `rake is ${config.rakeBps}, target ${TARGET}`}`);
  process.exit(ok ? 0 : 1);
}
if (!config.authority.equals(admin.publicKey)) fail(`CLASHY_AUTHORITY is not this program's admin (${config.authority.toBase58().slice(0, 6)}…)`);

if (!hasGuard) {
  const sig = await program.methods.initGuard(new anchor.BN(TIMELOCK_SECS)).accountsPartial({ authority: admin.publicKey }).rpc();
  console.log(`init_guard (timelock ${TIMELOCK_SECS / 86_400} days): ${sig}`);
  hasGuard = true;
}
if (config.rakeBps > TARGET) {
  // same VRF rule, crank and treasury: only the rake moves, and a lower rake applies at once
  const sig = await program.methods.updateConfig(TARGET, config.vrfRequired, config.crank, config.treasury)
    .accountsPartial({ authority: admin.publicKey }).rpc();
  console.log(`update_config rake ${config.rakeBps} -> ${TARGET} bps: ${sig}`);
} else if (config.rakeBps < TARGET) {
  fail(`Refusing to raise the rake (${config.rakeBps} -> ${TARGET} bps): a raise is queued for 15 days; do it on purpose with update_config`);
}
const after = await accounts.config.fetch(configPda);
console.log(`after:  ${show(after, !!(await conn.getAccountInfo(guardPda)))}`);
if (after.rakeBps !== TARGET) fail(`rake is ${after.rakeBps}, expected ${TARGET}`);
