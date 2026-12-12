// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * Phoenix on a LOCAL mainnet fork, step 1 of 2 (run by scripts/phoenix-fork/run.sh): read the live mainnet accounts the
 * house trader's flows touch (read-only), patch two things so Phoenix runs on a local validator, and write them as
 * --account files plus the instructions (flows.json):
 *   - the global configuration's acknowledged restart slot (u64 at byte 1096) is set to 0: Phoenix only counts the
 *     exchange as active when it equals the LastRestartSlot sysvar, which is 0 on a local validator;
 *   - onboarding needs Phoenix's onboarder signature: its Permission account is copied to the address for our own
 *     throwaway onboarder key (the delegated key patched in the bytes), and the register instruction re-pointed at it.
 * The trader is a throwaway key with 50 USDC written into its token account. Its order size is the house hedge of a
 * real game trade (scripts/phoenix/hedge.ts): a 10x SOL long on a 5 USDC stake.
 */
import fs from 'node:fs';
import { prepareGames } from './game-runs.ts';
process.chdir(process.env.PHOENIX_FORK_DIR!);
import { Connection, Keypair, PublicKey, TransactionInstruction } from '@solana/web3.js';
import * as R from '@ellipsis-labs/rise';
import * as V from '../phoenix/venue.ts';
import { readFileSync } from 'node:fs';
import { hedgeFor, KIND, SIDE } from '../phoenix/hedge.ts';
if (!process.env.CLASHY_PHOENIX_RPC) throw new Error('Setup required: CLASHY_PHOENIX_RPC (a mainnet RPC, read-only here)');
const c = V.mainnetConnection(process.env.CLASHY_PHOENIX_RPC);
if (await c.getGenesisHash() !== V.MAINNET_GENESIS) throw new Error('Fork requires mainnet source');
const kp = (f: string) => { if (!fs.existsSync(f)) fs.writeFileSync(f, JSON.stringify([...Keypair.generate().secretKey])); return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f, 'utf8')))); };
const trader = kp('trader.json'), onb = kp('onboarder.json'), player = kp('player.json');
const FLIGHT_BPS = Number(process.env.FLIGHT_BPS ?? 5);
const T = trader.publicKey.toBase58();
const ACK = BigInt(process.env.ACK ?? '0');

const reg = await V.buildRegister(T);
// The onboarding ix: signer = Phoenix onboarder, writable permission PDA. Decode it and re-point at our own onboarder.
const ix2 = reg.instructions[1];
const realOnb = ix2.keys.find(k => k.isSigner)!.pubkey;
const realPermKey = ix2.keys.find(k => k.isWritable && !k.pubkey.equals(new PublicKey(reg.traderPda)))!.pubkey;
const permAcc = (await c.getAccountInfo(realPermKey))!;
const perm: any = R.decodePermission(permAcc.data);
console.log('onboarder', realOnb.toBase58(), 'perm', realPermKey.toBase58(), JSON.stringify(perm, (_k, v) => typeof v === 'bigint' ? v.toString() : v));
const myPerm = new PublicKey(await R.getPhoenixPermissionAddress(perm.permissionAuthority, onb.publicKey.toBase58() as any));
const permData = Buffer.from(permAcc.data);
const off = permData.indexOf(realOnb.toBuffer()); if (off < 0) throw new Error('delegatedKey not found in permission bytes');
onb.publicKey.toBuffer().copy(permData, off);
console.log('permission delegatedKey offset', off, '-> our PDA', myPerm.toBase58());
const swap = (ix: TransactionInstruction) => new TransactionInstruction({ programId: ix.programId, data: ix.data,
  keys: ix.keys.map(k => k.pubkey.equals(realOnb) ? { ...k, pubkey: onb.publicKey } : k.pubkey.equals(realPermKey) ? { ...k, pubkey: myPerm } : k) });
const register = reg.instructions.map(swap);

// Signed app captures: the house trader also quotes fork-only liquidity on every captured market (capture-maker.ts).
const HOUSE_USD = process.env.CLASHY_CAPTURE_WALLET ? 5000 : 50;
const deposit = await V.depositInstructions(T, HOUSE_USD);
// Flight (builder codes): the house trader registers as Clashy's builder; a separate player registers, deposits and
// trades through Flight, so the builder fee lands in the house trader's Phoenix account (docs.phoenix.trade/builder-codes).
const P = player.publicKey.toBase58();
const regP = await V.buildRegister(P);
const registerPlayer = regP.instructions.map(swap);
const depositPlayer = await V.depositInstructions(P, 50);
const registerBuilder = [await V.registerBuilder(T, FLIGHT_BPS)];
const DESK = JSON.parse(readFileSync(process.env.CLASHY_DESK_MARKETS ?? `${process.env.PHOENIX_FORK_DIR}/../markets.json`, 'utf8')).markets;
const h = hedgeFor({ kind: KIND.PERP, side: SIDE.LONG, lev: 10, stake: 5_000_000, multBps: 0, offsetBps: 0, lenSecs: 60, market: DESK.findIndex((m: any) => m.sym === 'SOL') }, DESK, (await V.perpMarkets()) as any);
if (!h.hedge) throw new Error('no hedge for the sample trade');
const { lots: hedgeLots } = await V.lotsFor(h.symbol, h.notionalUsd);
console.log(`hedge of a 10x SOL long on 5 USDC: ${h.side} ${h.notionalUsd} USD = ${hedgeLots} lots`);
const buy = await V.marketOrder({ authority: T, market: 'SOL', side: 'long', lots: process.env.LOTS ? BigInt(process.env.LOTS) : hedgeLots });
const close = await V.marketOrder({ authority: T, market: 'SOL', side: 'short', lots: process.env.LOTS ? BigInt(process.env.LOTS) : hedgeLots, reduceOnly: true });
console.log('buy', buy.lots, 'lots =', buy.baseUnits, 'SOL @~', buy.entryPrice.toFixed(3), 'limit', buy.limitPrice.toFixed(3), 'close limit', close.limitPrice.toFixed(3));
const flight = { builderAuthority: T };
const pBuy = await V.marketOrder({ authority: P, market: 'SOL', side: 'long', lots: hedgeLots, flight });
const pClose = await V.marketOrder({ authority: P, market: 'SOL', side: 'short', lots: hedgeLots, reduceOnly: true, flight });
// Only a public address crosses from the local browser into the fork builder.
const captureOwner = process.env.CLASHY_CAPTURE_WALLET ? new PublicKey(process.env.CLASHY_CAPTURE_WALLET).toBase58() : null;
const inventory = process.env.CLASHY_GAME_REPORT ? JSON.parse(readFileSync(process.env.CLASHY_GAME_REPORT, 'utf8')) : null;
const games = inventory && !captureOwner ? await V.withVenueSession(() => prepareGames(inventory, T, swap)) : null;
const captureBooks: TransactionInstruction[] = [];
const captureMarketKeys = new Set<string>();
if (captureOwner && inventory) {
  // A single unsigned order supplies the wallet's Flight accounts. Both sides of each
  // eligible market use the same book and spline, identified in the exchange snapshot.
  const symbols = new Set<string>();
  for (const g of inventory.games) {
    if (process.env.CLASHY_GAME_IDS && !process.env.CLASHY_GAME_IDS.split(',').includes(g.id)) continue;
    for (const market of g.markets) for (const v of market.variants) {
      if (v.route.venue.startsWith('phoenix-')) symbols.add(v.route.symbol);
    }
  }
  for (const key of await V.marketBookAccounts(symbols)) captureMarketKeys.add(key);
  const walletOrder = await V.marketOrder({ authority: captureOwner, market: 'SOL', side: 'long', lots: 1n, flight });
  captureBooks.push(walletOrder.instruction);
}
const capture = captureOwner ? await V.buildRegister(captureOwner) : null;
const captureFlows = capture && captureOwner ? {
  registerCapture: capture.instructions.map(swap), depositCapture: await V.depositInstructions(captureOwner, 50),
} : {};
const flows = { captureBooks, ...captureFlows, ...games?.instructions, register, deposit, buy: [buy.instruction], close: [close.instruction], registerBuilder, registerPlayer, depositPlayer, flightBuy: [pBuy.instruction], flightClose: [pClose.instruction] };
const ser = (ixs: TransactionInstruction[]) => ixs.map(i => ({ programId: i.programId.toBase58(), data: Buffer.from(i.data).toString('base64'), keys: i.keys.map(k => ({ ...k, pubkey: k.pubkey.toBase58() })) }));
fs.writeFileSync('flows.json', JSON.stringify(Object.fromEntries(Object.entries(flows).map(([k, v]) => [k, ser(v)])), null, 1));

// every account the flows touch (minus our fresh keys / PDAs that don't exist yet)
const keys = new Set(captureMarketKeys);
for (const ixs of Object.values(flows) as TransactionInstruction[][]) for (const ix of ixs) { keys.add(ix.programId.toBase58()); ix.keys.forEach(k => keys.add(k.pubkey.toBase58())); }
for (const s of ['SysvarLastRestartS1ot1111111111111111111111', T, P, onb.publicKey.toBase58(), myPerm.toBase58()]) keys.delete(s);
const list = [...keys].map(k => new PublicKey(k));
const infos: any[] = [];
const accountSlots: number[] = [];
const minContextSlot = await c.getSlot('confirmed');
for (let i = 0; i < list.length; i += 100) {
  for (let attempt = 1; ; attempt++) {
    try {
      const result = await c.getMultipleAccountsInfoAndContext(list.slice(i, i + 100), { commitment: 'confirmed', minContextSlot });
      accountSlots.push(result.context.slot);
      infos.push(...result.value);
      break;
    } catch (error) {
      if ((error as { code?: number }).code !== -32016 || attempt >= 5) throw error;
      console.log('Waiting for RPC replica to reach snapshot slot', minContextSlot);
      await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
    }
  }
}
fs.rmSync('accounts', { recursive: true, force: true }); fs.mkdirSync('accounts');
const BUILTIN = new Set(['11111111111111111111111111111111', 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL', 'ComputeBudget111111111111111111111111111111', 'Sysvar1nstructions1111111111111111111111111', 'SysvarRent111111111111111111111111111111111', 'SysvarC1ock11111111111111111111111111111111']);
const programs: string[] = []; let missing: string[] = [], bytes = 0;
const write = (pk: string, a: { lamports: number; data: Buffer; owner: string; executable: boolean }) => {
  bytes += a.data.length;
  fs.writeFileSync(`accounts/${pk}.json`, JSON.stringify({ pubkey: pk, account: { lamports: a.lamports, data: [a.data.toString('base64'), 'base64'], owner: a.owner, executable: a.executable, rentEpoch: 0, space: a.data.length } }));
};
for (let i = 0; i < list.length; i++) {
  const pk = list[i].toBase58(), a = infos[i];
  if (captureMarketKeys.has(pk) && !a?.owner.equals(V.PROGRAM)) throw new Error('Missing Phoenix book or spline on source: ' + pk);
  if (BUILTIN.has(pk)) continue;
  if (!a) { missing.push(pk); continue; }
  if (a.executable) { // upgradeable program: dump the ELF, load it with --bpf-program
    const pd = new PublicKey(a.data.subarray(4, 36)); const pda = (await c.getAccountInfo(pd))!;
    fs.writeFileSync(`accounts/${pk}.so`, pda.data.subarray(45)); programs.push(pk); continue;
  }
  let data = Buffer.from(a.data);
  if (pk === '2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ') { console.log('global config ackRestart', data.readBigUInt64LE(1096), '->', ACK); data.writeBigUInt64LE(ACK, 1096); }
  write(pk, { lamports: a.lamports, data, owner: a.owner.toBase58(), executable: false });
}
write(myPerm.toBase58(), { lamports: permAcc.lamports, data: permData, owner: permAcc.owner.toBase58(), executable: false });
// 50 USDC in the trader's ATA (an SPL token account written directly)
const USDC = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'), TOK = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const ata = PublicKey.findProgramAddressSync([trader.publicKey.toBuffer(), TOK.toBuffer(), USDC.toBuffer()], new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'))[0];
const t = Buffer.alloc(165); USDC.toBuffer().copy(t, 0); trader.publicKey.toBuffer().copy(t, 32); t.writeBigUInt64LE(50_000_000n, 64); t[108] = 1;
const th = Buffer.from(t); th.writeBigUInt64LE(BigInt(HOUSE_USD) * 1_000_000n, 64);
write(ata.toBase58(), { lamports: 2039280, data: th, owner: TOK.toBase58(), executable: false });
const ataP = PublicKey.findProgramAddressSync([player.publicKey.toBuffer(), TOK.toBuffer(), USDC.toBuffer()], new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'))[0];
const tp = Buffer.from(t); player.publicKey.toBuffer().copy(tp, 32);
write(ataP.toBase58(), { lamports: 2039280, data: tp, owner: TOK.toBase58(), executable: false });
const funded = [...(games?.runs ?? []).flatMap((r: any) => [r.authority, r.makerAuthority]), captureOwner];
for (const authority of funded) {
  if (!authority) continue;
  const run = { authority };
  const who = new PublicKey(run.authority);
  const tok = PublicKey.findProgramAddressSync([who.toBuffer(), TOK.toBuffer(), USDC.toBuffer()], new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'))[0];
  const data = Buffer.from(t); who.toBuffer().copy(data, 32);
  write(tok.toBase58(), { lamports: 2039280, data, owner: TOK.toBase58(), executable: false });
  write(run.authority, { lamports: 2e9, data: Buffer.alloc(0), owner: '11111111111111111111111111111111', executable: false });
}
const slot = Math.max(...accountSlots);
fs.writeFileSync('meta.json', JSON.stringify({ hedge: { symbol: h.symbol, side: h.side, notionalUsd: h.notionalUsd, lots: hedgeLots.toString() }, trader: T, onboarder: onb.publicKey.toBase58(), traderPda: reg.traderPda, ata: ata.toBase58(), player: P, playerTraderPda: regP.traderPda, playerAta: ataP.toBase58(), flight: { builderFeeBps: FLIGHT_BPS, playerOrderUsd: pBuy.notionalUsd }, programs, missing, slot, accountSlots, captureOwner, capturePda: capture?.traderPda }, null, 1));
console.log('accounts', list.length, 'written', fs.readdirSync('accounts').length, 'MB', (bytes / 1e6).toFixed(1), 'programs', programs, 'missing (created by the flows?)', missing, 'slot', slot);
