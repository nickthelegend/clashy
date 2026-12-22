// The card under a call on any market (a token, a memecoin, a perp): its real logo, where it trades, the live price
// and 24h move, and a way into it. Stash-stock calls keep PositionCard (feed.tsx), which shows the author's real shares.
import { router, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { tradeShownPct, type TradeTag } from '@/chain/calls';
import { fmtPrice, resolveMarket, signedPct, usePrices, type Market } from '@/chain/practice';
import { Row, Txt } from './kit';
import { MarketLogo } from './practice-kit';
import { C } from './tokens';

const cache = new Map<string, Market | null>();
export function useMarket(id: string | null) {
  const [m, setM] = useState<Market | null | undefined>(id ? cache.get(id) : undefined);
  useEffect(() => {
    if (!id) return;
    if (cache.has(id)) { setM(cache.get(id)); return; }
    let alive = true;
    resolveMarket(id).then((x) => { cache.set(id, x); if (alive) setM(x); }).catch(() => alive && setM(null));
    return () => { alive = false; };
  }, [id]);
  return m;
}

/** The trade a call carries: side and leverage, entry and exit (or the live price), and its move on the margin. */
export function TradeStrip({ t, m, now }: { t: TradeTag; m?: Market; now?: number }) {
  const { pct } = tradeShownPct(t, now);
  const spot = m && m.kind !== 'perp' && t.lev === 1;
  const color = pct === undefined ? C.muted : pct >= 0 ? C.up : C.down;
  const what = spot ? (t.exit ? 'Sold' : 'Holding') : `${t.side === 'long' ? 'Long' : 'Short'} ${t.lev}x`;
  return (
    <Row style={{ gap: 8, marginTop: 14 }}>
      <Txt v="label" color={spot ? C.ink : t.side === 'long' ? C.up : C.down}>{what}</Txt>
      <Txt v="small" lines={1} style={{ flex: 1, fontVariant: ['tabular-nums'] }}>${t.margin.toLocaleString('en-US', { maximumFractionDigits: 2 })} practice{t.exit ? ', closed' : ''}</Txt>
      <Txt v="label" color={color} style={{ fontSize: 18, fontVariant: ['tabular-nums'] }}>{pct === undefined ? '…' : signedPct(pct)}</Txt>
    </Row>
  );
}

export function MarketCallCard({ id, trade, seq }: { id: string; trade?: TradeTag | null; seq?: number }) {
  const m = useMarket(id);
  const { prices } = usePrices(m ? [m.mint] : [], 15_000);
  const px = m ? prices[m.mint] : undefined;
  const ch = px?.change24h ?? m?.change24h;
  if (m === null) return null;
  return (
    <Pressable onPress={() => m && router.push((trade && seq !== undefined ? `/trade/${seq}` : `/practice/${m.id}`) as Href)} disabled={!m} accessibilityRole="button" accessibilityLabel={m ? (trade && seq !== undefined ? `Open the ${m.symbol} trade` : `Open ${m.name}`) : 'Market'}
      style={({ pressed }) => ({ marginTop: 12, padding: 16, borderRadius: 24, backgroundColor: pressed ? '#2A2A33' : C.s2 })}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      {m ? <MarketLogo m={m} size={48} /> : <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: '#2A2A33' }} />}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt v="label" lines={1}>{m ? (m.kind === 'perp' ? m.symbol : m.name) : '…'}</Txt>
        <Txt v="small" lines={1} style={{ marginTop: 1 }}>
          {!m ? 'Loading…' : m.kind === 'perp' ? `Up to ${m.maxLev}x` : m.symbol}
        </Txt>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Txt v="num" lines={1}>{px ? fmtPrice(px.usdPrice) : m?.price !== undefined ? fmtPrice(m.price) : '…'}</Txt>
        {ch !== undefined ? <Txt v="small" color={ch >= 0 ? C.up : C.down} style={{ fontVariant: ['tabular-nums'] }}>{signedPct(ch)}</Txt> : null}
      </View>
      </View>
      {trade ? <TradeStrip t={trade} m={m} now={px?.usdPrice} /> : null}
    </Pressable>
  );
}
