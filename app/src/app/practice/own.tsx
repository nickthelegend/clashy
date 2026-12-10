// Own-trade clash (practice): /practice/own. The business Clashy pitches, playable today with practice money: each side
// opens its OWN perps order on the same Phoenix market, sized and levered as it likes, and nothing passes between the
// two. At the bell both orders close against the live book and the better return on margin wins. Clashy only scores.
//
// Practice: your order is a paper position in your Practice book (src/chain/practice.ts), filled level by level against
// Phoenix's LIVE order book (the asks for a long, the bids for a short) at Phoenix's taker fee, with Phoenix's funding
// rate; closed the same way at the bell. Clashy Bot opens its own order on the same book at the same moment. Nothing is
// signed or sent to Phoenix: every fill is simulated on real prices, and the screen says so. With mainnet, each player's
// order would be a real Phoenix order from their own wallet and Clashy would earn a builder fee on it, never a pot cut.
import * as Haptics from 'expo-haptics';
import { router, type Href } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  bookFresh, fillQty, fillUsd, fundingNow, mid, spreadBps, useBookFeed,
} from '@/chain/venues';
import {
  borrowCost, closeFeeAt, isFresh, movePnl, notional, pnlOf, resolveMarket, usePractice, usePrices,
  type Closed, type Market, type Position, type Side,
} from '@/chain/practice';
import { useProfiles, type Profile } from '@/chain/social';
import { errText } from '@/chain/useChain';
import { useWallet } from '@/chain/walletCore';
import { CoinToken, LiveBoard, coinName } from '@/ui/clash';
import { ProfileAvatar } from '@/ui/feed';
import { BackBtn, ErrorLine, LiveChart, LiveDot, Row, Txt } from '@/ui/kit';
import { useColumnWidth, useDeskColumn } from '@/ui/layout';
import { BarBtn, BotPic, BotTag, PaperBadge } from '@/ui/practice-kit';
import { C, FONT, S, fmtUsd } from '@/ui/tokens';
import { countInviteOpen, myRef, trackClashDone } from '@/data/growth';
import { practiceLink, shareUrl } from '@/ui/challenge';

const COINS = ['SOL', 'BTC', 'ETH'] as const;
type Coin = (typeof COINS)[number];
/** Leverage chips: capped at 50x (and at the market's own cap). */
const LEVS = [2, 5, 10, 25, 50] as const;
const MARGINS = [5, 10, 25, 100] as const;
const ROUND_SECS = 60;
const BOT = 'Clashy Bot';

const back = () => (router.canGoBack() ? router.back() : router.replace('/practice' as Href));
const usd2 = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (n: number) => `${n >= 0 ? '+' : '−'}${usd2(Math.abs(n))}`;
const pctS = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(Math.abs(n) < 10 ? 2 : 1)}%`;
const px = (n: number) => fmtUsd(n);

/** One side's order: the paper position (yours is in your Practice book; the bot's lives only on this screen). */
type Leg = { pos: Position; qty: number };
type Round = { coin: Coin; marketId: string; takerPct: number; startedAt: number; endsAt: number; you: Leg; bot: Leg };
/** One side's P&L at the bell, line by line. */
type Score = { exit: number; move: number; fees: number; funding: number; net: number; roi: number; liquidated: boolean };
type Done = { round: Round; you: Score; bot: Score; winner: 'you' | 'bot' | 'tie' };

// the round in play survives leaving and coming back to this screen (your order also stays in Practice)
let current: Round | null = null;
let lastDone: Done | null = null;

function score(leg: Leg, exit: number, now: number, liquidated: boolean, closedPnl?: number): Score {
  const p = leg.pos;
  const move = movePnl(p, exit);
  const funding = borrowCost(p, now);
  const fees = p.openFee + (liquidated ? 0 : closeFeeAt(p, exit));
  const net = closedPnl ?? (liquidated ? -p.margin - p.openFee : move - funding - fees);
  return { exit, move, fees, funding, net, roi: (net / p.margin) * 100, liquidated };
}

function Chips<T extends string | number>({ items, value, onChange, label, disabled }: { items: readonly T[]; value: T; onChange: (v: T) => void; label: (v: T) => string; disabled?: (v: T) => boolean }) {
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      {items.map((x) => {
        const on = x === value, off = disabled?.(x) ?? false;
        return (
          <Pressable key={String(x)} disabled={off} onPress={() => { Haptics.selectionAsync(); onChange(x); }} accessibilityRole="button" accessibilityState={{ selected: on, disabled: off }}
            style={({ pressed }) => ({ flex: 1, height: 40, borderRadius: 20, backgroundColor: on ? C.ink : '#1A1A20', opacity: off ? 0.35 : 1, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.95 : 1 }] })}>
            <Txt v="label" color={on ? '#000' : C.ink} style={{ fontSize: 14 }}>{label(x)}</Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/** One side's order, live or settled: the order, the fills and the P&L math. */
function OrderCard({ who, pic, leg, exit, s, live }: { who: string; pic: ReactNode; leg: Leg; exit?: number; s?: Score; live?: number }) {
  const p = leg.pos;
  const long = p.side === 'long';
  const line = (k: string, v: string, color?: string, strong?: boolean) => (
    <Row style={{ justifyContent: 'space-between', gap: 8, minHeight: 22 }}>
      <Txt v="small" style={{ fontSize: 12.5 }} lines={1}>{k}</Txt>
      <Txt v={strong ? 'label' : 'small'} color={color ?? C.ink} style={{ fontSize: strong ? 15 : 12.5, fontVariant: ['tabular-nums'] }} lines={1}>{v}</Txt>
    </Row>
  );
  return (
    <View style={{ flex: 1, minWidth: 0, backgroundColor: '#111116', borderRadius: 20, padding: 12, gap: 2 }}>
      <Row style={{ gap: 8, marginBottom: 6 }}>
        {pic}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Txt v="label" lines={1} style={{ fontSize: 14 }}>{who}</Txt>
          <Txt v="small" color={long ? C.up : C.down} style={{ ...FONT.semi, fontSize: 12.5 }} lines={1}>{long ? 'Long' : 'Short'} {p.lev}×</Txt>
        </View>
      </Row>
      {line('Margin', usd2(p.margin))}
      {line('Size', usd2(notional(p)))}
      {line(long ? 'In at the ask' : 'In at the bid', px(p.entry))}
      {exit !== undefined ? line(s ? (long ? 'Out at the bid' : 'Out at the ask') : 'Out now', px(exit)) : null}
      {s ? (
        <>
          {line('Price move', s.liquidated ? 'liquidated' : signed(s.move), s.liquidated ? C.down : s.move >= 0 ? C.up : C.down)}
          {line('Phoenix fees', `−${usd2(s.fees)}`, C.muted)}
          {line('Funding', s.funding === 0 ? '$0.00' : signed(-s.funding), C.muted)}
          <View style={{ height: 1, backgroundColor: '#1E1E26', marginVertical: 4 }} />
          {line('Net P&L', signed(s.net), s.net >= 0 ? C.up : C.down, true)}
          {line('On margin', pctS(s.roi), s.roi >= 0 ? C.up : C.down, true)}
        </>
      ) : live !== undefined ? line('P&L now', signed(live), live >= 0 ? C.up : C.down, true) : null}
    </View>
  );
}

export default function OwnTradeClash() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(720);
  const chartW = useColumnWidth(720) - 2 * S.gutter;
  const pr = usePractice();
  const w = useWallet();
  const profiles = useProfiles();
  const me: Profile | undefined = w.signer && profiles.status === 'ready' ? profiles.data.get(w.signer.publicKey.toBase58()) : undefined;

  const [round, setRound] = useState<Round | null>(current);
  const [done, setDone] = useState<Done | null>(current ? null : lastDone);
  const [coin, setCoin] = useState<Coin>(current?.coin ?? 'SOL');
  const [side, setSide] = useState<Side>('long');
  const [lev, setLev] = useState<number>(10);
  const [margin, setMargin] = useState<number>(10);
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [shareNote, setShareNote] = useState<string>();
  useEffect(() => { countInviteOpen(); }, []);

  // the Phoenix market (fees, leverage cap) and its live order book, price and funding
  const [m, setM] = useState<Market | null>(null);
  const [mErr, setMErr] = useState<string>();
  useEffect(() => {
    let alive = true;
    setM(null); setMErr(undefined);
    resolveMarket(`phoenix-${coin}`).then((x) => { if (!alive) return; if (x) setM(x); else setMErr(`Phoenix has no ${coin} perp right now.`); })
      .catch((e) => alive && setMErr(errText(e)));
    return () => { alive = false; };
  }, [coin]);
  const feed = useBookFeed('phoenix', coin);
  const book = bookFresh(feed.book) ? feed.book : null;
  const { prices, error: pxErr } = usePrices(m ? [m.mint] : [], 3000);
  const mark = m ? prices[m.mint] : undefined;
  const [funding, setFunding] = useState<number>();
  useEffect(() => {
    let alive = true;
    setFunding(undefined);
    const run = () => fundingNow('phoenix', coin).then((f) => alive && setFunding(f)).catch(() => {});
    run();
    const h = setInterval(run, 60_000);
    return () => { alive = false; clearInterval(h); };
  }, [coin]);

  // the mid, for the chart
  const [seen, setSeen] = useState<number[]>([]);
  const m0 = book ? mid(book) : undefined;
  useEffect(() => { setSeen([]); }, [coin]);
  useEffect(() => { if (m0) setSeen((s) => (s[s.length - 1] === m0 ? s : [...s, m0].slice(-240))); }, [m0]);

  const maxLev = Math.min(50, m?.maxLev ?? 50);
  useEffect(() => { if (lev > maxLev) setLev(LEVS.filter((x) => x <= maxLev).at(-1) ?? 2); }, [maxLev]); // eslint-disable-line react-hooks/exhaustive-deps
  const size = margin * lev;
  const preview = book ? fillUsd(side === 'long' ? book.asks : book.bids, size) : undefined;
  const fee = m?.takerPct !== undefined ? (size * m.takerPct) / 100 : undefined;
  const cash = pr.book?.balance ?? 0;
  const ready = !!m && !!book && isFresh(mark) && funding !== undefined && pr.ready;

  const open = async () => {
    setErr(undefined); setShareNote(undefined);
    if (!m || m.takerPct === undefined) { setErr('Waiting for Phoenix’s market list.'); return; }
    if (!book) { setErr('Waiting for Phoenix’s live order book.'); return; }
    if (!mark || !isFresh(mark)) { setErr('Waiting for a fresh Phoenix mark price.'); return; }
    if (funding === undefined) { setErr('Waiting for Phoenix’s funding rate.'); return; }
    // both orders take the same book snapshot: yours, then Clashy Bot's own order on the other side
    const mine = fillUsd(side === 'long' ? book.asks : book.bids, size);
    if (!mine.complete) { setErr(`Only ${usd2(mine.usd)} on the book · go smaller`); return; }
    const botSide: Side = side === 'long' ? 'short' : 'long';
    const botLev = LEVS.filter((x) => x <= maxLev)[Math.floor(Math.random() * LEVS.filter((x) => x <= maxLev).length)] ?? 2;
    const botFill = fillUsd(botSide === 'long' ? book.asks : book.bids, margin * botLev);
    if (!botFill.complete) { setErr('The book is too thin for Clashy Bot’s order right now. Try again.'); return; }
    setBusy(true);
    try {
      const p = await pr.open(m, { side, lev, margin, price: mark, openFeePct: m.takerPct, borrowPctHr: side === 'long' ? funding : -funding, fillPrice: mine.vwap });
      const t = Date.now();
      const botPos: Position = {
        ...p, id: 'bot', side: botSide, lev: botLev, entry: botFill.vwap, openedAt: t,
        openFee: Math.round(((margin * botLev * m.takerPct) / 100) * 100) / 100, borrowPctHr: botSide === 'long' ? funding : -funding,
      };
      const r: Round = { coin, marketId: m.id, takerPct: m.takerPct, startedAt: t, endsAt: t + ROUND_SECS * 1000, you: { pos: p, qty: notional(p) / p.entry }, bot: { pos: botPos, qty: notional(botPos) / botPos.entry } };
      current = r; lastDone = null;
      setRound(r); setDone(null);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };

  // the round: closes at the bell (or when a side is liquidated) against the live book
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!round) return; const h = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(h); }, [round]);
  const settling = useRef(false);
  const exitOf = (leg: Leg) => (book ? fillQty(leg.pos.side === 'long' ? book.bids : book.asks, leg.qty) : undefined);
  const youExit = round ? exitOf(round.you) : undefined;
  const botExit = round ? exitOf(round.bot) : undefined;
  useEffect(() => {
    if (!round || settling.current || !book || !mark) return;
    const t = Date.now();
    const markPx = mark.usdPrice;
    const liqYou = round.you.pos.margin + movePnl(round.you.pos, markPx) - borrowCost(round.you.pos, t) <= 0;
    const liqBot = round.bot.pos.margin + movePnl(round.bot.pos, markPx) - borrowCost(round.bot.pos, t) <= 0;
    if (t < round.endsAt && !liqYou && !liqBot) return;
    if (!youExit?.complete || !botExit?.complete || !isFresh(mark)) return;
    settling.current = true;
    const yx = youExit.vwap, bx = botExit.vwap;
    pr.close(round.you.pos.id, mark, liqYou ? 'liquidated' : 'closed', liqYou ? undefined : yx)
      .then((c: Closed) => {
        const you = score(round.you, liqYou ? markPx : yx, t, liqYou, c.pnl);
        const bot = score(round.bot, liqBot ? markPx : bx, t, liqBot);
        const d: Done = { round, you, bot, winner: Math.abs(you.roi - bot.roi) < 1e-9 ? 'tie' : you.roi > bot.roi ? 'you' : 'bot' };
        current = null; lastDone = d;
        setRound(null); setDone(d); trackClashDone();
        Haptics.notificationAsync(d.winner === 'you' ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning);
      })
      .catch((e) => {
        // closed elsewhere (Practice's Close button, or a liquidation there): the round ends without a score
        if (/already closed/i.test(String((e as Error).message))) { current = null; setRound(null); setErr('Your order was closed in Practice before the bell, so this round has no score.'); }
        else setErr(errText(e));
      })
      .finally(() => { settling.current = false; });
  }, [now, book?.t, mark?.t]); // eslint-disable-line react-hooks/exhaustive-deps

  const left = round ? Math.max(0, (round.endsAt - now) / 1000) : null;
  const liveYou = round && youExit?.complete ? pnlOf(round.you.pos, youExit.vwap, now) : undefined;
  const liveBot = round && botExit?.complete ? pnlOf(round.bot.pos, botExit.vwap, now) : undefined;
  const stale = round && left === 0 && (!book || !isFresh(mark));

  const share = async (d: Done | null) => {
    const ref = await myRef(me?.name);
    const text = !d ? 'Own-trade clash on Clashy: each of us opens our own perps order on the live Phoenix book, best return in 60 s wins. Free practice ⚔️'
      : d.winner === 'you' ? `My own ${d.round.you.pos.lev}× ${d.round.you.pos.side} on ${coinName(d.round.coin)} beat Clashy Bot's order: ${pctS(d.you.roi)} vs ${pctS(d.bot.roi)} on margin (practice). Your turn ⚔️`
      : `Clashy Bot's order beat my ${d.round.you.pos.lev}× ${d.round.you.pos.side} on ${coinName(d.round.coin)}: ${pctS(d.you.roi)} vs ${pctS(d.bot.roi)} (practice). Think you trade it better? ⚔️`;
    const result = d ? (d.winner === 'you' ? 'won' : d.winner === 'bot' ? 'lost' : 'tie') : null;
    const how = await shareUrl(practiceLink(ref, d && result ? { slug: `own-${d.round.coin}-${result}`, pct: d.you.roi } : undefined), text);
    setShareNote(how === 'copied' ? 'Link copied · send it to a friend' : how === 'shared' ? 'Sent · your friend gets a free practice round' : undefined);
  };

  const label = (s: Side) => (s === 'long' ? 'Long ▲' : 'Short ▼');
  const r = round;
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ ...col, paddingTop: insets.top + 8, paddingHorizontal: S.gutter, paddingBottom: insets.bottom + 40 }}>
        <Row style={{ gap: 12 }}>
          <BackBtn onPress={back} />
          <Txt v="h2" style={{ flex: 1 }} lines={1}>Own-trade clash</Txt>
          <PaperBadge />
        </Row>
        <View style={{ alignSelf: 'flex-start', marginTop: 10, backgroundColor: 'rgba(255,122,69,0.14)', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 }}>
          <Txt v="small" color="#FF9A6B" style={{ fontSize: 11.5, ...FONT.semi }}>Practice · simulated fill on Phoenix’s live book · no order sent</Txt>
        </View>

        {r ? (
          /* ---------- the round ---------- */
          <Animated.View entering={FadeIn.duration(220)} style={{ marginTop: 16 }}>
            <LiveBoard me={me} rival={{ name: BOT } as Profile} rivalPic={<BotPic />}
              myPnl={liveYou !== undefined ? (liveYou / r.you.pos.margin) * 100 : 0} theirPnl={liveBot !== undefined ? (liveBot / r.bot.pos.margin) * 100 : 0}
              myCall={r.you.pos.side === 'long' ? 1 : 2} theirCall={r.bot.pos.side === 'long' ? 1 : 2}
              sym={r.coin} price={m0 ?? null} entry={r.you.pos.entry} left={left} onRollup={left !== null && left > 0}
              perps={{ myLev: r.you.pos.lev, theirLev: r.bot.pos.lev, myKo: false, theirKo: false }} />
            <View style={{ marginTop: 14, marginHorizontal: -4 }}>
              {seen.length > 1 ? <LiveChart data={seen} w={chartW + 8} h={170} refLine={r.you.pos.entry} refLabel="your entry" color={(liveYou ?? 0) / r.you.pos.margin >= (liveBot ?? 0) / r.bot.pos.margin ? C.brand : C.opp} minSpan={0.0006} /> : <View style={{ height: 170 }} />}
            </View>
            <Row style={{ gap: 10, marginTop: 12, alignItems: 'stretch' }}>
              <OrderCard who={me?.name ? `@${me.name}` : 'Your order'} pic={<ProfileAvatar p={me} size={34} />} leg={r.you} exit={youExit?.complete ? youExit.vwap : undefined} live={liveYou} />
              <OrderCard who={BOT} pic={<BotPic size={34} />} leg={r.bot} exit={botExit?.complete ? botExit.vwap : undefined} live={liveBot} />
            </Row>
            <Txt v="small" style={{ textAlign: 'center', marginTop: 10, lineHeight: 18 }}>Each side’s P&L stays its own. Best return on margin at the bell wins.</Txt>
            {stale ? <ErrorLine msg="Waiting for Phoenix’s live book to close both orders…" /> : null}
            {feed.error ? <ErrorLine msg={feed.error} /> : null}
            {err ? <ErrorLine msg={err} /> : null}
          </Animated.View>
        ) : done ? (
          /* ---------- the result: both P&Ls, side by side, with the math ---------- */
          <Animated.View entering={FadeInDown.duration(260)} style={{ marginTop: 18 }}>
            <View style={{ alignItems: 'center' }}>
              <Animated.View entering={ZoomIn.springify().damping(11)} style={{ width: 92, height: 92, borderRadius: 46, alignItems: 'center', justifyContent: 'center', backgroundColor: done.winner === 'you' ? C.up : done.winner === 'bot' ? C.down : C.s2 }}>
                <Text style={{ ...FONT.bold, fontSize: 38, color: done.winner === 'you' ? '#04120A' : '#fff' }}>{done.winner === 'you' ? '✓' : done.winner === 'bot' ? '✕' : '='}</Text>
              </Animated.View>
              <Txt v="title" style={{ marginTop: 14, fontSize: 28, textAlign: 'center' }}>{done.winner === 'you' ? 'Your trade won' : done.winner === 'bot' ? 'Clashy Bot’s trade won' : 'Dead heat'}</Txt>
              <Txt v="small" style={{ marginTop: 4, textAlign: 'center' }}>{pctS(done.you.roi)} vs {pctS(done.bot.roi)} return on margin · {coinName(done.round.coin)} on Phoenix</Txt>
            </View>
            <Row style={{ gap: 10, marginTop: 18, alignItems: 'stretch' }}>
              <OrderCard who={me?.name ? `@${me.name}` : 'Your order'} pic={<ProfileAvatar p={me} size={34} />} leg={done.round.you} exit={done.you.exit} s={done.you} />
              <OrderCard who={BOT} pic={<BotPic size={34} />} leg={done.round.bot} exit={done.bot.exit} s={done.bot} />
            </Row>
            <View style={{ backgroundColor: '#0E0E13', borderRadius: 18, padding: 12, marginTop: 10, gap: 4 }}>
              <Txt v="small" style={{ lineHeight: 18 }}>Price move = size ÷ entry × (exit − entry), short the other way. Fees = Phoenix taker {done.round.takerPct.toFixed(3)}% on the way in and out. Net ÷ margin = the score.</Txt>
              <Txt v="small" style={{ lineHeight: 18 }}>Nothing passed between you and the bot: your net went to your practice balance. Fills simulated on Phoenix’s live book; no order was sent.</Txt>
            </View>
            <View style={{ gap: 10, marginTop: 16 }}>
              <View style={{ flexDirection: 'row' }}><BarBtn title="Trade again" bg={C.ink} fg="#000" onPress={() => { lastDone = null; setDone(null); setShareNote(undefined); }} h={56} /></View>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <BarBtn title="Share result" bg={C.s2} fg={C.ink} onPress={() => share(done)} h={50} />
                <BarBtn title="Challenge a friend" bg={C.s2} fg={C.ink} onPress={() => share(null)} h={50} />
              </View>
              <Txt v="small" style={{ textAlign: 'center', lineHeight: 18 }}>{shareNote ?? 'Your friend gets a free practice round · no sign-in'}</Txt>
            </View>
          </Animated.View>
        ) : (
          /* ---------- the order ticket ---------- */
          <Animated.View entering={FadeIn.duration(220)}>
            <Txt v="body" color="#C9C3D6" style={{ marginTop: 12, lineHeight: 21 }}>
              You and {BOT} each open your <Txt v="body" color={C.ink} style={{ ...FONT.semi }}>own</Txt> perps order on the same market. No stakes change hands: at the bell, the better return on margin wins.
            </Txt>
            <Row style={{ justifyContent: 'center', gap: 10, marginTop: 16 }}>
              {COINS.map((c) => (
                <Pressable key={c} onPress={() => { Haptics.selectionAsync(); setCoin(c); }} accessibilityRole="button" accessibilityState={{ selected: c === coin }}
                  style={{ alignItems: 'center', width: 96, paddingVertical: 9, borderRadius: 20, backgroundColor: c === coin ? '#1C1C24' : 'transparent', borderWidth: 2, borderColor: c === coin ? '#FFC94A' : 'transparent', opacity: c === coin ? 1 : 0.5 }}>
                  <CoinToken sym={c} size={38} />
                  <Txt v="label" style={{ marginTop: 5 }}>{c}-PERP</Txt>
                </Pressable>
              ))}
            </Row>
            <View style={{ marginTop: 12, backgroundColor: '#111116', borderRadius: 18, padding: 12 }}>
              <Row style={{ gap: 6 }}>
                <LiveDot color={book ? C.up : C.dim} />
                <Txt v="small" style={{ flex: 1 }} lines={1}>Phoenix {coin}-PERP · {book ? (feed.mode === 'stream' ? 'live book' : 'book every 2 s') : feed.book ? 'book is stale' : 'reading the book…'}</Txt>
                {m?.takerPct !== undefined ? <Txt v="small">taker {m.takerPct.toFixed(3)}%</Txt> : null}
              </Row>
              <Row style={{ marginTop: 8, gap: 8 }}>
                <View style={{ flex: 1 }}><Txt v="small" style={{ fontSize: 11.5 }}>Best bid</Txt><Txt v="label" color={C.up} style={{ fontVariant: ['tabular-nums'] }}>{book?.bids[0] ? px(book.bids[0][0]) : '…'}</Txt></View>
                <View style={{ flex: 1 }}><Txt v="small" style={{ fontSize: 11.5 }}>Best ask</Txt><Txt v="label" color={C.down} style={{ fontVariant: ['tabular-nums'] }}>{book?.asks[0] ? px(book.asks[0][0]) : '…'}</Txt></View>
                <View style={{ flex: 1 }}><Txt v="small" style={{ fontSize: 11.5 }}>Spread</Txt><Txt v="label" style={{ fontVariant: ['tabular-nums'] }}>{book && spreadBps(book) !== undefined ? `${spreadBps(book)!.toFixed(1)} bps` : '…'}</Txt></View>
              </Row>
            </View>
            <View style={{ marginTop: 8, marginHorizontal: -4 }}>
              {seen.length > 1 ? <LiveChart data={seen} w={chartW + 8} h={90} color={C.brand} minSpan={0.0006} /> : <View style={{ height: 90 }} />}
            </View>

            <Txt v="small" style={{ marginTop: 12, marginBottom: 6 }}>Your side</Txt>
            <Chips items={['long', 'short'] as const} value={side} onChange={setSide} label={label} />
            <Txt v="small" style={{ marginTop: 12, marginBottom: 6 }}>Leverage · up to {maxLev}×</Txt>
            <Chips items={LEVS} value={lev as (typeof LEVS)[number]} onChange={setLev} label={(x) => `${x}×`} disabled={(x) => x > maxLev} />
            <Txt v="small" style={{ marginTop: 12, marginBottom: 6 }}>Margin · {usd2(cash)} practice balance</Txt>
            <Chips items={MARGINS} value={margin as (typeof MARGINS)[number]} onChange={setMargin} label={(x) => `$${x}`} />

            <View style={{ marginTop: 12, backgroundColor: '#0F0F13', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 12, gap: 6 }}>
              <Row style={{ justifyContent: 'space-between' }}><Txt v="small">Size</Txt><Txt v="label" style={{ fontVariant: ['tabular-nums'] }}>{usd2(size)}</Txt></Row>
              <Row style={{ justifyContent: 'space-between' }}><Txt v="small">Fills at the {side === 'long' ? 'ask' : 'bid'}</Txt><Txt v="label" style={{ fontVariant: ['tabular-nums'] }}>{preview?.complete ? px(preview.vwap) : '…'}</Txt></Row>
              <Row style={{ justifyContent: 'space-between' }}><Txt v="small">Phoenix fee in</Txt><Txt v="label" style={{ fontVariant: ['tabular-nums'] }}>{fee !== undefined ? usd2(fee) : '…'}</Txt></Row>
              <Row style={{ justifyContent: 'space-between' }}><Txt v="small">{BOT}</Txt><Txt v="small" color={C.ink}>Opens its own order, other side</Txt></Row>
            </View>
            <View style={{ flexDirection: 'row', marginTop: 14 }}>
              <BarBtn title={busy ? 'Opening…' : `Open my ${side} · ${ROUND_SECS} s`} bg={side === 'long' ? C.up : C.down} fg={side === 'long' ? '#04120A' : '#fff'} onPress={open} disabled={busy || !ready} h={60} />
            </View>
            <Txt v="small" style={{ textAlign: 'center', marginTop: 8, lineHeight: 18 }}>
              With mainnet, each player’s order goes to Phoenix from their own wallet and Clashy earns a builder fee. Not live yet.
            </Txt>
            {mErr ? <ErrorLine msg={mErr} /> : feed.error && !book ? <ErrorLine msg={feed.error} /> : pxErr && !isFresh(mark) ? <ErrorLine msg={pxErr} /> : null}
            {err ? <ErrorLine msg={err} /> : null}
            <Row style={{ gap: 8, marginTop: 18, justifyContent: 'center' }}>
              <BotPic size={22} /><BotTag /><Txt v="small">{BOT} is a bot and always shown as one.</Txt>
            </Row>
          </Animated.View>
        )}
      </ScrollView>
    </View>
  );
}
