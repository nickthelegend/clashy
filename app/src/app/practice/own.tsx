// Perps clash (practice): /practice/own. The business Clashy pitches, playable today with practice money: each side
// opens its OWN perps order on the same Phoenix market, sized and levered as it likes, and nothing passes between the
// two. At the bell both orders close against the live book and the better return on SIZE wins (net P&L ÷ position size,
// so leverage can't buy the win: chain/own-challenge.ts). Clashy only scores.
//
// Rivals: Clashy Bot (opens its own order on the other side at the same moment), or a friend, async: a link carries
// the sharer's trade and score (?coin=SOL&vs=l.10.0.0342.0.34&ref=…) and their minute (&at=<unix s>&mv=<move %>); the
// friend trades the same market for their own 60 seconds and the two scores are compared, with both minutes' market
// moves shown side by side (Phoenix keeps 1-minute candles only, so the challenger's exact minute can't be replayed).
// Either side can send theirs back.
//
// Practice: your order is a paper position in your Practice book (src/chain/practice.ts), filled level by level against
// Phoenix's LIVE order book (the asks for a long, the bids for a short) at Phoenix's taker fee, with Phoenix's funding
// rate; closed the same way at the bell. Clashy Bot opens its own order on the same book at the same moment. Nothing is
// signed or sent to Phoenix: every fill is simulated on real prices, and the screen says so. With mainnet, each player's
// order would be a real Phoenix order from their own wallet and Clashy would earn a builder fee on it, never a pot cut.
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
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
import { CallButtons, CoinToken, LiveBoard, coinName } from '@/ui/clash';
import { ProfileAvatar } from '@/ui/feed';
import { BackBtn, ErrorLine, LiveChart, Row, Txt } from '@/ui/kit';
import { useColumnWidth, useDeskColumn, useLayout } from '@/ui/layout';
import { BotPic, PaperBadge } from '@/ui/practice-kit';
import { Sheet } from '@/ui/sheet';
import { BigBtn, Dock, ResultStage, Segs, dockSpace } from '@/ui/stage';
import { C, FONT, S, fmtUsd } from '@/ui/tokens';
import { countInviteOpen, myRef, trackClashDone } from '@/data/growth';
import { practiceLink, shareUrl } from '@/ui/challenge';
import {
  challengerName, decodeChallenge, encodeChallenge, encodeMinute, fmtMinute, fmtScore, liveBoard, minuteMove, roundTripPct, sideNums, winnerOf, type OwnChallenge,
} from '@/chain/own-challenge';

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
/** Against Clashy Bot `bot` is its order; against a friend `rival` is the trade their link carried. */
type Round = { coin: Coin; marketId: string; takerPct: number; startedAt: number; endsAt: number; you: Leg; bot?: Leg; rival?: OwnChallenge;
  /** The book's mid when the round opened, for the minute's market move. */
  startMid?: number };
/** One side's P&L at the bell, line by line. `ros` (net ÷ size) is the score; `roi` (net ÷ margin) is shown. */
type Score = { exit: number; move: number; fees: number; funding: number; net: number; roi: number; ros: number; liquidated: boolean };
type Done = { round: Round; you: Score; bot?: Score; winner: 'you' | 'rival' | 'tie';
  /** The market's move over this round's minute, mid to mid, in percent (sent with a challenge as "their minute"). */
  move?: number };

// the round in play survives leaving and coming back to this screen (your order also stays in Practice)
let current: Round | null = null;
let lastDone: Done | null = null;

function score(leg: Leg, exit: number, now: number, liquidated: boolean, closedPnl?: number): Score {
  const p = leg.pos;
  const move = movePnl(p, exit);
  const funding = borrowCost(p, now);
  const fees = p.openFee + (liquidated ? 0 : closeFeeAt(p, exit));
  const net = closedPnl ?? (liquidated ? -p.margin - p.openFee : move - funding - fees);
  return { exit, move, fees, funding, net, ...sideNums(net, notional(p), p.margin), liquidated };
}

const SheetLine = ({ k, v, color, strong }: { k: string; v: string; color?: string; strong?: boolean }) => (
  <Row style={{ justifyContent: 'space-between', gap: 8, minHeight: strong ? 34 : 28 }}>
    <Txt v="small" lines={1} style={{ flexShrink: 1 }}>{k}</Txt>
    <Txt v="label" color={color ?? C.ink} lines={1} style={{ fontSize: strong ? 18 : 15, fontVariant: ['tabular-nums'], flexShrink: 0 }}>{v}</Txt>
  </Row>
);
const Who = ({ pic, name, side, lev }: { pic: ReactNode; name: string; side: Side; lev: number }) => (
  <Row style={{ gap: 10, marginBottom: 8 }}>
    {pic}
    <View style={{ flex: 1, minWidth: 0 }}>
      <Txt v="label" lines={1}>{name}</Txt>
      <Txt v="small" color={side === 'long' ? C.up : C.down} lines={1}>{side === 'long' ? 'Long' : 'Short'} {lev}×</Txt>
    </View>
  </Row>
);

/** One side's order, live or settled: the fills and the P&L, line by line. */
function OrderCard({ who, pic, leg, exit, s, live }: { who: string; pic: ReactNode; leg: Leg; exit?: number; s?: Score; live?: number }) {
  const p = leg.pos;
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <Who pic={pic} name={who} side={p.side} lev={p.lev} />
      <SheetLine k="Margin" v={usd2(p.margin)} />
      <SheetLine k="Size" v={usd2(notional(p))} />
      <SheetLine k="In" v={px(p.entry)} />
      {exit !== undefined ? <SheetLine k={s ? 'Out' : 'Out now'} v={px(exit)} /> : null}
      {s ? (
        <>
          <SheetLine k="Price move" v={s.liquidated ? 'Liquidated' : signed(s.move)} color={s.liquidated || s.move < 0 ? C.down : C.up} />
          <SheetLine k="Fees" v={`−${usd2(s.fees)}`} />
          <SheetLine k="Funding" v={s.funding === 0 ? '$0.00' : signed(-s.funding)} />
          <SheetLine k="Net" v={signed(s.net)} color={s.net >= 0 ? C.up : C.down} strong />
          <SheetLine k="On margin" v={pctS(s.roi)} color={s.roi >= 0 ? C.up : C.down} />
          <SheetLine k="On size" v={fmtScore(s.ros)} color={s.ros >= 0 ? C.up : C.down} strong />
        </>
      ) : live !== undefined ? <SheetLine k="Now" v={signed(live)} color={live >= 0 ? C.up : C.down} strong /> : null}
    </View>
  );
}

/** "+0.042%" for a minute's market move. */
const moveTxt = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(3)}%`;

/** A friend's trade from their link: played earlier on the same market, scored the same way. */
function RivalCard({ c }: { c: OwnChallenge }) {
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <Who pic={<ProfileAvatar size={38} />} name={challengerName(c.from)} side={c.side} lev={c.lev} />
      <SheetLine k="Market" v={`${c.coin} perp`} />
      <SheetLine k="On margin" v={pctS(c.roi)} color={c.roi >= 0 ? C.up : C.down} />
      <SheetLine k="On size" v={fmtScore(c.ros)} color={c.ros >= 0 ? C.up : C.down} strong />
    </View>
  );
}

export default function OwnTradeClash() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(720);
  const { desk } = useLayout();
  const colW = useColumnWidth(720);
  const { height: winH } = useWindowDimensions();
  const [details, setDetails] = useState(false);
  const pr = usePractice();
  const w = useWallet();
  const profiles = useProfiles();
  const me: Profile | undefined = w.signer && profiles.status === 'ready' ? profiles.data.get(w.signer.publicKey.toBase58()) : undefined;

  // a friend's link: their trade to beat, on their market (?coin=…&vs=…&ref=…); ?coin= alone just picks the market
  const params = useLocalSearchParams<{ coin?: string; vs?: string; ref?: string; at?: string; mv?: string }>();
  const linked = useMemo(() => decodeChallenge(params.coin, params.vs, params.ref, params.at, params.mv), [params.coin, params.vs, params.ref, params.at, params.mv]);
  const [vs, setVs] = useState<OwnChallenge | null>(current ? current.rival ?? null : linked);
  const [round, setRound] = useState<Round | null>(current);
  const [done, setDone] = useState<Done | null>(current ? null : linked ? null : lastDone);
  const [coin, setCoin] = useState<Coin>(current?.coin ?? linked?.coin ?? ((COINS as readonly string[]).includes(params.coin ?? '') ? params.coin as Coin : 'SOL'));
  // a new challenge link opened while this screen is up (and no round in play) replaces the old one
  useEffect(() => { if (linked && !current) { setVs(linked); setDone(null); setCoin(linked.coin); } }, [linked]); // eslint-disable-line react-hooks/exhaustive-deps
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
  const [seen, setSeen] = useState<{ t: number; p: number }[]>([]);
  const m0 = book ? mid(book) : undefined;
  useEffect(() => { setSeen([]); }, [coin]);
  useEffect(() => { if (m0) setSeen((s) => (s[s.length - 1]?.p === m0 ? s : [...s, { t: Date.now(), p: m0 }].slice(-240))); }, [m0]);

  const maxLev = Math.min(50, m?.maxLev ?? 50);
  useEffect(() => { if (lev > maxLev) setLev(LEVS.filter((x) => x <= maxLev).at(-1) ?? 2); }, [maxLev]); // eslint-disable-line react-hooks/exhaustive-deps
  const size = margin * lev;
  // what each side would fill at right now, level by level
  const at = (sd: Side) => { const f = book ? fillUsd(sd === 'long' ? book.asks : book.bids, size) : undefined; return f?.complete ? f.vwap : undefined; };
  const fee = m?.takerPct !== undefined ? (size * m.takerPct) / 100 : undefined;
  const cash = pr.book?.balance ?? 0;
  const ready = !!m && !!book && isFresh(mark) && funding !== undefined && pr.ready;

  const open = async (side: Side) => {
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
    if (!vs && !botFill.complete) { setErr('The book is too thin for Clashy Bot’s order right now. Try again.'); return; }
    setBusy(true);
    try {
      const p = await pr.open(m, { side, lev, margin, price: mark, openFeePct: m.takerPct, borrowPctHr: side === 'long' ? funding : -funding, fillPrice: mine.vwap });
      const t = Date.now();
      const botPos: Position = {
        ...p, id: 'bot', side: botSide, lev: botLev, entry: botFill.vwap, openedAt: t,
        openFee: Math.round(((margin * botLev * m.takerPct) / 100) * 100) / 100, borrowPctHr: botSide === 'long' ? funding : -funding,
      };
      const r: Round = {
        coin, marketId: m.id, takerPct: m.takerPct, startedAt: t, endsAt: t + ROUND_SECS * 1000, you: { pos: p, qty: notional(p) / p.entry }, startMid: mid(book),
        ...(vs ? { rival: vs } : { bot: { pos: botPos, qty: notional(botPos) / botPos.entry } }),
      };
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
  const botExit = round?.bot ? exitOf(round.bot) : undefined;
  useEffect(() => {
    if (!round || settling.current || !book || !mark) return;
    const t = Date.now();
    const markPx = mark.usdPrice;
    const liqYou = round.you.pos.margin + movePnl(round.you.pos, markPx) - borrowCost(round.you.pos, t) <= 0;
    const rb = round.bot;
    const liqBot = !!rb && rb.pos.margin + movePnl(rb.pos, markPx) - borrowCost(rb.pos, t) <= 0;
    if (t < round.endsAt && !liqYou && !liqBot) return;
    if (!youExit?.complete || (rb && !botExit?.complete) || !isFresh(mark)) return;
    settling.current = true;
    const yx = youExit.vwap, bx = botExit?.vwap ?? markPx;
    pr.close(round.you.pos.id, mark, liqYou ? 'liquidated' : 'closed', liqYou ? undefined : yx)
      .then((c: Closed) => {
        const you = score(round.you, liqYou ? markPx : yx, t, liqYou, c.pnl);
        const bot = rb ? score(rb, liqBot ? markPx : bx, t, liqBot) : undefined;
        const theirs = bot ? bot.ros : round.rival!.ros;
        const endMid = book ? mid(book) : undefined;
        const d: Done = { round, you, bot, winner: winnerOf(you.ros, theirs), move: round.startMid && endMid ? minuteMove(round.startMid, endMid) : undefined };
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
  const liveBot = round?.bot && botExit?.complete ? pnlOf(round.bot.pos, botExit.vwap, now) : undefined;
  const stale = round && left === 0 && (!book || !isFresh(mark));

  /** "Share result": a card of this round. "Challenge a friend": a link carrying your trade and score, so the friend
   *  plays the same market for their own 60 seconds and the two scores are compared (chain/own-challenge.ts). */
  const share = async (d: Done, challenge: boolean) => {
    const ref = await myRef(me?.name);
    const pos = d.round.you.pos;
    const rivalName = d.round.rival ? challengerName(d.round.rival.from) : BOT;
    if (challenge) {
      const text = `Perps clash on Clashy: I went ${pos.side} ${pos.lev}× on ${d.round.coin}-PERP and scored ${fmtScore(d.you.ros)} on size in 60 s. Open your own order on the same market and beat it. Free practice ⚔️`;
      // the link also carries this round's minute (when, and the market's move), shown next to the friend's own minute
      const q = { vs: encodeChallenge({ side: pos.side, lev: pos.lev, ros: d.you.ros, roi: d.you.roi }), ...(d.move !== undefined ? encodeMinute(d.round.startedAt, d.move) : {}) };
      const how = await shareUrl(practiceLink(ref, { slug: `pvp-${d.round.coin}`, q }), text);
      setShareNote(how === 'copied' ? 'Link copied · your friend trades the same market and tries to beat your score' : how === 'shared' ? 'Sent · your friend trades the same market and tries to beat your score' : undefined);
      return;
    }
    const theirs = d.bot ? d.bot.ros : d.round.rival!.ros;
    const text = d.winner === 'you' ? `My own ${pos.lev}× ${pos.side} on ${coinName(d.round.coin)} beat ${rivalName}'s trade: ${fmtScore(d.you.ros)} vs ${fmtScore(theirs)} on size (practice). Your turn ⚔️`
      : d.winner === 'rival' ? `${rivalName}'s trade beat my ${pos.lev}× ${pos.side} on ${coinName(d.round.coin)}: ${fmtScore(d.you.ros)} vs ${fmtScore(theirs)} on size (practice). Think you trade it better? ⚔️`
      : `Dead heat on ${coinName(d.round.coin)}: ${fmtScore(d.you.ros)} each on size (practice) ⚔️`;
    const result = d.winner === 'you' ? 'won' : d.winner === 'rival' ? 'lost' : 'tie';
    const how = await shareUrl(practiceLink(ref, { slug: `own-${d.round.coin}-${result}`, pct: d.you.ros }), text);
    setShareNote(how === 'copied' ? 'Link copied · send it to a friend' : how === 'shared' ? 'Sent · your friend gets a free practice round' : undefined);
  };

  const r = round;
  const ticket = !r && !done;
  const shown = r ?? done?.round ?? null;
  const rivalName = (x: Round) => (x.rival ? challengerName(x.rival.from) : 'Bot');
  const callOf = (p: { side: Side; lev: number }) => `${p.side === 'long' ? 'Long' : 'Short'} ${p.lev}×`;
  const playBot = () => { lastDone = null; setVs(null); setDone(null); setShareNote(undefined); if (params.vs) router.setParams({ vs: undefined, at: undefined, mv: undefined }); };
  // how much is waiting on each side of the book, near the price
  const depth = book ? (() => { const sum = (l: readonly (readonly [number, number])[]) => l.slice(0, 10).reduce((n, [p, q]) => n + p * q, 0); const b = sum(book.bids), a = sum(book.asks); return a + b > 0 ? b / (a + b) : undefined; })() : undefined;
  const [whole, cents] = m0 ? fmtUsd(m0).replace('$', '').split('.') : ['', ''];
  const chartH = desk ? Math.max(200, Math.min(330, winH - 600)) : Math.max(120, Math.min(270, winH - 604));
  const big = desk ? 88 : 64;
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ ...col, paddingTop: insets.top + 4, paddingHorizontal: S.gutter, paddingBottom: insets.bottom + dockSpace + (ticket ? 40 : 20) }}>
        <Row style={{ gap: 10, height: 48 }}>
          <BackBtn onPress={back} />
          <View style={{ flex: 1 }} />
          <PaperBadge />
        </Row>

        {r ? (
          /* ---------- the round ---------- */
          <Animated.View entering={FadeIn.duration(220)}>
            {(() => {
              // the board runs on the SCORE (net ÷ size), the same number the bell decides on, so the leader on screen is
              // the leader at the bell; return on margin is context only. Yours moves; a friend's is the final score their
              // link carried.
              const zero = { ros: 0, roi: 0 };
              const mine = liveYou !== undefined ? sideNums(liveYou, notional(r.you.pos), r.you.pos.margin) : zero;
              const theirs = r.rival ? { ros: r.rival.ros, roi: r.rival.roi } : r.bot && liveBot !== undefined ? sideNums(liveBot, notional(r.bot.pos), r.bot.pos.margin) : zero;
              const b = liveBoard(mine, theirs);
              const theirSide = r.rival ? r.rival.side : r.bot!.pos.side;
              return (
                <LiveBoard line={seen.filter((x) => x.t >= r.startedAt).map((x) => x.p)} rival={{ name: rivalName(r).replace(/^@/, '') } as Profile}
                  myPnl={b.my} theirPnl={b.their}
                  myCall={r.you.pos.side === 'long' ? 1 : 2} theirCall={theirSide === 'long' ? 1 : 2}
                  sym={r.coin} price={m0 ?? null} entry={r.you.pos.entry} left={left} onRollup={left !== null && left > 0}
                  perps={{ myLev: r.you.pos.lev, theirLev: r.rival ? r.rival.lev : r.bot!.pos.lev, myKo: false, theirKo: false, onSize: { myRoi: b.myRoi, theirRoi: b.theirRoi } }} />
              );
            })()}
            {stale ? <ErrorLine msg="Waiting for the live book to close both orders." /> : null}
            {feed.error ? <ErrorLine msg={feed.error} /> : null}
            {err ? <ErrorLine msg={err} /> : null}
          </Animated.View>
        ) : done ? (
          /* ---------- the result ---------- */
          <Animated.View entering={FadeIn.duration(260)}>
            <ResultStage end={done.winner === 'you' ? 'won' : done.winner === 'rival' ? 'lost' : 'tie'}
              title={done.winner === 'tie' ? 'Dead heat' : done.winner === 'you' ? 'Your trade won!' : `${rivalName(done.round)} won`}
              amount={fmtScore(done.you.ros)} amountColor={done.you.ros > 0 ? C.up : done.you.ros < 0 ? C.down : C.ink}
              sub={`${done.winner === 'rival' ? 'You needed' : `${rivalName(done.round)} got`} ${fmtScore(done.bot ? done.bot.ros : done.round.rival!.ros)}`}
              line={[done.round.you.pos.entry, ...seen.filter((x) => x.t >= done.round.startedAt && x.t <= done.round.endsAt).map((x) => x.p), done.you.exit]} entry={done.round.you.pos.entry}
              you={{ text: 'You', chip: callOf(done.round.you.pos) }}
              them={{ text: rivalName(done.round), chip: callOf(done.round.rival ?? done.round.bot!.pos) }} />
            {done.winner === 'you' && done.you.net < 0 ? <Txt v="label" style={{ textAlign: 'center', marginTop: 12 }}>Both lost. You lost less.</Txt> : null}
            <Row style={{ gap: 10, marginTop: 14 }}>
              <BigBtn title="Share" bg={C.s2} fg={C.ink} h={52} onPress={() => share(done, false)} />
              <BigBtn title={done.round.rival ? 'Send yours back' : 'Challenge a friend'} bg={C.s2} fg={C.ink} h={52} onPress={() => share(done, true)} />
            </Row>
            {shareNote ? <Txt v="small" color={C.ink} style={{ textAlign: 'center', marginTop: 10 }}>{shareNote}</Txt> : null}
          </Animated.View>
        ) : (
          /* ---------- the order ticket: the price, two choices, and Long or Short sends it ---------- */
          <Animated.View entering={FadeIn.duration(220)}>
            {vs ? (
              <Row testID="own-challenge" style={{ gap: 12, minHeight: 60 }}>
                <ProfileAvatar size={48} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Txt v="label" lines={1}>Beat {challengerName(vs.from)}</Txt>
                  <Txt v="small" lines={1}>{callOf(vs)} on {vs.coin}</Txt>
                </View>
                <Txt v="h2" color={vs.ros >= 0 ? C.up : C.down} style={{ fontVariant: ['tabular-nums'] }}>{fmtScore(vs.ros)}</Txt>
              </Row>
            ) : (
              /* on a challenge the market is the challenger's, so no picker */
              <Row accessibilityRole="radiogroup" accessibilityLabel="Market" style={{ justifyContent: 'center', gap: 12 }}>
                {COINS.map((c) => (
                  <Pressable key={c} onPress={() => { Haptics.selectionAsync(); setCoin(c); }} accessibilityRole="radio" accessibilityState={{ checked: c === coin }} accessibilityLabel={coinName(c)}
                    style={({ pressed }) => ({ width: 60, height: 60, alignItems: 'center', justifyContent: 'center', opacity: c === coin ? 1 : 0.32, transform: [{ scale: (c === coin ? 1 : 0.8) * (pressed ? 0.93 : 1) }] })}>
                    <CoinToken sym={c} size={52} />
                  </Pressable>
                ))}
              </Row>
            )}
            <Text accessibilityLabel={m0 ? `${coinName(coin)} perp is ${fmtUsd(m0)}` : 'Loading the price'} style={{ ...FONT.bold, fontSize: big, lineHeight: big * 1.14, letterSpacing: -big * 0.045, color: C.ink, textAlign: 'center', fontVariant: ['tabular-nums'] }}>
              {whole ? <>${whole}{cents ? <Text style={{ color: C.muted }}>.{cents}</Text> : null}</> : ' '}
            </Text>
            <View style={{ marginTop: 4, height: chartH, marginLeft: desk ? 0 : -S.gutter }}>{seen.length > 1 ? <LiveChart data={seen.map((x) => x.p)} w={colW - (desk ? 0 : S.gutter)} h={chartH} color={C.brand} minSpan={0.0006} hidden /> : null}</View>
            <View style={{ height: 30, justifyContent: 'center' }}>
              {depth !== undefined ? (
                <Row accessible accessibilityLabel={`${Math.round(depth * 100)}% of the money near the price is buying`} style={{ gap: 10 }}>
                  <Txt v="small">Buyers</Txt>
                  <View style={{ flex: 1, height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: C.down }}><View style={{ width: `${depth * 100}%`, height: 8, backgroundColor: C.up, borderRightWidth: 3, borderRightColor: '#000' }} /></View>
                  <Txt v="small">Sellers</Txt>
                </Row>
              ) : null}
            </View>
            <View style={{ marginTop: 12 }}><Segs items={LEVS} value={lev as (typeof LEVS)[number]} onChange={setLev} label={(x) => `${x}×`} off={(x) => x > maxLev} name="Leverage" /></View>
            <View style={{ marginTop: 10 }}><Segs items={MARGINS} value={margin as (typeof MARGINS)[number]} onChange={setMargin} label={(x) => `$${x}`} name="Margin" /></View>
            <Row style={{ justifyContent: 'space-between', paddingLeft: 6 }}>
              <Txt v="small" style={{ fontVariant: ['tabular-nums'] }}>{usd2(size)} position</Txt>
              {vs ? <TextBtn title="Play the bot" onPress={playBot} /> : null}
              <TextBtn title="Details" onPress={() => setDetails(true)} />
            </Row>
          </Animated.View>
        )}
      </ScrollView>

      <Dock>
        {ticket ? (
          <View testID="own-open-bar">
            {mErr ? <ErrorLine msg={mErr} /> : feed.error && !book ? <ErrorLine msg={feed.error} /> : pxErr && !isFresh(mark) ? <ErrorLine msg={pxErr} /> : null}
            {err ? <ErrorLine msg={err} /> : null}
            <CallButtons upLabel="Long" downLabel="Short" onUp={() => open('long')} onDown={() => open('short')} disabled={busy || !ready} />
          </View>
        ) : done ? (
          <View style={{ gap: 6 }}>
            <Row><BigBtn title={done.round.rival ? 'Play the bot' : 'Trade again'} onPress={playBot} /></Row>
            <TextBtn title="How it was scored" onPress={() => setDetails(true)} center />
          </View>
        ) : <TextBtn title="Both orders" onPress={() => setDetails(true)} center />}
      </Dock>

      <Sheet open={details} onClose={() => setDetails(false)} title={shown ? (done ? 'How it was scored' : 'Both orders') : 'Your order'}>
        {shown ? (
          <>
            <Row style={{ gap: 22, alignItems: 'flex-start' }}>
              <OrderCard who={me?.name ? `@${me.name}` : 'You'} pic={<ProfileAvatar p={me} size={38} />} leg={shown.you} exit={done ? done.you.exit : youExit?.complete ? youExit.vwap : undefined} s={done?.you} live={liveYou} />
              {shown.rival ? <RivalCard c={shown.rival} /> : <OrderCard who="Bot" pic={<BotPic size={38} />} leg={shown.bot!} exit={done ? done.bot!.exit : botExit?.complete ? botExit.vwap : undefined} s={done?.bot} live={liveBot} />}
            </Row>
            {done ? (
              <View style={{ marginTop: 18 }}>
                {shown.rival ? ([['Your minute', Math.floor(shown.startedAt / 1000), done.move], ['Their minute', shown.rival.at, shown.rival.mv]] as const).map(([k, t, mv]) => (
                  <SheetLine key={k} k={`${k}${t ? ` · ${fmtMinute(t)}` : ''}`} v={mv === undefined ? '…' : moveTxt(mv)} color={mv === undefined ? C.muted : mv >= 0 ? C.up : C.down} />
                )) : done.move !== undefined ? <SheetLine k={`${shown.coin} this minute`} v={moveTxt(done.move)} color={done.move >= 0 ? C.up : C.down} /> : null}
                <SheetLine k="Fees, in and out" v={`${roundTripPct(shown.takerPct).toFixed(3)}% of size`} />
              </View>
            ) : null}
            <Txt v="body" style={{ marginTop: 14 }}>The best net return on size wins, after fees. Leverage changes your money, not your score.{shown.rival ? ' You each played your own minute, so prices differ.' : ''}</Txt>
          </>
        ) : (
          <>
            <SheetLine k="Position" v={usd2(size)} strong />
            <SheetLine k="Long fills at" v={at('long') ? px(at('long')!) : '…'} />
            <SheetLine k="Short fills at" v={at('short') ? px(at('short')!) : '…'} />
            <SheetLine k="Spread" v={book && spreadBps(book) !== undefined ? `${spreadBps(book)!.toFixed(1)} bps` : '…'} />
            <SheetLine k="Phoenix fee, each way" v={fee !== undefined ? `${usd2(fee)} (${m!.takerPct!.toFixed(3)}%)` : '…'} />
            <SheetLine k="Practice balance" v={usd2(cash)} />
            {vs?.at && vs.mv !== undefined ? <SheetLine k={`Their minute · ${fmtMinute(vs.at)}`} v={moveTxt(vs.mv)} color={vs.mv >= 0 ? C.up : C.down} /> : null}
            <Txt v="body" style={{ marginTop: 14 }}>{vs ? 'You trade your own minute, not a replay of theirs.' : 'The bot opens its own order on the other side.'} The best net return on size wins after 60 seconds.</Txt>
            <Txt v="body" style={{ marginTop: 10 }}>Fills are simulated on Phoenix’s live book. No order is sent.</Txt>
          </>
        )}
      </Sheet>
    </View>
  );
}

const TextBtn = ({ title, onPress, center }: { title: string; onPress: () => void; center?: boolean }) => (
  <Pressable onPress={onPress} accessibilityRole="button" style={{ height: 46, paddingHorizontal: 6, justifyContent: 'center', ...(center ? { alignItems: 'center' as const } : {}) }}><Txt v="label" color={C.brandSoft}>{title}</Txt></Pressable>
);
