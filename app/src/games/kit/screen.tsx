import { useEffect, useState } from 'react';
// The game screens' building blocks (Nov 21, lifted out of the Games page and the game screen): the hot card and the
// grid card, badges, the practice balance pill, category chips, the "jump back in" chip, a game's hero, the
// market-closed banner, the How to play sheet and the result card with its receipt. A new games screen (a weekly cup,
// a squad games page) is put together from these.
import { Image } from 'expo-image';
import { router, type Href } from 'expo-router';
import { Pressable, ScrollView, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeInDown, FadeOut, ZoomIn, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withSequence, withTiming } from 'react-native-reanimated';
import type { GameRun } from '@/chain/practice';
import { Row, Txt } from '@/ui/kit';
import { Sheet } from '@/ui/sheet';
import { C, FONT } from '@/ui/tokens';
import { artOf } from '../art';
import { POOLS, poolOf, type PoolKey } from '../feed';
import { CATEGORIES, type Category, type GameDef } from '../types';
import type { Line } from './api';
import { lengthOf, usd } from './format';
import { GS, GT } from './tokens';
import { Sprite } from '@/ui/sprite';
import { CountUp, FX } from '@/ui/fx';
import { winStreak } from './streak';
import { useWallet } from '@/chain/walletCore';
import { countInviteOpen, myRef } from '@/data/growth';
import { practiceLink, shareUrl } from '@/ui/challenge';
import { MONEY } from '@/ui/money-copy';
export { winStreak };

/** Who you play against, as a card says it. */
export const vsLabel = (g: Pick<GameDef, 'vs'>, short = false) => (g.vs === 'bot' ? (short ? 'vs Bot' : 'vs Clashy Bot') : g.vs === 'bots' ? (short ? '7 bots' : 'vs 7 bots') : 'Solo');
export const catLabel = (c: Category) => CATEGORIES.find((x) => x.key === c)?.label ?? '';
export const openGame = (g: Pick<GameDef, 'id'>) => router.push(`/games/${g.id}` as Href);

/* ---------- cards ---------- */
/** "HOT", "NEW", "TOP": a small solid badge. */
export function Badge({ text }: { text: string }) {
  const color = text === 'Hot' ? GT.hot : text === 'New' ? C.brand : '#FFD60A';
  return (
    <View style={{ alignSelf: 'flex-start', backgroundColor: color, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 2 }}>
      <Text style={{ ...FONT.bold, fontSize: 13, letterSpacing: 0.5, color: GT.onTint }}>{text.toUpperCase()}</Text>
    </View>
  );
}

/** A small info chip (length, vs, category, your record). */
export function InfoChip({ text, color = C.ink, size = 12 }: { text: string; color?: string; size?: number }) {
  return (
    <View style={{ backgroundColor: GT.chip, borderRadius: GS.radius.chip, paddingHorizontal: 9, paddingVertical: 4 }}>
      <Txt v="small" color={color} style={{ ...FONT.semi, fontSize: size, fontVariant: ['tabular-nums'] }}>{text}</Txt>
    </View>
  );
}

/** A game as a poster: its own colour, the clay art large, and its name. */
export function GamePoster({ g, w = 142, h, onPress = () => openGame(g) }: { g: GameDef; w?: number; h?: number; onPress?: () => void }) {
  const H = h ?? Math.round(w * 1.24), art = Math.min(w * 0.8, H - (w > 200 ? 74 : 52)), big = w > 200;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${g.name}. ${g.hook}`}
      style={({ pressed }) => ({ width: w, height: H, borderRadius: big ? 30 : 24, overflow: 'hidden', backgroundColor: g.tint, transform: [{ scale: pressed ? 0.96 : 1 }] })}>
      <Image source={artOf(g)} style={{ position: 'absolute', top: big ? 14 : 8, left: (w - art) / 2, width: art, height: art }} contentFit="contain" />
      <Text numberOfLines={1} adjustsFontSizeToFit style={{ position: 'absolute', left: 12, right: 12, bottom: big ? 18 : 12, ...FONT.bold, fontSize: big ? 28 : g.name.length > 13 ? 15 : 18, letterSpacing: big ? -1 : -0.5, color: '#150A1E', textAlign: 'center' }}>{g.name}</Text>
    </Pressable>
  );
}

/** The practice balance pill (opens the Practice screen). */
export function BalancePill({ balance, onPress = () => router.push('/practice' as Href) }: { balance: number | null; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel="Practice balance"
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: C.s2, borderRadius: 22, paddingHorizontal: 16, height: 44, transform: [{ scale: pressed ? 0.96 : 1 }] })}>
      <Txt v="label" style={{ fontVariant: ['tabular-nums'] }}>{balance === null ? '…' : usd(balance)}</Txt>
      <Txt v="small">practice</Txt>
    </Pressable>
  );
}

/** Category chips with counts; the selected one is white. */
export function CategoryChips<K extends string>({ items, value, onChange }: { items: { key: K; label: string; n?: number }[]; value: K; onChange: (k: K) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
      {items.map((c) => {
        const on = c.key === value;
        return (
          <Pressable key={c.key} onPress={() => onChange(c.key)} accessibilityRole="tab" accessibilityState={{ selected: on }}
            style={({ pressed }) => ({ height: 46, paddingHorizontal: 18, borderRadius: 23, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: on ? C.ink : pressed ? '#26262E' : '#17171C' })}>
            <Txt v="label" color={on ? '#000' : C.ink}>{c.label}</Txt>
            {c.n !== undefined ? <Txt v="small" color={on ? '#444' : C.muted}>{c.n}</Txt> : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/* ---------- one game ---------- */
/** A game's hero: its colour, its art, its name and one line, with your record once you have one. */
export function GameHero({ def, record }: { def: GameDef; record?: { wins: number; played: number; net?: number } }) {
  // a friend's game link (?ref=): count the open once per device
  useEffect(() => { countInviteOpen(); }, []);
  const ink = '#150A1E';
  return (
    <Animated.View entering={FadeInDown.duration(320)} style={{ borderRadius: 30, overflow: 'hidden', backgroundColor: def.tint, paddingRight: 18, flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 148 }}>
      <Image source={artOf(def)} style={{ width: 138, height: 138, marginLeft: 6 }} contentFit="contain" />
      <View style={{ flex: 1, minWidth: 0, paddingVertical: 14 }}>
        {/* web ignores adjustsFontSizeToFit, so long names step down a size instead of being cut off */}
        <Text numberOfLines={2} style={{ ...FONT.bold, fontSize: def.name.length > 11 ? 26 : 34, lineHeight: def.name.length > 11 ? 29 : 38, letterSpacing: -1.1, color: ink }}>{def.name}</Text>
        <Text numberOfLines={3} style={{ ...FONT.semi, fontSize: 15, lineHeight: 19, letterSpacing: -0.15, color: ink, opacity: 0.82, marginTop: 3 }}>{def.hook}</Text>
        <Text style={{ ...FONT.bold, fontSize: 14, color: ink, marginTop: 8, fontVariant: ['tabular-nums'] }}>{record?.played ? `${record.wins}/${record.played} won${record.net === undefined ? '' : `, ${record.net >= 0 ? '+' : '−'}${usd(Math.abs(record.net))}`}` : `${lengthOf(def)}, ${vsLabel(def)}`}</Text>
      </View>
    </Animated.View>
  );
}

/** Whether the US stock market is open now (9:30–16:00 New York time, Monday to Friday; holidays not counted). */
export function usMarketOpen(now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(now);
    const get = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
    const day = get('weekday'), mins = Number(get('hour')) % 24 * 60 + Number(get('minute'));
    return !['Sat', 'Sun'].includes(day) && mins >= 570 && mins < 960;
  } catch { return true; }
}
const STOCKY = new Set<string>([...POOLS.stocks, ...POOLS.indexes]);
/** False for a US stock or index while its market is closed: its price stands still, so no trade is offered. */
export const tradingNow = (sym: string) => !STOCKY.has(sym) || usMarketOpen();
/** Mostly US stocks: they barely move outside market hours. */
export const isStocky = (def: Pick<GameDef, 'pool'>) => {
  const pool = poolOf(def.pool as PoolKey | readonly string[]);
  return pool.filter((x) => STOCKY.has(x)).length > pool.length / 2;
};

/** A yellow banner line (the US market is closed…). */
export function WarnBanner({ text }: { text: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: GT.warnBg, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 10 }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: GT.warn }} />
      <Txt v="small" color={GT.warnInk} style={{ flex: 1, lineHeight: 18 }}>{text}</Txt>
    </View>
  );
}
/** Shown on stock games while the US market is closed. */
export function MarketClosedBanner({ def, style }: { def: Pick<GameDef, 'pool'>; style?: StyleProp<ViewStyle> }) {
  if (!isStocky(def) || usMarketOpen()) return null;
  return <View style={style}><WarnBanner text="US market closed. Opens 9:30 ET" /></View>;
}

/** How to play: the three numbered lines from the catalog and who you're up against. */
export function RulesSheet({ def, open, onClose }: { def: GameDef; open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title={def.name}>
      <View style={{ gap: 12, paddingBottom: 8 }}>
        {def.how.map((line, i) => (
          <Row key={i} style={{ gap: 12, alignItems: 'flex-start' }}>
            <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: def.tint, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ ...FONT.bold, fontSize: 16, color: '#150A1E' }}>{i + 1}</Text>
            </View>
            <Txt v="body" style={{ flex: 1, lineHeight: 22 }}>{line}</Txt>
          </Row>
        ))}
        <Txt v="small" style={{ marginTop: 4, lineHeight: 18 }}>Practice money.{def.vs === 'bot' ? ' The bot picks at random.' : def.vs === 'bots' ? ' The bots call at random.' : ''}</Txt>
      </View>
    </Sheet>
  );
}

/** Coins fly out behind the mascot on a win (off under reduce motion). */
function CoinPop() {
  const reduce = useReducedMotion();
  const o = useSharedValue(0), k = useSharedValue(0.4);
  useEffect(() => {
    if (reduce) return;
    o.value = withSequence(withTiming(1, { duration: 160 }), withDelay(900, withTiming(0, { duration: 600 })));
    k.value = withTiming(1.25, { duration: 900 });
  }, [o, k, reduce]);
  const st = useAnimatedStyle(() => ({ opacity: o.value, transform: [{ scale: k.value }] }));
  if (reduce) return null;
  return <Animated.View pointerEvents="none" style={[{ position: 'absolute', right: -10, top: -18 }, st]}><Image source={FX.coins} style={{ width: 150, height: 140 }} contentFit="contain" /></Animated.View>;
}

/** A round played with the wallet's USDC: `net` is what the settled trade paid over the stake, null while it settles. */
export type WalletResult = { net: number | null; /** the prices that decided it (wallet-round.ts settledWords) */ why?: string };

/** The end of a round: YOU WON / LOST / PUSH, the P&L counting up, the win streak, the verdict, the receipt of real
 *  prices, and what's next. */
export function ResultCard({ run, verdict, tint, onAgain, onMore = () => router.push('/games' as Href), streak, wallet }: { run: GameRun; verdict: string; tint: string; onAgain: () => void; onMore?: () => void; streak?: { now: number; ended: number }; wallet?: WalletResult }) {
  // with wallet money the settled trade decides, never the game's own reading of the price
  const settling = wallet?.net === null;
  const result = !wallet ? run.result : wallet.net === null ? undefined : wallet.net > 0 ? 'won' : wallet.net < 0 ? 'lost' : 'push';
  const won = result === 'won', lost = result === 'lost';
  const says = !wallet ? verdict : wallet.why ?? 'Waiting for Solana’s price at the bell.';
  const color = won ? C.up : lost ? C.down : C.muted;
  const amount = Math.abs(wallet ? wallet.net ?? 0 : run.pnl ?? 0);
  const money = (v: number) => (wallet ? v.toFixed(2) : usd(v));
  const big = (v: number) => (won ? `+${money(v)}` : lost ? `−${money(v)}` : settling ? 'Settling…' : 'Stake back');
  const hot = won && (streak?.now ?? 0) >= 2;
  const broke = lost && (streak?.ended ?? 0) >= 2;
  // The big number says what happened; the round's numbers open on a tap.
  const [open, setOpen] = useState(false);
  // Share: a practice card for this game (clashy.fun/p/game-<id>-<result>) with the player's code (wallet start or guest)
  const w = useWallet();
  const [shareNote, setShareNote] = useState<string>();
  const share = async () => {
    const ref = await myRef(w.signer?.publicKey.toBase58().slice(0, 8));
    const r = won ? 'won' : lost ? 'lost' : 'tie';
    const pct = !wallet && run.stake > 0 ? ((run.pnl ?? 0) / run.stake) * 100 : undefined;
    const text = won ? `I won ${run.name} on Clashy (${big(amount)} ${wallet ? MONEY.usdc : 'practice money'}). Your turn, free ⚔️` : `${run.name} on Clashy: think you read it better? Free practice, no sign-in ⚔️`;
    const how = await shareUrl(practiceLink(ref, { slug: `game-${run.gameId}-${r}`, pct, name: run.name }), text);
    setShareNote(how === 'copied' ? 'Link copied' : how === 'shared' ? 'Sent' : undefined);
  };
  return (
    <Animated.View entering={ZoomIn.springify().damping(14)} style={{ marginTop: 18, borderRadius: GS.radius.hero, backgroundColor: C.s1, padding: 20 }}>
      {won ? <CoinPop /> : null}
      <Sprite name={won ? (amount >= 2 * run.stake ? 'bo-trophy' : 'bo-win') : lost ? 'bo-lose' : result === 'push' ? 'bo-shrug' : 'bo-idle'} size={118} style={{ position: 'absolute', right: 12, top: 6 }} />
      <Txt v="h2">{won ? 'You won' : lost ? 'You lost' : settling ? 'Round over' : result === 'push' ? 'A tie' : 'No result'}</Txt>
      {won || lost
        ? <CountUp to={amount} ms={won ? 900 : 500} format={big} style={{ ...FONT.bold, fontSize: 52, letterSpacing: -2.2, color, marginTop: 2, fontVariant: ['tabular-nums'] }} />
        : <Text style={{ ...FONT.bold, fontSize: 36, lineHeight: 46, letterSpacing: -1.4, marginRight: 118, color, marginTop: 2, fontVariant: ['tabular-nums'] }}>{big(0)}</Text>}
      {wallet && (won || lost) ? <Txt v="label" color={C.muted}>{MONEY.usdc}</Txt> : null}
      <Txt v="body" color={C.muted} style={{ marginTop: 2, marginRight: 120 }}>{says}</Txt>
      {hot || broke ? (
        <Animated.View entering={ZoomIn.delay(500).springify().damping(10)} exiting={FadeOut} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', marginTop: 10, paddingLeft: 4, paddingRight: 12, height: 32, borderRadius: 16, backgroundColor: hot ? 'rgba(255,159,10,0.16)' : C.s2 }}>
          <Image source={hot ? FX.fire : FX.heartBroken} style={{ width: 26, height: 26 }} contentFit="contain" />
          <Txt v="small" color={hot ? '#FFB340' : C.muted} style={{ ...FONT.bold }}>{hot ? `${streak!.now} wins in a row` : `${streak!.ended}-win streak over`}</Txt>
        </Animated.View>
      ) : null}
      {run.lines?.length ? (
        <Pressable onPress={() => setOpen((o) => !o)} accessibilityRole="button" style={{ marginTop: 4, alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' }}>
          <Txt v="label" color={C.brandSoft}>{open ? 'Hide the round' : 'See the round'}</Txt>
        </Pressable>
      ) : null}
      {open && run.lines?.length ? (
        <View style={{ gap: 9 }}>
          {[...run.lines, ...(wallet ? [] : [['Stake', usd(run.stake)] as Line, ['Paid out', usd(run.payout ?? 0)] as Line])].map(([k, v]) => (
            <Row key={k} style={{ justifyContent: 'space-between', gap: 12 }}>
              <Txt v="small">{k}</Txt>
              <Txt v="small" color={C.ink} lines={1} style={{ ...FONT.semi, flexShrink: 1, textAlign: 'right', fontVariant: ['tabular-nums'] }}>{v}</Txt>
            </Row>
          ))}
        </View>
      ) : null}
      <Row style={{ gap: 10, marginTop: 16 }}>
        <Pressable onPress={onMore} accessibilityRole="button" style={({ pressed }) => ({ flex: 1, height: GS.h.result, borderRadius: 26, backgroundColor: pressed ? GT.pressed : C.s2, alignItems: 'center', justifyContent: 'center' })}>
          <Txt v="label" color={C.ink}>More games</Txt>
        </Pressable>
        <Pressable onPress={onAgain} accessibilityRole="button" style={({ pressed }) => ({ flex: 1.3, height: GS.h.result, borderRadius: 26, backgroundColor: tint, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.97 : 1 }] })}>
          <Txt v="label" color={GT.onTint} style={{ ...FONT.bold }}>Play again</Txt>
        </Pressable>
      </Row>
      {won || lost || result === 'push' ? (
        <Pressable onPress={share} accessibilityRole="button" hitSlop={6} style={{ marginTop: 10, alignSelf: 'center', minHeight: 36, justifyContent: 'center', paddingHorizontal: 12 }}>
          <Txt v="label" color={C.brandSoft}>{shareNote ?? (won ? 'Share this win ›' : 'Challenge a friend ›')}</Txt>
        </Pressable>
      ) : null}
    </Animated.View>
  );
}
