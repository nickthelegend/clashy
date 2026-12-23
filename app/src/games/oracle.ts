// Solana's own prices for the games (Dec 22). A round played with the wallet's USDC is entered and settled at the oracle
// price on the MagicBlock rollup, which can sit a hair away from the Phoenix and Pacifica marks the practice rounds use.
// While a wallet round is on, the game must show the price that decides the money, so this wraps the live feed: the desk's
// markets come from their on-chain price accounts, everything else is unchanged.
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import * as anchor from '@coral-xyz/anchor';
import idl from '@/chain/idl.json';
import { MB, PublicKey, er } from '@/chain/client';
import { within } from '@/chain/within';
import { STALE_MS, tickerOf, type Feed, type Mark, type Tick } from './feed';
import { withOracle } from './kit/oracle-view';
import { TRADE_MARKETS, coinIndex, priceOf, unitOf } from './kit/trade-call';

const POLL_MS = 1000;
const KEEP_MS = 20 * 60_000;
const marks = new Map<string, Mark>();
const hist = new Map<string, Tick[]>();
const seen = new Map<string, number>();
let version = 0;
const subs = new Set<() => void>();
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const snap = () => version;

let coder: anchor.BorshAccountsCoder | undefined;
/** The raw price and publish time (unix seconds) in a price account: MagicBlock's oracle, or Clashy's own feed. */
function decode(owner: PublicKey, data: Buffer): { raw: number; ts: number } {
  if (owner.equals(MB.oracle)) {
    const o = 40 + (data[40] === 0 ? 2 : 1) + 32; // PriceUpdateV2: price i64, conf u64, exponent i32, publish time i64
    return { raw: Number(data.readBigInt64LE(o)), ts: Number(data.readBigInt64LE(o + 20)) };
  }
  coder ??= new anchor.BorshAccountsCoder(idl as anchor.Idl);
  const f = coder.decode('PriceFeed', data);
  return { raw: Number(f.price), ts: Number(f.updated_at ?? f.updatedAt) };
}

async function poll(syms: string[]) {
  const idx = syms.map((s) => coinIndex(tickerOf(s))!);
  const infos = await within(STALE_MS, () => er.getMultipleAccountsInfo(idx.map((i) => new PublicKey(TRADE_MARKETS[i]!.account))));
  const t = Date.now();
  infos.forEach((info, k) => {
    if (!info) return;
    const sym = syms[k]!, { raw, ts } = decode(info.owner, Buffer.from(info.data));
    // a price counts as new only when its publish time moved: an oracle that stopped goes stale like any other feed
    if (!(raw > 0) || seen.get(sym) === ts) return;
    seen.set(sym, ts);
    const p = priceOf(idx[k]!, raw) * unitOf(sym);
    marks.set(sym, { p, t });
    const h = hist.get(sym) ?? [];
    h.push({ t, p });
    while (h.length && t - h[0]!.t > KEEP_MS) h.shift();
    hist.set(sym, h);
  });
  version += 1; subs.forEach((f) => f());
}

/** The live feed with the desk's markets at Solana's price, while `on`. */
export function useOracleFeed(live: Feed, on: boolean, syms: string[]): Feed {
  const key = on ? syms.join(',') : '';
  useEffect(() => {
    if (!key) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => {
      await poll(key.split(',')).catch(() => undefined); // a missed read leaves the marks to go stale, never a made-up price
      if (alive) timer = setTimeout(loop, POLL_MS);
    };
    void loop();
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, [key]);
  const v = useSyncExternalStore(subscribe, snap, snap);
  return useMemo(() => (key ? withOracle(live, new Set(key.split(',')), marks, hist, v) : live), [live, key, v]);
}
