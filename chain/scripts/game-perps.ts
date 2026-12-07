// MIT · Copyright (c) 2026 Nivesh Gajengi
// From chain: node_modules/.bin/tsx scripts/game-perps.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { BorshAccountsCoder } from '@coral-xyz/anchor';
import { Connection, PublicKey } from '@solana/web3.js';
import { createRequire } from 'node:module';
const requireApp = createRequire(import.meta.url);
const { GAMES } = requireApp('../../app/src/games/catalog.ts') as typeof import('../../app/src/games/catalog.ts');
const { poolOf, fallbackSigma } = requireApp('../../app/src/games/pools.ts') as typeof import('../../app/src/games/pools.ts');
const { evenBand, evenMove, rouletteTable } = requireApp('../../app/src/games/odds.ts') as typeof import('../../app/src/games/odds.ts');
import type { TradeCall } from '../../app/src/games/kit/trade-call.ts';
import type { PerpLeg as PlannedLeg } from '../../app/src/games/kit/perp-plan.ts';
const { QUIZ_LABEL, isQuiz } = requireApp('../../app/src/games/types.ts') as typeof import('../../app/src/games/types.ts');
const { LEG_ENGINES, realBoard, paired, directional } = requireApp('../../app/src/games/kit/perp-plan.ts') as typeof import('../../app/src/games/kit/perp-plan.ts');
import type { GameDef } from '../../app/src/games/types.ts';
const { perp, above, inside, quote, TRADE_MARKETS } = requireApp('../../app/src/games/kit/trade-call.ts') as typeof import('../../app/src/games/kit/trade-call.ts');
import { KIND, SIDE } from './phoenix/hedge.ts';
import { perpMarkets } from './phoenix/venue.ts';
import { markets } from './venues/pacifica.ts';
import { MINTS } from './venues/jupiter-perps.ts';
import { routeWithBook, type Route } from './venues/route.ts';

const file = (path: string) => new URL(path, import.meta.url);
/** Up/down and touch engines whose call can be a direct directional leg when the desk cannot quote the market. */
const DIRECT_ENGINES = new Set(['updown', 'touch']);
const DESK_CLOSED = /predictions aren't open on|has no on-chain price feed for trades/;
const DIRECT_BASIS = 'player-signed directional Phoenix leg: long for ends above, short for ends below (the desk cannot quote this market)';
if (process.argv.includes('--table-only')) {
  writeTable(JSON.parse(readFileSync(file('../../docs/proof/game-perps.json'), 'utf8')));
  process.exit(0);
}
if (process.argv.includes('--refresh-plans')) {
  // Reclassify the saved, dated venue inventory without relabelling it as a fresh market survey.
  const report = JSON.parse(readFileSync(file('../../docs/proof/game-perps.json'), 'utf8'));
  updatePlans(report.games, report.venueMarkets.phoenix);
  report.counts = coverageCounts(report.games);
  publishEligibility(report.games);
  writeFileSync(file('../../docs/proof/game-perps.json'), JSON.stringify(report, null, 1) + '\n');
  writeTable(report);
  console.log(report.counts);
  process.exit(0);
}
const stakeUsd = 10; // GameScreen's initial stake chip
const idl = JSON.parse(readFileSync(file('../../app/src/chain/idl.json'), 'utf8'));
const program = new PublicKey(idl.address);
const pda = (name: string) => PublicKey.findProgramAddressSync([Buffer.from(name)], program)[0];
const devnet = new Connection(process.env.CLASHY_DESK_RPC ?? 'https://api.devnet.solana.com', 'confirmed');
const [{ context, value: [account, vault] }, phoenix, pacifica, jupiter] = await Promise.all([
  devnet.getMultipleAccountsInfoAndContext([pda('desk'), pda('house')]), perpMarkets(), markets(),
  Promise.all(Object.entries(MINTS).map(async ([symbol, mint]) => {
    const r = await fetch('https://perps-api.jup.ag/v1/pool-info?mint=' + mint, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error('Jupiter Perps pool-info ' + symbol + ' HTTP ' + r.status);
    const info = await r.json();
    if (!(Number(info.longAvailableLiquidity) > 0 && Number(info.shortAvailableLiquidity) > 0)) throw new Error('No two-sided Jupiter liquidity for ' + symbol);
    return { symbol, mint, longLiquidityUsd: Number(info.longAvailableLiquidity), shortLiquidityUsd: Number(info.shortAvailableLiquidity) };
  })),
]);
if (!account?.owner.equals(program) || !vault) throw new Error('Desk or house unavailable');
const raw = new BorshAccountsCoder(idl).decode('Desk', account.data);
if (TRADE_MARKETS.length !== raw.market_count || TRADE_MARKETS.some((m, i) => m.account !== raw.markets[i].toBase58())) {
  throw new Error('Live desk market order differs from app trade markets');
}
const desk = { edgeBps: raw.edge_bps, maxMultBps: raw.max_mult_bps, volBps: raw.vol_bps, house: Number(vault.data.readBigUInt64LE(64)) };
const { spotMints } = JSON.parse(readFileSync(file('../venues.json'), 'utf8'));

// Enumerate the reachable calls at setup. Dynamic strikes use the engine's cold-start width.
// The actual player inputs and quote are checked again when the round starts.
function calls(g: GameDef, sym: string): TradeCall[] {
  const p = g.p ?? {}, secs = Number(p.floorSecs ?? p.roundSecs ?? g.secs);
  const s = fallbackSigma(sym) * Math.sqrt(secs);
  const sides: ('long' | 'short')[] = p.side === 'long' || p.side === 'short' ? [p.side] : ['long', 'short'];
  const directions = (offset = 0, why = 'direction at the bell') => sides.map(side => above(sym, side === 'long' ? 'yes' : 'no', offset, why));
  const band = (bps: number, why: string) => (['yes', 'no'] as const).map(side => inside(sym, side, bps, why));
  switch (g.engine) {
    case 'cashout': case 'flip': case 'addonce': case 'timer':
      return sides.map(side => perp(sym, side, Number(p.lev ?? (g.engine === 'timer' ? 100 : 10)), 'initial leveraged side to the bell', { approx: true }));
    case 'ko': return (p.levs as number[]).flatMap((lev): TradeCall[] => lev > 100 ? directions(0, 'direction at game leverage above 100x') : sides.map(side => perp(sym, side, lev, 'initial knockout position')));
    case 'streak': return directions(0, 'first call only');
    case 'path': return directions(0, 'all legs in the same direction');
    case 'updown': return directions();
    case 'guess': return [];
    case 'range': return p.mode === 'side' ? directions(0, 'first-edge approximation') : band(1e4 * Math.max(.0002, (p.mode === 'bell' ? evenMove : evenBand)(.0001, secs)), 'inside the band at the bell');
    case 'roulette': {
      const { e } = rouletteTable(fallbackSigma(sym), secs);
      const chips = Number(p.chips ?? 5);
      const legs: TradeCall[] = directions(0, 'contiguous half-wheel');
      for (let i = 0; i < e.length; i++) {
        if (e[i] === 0) continue;
        if (5 - i <= chips) legs.push(above(sym, 'yes', e[i] * 1e4, 'contiguous upper wheel slots'));
        if (i + 1 <= chips) legs.push(above(sym, 'no', e[i] * 1e4, 'contiguous lower wheel slots'));
      }
      if (chips >= 2) legs.push(inside(sym, 'yes', e[3] * 1e4, 'two central slots'));
      if (chips >= 4) legs.push(inside(sym, 'no', e[3] * 1e4, 'four outer slots'));
      return legs;
    }
    case 'tower': {
      const b = .4307 * s * 1e4, hard = p.mode === 'hard';
      return [above(sym, 'yes', hard ? b : -b, 'first floor'), above(sym, 'no', hard ? -b : b, 'first floor'), inside(sym, hard ? 'yes' : 'no', b, 'first floor')];
    }
    case 'touch': return [.45, .9, 1.5, 2.2].slice(0, Number(p.rings ?? 3)).flatMap(k => {
      const bp = Math.max(.0002, k * s) * 1e4;
      return [above(sym, 'yes', bp, 'upper target at bell'), above(sym, 'no', -bp, 'lower target at bell')].filter(c => p.dir === 'up' ? c.side === 'yes' : p.dir === 'down' ? c.side === 'no' : true);
    });
    case 'survive': return (p.levs as number[]).flatMap((lev): TradeCall[] => p.side === 'both' ? [inside(sym, 'yes', 1e4 / lev, 'between liquidation levels at bell')] : sides.map(side => above(sym, side === 'long' ? 'yes' : 'no', (side === 'long' ? -1 : 1) * 1e4 / lev, 'survival at bell')));
    default: return [];
  }
}

const { isPump, clean } = requireApp('../../app/src/chain/pump-tokens.ts') as typeof import('../../app/src/chain/pump-tokens.ts');
const relay = process.env.EXPO_PUBLIC_CLASHY_SPONSOR;
if (!relay) throw new Error('Source app/env/devnet.env for the public market relay');
const trending = (await Promise.all(['1h', '24h'].map(async window => {
  const r = await fetch(relay + '/jup/lite/tokens/v2/toptrending/' + window + '?limit=100', { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('Jupiter trending HTTP ' + r.status);
  return r.json();
}))).flat().filter(t => isPump(t) && t.usdPrice && clean(t));
type PerpLeg = Exclude<Route, { venue: 'paper' | 'jupiter-spot' | 'jupiter-prediction' }>;
type Replication = 'exact' | 'approximate';
type MarketCoverage = { symbol: string; reasons: string[]; variants: { call: TradeCall; route: PerpLeg; sigma60Bps: number; replication?: Replication; direct?: boolean }[] };
type GameCoverage = { id: string; name: string; engine: string; shapes: string[]; settings: GameDef['p']; secs: number; stakeUsd: number;
  rehearsal?: PlannedLeg[]; multiLeg?: boolean; direct?: string[]; pool: string[]; eligible: string[]; excluded: string[]; status: string; exceptions: string[]; markets: MarketCoverage[]; open: string; manage: string; close: string };
const games: GameCoverage[] = [];
for (const game of GAMES) {
  const secs = Number(game.p?.roundSecs ?? game.p?.floorSecs ?? game.secs);
  const dynamic = game.engine === 'capguess' || (game.engine === 'compare' && game.p?.metric && game.p.metric !== 'ch24');
  const metric = String(game.p?.metric ?? 'mcap');
  const pool = dynamic ? [...new Set<string>(trending.filter(t => Number(t[metric === 'holders' ? 'holderCount' : metric]) >= (game.engine === 'capguess' ? metric === 'holders' ? 20 : 1000 : Number.MIN_VALUE)).map(t => t.symbol))] : poolOf(game.pool);
  const markets = [];
  for (const symbol of pool) {
    const variants = [], reasons = new Set<string>();
    const seen = new Set<string>();
    for (const call of calls(game, symbol)) {
      const identity = JSON.stringify(call);
      if (seen.has(identity)) continue;
      seen.add(identity);
      const q = quote(call, stakeUsd * 1e6, secs, desk);
      if (q.ok === false) { reasons.add(q.why); continue; }
      const shape = { market: q.coin, kind: KIND[call.kind.toUpperCase() as keyof typeof KIND], side: call.side === 'yes' || call.side === 'long' ? SIDE.LONG : SIDE.SHORT,
        lenSecs: secs, lev: call.kind === 'perp' ? call.lev : 1, stake: stakeUsd * 1e6, multBps: q.multBps ?? 0, offsetBps: call.kind === 'above' ? call.offsetBps : 0 };
      const ctx = { desk: TRADE_MARKETS, phoenix, pacifica, rounds: [], spotMints, sigma60Bps: desk.volBps[q.coin] };
      const route = await routeWithBook(shape, { ...ctx, perpOnly: true });
      if (route.venue === 'paper') {
        const ordinary = await routeWithBook(shape, ctx);
        reasons.add(route.reason + (ordinary.venue !== 'paper' ? ' (ordinary route: ' + ordinary.venue + ')' : ''));
        continue;
      }
      if (route.venue === 'jupiter-spot' || route.venue === 'jupiter-prediction') throw new Error('Non-perp route');
      variants.push({ call, route, replication: (call.approx || call.kind !== 'perp' || game.engine === 'ko' ? 'approximate' : 'exact') as Replication, sigma60Bps: ctx.sigma60Bps });
    }
    markets.push({ symbol, variants, reasons: [...reasons] });
  }
  const eligible = markets.filter(m => m.variants.length).map(m => m.symbol);
  const excluded = pool.filter(s => !eligible.includes(s));
  const source = readFileSync(file('../../app/src/games/engines/' + game.engine + '.tsx'), 'utf8');
  const exceptions = [...source.matchAll(/noTrade\((['"`])([^\n]+?)\1\)/g)].map(m => m[2]);
  if (game.engine === 'guess' && game.p?.mode !== 'peak') exceptions.shift();
  const shapes = [...new Set(pool.flatMap(s => calls(game, s).map(c => c.kind)))];
  games.push({ shapes, id: game.id, name: game.name, engine: game.engine, settings: game.p, secs, stakeUsd, pool, eligible, excluded, status: eligible.length === 0 ? 'no-perp' : excluded.length ? 'perp-partial' : 'perp',
    exceptions, markets, open: 'At start_trade with a valid desk quote. Band delta starts flat.', manage: 'Read position size, mark and unrealised P&L. Rebalance band delta as the mark changes.', close: 'Flatten the filled exposure when the call settles at its bell.' });
}
updatePlans(games, phoenix.map(m => ({ symbol: m.market, status: m.status, isolatedOnly: m.isolatedOnly })));
publishEligibility(games);
// Ship only the small eligibility manifest in the mobile bundle.
const counts = coverageCounts(games);
const asOf = new Date().toISOString();
const report = { asOf, counts, stakeUsd, maxNotionalUsd: 250, deskSlot: context.slot, desk, venueMarkets: { phoenix: phoenix.map(m => ({ symbol: m.market, status: m.status, isolatedOnly: m.isolatedOnly })), jupiter, pacifica }, games };
writeFileSync(file('../../docs/proof/game-perps.json'), JSON.stringify(report, null, 1) + '\n');
writeTable(report);
console.log(games.length, counts);

function publishEligibility(games: GameCoverage[]) {
  writeFileSync(file('../../app/src/games/perp-markets.json'), JSON.stringify(Object.fromEntries(games.map(g => [g.id, g.eligible])), null, 1) + '\n');
  writeFileSync(file('../../app/src/games/perp-direct.json'), JSON.stringify(Object.fromEntries(games.filter(g => g.direct?.length).map(g => [g.id, g.direct])), null, 1) + '\n');
}
function coverageCounts(games: GameCoverage[]) {
  return { ...Object.fromEntries(['perp', 'perp-partial', 'quiz', 'no-perp'].map(s => [s, games.filter(g => g.status === s).length])),
    multiLeg: games.filter(g => g.multiLeg && g.eligible.length).length };
}
function updatePlans(games: GameCoverage[], venue: { symbol: string; status: string; isolatedOnly: boolean }[]) {
  const available = new Set(venue.filter(m => m.status === 'active' && !m.isolatedOnly).map(m => m.symbol));
  for (const g of games) {
    const game = GAMES.find(item => item.id === g.id)!;
    for (const market of g.markets) for (const v of market.variants)
      v.replication ??= v.call.approx || v.call.kind !== 'perp' || g.engine === 'ko' ? 'approximate' : 'exact';
    if (isQuiz(g)) {
      Object.assign(g, { status: 'quiz', pool: g.pool, eligible: [], excluded: g.pool, markets: [], shapes: [], exceptions: [QUIZ_LABEL], open: QUIZ_LABEL, manage: '—', close: '—' });
      continue;
    }
    if (DIRECT_ENGINES.has(g.engine)) {
      // The desk quotes predictions only where they are open; a stock or FX up/down call can still be a player-signed
      // directional Phoenix leg, long for 'ends above' and short for 'ends below', closed reduce-only at the bell.
      for (const market of g.markets) {
        if (market.variants.length || !available.has(market.symbol) || !market.reasons.some(r => DESK_CLOSED.test(r))) continue;
        for (const call of calls(game, market.symbol).filter(c => c.kind === 'above')) {
          const side = call.side === 'yes' ? 'long' as const : 'short' as const;
          if (market.variants.some(v => v.route.venue === 'phoenix-perp' && v.route.side === side)) continue;
          market.variants.push({ call, replication: 'approximate', sigma60Bps: 0, direct: true,
            route: { venue: 'phoenix-perp', symbol: market.symbol, side, notionalUsd: g.stakeUsd, approx: true, basis: DIRECT_BASIS } });
        }
      }
      g.eligible = g.markets.filter(m => m.variants.length).map(m => m.symbol);
      g.excluded = g.pool.filter(s => !g.eligible.includes(s));
      g.direct = g.markets.filter(m => m.variants.some(v => v.direct)).map(m => m.symbol);
      g.status = g.eligible.length === 0 ? 'no-perp' : g.excluded.length ? 'perp-partial' : 'perp';
      if (g.direct.length) Object.assign(g, { open: DIRECT_BASIS, manage: 'Read signed base lots, entry, mark and P&L from the player trader.', close: 'Reduce only at the bell.' });
      continue;
    }
    if (!LEG_ENGINES.has(g.engine)) continue;
    const pairedMarkets = game.p?.pairs as string[][] | undefined;
    const pool = pairedMarkets ? [...new Set(pairedMarkets.flat())] : g.pool;
    const supported = pool.filter(s => available.has(s));
    const board = realBoard(game, supported);
    const eligible = !board ? [] : pairedMarkets ? [...new Set((board.p!.pairs as string[][]).flat())] : supported;
    const excluded = pool.filter(s => !eligible.includes(s));
    const k = Number(game.p?.k ?? 1);
    const syms = pairedMarkets && board ? (board.p!.pairs as string[][])[0] : eligible;
    const approx = g.engine === 'snipe' || g.engine === 'elim' || (g.engine === 'race' && !!game.p?.metric && game.p.metric !== 'up');
    const replication = approx ? 'approximate' : 'exact';
    const basis: Record<string, string> = { race: 'long player / short bot', leader: 'chase: long leader / short laggard; reverse for Fade',
      draft: 'long player basket / short bot basket', elim: 'long pick / short bot until first cut', picks: 'direction per selected price line',
      snipe: 'buy/sell tap to bell', royale: 'one independent direction per measured window' };
    let rehearsal: PlannedLeg[] = [];
    if (eligible.length) {
      if (g.engine === 'snipe') rehearsal = directional(syms[0], game.p?.side === 'sell' ? 'short' : 'long', replication).legs;
      else if (g.engine === 'royale') rehearsal = [...directional(syms[0], 'long', 'exact').legs, ...directional(syms[0], 'short', 'exact').legs];
      else if (g.engine === 'picks') rehearsal = syms.slice(0, Number(game.p?.min ?? 2)).map((symbol, i, all) => ({ symbol, side: i % 2 ? 'short' : 'long', weight: 1 / all.length, replication: 'exact' }));
      else rehearsal = paired(syms.slice(0, k), syms.slice(k, 2 * k), replication).legs;
    }
    const markets = pool.map(symbol => ({ symbol, reasons: eligible.includes(symbol) ? [] : ['No complete eligible Phoenix lineup'],
      variants: eligible.includes(symbol) ? (['long','short'] as const).map(side => ({
        call: perp(symbol, side, 1, basis[g.engine], { approx }), replication, sigma60Bps: 0,
        route: { venue: 'phoenix-perp' as const, side, symbol, notionalUsd: g.stakeUsd * (rehearsal[0]?.weight ?? 1), approx, basis: basis[g.engine] }
      })) : [] }));
    Object.assign(g, { pool, eligible, excluded, rehearsal, markets, multiLeg: g.engine !== 'snipe',
      status: !eligible.length ? 'no-perp' : excluded.length ? 'perp-partial' : 'perp', shapes: [basis[g.engine]], exceptions: [],
      open: basis[g.engine], manage: 'Read signed base lots, entry, mark and P&L from the player trader and asset map.',
      close: g.engine === 'elim' ? 'First cut involving a backed market.' : g.engine === 'royale' ? 'Each window bell. Skip below one lot.' : 'Reduce only at the bell.' });
  }
}

function writeTable({ games, asOf, deskSlot }: { games: GameCoverage[]; asOf: string; deskSlot: number }) {
 const rows = games.map(g => {
   const variants = g.markets.flatMap(m => m.variants);
   const exceptions = [...new Set(g.exceptions.map(s => s.replaceAll("\\'", "'").replace('${mine.length}', 'multi')))];
   const shapes = g.shapes.join(', ') || exceptions[0] || 'No matching call';
   const venues = [...new Set(variants.map(v => v.route.venue + (v.direct ? ' (direct leg)' : v.call.kind === 'above' ? ' (delta)' : '')))].join(', ');
   return '| ' + [g.name, g.engine, shapes, venues || '—', [...new Set(variants.map(v => v.replication))].join(', ') || '—', g.status, g.eligible.join(', ') || '—', g.excluded.join(', ') || '—'].join(' | ') + ' |';
 });
 const eligible = games.filter(g => g.eligible.length);
 type Leg = { status: string; openLiquidity?: { kind: string }; closeLiquidity?: { kind: string } };
 const receipts = eligible.flatMap(g => {
   const path = file(`../../docs/proof/games/${g.id}.json`);
   if (!existsSync(path)) return [];
   const receipt = JSON.parse(readFileSync(path, 'utf8')) as Leg & { legs?: Leg[] };
   return [{ legs: receipt.legs ?? [receipt], plan: Boolean(g.rehearsal?.length && receipt.legs) }];
 });
 const maker = (leg: Leg) => leg.openLiquidity?.kind === 'fork-maker' || leg.closeLiquidity?.kind === 'fork-maker';
 const counts = (label: string, legs: Leg[]) => '| ' + [label, legs.length,
   legs.filter(leg => leg.status === 'closed' && !maker(leg)).length, legs.filter(leg => leg.status === 'closed' && maker(leg)).length,
   ...['no-position', 'failed', 'skipped'].map(status => legs.filter(leg => leg.status === status).length)].join(' | ') + ' |';
 const index = file('../../docs/judge/signed-local.json');
 const signed = existsSync(index) ? JSON.parse(readFileSync(index, 'utf8')) : {};
 const proof = ['## Recorded proof', '',
   `Per-game receipts cover ${receipts.length} of ${eligible.length} eligible games. Signed local stills cover ${eligible.filter(g => signed[g.id]).length} of ${eligible.length}. [Receipts and stills](judge/JUDGE-TABLE.md)`, '',
   '| Scope | Receipt legs | Closed on the cloned book | Closed against fork maker liquidity | No position | Failed | Skipped |', '|---|---:|---:|---:|---:|---:|---:|',
   counts('All currently eligible games', receipts.flatMap(r => r.legs)),
   counts('Planned legs within that total', receipts.filter(r => r.plan).flatMap(r => r.legs)), '',
   'A closed leg has a confirmed open, a marked position, a confirmed flat close and realised P&L. Mainnet makers do not refresh their quotes on a fork, so a cloned book can be empty when an order arrives; the receipt then keeps the real first rejection and a fork-only maker rests the opposite side at the cloned mark. Those legs are counted as closed against fork maker liquidity, never as cloned-book fills. A band round whose hedge never reaches one lot has no position. [Historical retries and failure reasons](../TESTING.md)', '', '## Routing inventory', ''];
 writeFileSync(file('../../docs/GAME-PERPS.md'), ['# Game perp coverage', '', asOf + ' · ' + games.length + ' games · live desk slot ' + deskSlot + '.', '',
  'For a desk-backed game, a market qualifies when a playable call passes the desk quote and routes to a perp. For a player-signed Phoenix game, the full selection must fit an eligible lineup of active cross-margin markets. The audit uses the initial $10 stake, the engine’s cold-start width and the configured $250 desk hedge cap. Choices, odds, available cover and order-book depth can change during play. The JSON includes sizes, rejected quotes and conditional no-trade choices. Spot and prediction shares do not count. A band starts with zero exposure and may finish without a fill.', '',
  'For pairs and baskets, exact describes the sign of the relative return before fees and lot rounding. Race variants scored by drop or absolute move, elimination, and snipe timing are approximate. Real-mode slips deal directional price lines. The signed wallet opens each Phoenix leg and closes its confirmed lots reduce-only. Realised P&L uses the isolated change in collateral across each confirmed order.', '',
  ...proof, '[Market lists, per-market calls and routing rules](proof/game-perps.json)', '', '| Game | Engine | Quoted shape | Venue | Leg replication | Coverage | Eligible markets | Excluded markets |', '|---|---|---|---|---|---|---|---|', ...rows, ''].join('\n'));
}
