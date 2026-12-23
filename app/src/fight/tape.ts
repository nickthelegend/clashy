// The live price the fight runs on: five exchanges' public order books, blended (blend.ts), 20 to 30 real moves a second
// on every coin at any hour (measured Dec 23 2026; Coinbase alone gave Solana one move every two seconds). Real or
// nothing: with no exchange answering there is no fight, and the screen says so. Practice only: money rounds settle on the
// program's own price feed, never on this.
import { fetchCandles } from '@/data/markets';
import { Blend, leaning, type Quote } from './blend';
import { sigmaFor, sigmaOf, sigmaOfMinutes } from './engine';

export const COINS = ['BTC', 'ETH', 'SOL'] as const;
export type Coin = (typeof COINS)[number];
export type TapeState = 'connecting' | 'live' | 'down';
const KEEP_MS = 90_000;
const now = () => performance.now();

type Row = [string | number, string | number];
type Msg = Record<string, unknown> & { data?: unknown };
type Venue = { id: string; url: (c: Coin) => string; hello?: (c: Coin) => object; read: (m: Msg) => Quote | null };
const quote = (b?: Row, a?: Row): Quote | null => (b && a ? { bid: Number(b[0]), bidSize: Number(b[1]), ask: Number(a[0]), askSize: Number(a[1]) } : null);
/** Each venue: where, what to ask for, and how it says its best bid and ask. */
const VENUES: Venue[] = [
  {
    id: 'coinbase', url: () => 'wss://ws-feed.exchange.coinbase.com', hello: (c) => ({ type: 'subscribe', product_ids: [`${c}-USD`], channels: ['ticker'] }),
    read: (m) => (m.type === 'ticker' ? quote([m.best_bid as string, m.best_bid_size as string], [m.best_ask as string, m.best_ask_size as string]) : null),
  },
  {
    id: 'kraken', url: () => 'wss://ws.kraken.com/v2', hello: (c) => ({ method: 'subscribe', params: { channel: 'ticker', symbol: [`${c}/USD`], event_trigger: 'bbo' } }),
    read: (m) => { const d = m.channel === 'ticker' ? (m.data as { bid: number; bid_qty: number; ask: number; ask_qty: number }[])[0] : null; return d ? quote([d.bid, d.bid_qty], [d.ask, d.ask_qty]) : null; },
  },
  {
    id: 'okx', url: () => 'wss://ws.okx.com:8443/ws/v5/public', hello: (c) => ({ op: 'subscribe', args: [{ channel: 'tickers', instId: `${c}-USDT` }] }),
    read: (m) => { const d = (m.data as { bidPx: string; bidSz: string; askPx: string; askSz: string }[] | undefined)?.[0]; return d ? quote([d.bidPx, d.bidSz], [d.askPx, d.askSz]) : null; },
  },
  {
    id: 'binance', url: (c) => `wss://data-stream.binance.vision/ws/${c.toLowerCase()}usdt@depth5@100ms`,
    read: (m) => { const d = m as { bids?: Row[]; asks?: Row[] }; return quote(d.bids?.[0], d.asks?.[0]); },
  },
  {
    id: 'hyperliquid', url: () => 'wss://api.hyperliquid.xyz/ws', hello: (coin) => ({ method: 'subscribe', subscription: { type: 'bbo', coin } }),
    read: (m) => { const b = m.channel === 'bbo' ? (m.data as { bbo: ({ px: string; sz: string } | null)[] }).bbo : null; return b?.[0] && b[1] ? quote([b[0].px, b[0].sz], [b[1].px, b[1].sz]) : null; },
  },
];

export class Tape {
  points: { t: number; p: number }[] = [];
  state: TapeState = 'connecting';
  onTick: ((p: number) => void) | null = null;
  onState: ((s: TapeState) => void) | null = null;
  readonly coin: Coin;
  private blend = new Blend();
  private socks = new Map<string, WebSocket>();
  private tries = new Map<string, number>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private closed = false;
  private hour: number | null = null;
  constructor(coin: Coin) { this.coin = coin; }

  open() {
    this.closed = false;
    if (this.hour === null) fetchCandles(this.coin).then((c) => { this.hour = sigmaOfMinutes(c.slice(-60)); }).catch(() => { /* the live prices alone will do */ });
    for (const v of VENUES) this.connect(v);
    this.later(() => { if (this.state === 'connecting') this.set('down'); }, 8000);
  }

  private later(f: () => void, ms: number) {
    const h = setTimeout(() => { this.timers.delete(h); if (!this.closed) f(); }, ms);
    this.timers.add(h);
  }

  private set(s: TapeState) { if (s !== this.state) { this.state = s; this.onState?.(s); } }

  private connect(v: Venue) {
    let ws: WebSocket;
    try { ws = new WebSocket(v.url(this.coin)); } catch { return; } // this venue is blocked here: the others carry on
    this.socks.set(v.id, ws);
    ws.onopen = () => { if (v.hello) ws.send(JSON.stringify(v.hello(this.coin))); };
    ws.onmessage = (e) => {
      if (this.closed || this.socks.get(v.id) !== ws) return;
      let q: Quote | null = null;
      try { q = v.read(JSON.parse(String(e.data)) as Msg); } catch { return; }
      const lean = q && leaning(q);
      if (!lean) return;
      const t = now(), was = this.blend.price, p = this.blend.put(v.id, lean, t);
      if (p === null) return;
      this.tries.set(v.id, 0); this.set('live');
      if (p !== was) {
        this.points.push({ t, p });
        if (this.points[0]!.t < t - KEEP_MS - 5000) this.points = this.points.filter((x) => x.t >= t - KEEP_MS);
      }
      this.onTick?.(p);
    };
    ws.onclose = () => {
      if (this.closed || this.socks.get(v.id) !== ws) return;
      this.socks.delete(v.id); this.blend.drop(v.id);
      if (![...this.socks.values()].some((s) => s.readyState === WebSocket.OPEN)) this.set('down');
      const n = this.tries.get(v.id) ?? 0; this.tries.set(v.id, n + 1);
      this.later(() => this.connect(v), Math.min(15_000, 600 * 2 ** n));
    };
    ws.onerror = () => { /* onclose follows, with the retry */ };
  }

  private hangUp() {
    for (const h of this.timers) clearTimeout(h);
    this.timers.clear();
    const all = [...this.socks.values()]; this.socks.clear();
    for (const s of all) s.close();
  }

  retry() { this.hangUp(); this.tries.clear(); this.set('connecting'); this.open(); }
  close() { this.closed = true; this.hangUp(); }
  get price() { return this.points.at(-1)?.p ?? null; }
  /** How far this coin moves in a second, from the last minute and the last hour. Null until there is enough of either. */
  sigma() { return sigmaFor(sigmaOf(this.points.filter((x) => x.t >= now() - 60_000)), this.hour); }
}
