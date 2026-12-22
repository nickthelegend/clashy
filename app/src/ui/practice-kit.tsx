// Pieces shared by the two Practice screens: real market logos, the "Practice money" badge, stat tiles, an open paper
// trade with live P&L, and the drawer that closes one at the live price.
import { Image } from 'expo-image';
import type { Href } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { errText } from '@/chain/useChain';
import {
  VENUES, borrowCost, closeFeeAt, equityOf, fmtPrice, isBookVenue, isFresh, liqPrice, notional, pnlOf, signedPct, signedUsd,
  type Closed, type Market, type Position, type Practice, type Px,
} from '@/chain/practice';
import { bookFresh, fillQty, useBookFeed, type BookFeed } from '@/chain/venues';
import type { TradeTag } from '@/chain/calls';
import { useCreate } from './create';
import { ProfileAvatar, STOCK_ART } from './feed';
import { Share as ShareIcon } from './icons';
import { ART, ErrorLine, Row, Txt } from './kit';
import { Sheet } from './sheet';
import { NoBubble, ShareTradeSheet } from './trade-share';
import { C, FONT } from './tokens';

export const CARD = '#111116';
export const HAIR = '#1F1F27';
const MAJOR: Record<string, number> = { SOL: ART.logoSOL, BTC: ART.logoBTC, ETH: ART.logoETH };
/** Meme coins whose venue metadata has no icon, or one whose host refuses cross-site loads: their real marks, bundled
 *  (sources: CoinGecko, the same files as clashy-base/app/assets/coins/CREDITS.md; owners keep their trademarks). */
const MEME: Record<string, number> = {
  WIF: require('../../assets/logos/wif.png'), TRUMP: require('../../assets/logos/trump.png'),
  FARTCOIN: require('../../assets/logos/fartcoin.png'), PUMP: require('../../assets/logos/pump.png'),
  USELESS: require('../../assets/logos/useless.png'), PENGU: require('../../assets/logos/pengu.png'),
};

/** Logos whose own background is black. */
const DARK_MARK = new Set(['FARTCOIN']);
/** Monogram colours for a coin with no loadable logo: disc, letter. */
const MONO: readonly (readonly [string, string])[] = [['#7B61FF', '#fff'], ['#F0468C', '#fff'], ['#FF7A45', '#1A0D06'], ['#22C58B', '#04120A'], ['#2EA8FF', '#03121F'], ['#FFC94A', '#1A1206']];

type LogoOf = Pick<Market, 'kind' | 'icon' | 'stockSym' | 'art'> & { symbol?: string };
/** The real logo: bundled for the five stocks, SOL / BTC / ETH and the meme coins above, Jupiter's token icon for the rest. A token
 *  whose image host refuses to be loaded from another site gets its initial on a disc, never an empty circle. */
export function MarketLogo({ m, size = 40 }: { m: LogoOf; size?: number }) {
  const local = m.stockSym ? STOCK_ART[m.stockSym] : m.art ? MAJOR[m.art] : m.symbol ? MEME[m.symbol.toUpperCase()] : undefined;
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [m.icon]);
  // stocks (and stock perps) sit on a rounded tile: their logos are wordmarks, not coins
  const tile = m.kind === 'stock' || !!m.stockSym;
  if (!local && (broken || !m.icon) && !tile) {
    // no logo we can load: a coin-like monogram in a colour of its own (the same symbol always gets the same one)
    const sym = (m.symbol ?? '?').replace(/^k(?=[A-Z])/, '').replace(/[^A-Za-z0-9]/g, '').toUpperCase() || '?';
    const [bg, fg] = MONO[[...sym].reduce((a, ch) => a + ch.charCodeAt(0), 0) % MONO.length]!;
    return (
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, borderWidth: Math.max(1.5, size / 26), borderColor: 'rgba(255,255,255,0.22)', alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ ...FONT.bold, fontSize: size * 0.44, color: fg, letterSpacing: -0.5 }} allowFontScaling={false}>{sym.slice(0, 1)}</Text>
      </View>
    );
  }
  if (tile) {
    return (
      <View style={{ width: size, height: size, borderRadius: size * 0.3, backgroundColor: CARD, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
        {local ? <Image source={local} style={{ width: size * 0.86, height: size * 0.86 }} contentFit="contain" />
          : m.icon ? <Image source={{ uri: m.icon }} style={{ width: size, height: size }} contentFit="cover" transition={150} /> : null}
      </View>
    );
  }
  // a mark drawn on black (Fartcoin's wordmark) gets a light ring, so it reads as a coin on a dark card
  if (local) return <Image source={local} style={{ width: size, height: size, borderRadius: size / 2, ...(DARK_MARK.has((m.symbol ?? '').toUpperCase()) ? { borderWidth: Math.max(1.5, size / 26), borderColor: 'rgba(255,255,255,0.35)' } : null) }} contentFit="cover" />;
  if (m.icon) return <Image source={{ uri: m.icon }} onError={() => setBroken(true)} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: CARD }} contentFit="cover" transition={150} />;
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: C.s2 }} />;
}

const BOT_PIC = require('../../assets/images/icon.png');
/** Clashy Bot's picture: the Clashy mark, so it never passes for a player. */
export function BotPic({ size = 46 }: { size?: number }) {
  return <Image source={BOT_PIC} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#000' }} contentFit="cover" accessibilityLabel="Clashy Bot" />;
}
export function BotTag() {
  return <Txt v="label" color={C.brandSoft}>Bot</Txt>;
}

/** Says once, on every practice screen, that no real money is in play. */
export function PaperBadge() {
  return (
    <View style={{ backgroundColor: C.s2, borderRadius: 14, paddingHorizontal: 12, height: 28, justifyContent: 'center' }}>
      <Txt v="small" color={C.brandSoft} style={{ ...FONT.semi }}>Practice money</Txt>
    </View>
  );
}

export function SideTag({ p }: { p: Pick<Position, 'kind' | 'side' | 'lev'> }) {
  const long = p.side === 'long';
  const text = p.kind === 'perp' ? `${long ? 'Long' : 'Short'} ${p.lev}x` : 'Spot';
  return (
    <View style={{ backgroundColor: p.kind === 'perp' ? (long ? C.upBg : C.downBg) : C.s2, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 }}>
      <Txt v="small" color={p.kind === 'perp' ? (long ? C.up : C.down) : C.muted} style={{ fontSize: 13 }}>{text}</Txt>
    </View>
  );
}

export function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <Txt v="small" lines={1}>{label}</Txt>
      <Txt v="h2" color={color} lines={1} style={{ marginTop: 2, fontVariant: ['tabular-nums'] }}>{value}</Txt>
    </View>
  );
}

export function Cell({ label, value, color, align = 'left' }: { label: string; value: string; color?: string; align?: 'left' | 'center' | 'right' }) {
  return (
    <View style={{ flex: 1, minWidth: 0, alignItems: align === 'right' ? 'flex-end' : align === 'center' ? 'center' : 'flex-start' }}>
      <Txt v="small">{label}</Txt>
      <Txt v="label" color={color} lines={1} style={{ marginTop: 2, fontVariant: ['tabular-nums'] }}>{value}</Txt>
    </View>
  );
}

export function Head({ title, right }: { title: string; right?: string }) {
  return (
    <Row style={{ justifyContent: 'space-between', marginTop: 34, marginBottom: 12, gap: 10 }}>
      <Text numberOfLines={1} style={{ ...FONT.bold, fontSize: 26, letterSpacing: -0.95, color: C.ink, flexShrink: 1 }}>{title}</Text>
      {right ? <Txt v="small" lines={1}>{right}</Txt> : null}
    </Row>
  );
}

/** A pill in a bottom bar or drawer. */
export function BarBtn({ title, bg, fg, onPress, disabled, icon, h = 58 }: { title: string; bg: string; fg: string; onPress: () => void; disabled?: boolean; icon?: ReactNode; h?: number }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={title}
      style={({ pressed }) => ({ flex: 1, height: h, borderRadius: 20, backgroundColor: bg, flexDirection: 'row', gap: 7, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, opacity: disabled ? 0.5 : 1, transform: [{ scale: pressed ? 0.97 : 1 }] })}>
      {icon}
      <Text numberOfLines={1} style={{ ...FONT.bold, fontSize: 18, letterSpacing: -0.35, color: fg }}>{title}</Text>
    </Pressable>
  );
}

export function EmptyCard({ art, title, body, action }: { art: number; title: string; body?: string; action?: ReactNode }) {
  return (
    <View style={{ alignItems: 'center', paddingVertical: 18 }}>
      <Image source={art} style={{ width: 128, height: 128 }} contentFit="contain" />
      <Txt v="h2" style={{ marginTop: 6, textAlign: 'center' }}>{title}</Txt>
      {body ? <Txt v="small" style={{ marginTop: 4, textAlign: 'center' }}>{body}</Txt> : null}
      {action}
    </View>
  );
}

/** A Practice trade as it rides on a call (chain/calls.ts): side, leverage, entry, margin and when it opened; once
 *  closed, the exit, when, the profit net of fees and whether it was liquidated. */
export const tradeOf = (p: Position | Closed): TradeTag => ({
  side: p.side, lev: p.lev, entry: p.entry, margin: p.margin, openedAt: p.openedAt,
  ...('exit' in p ? { exit: p.exit, closedAt: p.closedAt, pnl: p.pnl, liquidated: p.reason === 'liquidated' } : {}),
});
/** Copying a trade into Practice: the same side and leverage, and its margin (when given) as the starting amount. Comes
 *  in on the market's URL from a trade's page or a chat's trade card:
 *  /practice/<id>?copy=long&lev=10&amt=500&who=nova&by=<wallet>&at=<their entry>&fade=1 (everything after lev optional).
 *  On a fade, `side` is already the opposite of the caller's. */
export type CopyArgs = { side: 'long' | 'short'; lev: number; margin?: number; who?: string; by?: string; at?: number; fade?: boolean };
type Q = string | string[] | undefined;
export function copyArgs(q: { copy?: Q; lev?: Q; amt?: Q; who?: Q; by?: Q; at?: Q; fade?: Q }): CopyArgs | undefined {
  const one = (x?: Q) => (Array.isArray(x) ? x[0] : x);
  const side = one(q.copy), lev = Number(one(q.lev)), margin = Number(one(q.amt)), at = Number(one(q.at));
  if ((side !== 'long' && side !== 'short') || !(lev >= 1 && lev <= 1000)) return undefined;
  const who = one(q.who)?.slice(0, 32);
  const by = one(q.by);
  return {
    side, lev: Math.round(lev),
    margin: margin > 0 && margin < 1e9 ? Math.round(margin * 100) / 100 : undefined,
    who: who || undefined,
    by: by && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(by) ? by : undefined,
    at: at > 0 && Number.isFinite(at) ? at : undefined,
    fade: one(q.fade) === '1',
  };
}
/** The ticker a person reads in a copy: SOL for SOL-PERP and phoenix-SOL. */
const copySym = (m: Pick<Market, 'kind' | 'symbol' | 'venueSym'>) => (m.kind === 'perp' ? (m.venueSym ?? m.symbol.replace(/-PERP$/, '')) : m.symbol);
/** What a copy does, in the words the button and banner use: "Long SOL 5×", "Buy BONK" (leverage capped at the market's). */
export function copyTarget(c: CopyArgs, m: Pick<Market, 'kind' | 'symbol' | 'venueSym' | 'maxLev'>, side = c.side, lev = c.lev) {
  if (m.kind !== 'perp') return `Buy ${copySym(m)}`;
  return `${side === 'long' ? 'Long' : 'Short'} ${copySym(m)} ${Math.min(lev, m.maxLev)}×`;
}
/** The main button on a copy: "Copy · Long SOL 5× · $10" (Fade on a fade), or null once the form no longer matches. */
export function copyLabel(c: CopyArgs | undefined, m: Pick<Market, 'kind' | 'symbol' | 'venueSym' | 'maxLev'>, side: 'long' | 'short', lev: number, amt: number) {
  if (!c || (m.kind === 'perp' && side !== c.side)) return null;
  return `${c.fade ? 'Fade' : 'Copy'} · ${copyTarget(c, m, side, lev)} · $${amt.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}
/** The copy banner at the top of the terminal: the caller, "Copying @ben" (or "Fading"), the target and their entry
 *  against the live price. One line each. Tapping it reopens the prefilled order form. */
export function CopyBanner({ c, m, now, onPress }: { c: CopyArgs; m: Pick<Market, 'kind' | 'symbol' | 'venueSym' | 'maxLev'>; now?: number; onPress?: () => void }) {
  const who = c.who ? (c.who.includes('…') ? c.who : `@${c.who}`) : 'a call';
  const verb = c.fade && m.kind === 'perp' ? 'Fading' : 'Copying';
  const target = copyTarget(c, m);
  const col = m.kind !== 'perp' || c.side === 'long' ? C.up : C.down;
  const body = (
    <>
      {c.by ? <ProfileAvatar wallet={c.by} size={34} /> : <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(171,159,242,0.22)', alignItems: 'center', justifyContent: 'center' }}><ShareIcon size={15} color={C.brandSoft} /></View>}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt v="label" lines={1} style={{ fontSize: 14.5 }}>{verb} {who}</Txt>
        <Txt v="small" lines={1} style={{ fontSize: 13, fontVariant: ['tabular-nums'] }}>
          <Txt v="small" color={col} style={{ ...FONT.semi, fontSize: 13 }}>{target}</Txt>
          {c.at !== undefined ? ` · ${fmtPrice(c.at)} → ${now !== undefined ? fmtPrice(now) : '…'}` : ''}
        </Txt>
      </View>
      {onPress ? <Txt v="label" color={C.brandSoft} style={{ fontSize: 18 }}>›</Txt> : null}
    </>
  );
  const style = { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: 'rgba(171,159,242,0.13)', borderRadius: 18, paddingHorizontal: 12, minHeight: 54, paddingVertical: 8, marginTop: 12 } as const;
  if (!onPress) return <View style={style} accessibilityLabel={`${verb} ${who}: ${target}`}>{body}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${verb} ${who}: ${target}. Open the order form`}
      style={({ pressed }) => [style, { transform: [{ scale: pressed ? 0.98 : 1 }] }]}>
      {body}
    </Pressable>
  );
}
/** Where one of your own Practice trades opens up: chart, profit, details, Close or Share. */
export const myTradeHref = (p: Position | Closed) => `/trade/me-${p.id}` as Href;

/** Share this trade: to one of your squads' channels as a trade card, or to the feed as a call (the call drawer opens on
 *  its market with the trade on it, marked as paper money). */
export function ShareTrade({ p, pill }: { p: Position | Closed; pill?: boolean }) {
  const { openCall } = useCreate();
  const [open, setOpen] = useState(false);
  const go = () => setOpen(true);
  // the sheet sits inside tappable trade rows: NoBubble keeps its taps from opening the row on web
  const sheet = open ? (
    <NoBubble>
      <ShareTradeSheet open onClose={() => setOpen(false)} side={p.side} lev={p.lev} size={p.margin}
        m={{ id: p.marketId, mint: p.mint, symbol: p.symbol, kind: p.kind, icon: p.icon, stockSym: p.stockSym, art: p.art }}
        onFeed={() => openCall(null, { marketId: p.marketId, trade: tradeOf(p) })} />
    </NoBubble>
  ) : null;
  if (pill)
    return (
      <>
      <Pressable onPress={go} accessibilityRole="button" accessibilityLabel={`Share your ${p.symbol} trade`}
        style={({ pressed }) => ({ height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: C.brand, flexDirection: 'row', alignItems: 'center', gap: 6, transform: [{ scale: pressed ? 0.96 : 1 }] })}>
        <ShareIcon size={15} color={C.onBrand} />
        <Txt v="label" color={C.onBrand}>Share</Txt>
      </Pressable>
      {sheet}
      </>
    );
  return (
    <>
    <Pressable onPress={go} accessibilityRole="button" accessibilityLabel={`Share your ${p.symbol} trade`}
      style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, backgroundColor: pressed ? '#2A2A33' : C.s2, alignItems: 'center', justifyContent: 'center' })}>
      <ShareIcon size={15} color={C.ink} />
    </Pressable>
    {sheet}
    </>
  );
}

/** One open paper trade: live P&L (net of the open fee and borrow), entry, live price, liquidation price, Share, Close. */
export function OpenTrade({ p, px, onClose, onPress }: { p: Position; px?: Px; onClose: () => void; onPress?: () => void }) {
  const [, tick] = useState(0);
  useEffect(() => { if (p.kind !== 'perp') return; const h = setInterval(() => tick((x) => x + 1), 5000); return () => clearInterval(h); }, [p.kind]);
  const price = px?.usdPrice;
  const pnl = price !== undefined ? pnlOf(p, price) : undefined;
  const pct = pnl !== undefined ? (pnl / p.margin) * 100 : undefined;
  const liq = liqPrice(p);
  const color = pnl === undefined ? C.muted : pnl >= 0 ? C.up : C.down;
  // a card that isn't a link is a plain view: a disabled wrapper would mark its Close button disabled for assistive tech
  const card = { backgroundColor: C.s1, borderRadius: 28, padding: 18 } as const;
  return (
    <Card onPress={onPress} style={card}>
      <Row style={{ gap: 12 }}>
        <MarketLogo m={p} size={52} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Txt v="label" lines={1}>{p.symbol}</Txt>
          <Row style={{ marginTop: 3 }}><SideTag p={p} /></Row>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={{ ...FONT.bold, fontSize: 26, letterSpacing: -0.9, color, fontVariant: ['tabular-nums'] }}>{pnl === undefined ? '…' : signedUsd(pnl)}</Text>
          <Txt v="small" color={color} style={{ fontVariant: ['tabular-nums'] }}>{pct === undefined ? 'Waiting for a price' : signedPct(pct)}</Txt>
        </View>
      </Row>
      <Row style={{ gap: 8, marginTop: 16 }}>
        <Cell label="Money in" value={`$${p.margin.toLocaleString('en-US', { maximumFractionDigits: 2 })}`} />
        <Cell label="Entry" value={fmtPrice(p.entry)} align="center" />
        {liq === null ? <Cell label="Now" value={fmtPrice(price)} align="right" /> : <Cell label="Liquidation" value={fmtPrice(liq)} color={C.down} align="right" />}
      </Row>
      <Row style={{ gap: 10, marginTop: 16 }}>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={`Close ${p.symbol}`}
          style={({ pressed }) => ({ flex: 1, height: 50, borderRadius: 18, backgroundColor: C.s2, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.96 : 1 }] })}>
          <Txt v="label">Close</Txt>
        </Pressable>
        <ShareTrade p={p} />
      </Row>
    </Card>
  );
}
/** A trade card: tappable when it links somewhere, a plain view otherwise (a disabled wrapper would mark the Close
 *  button inside it disabled for assistive tech). */
function Card({ onPress, style, children }: { onPress?: () => void; style: object; children: ReactNode }) {
  if (!onPress) return <View style={style}>{children}</View>;
  return <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [style, pressed ? { backgroundColor: '#15151B' } : null]}>{children}</Pressable>;
}
const fmtUsdSmall = (n: number) => `$${n < 0.01 && n > 0 ? '<0.01' : n.toFixed(2)}`;
/** Funding so far: what this position has paid (or been paid). */
const fundingText = (cost: number) => (Math.abs(cost) < 0.005 ? '$0 so far' : cost > 0 ? `${fmtUsdSmall(cost)} paid` : `${fmtUsdSmall(-cost)} received`);

/** Close a paper trade: Jupiter markets at the live price; order-book perps at the market, walking the live book (the
 *  bids for a long, the asks for a short) at the venue's taker fee. Shows what comes back and the P&L first. */
export function CloseSheet({ p, px, pr, onClose, feed: given }: { p: Position | null; px?: Px; pr: Practice; onClose: () => void; feed?: BookFeed }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const [done, setDone] = useState<Closed | null>(null);
  const [shown, setShown] = useState<Position | null>(p);
  useEffect(() => { if (p) { setShown(p); setErr(undefined); setDone(null); } }, [p]);
  const q = p ?? shown;
  const onBook = !!q && isBookVenue(q.venue);
  // a book stream of its own only when the screen doesn't already have one for this market
  const mine = !!p && isBookVenue(p.venue) && !given;
  const own = useBookFeed(mine ? (p!.venue as 'phoenix' | 'pacifica') : undefined, mine ? p!.mint.slice(4) : undefined);
  const feed = given ?? own;
  const book = onBook && bookFresh(feed.book) ? feed.book : null;
  const qty = q ? notional(q) / q.entry : 0;
  const fill = onBook && book && q ? fillQty(q.side === 'long' ? book.bids : book.asks, qty) : undefined;
  const price = onBook ? (fill?.complete ? fill.vwap : undefined) : px?.usdPrice;
  const pnl = q && price !== undefined ? pnlOf(q, price) : undefined;
  const back = q && price !== undefined ? equityOf(q, price) : undefined;
  const ready = isFresh(px) && (!onBook || !!fill?.complete);
  const go = async () => {
    if (!q || !px) return;
    setBusy(true); setErr(undefined);
    try {
      const c = await pr.close(q.id, px, 'closed', onBook ? fill?.vwap : undefined);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success); setDone(c);
    } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Sheet open={!!p} onClose={onClose}>
      {!q ? null : done ? (
        <View style={{ alignItems: 'center', paddingVertical: 14 }}>
          <Animated.View entering={ZoomIn.springify().damping(10)} style={{ width: 88, height: 88, borderRadius: 44, backgroundColor: done.pnl >= 0 ? C.up : C.s2, alignItems: 'center', justifyContent: 'center' }}>
            <Txt v="title" color={done.pnl >= 0 ? '#04120A' : C.ink} style={{ fontSize: 36 }}>✓</Txt>
          </Animated.View>
          <Animated.View entering={FadeIn.delay(150)} style={{ alignItems: 'center' }}>
            <Txt v="h2" style={{ marginTop: 16 }}>Trade closed</Txt>
            <Txt v="hero" color={done.pnl >= 0 ? C.up : C.down} style={{ fontSize: 48, marginTop: 2, fontVariant: ['tabular-nums'] }}>{signedUsd(done.pnl)}</Txt>
            <Txt v="small" style={{ textAlign: 'center' }}>{done.symbol} at {fmtPrice(done.exit)}, practice money</Txt>
          </Animated.View>
          <View style={{ alignSelf: 'stretch', flexDirection: 'row', marginTop: 22 }}>
            <BarBtn title="Done" bg={C.ink} fg="#000" onPress={onClose} h={56} />
          </View>
        </View>
      ) : (
        <View>
          <Row style={{ gap: 12, marginTop: 4 }}>
            <MarketLogo m={q} size={44} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Txt v="title" lines={1} style={{ fontSize: 22 }}>Close {q.symbol}</Txt>
              <Row style={{ gap: 6, marginTop: 2 }}><SideTag p={q} /><Txt v="small">opened at {fmtPrice(q.entry)}</Txt></Row>
            </View>
          </Row>
          <View style={{ alignItems: 'center', marginTop: 18 }}>
            <Txt v="small">Profit if you close now</Txt>
            <Txt v="hero" color={pnl === undefined ? C.muted : pnl >= 0 ? C.up : C.down} style={{ fontSize: 48, fontVariant: ['tabular-nums'] }}>{pnl === undefined ? '…' : signedUsd(pnl)}</Txt>
          </View>
          <View style={{ marginTop: 18, gap: 12 }}>
            <Line k={onBook ? `Average fill on ${VENUES[q.venue!].name}` : 'Live price'} v={fmtPrice(price)} />
            {onBook ? <Line k="Mark price" v={fmtPrice(px?.usdPrice)} /> : null}
            <Line k="Back to your balance" v={back === undefined ? '…' : `$${back.toFixed(2)}`} />
            {q.kind === 'perp' ? <Line k="Open fee paid" v={fmtUsdSmall(q.openFee)} /> : null}
            {onBook && price !== undefined ? <Line k={`Closing fee (taker ${Number(q.closeFeePct!.toFixed(4))}%)`} v={fmtUsdSmall(closeFeeAt(q, price))} /> : null}
            {q.kind === 'perp' ? <Line k={onBook ? 'Funding so far (approx.)' : 'Borrow so far (approx.)'} v={onBook ? fundingText(borrowCost(q)) : fmtUsdSmall(borrowCost(q))} /> : null}
          </View>
          {!isFresh(px) ? <ErrorLine msg="Waiting for a live price" /> : null}
          {onBook && !book ? <ErrorLine msg={feed.error ?? `Waiting for ${VENUES[q.venue!].name}'s live order book.`} /> : null}
          {onBook && fill && !fill.complete ? <ErrorLine msg="Not enough book depth to close it all" /> : null}
          {err ? <ErrorLine msg={err} /> : null}
          <View style={{ flexDirection: 'row', marginTop: 14 }}>
            <BarBtn title={busy ? 'Closing…' : price !== undefined ? `Close at ${fmtPrice(price)}${onBook ? ' avg' : ''}` : 'Waiting for price'} bg={C.ink} fg="#000" h={56}
              onPress={go} disabled={busy || !ready} />
          </View>
          <Txt v="small" style={{ textAlign: 'center', marginTop: 8 }}>Practice money</Txt>
        </View>
      )}
    </Sheet>
  );
}

export function Line({ k, v, color }: { k: string; v: string; color?: string }) {
  return (
    <Row style={{ justifyContent: 'space-between', gap: 12 }}>
      <Txt v="small" style={{ flexShrink: 1 }}>{k}</Txt>
      <Txt v="label" color={color} style={{ fontVariant: ['tabular-nums'] }}>{v}</Txt>
    </Row>
  );
}

/** "Your SOL-PERP long was liquidated" after the watcher settles one. */
export function LiquidatedNotice({ c, onDismiss }: { c: Closed; onDismiss: () => void }) {
  return (
    <Animated.View entering={FadeIn.duration(220)} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.downBg, borderRadius: 18, padding: 12, marginTop: 14 }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt v="label" color={C.down}>{c.symbol} {c.side} {c.lev}x was liquidated</Txt>
        <Txt v="small" style={{ marginTop: 2, lineHeight: 17 }}>Hit {fmtPrice(c.exit)}. You lost ${c.margin.toFixed(2)}.</Txt>
      </View>
      <Pressable accessibilityRole="button" onPress={onDismiss} hitSlop={8} style={{ height: 44, paddingHorizontal: 10, justifyContent: 'center' }}><Txt v="small" color={C.ink}>OK</Txt></Pressable>
    </Animated.View>
  );
}
