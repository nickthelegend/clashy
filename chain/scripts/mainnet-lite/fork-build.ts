// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * Mainnet Lite on a LOCAL mainnet fork, step 1 of 2 (run by scripts/mainnet-lite/fork-proof.sh). Reads, read-only, the
 * live mainnet accounts that Mainnet Lite's orders touch (Phoenix, Ember, Flight, the SOL and ETH books and splines,
 * the global configuration and asset map), and writes them as --account files for a local validator, with the same two
 * documented patches as scripts/phoenix-fork/build.ts:
 *   - the global configuration's acknowledged restart slot is set to 0 (a local validator's LastRestartSlot);
 *   - Phoenix's onboarder Permission is copied to a throwaway onboarder key, and each register instruction re-pointed.
 * Throwaway keys (fork only, in PHOENIX_FORK_DIR, deleted with it): three players (A, B and squad member C), Clashy's
 * Flight builder, and a fork-only maker that is used only when LITE_FORK_MAKER=1. Each gets 50 USDC (the maker 500)
 * written into its token account. Nothing is signed or sent here.
 */
import fs from 'node:fs';
import { Keypair, PublicKey, TransactionInstruction } from '@solana/web3.js';
import * as R from '@ellipsis-labs/rise';
import * as V from '../phoenix/venue.ts';

const DIR = process.env.PHOENIX_FORK_DIR;
if (!DIR) throw new Error('Setup required: PHOENIX_FORK_DIR (run scripts/mainnet-lite/fork-proof.sh)');
if (!process.env.CLASHY_PHOENIX_RPC) throw new Error('Setup required: CLASHY_PHOENIX_RPC (a Solana mainnet RPC, read-only here)');
process.chdir(DIR);
const c = V.mainnetConnection(process.env.CLASHY_PHOENIX_RPC);
if (await c.getGenesisHash() !== V.MAINNET_GENESIS) throw new Error('The fork must be read from Solana mainnet');
const key = (name: string) => {
  const f = `${name}.json`;
  if (!fs.existsSync(f)) fs.writeFileSync(f, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f, 'utf8'))));
};
const onb = key('onboarder'), builder = key('builder'), maker = key('maker'), a = key('a'), b = key('b'), m = key('c');
const FLIGHT_BPS = Number(process.env.FLIGHT_BPS ?? 5);
const USD: Record<string, number> = { builder: 50, maker: 500, a: 50, b: 50, c: 50, qa: 50 };
// LITE_FORK_QA=1 adds a browser player for UI QA (fork-proof.sh hands its throwaway key to the local web build)
const QA = process.env.LITE_FORK_QA === '1';

await V.withVenueSession(async () => {
  // Phoenix's onboarder signs every registration; on the fork a throwaway key holds a copy of its Permission
  const first = await V.buildRegister(a.publicKey.toBase58());
  const regIx = first.instructions[1];
  const realOnb = regIx.keys.find(k => k.isSigner)!.pubkey;
  const realPerm = regIx.keys.find(k => k.isWritable && !k.pubkey.equals(new PublicKey(first.traderPda)))!.pubkey;
  const permAcc = (await c.getAccountInfo(realPerm))!;
  const perm: any = R.decodePermission(permAcc.data);
  const myPerm = new PublicKey(await R.getPhoenixPermissionAddress(perm.permissionAuthority, onb.publicKey.toBase58() as any));
  const permData = Buffer.from(permAcc.data);
  const off = permData.indexOf(realOnb.toBuffer());
  if (off < 0) throw new Error('delegated key not found in the Permission bytes');
  onb.publicKey.toBuffer().copy(permData, off);
  const swap = (ix: TransactionInstruction) => new TransactionInstruction({ programId: ix.programId, data: ix.data,
    keys: ix.keys.map(k => k.pubkey.equals(realOnb) ? { ...k, pubkey: onb.publicKey } : k.pubkey.equals(realPerm) ? { ...k, pubkey: myPerm } : k) });

  const actors: Record<string, Keypair> = { builder, maker, a, b, c: m, ...(QA ? { qa: key('qa') } : {}) };
  const flows: Record<string, TransactionInstruction[]> = {};
  const traders: Record<string, string> = {};
  for (const [name, kp] of Object.entries(actors)) {
    const reg = name === 'a' ? first : await V.buildRegister(kp.publicKey.toBase58());
    traders[name] = reg.traderPda;
    flows[`${name}-register`] = reg.instructions.map(swap);
    flows[`${name}-deposit`] = await V.depositInstructions(kp.publicKey.toBase58(), USD[name]);
    await new Promise(r => setTimeout(r, 800)); // Phoenix's API rate limit
  }
  flows['builder-register-builder'] = [await V.registerBuilder(builder.publicKey.toBase58(), FLIGHT_BPS)];
  // Orders built only so the fork clones every account they touch (they are rebuilt live at run time, never stored)
  const flight = { builderAuthority: builder.publicKey.toBase58() };
  const capture = [
    (await V.marketOrder({ authority: a.publicKey.toBase58(), market: 'SOL', side: 'long', lots: 1n, flight })).instruction,
    (await V.marketOrder({ authority: b.publicKey.toBase58(), market: 'ETH', side: 'short', lots: 1n, flight })).instruction,
    (await V.limitOrder({ authority: maker.publicKey.toBase58(), market: 'SOL', side: 'long', lots: 1n, priceUsd: 1 })).instruction,
  ];
  const books = await V.marketBookAccounts(['SOL', 'ETH']);
  const ser = (ixs: TransactionInstruction[]) => ixs.map(i => ({ programId: i.programId.toBase58(), data: Buffer.from(i.data).toString('base64'), keys: i.keys.map(k => ({ ...k, pubkey: k.pubkey.toBase58() })) }));
  fs.writeFileSync('flows.json', JSON.stringify(Object.fromEntries(Object.entries(flows).map(([k, v]) => [k, ser(v)])), null, 1));

  const keys = new Set<string>(books);
  for (const ix of [...Object.values(flows).flat(), ...capture]) { keys.add(ix.programId.toBase58()); ix.keys.forEach(k => keys.add(k.pubkey.toBase58())); }
  for (const s of ['SysvarLastRestartS1ot1111111111111111111111', onb.publicKey.toBase58(), myPerm.toBase58(), ...Object.values(actors).map(k => k.publicKey.toBase58())]) keys.delete(s);
  const list = [...keys].map(k => new PublicKey(k));
  const minContextSlot = await c.getSlot('confirmed');
  const infos: any[] = []; const slots: number[] = [];
  for (let i = 0; i < list.length; i += 100) {
    const r = await c.getMultipleAccountsInfoAndContext(list.slice(i, i + 100), { commitment: 'confirmed', minContextSlot });
    slots.push(r.context.slot); infos.push(...r.value);
  }
  fs.rmSync('accounts', { recursive: true, force: true }); fs.mkdirSync('accounts');
  const BUILTIN = new Set(['11111111111111111111111111111111', 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL', 'ComputeBudget111111111111111111111111111111',
    'Sysvar1nstructions1111111111111111111111111', 'SysvarRent111111111111111111111111111111111', 'SysvarC1ock11111111111111111111111111111111', 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr']);
  const programs: string[] = [], missing: string[] = [];
  let bytes = 0;
  const write = (pk: string, acc: { lamports: number; data: Buffer; owner: string }) => {
    bytes += acc.data.length;
    fs.writeFileSync(`accounts/${pk}.json`, JSON.stringify({ pubkey: pk, account: { lamports: acc.lamports, data: [acc.data.toString('base64'), 'base64'], owner: acc.owner, executable: false, rentEpoch: 0, space: acc.data.length } }));
  };
  for (let i = 0; i < list.length; i++) {
    const pk = list[i].toBase58(), info = infos[i];
    if (BUILTIN.has(pk)) continue;
    if (!info) { missing.push(pk); continue; }
    if (info.executable) {
      const pd = new PublicKey(info.data.subarray(4, 36));
      fs.writeFileSync(`accounts/${pk}.so`, (await c.getAccountInfo(pd))!.data.subarray(45));
      programs.push(pk); continue;
    }
    const data = Buffer.from(info.data);
    if (pk === '2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ') data.writeBigUInt64LE(0n, 1096);
    write(pk, { lamports: info.lamports, data, owner: info.owner.toBase58() });
  }
  write(myPerm.toBase58(), { lamports: permAcc.lamports, data: permData, owner: permAcc.owner.toBase58() });
  const USDC = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'), TOK = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
  for (const [name, kp] of Object.entries(actors)) {
    const ata = PublicKey.findProgramAddressSync([kp.publicKey.toBuffer(), TOK.toBuffer(), USDC.toBuffer()], new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'))[0];
    const t = Buffer.alloc(165); USDC.toBuffer().copy(t, 0); kp.publicKey.toBuffer().copy(t, 32); t.writeBigUInt64LE(BigInt(USD[name]) * 1_000_000n, 64); t[108] = 1;
    write(ata.toBase58(), { lamports: 2039280, data: t, owner: TOK.toBase58() });
  }
  const pub = Object.fromEntries(Object.entries(actors).map(([n, k]) => [n, k.publicKey.toBase58()]));
  fs.writeFileSync('meta.json', JSON.stringify({ actors: pub, traders, onboarder: onb.publicKey.toBase58(), flightBps: FLIGHT_BPS, programs, missing, slot: Math.max(...slots) }, null, 1));
  console.log(`read ${list.length} mainnet accounts at slot ${Math.max(...slots)} (${(bytes / 1e6).toFixed(1)} MB); programs ${programs.join(', ')}; ${missing.length} created by the flows`);
  console.log(`patched: global configuration restart slot -> 0; onboarder Permission ${realPerm.toBase58().slice(0, 6)}… copied to a throwaway onboarder`);
});
