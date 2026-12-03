// MIT · Copyright (c) 2026 Nivesh Gajengi
// Player-owned legs. The hedger reads Phoenix accounts and builds unsigned transactions.
// Only the player's wallet can open or reduce the position.
import { ComputeBudgetProgram, Connection, PublicKey, Transaction } from '@solana/web3.js';
import * as Rise from '@ellipsis-labs/rise';
import * as venue from './venue.ts';
import { MAX_LEV, MAX_USD } from '../real/orders.ts';

const global = new PublicKey('2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ');

export async function legPosition(conn: Connection, owner: PublicKey, symbol: string) {
  const root = await conn.getAccountInfo(global);
  if (!root?.owner.equals(venue.PROGRAM)) throw new Error('Phoenix is unavailable on this validator');
  const map = new PublicKey(Rise.decodeGlobalConfiguration(root.data).perpAssetMapKey);
  const trader = PublicKey.findProgramAddressSync([Buffer.from('trader'), owner.toBuffer(), Buffer.from([0]), Buffer.from([0])], venue.PROGRAM)[0];
  const { context, value: [rows, account] } = await conn.getMultipleAccountsInfoAndContext([map, trader]);
  if (!account?.owner.equals(venue.PROGRAM)) throw new Error('Register and fund your Phoenix trader first');
  if (!rows?.owner.equals(venue.PROGRAM)) throw new Error('Phoenix asset map unavailable');
  const assets = Rise.decodePerpAssetMap(rows.data).metadata.entries;
  const market = assets.find(e => String(e.key) === symbol);
  if (!market) throw new Error('No Phoenix perp for ' + symbol);
  const data = Rise.decodeTrader(account.data);
  if (data.authority !== owner.toBase58()) throw new Error('Trader authority mismatch');
  const { assetId, baseLotDecimals, tickSize } = market.value.staticMarketParams;
  const mark = Number(market.value.oraclePrice.markPrice.price.ticks * tickSize) * 10 ** baseLotDecimals / 1e6;
  if (!(mark > 0)) throw new Error('Phoenix has no positive mark for ' + symbol);
  const position = data.positions.entries.find(e => Number(e.key) === assetId)?.value;
  const lots = BigInt(position?.baseLotPosition ?? 0);
  const size = Number(lots) * 10 ** -baseLotDecimals;
  const quote = Number(position?.virtualQuoteLotPosition ?? 0) / 1e6;
  const collateralUsd = Number(data.state.quoteLotCollateral) / 1e6;
  let equity = collateralUsd;
  for (const row of data.positions.entries) {
    if (BigInt(row.value.baseLotPosition) === 0n) continue;
    const asset = assets.find(a => Number(a.value.staticMarketParams.assetId) === Number(row.key));
    if (!asset || !asset.value.oraclePrice.markPrice.price.ticks) { equity = NaN; break; }
    const markTicks = asset.value.oraclePrice.markPrice.price.ticks;
    const markedUsd = Number(BigInt(row.value.baseLotPosition) * markTicks * asset.value.staticMarketParams.tickSize) / 1e6;
    equity += markedUsd + Number(row.value.virtualQuoteLotPosition) / 1e6;
  }
  return { slot: context.slot, lots: lots.toString(), size, collateralUsd,
    legLeverage: equity > 0 ? Math.abs(size * mark) / equity : null,
    entry: size ? -quote / size : null, mark, unrealisedPnlUsd: size * mark + quote, lotUsd: mark * 10 ** -baseLotDecimals };
}

export async function buildGameLeg(conn: Connection, params: URLSearchParams, builder?: string) {
  const owner = new PublicKey(params.get('wallet') ?? '');
  const symbol = params.get('symbol') ?? '';
  const action = params.get('action');
  const position = await legPosition(conn, owner, symbol);
  if (action === 'mark') return position;
  const side = params.get('side');
  if (side !== 'long' && side !== 'short') throw new Error('Choose a direction');
  if (action !== 'open' && action !== 'close') throw new Error('Unknown game leg action');
  const close = action === 'close';
  const net = BigInt(position.lots);
  const usd = Number(params.get('usd'));
  if (!close && (net !== 0n || !(usd > 0 && usd <= Math.min(MAX_USD, position.collateralUsd * MAX_LEV)))) {
    throw new Error('Opening needs a flat market and funded Phoenix margin within the order cap');
  }
  const lots = close ? BigInt(params.get('lots') ?? '0') : BigInt(Math.floor(usd / position.lotUsd));
  if (!close && !lots) return { skipped: 'Below one Phoenix lot', position };
  if (lots <= 0n || (close && (side === 'long' ? net < lots : net > -lots))) throw new Error('Position changed. Check the filled lots before closing.');
  const order = await venue.marketOrder({ authority: owner.toBase58(), market: symbol,
    side: close ? (side === 'long' ? 'short' : 'long') : side, lots, reduceOnly: close,
    flight: builder ? { builderAuthority: builder } : undefined });
  const latest = await conn.getLatestBlockhash();
  const tx = new Transaction({ feePayer: owner, ...latest }).add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), order.instruction);
  return { tx: tx.serialize({ requireAllSignatures: false }).toString('base64'), genesis: await conn.getGenesisHash(),
    ...latest, lots: lots.toString(), position };
}
