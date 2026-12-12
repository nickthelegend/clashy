// MIT · Copyright (c) 2026 Nivesh Gajengi
// Round 3 (R3-4): sets each crypto coin's crank move band from its measured volatility (admin key).
//   CLASHY_ROLE=admin npx tsx scripts/set-bands.ts [--dry-run]
// Without a band the program lets the crank move a feed at most 0.25% a second, 3% at most (DEFAULT_BAND_*): about 50x
// a large-cap stock's typical one-second move. Crypto can move faster, so a coin whose 60 s volatility (the standard
// deviation of its 60 s return, from Coinbase 1 m candles over the last day, as desk-setup.ts measures it) is high gets
// a band of 3 sigma of a minute per second, capped at 30 sigma; never under the default, never over the program's
// maximum (1% a second, 10%). Stocks (no 24 h candle feed) keep the default.
// Tightening a band, or setting one before the coin's feed has a price, applies at once; loosening a live feed's band is
// queued behind the 2-day admin timelock (scripts/apply-due.ts or the crank applies it once due), and a pending band
// change blocks games on that coin and wars from starting if they would still be live when it lands.
import { COINS, P, authority, base, baseProgram, programId } from '../tests/common.ts';

const DEFAULT = { per: 25, cap: 300 }, MAX = { per: 100, cap: 1_000 };
const dry = process.argv.includes('--dry-run');

async function vol60(product: string): Promise<number> {
  const r = await fetch(`https://api.exchange.coinbase.com/products/${product}/candles?granularity=60`, { signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`Coinbase candles for ${product}: HTTP ${r.status}`);
  const rows = (await r.json()) as number[][]; // [time, low, high, open, close, volume], newest first
  const closes = rows.map((x) => x[4]!).reverse();
  const rets = closes.slice(1).map((c, i) => Math.log(c / closes[i]!));
  if (rets.length < 60) throw new Error(`Coinbase candles for ${product}: only ${rets.length} returns`);
  const m = rets.reduce((a, b) => a + b, 0) / rets.length;
  return Math.sqrt(rets.reduce((a, b) => a + (b - m) ** 2, 0) / (rets.length - 1)) * 10_000;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v)));
for (const [coin, c] of COINS.entries()) {
  if (!c.product) { console.log(`${c.symbol}: no 24 h candle feed, keeps the default ${DEFAULT.per} bps/s, cap ${DEFAULT.cap}`); continue; }
  const vol = await vol60(c.product);
  const per = clamp(3 * vol, DEFAULT.per, MAX.per), cap = clamp(30 * vol, DEFAULT.cap, MAX.cap);
  const info = await base.getAccountInfo(P.band(coin));
  const cur = info?.owner.equals(programId) ? baseProgram.coder.accounts.decode('feedBand', info.data) : null;
  const now = cur ? `${cur.bpsPerSec} bps/s, cap ${cur.capBps}` : 'default';
  console.log(`${c.symbol}: 60 s volatility ${vol.toFixed(1)} bps → band ${per} bps/s, cap ${cap} (now ${now})`);
  if (dry || (cur && cur.bpsPerSec === per && cur.capBps === cap)) continue;
  const sig = await baseProgram.methods.setFeedBand(coin, per, cap).accountsPartial({ authority: authority.publicKey, band: P.band(coin), baseFeed: P.baseFeed(coin), feed: P.feed(coin) }).rpc();
  const after = baseProgram.coder.accounts.decode('feedBand', (await base.getAccountInfo(P.band(coin)))!.data);
  console.log(`  ${after.bpsPerSec === per && after.capBps === cap ? 'applied' : 'queued behind the timelock'} (${sig})`);
}
