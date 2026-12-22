// The desktop rail's market list: every market the crank prices, live, with its last 24 hours. Prices and samples come
// from the relay's recorded history (chain/history-prices.ts), one a minute; a market with no sample isn't drawn.
import { router, type Href } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { HISTORY_SYMS, usePriceHistory } from '@/chain/history-prices';
import { STOCKS } from '@/chain/stocks';
import { COIN_SYMBOLS } from '@/chain/client';
import { CoinToken, coinName } from './clash';
import { ErrorLine, SkeletonRows, Sparkline, Txt } from './kit';
import { C, FONT } from './tokens';

const usd = (n: number) => `$${n.toLocaleString('en-US', n >= 10_000 ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const href = (sym: string): Href => {
  const s = STOCKS.find((x) => COIN_SYMBOLS[x.coin] === sym);
  return (s ? `/stock/${s.symbol}` : `/practice/${sym}-PERP`) as Href;
};

export function MarketRail() {
  const h = usePriceHistory('24h');
  const pts = h.data?.points ?? [];
  const rows = HISTORY_SYMS.map((sym) => ({ sym, p: pts.map((x) => x.p[sym]).filter((x): x is number => typeof x === 'number') })).filter((r) => r.p.length > 1);
  if (!h.data && h.error) return <ErrorLine msg="Prices are offline right now." onRetry={h.reload} />;
  if (!h.data) return <SkeletonRows n={6} />;
  if (!rows.length) return null;
  return (
    <View style={{ gap: 2 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, paddingHorizontal: 6 }}>
        <Txt v="h2">Markets</Txt>
        <Text style={{ ...FONT.medium, fontSize: 14, color: C.muted }}>24h</Text>
      </View>
      {rows.map(({ sym, p }) => {
        const last = p[p.length - 1]!;
        const pct = (last / p[0]! - 1) * 100;
        const step = Math.max(1, Math.floor(p.length / 40));
        const line = p.filter((_, i) => i % step === 0 || i === p.length - 1);
        return (
          <Pressable key={sym} onPress={() => router.push(href(sym))} accessibilityRole="link" accessibilityLabel={`${coinName(sym)}, ${usd(last)}, ${pct >= 0 ? 'up' : 'down'} ${Math.abs(pct).toFixed(2)} percent in 24 hours`}
            style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => ({ flexDirection: 'row', alignItems: 'center', gap: 11, height: 58, paddingHorizontal: 6, borderRadius: 14, backgroundColor: hovered ? C.s1 : 'transparent', opacity: pressed ? 0.6 : 1 })}>
            <CoinToken sym={sym} size={36} />
            <Text style={{ ...FONT.semi, fontSize: 16, color: C.ink, width: 62 }}>{sym}</Text>
            <Sparkline data={line} w={72} h={30} />
            <View style={{ flex: 1, alignItems: 'flex-end' }}>
              <Text style={{ ...FONT.semi, fontSize: 16, color: C.ink, fontVariant: ['tabular-nums'] }}>{usd(last)}</Text>
              <Text style={{ ...FONT.medium, fontSize: 14, color: pct >= 0 ? C.up : C.down, fontVariant: ['tabular-nums'] }}>{pct >= 0 ? '+' : '−'}{Math.abs(pct).toFixed(2)}%</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}
