// Practice clash: /practice/clash. The real 60-second clash against Clashy Bot, with practice money and no sign-in:
// the coin is rolled for both sides (as in a real clash), pick a mode (classic, or perps at 5x to 50x) and a stake,
// then call higher or lower. The live price is the rollup price
// feed real clashes settle on; Clashy Bot takes the other side of your call. The stake comes from
// the Practice paper balance; nothing is sent on chain. When you're ready, the result screen sends you to a real clash.
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ScrollView, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  CASH_OUT_CUT, CASH_OUT_FROM, PRACTICE_COINS, PRACTICE_LEVERAGE, PRACTICE_STAKES, canCashOut, cashOut, cashOutIsMaxLoss, feedFresh, knockout, newRound, sideReturns, sigmaPerSec, useFeedPrice,
  type Call, type PaperClash, type PracticeCoin,
} from '@/chain/paper-clash';
import { usePractice } from '@/chain/practice';
import { useProfiles, type Profile } from '@/chain/social';
import { errText } from '@/chain/useChain';
import { useWallet } from '@/chain/walletCore';
import { TourChip, TourScroll, TourTarget, useScreenTour, useTourScroll } from '@/tour';
import { CoinToken, LiveBoard, coinName } from '@/ui/clash';
import { ArenaStage } from '@/ui/arena-stage';
import { CallBtn } from '@/ui/clash-hero';
import { BackBtn, ErrorLine, Row, Txt } from '@/ui/kit';
import { useDeskColumn, useLayout } from '@/ui/layout';
import { PaperBadge } from '@/ui/practice-kit';
import { BigBtn, Dock, ResultStage, Segs, Wide, dockSpace, useSceneH } from '@/ui/stage';
import { C, FONT, S, fmtUsd } from '@/ui/tokens';
import { MONEY } from '@/ui/money-copy';
import { myRef, refFromUrl, track, trackClashDone } from '@/data/growth';
import { practiceLink, shareUrl } from '@/ui/challenge';

/** Set once a friend's practice link has been counted in this page load (dev mode mounts screens twice). */
let inviteSeen = false;
const back = () => (router.canGoBack() ? router.back() : router.replace('/practice' as Href));
const usd2 = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (n: number) => `${n >= 0 ? '+' : '−'}${usd2(Math.abs(n))}`;


export default function PracticeClash() {
  const insets = useSafeAreaInsets();
  const { desk } = useLayout();
  const col = useDeskColumn(720);
  const pr = usePractice();
  const w = useWallet();
  const profiles = useProfiles();
  const me: Profile | undefined = w.signer && profiles.status === 'ready' ? profiles.data.get(w.signer.publicKey.toBase58()) : undefined;

  const live = pr.book?.liveClash ?? null;
  // a friend's link (?coin=ETH) lands the first roll on the coin they played
  const { coin: linkCoin, call: linkCall } = useLocalSearchParams<{ coin?: string; call?: string }>();
  // clashy.fun's Higher and Lower (?coin=SOL&call=up): that call is made once, on the first fresh price, with no lobby
  const [pending, setPending] = useState<Call | null>(linkCall === 'up' || linkCall === 'down' ? linkCall : null);
  const firstCoin = useRef<PracticeCoin | null>((PRACTICE_COINS as readonly string[]).includes(linkCoin ?? '') ? linkCoin as PracticeCoin : null);
  const [coin, setCoin] = useState<PracticeCoin>(live?.coin ?? 'SOL');
  const [lev, setLev] = useState<number>(1);
  const [stake, setStake] = useState<number>(10);
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PaperClash | null>(null);
  const [shareNote, setShareNote] = useState<string>();
  // a friend's practice link (?ref=handle): count the open once per device for the growth scorecard
  useEffect(() => { const r = refFromUrl(); if (r && !inviteSeen) { inviteSeen = true; void track('invite_open', { once: true, ref: r }); } }, []);
  useEffect(() => { if (live) setCoin(live.coin); }, [live?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // the coin is rolled for both sides before each round, like a real clash: a short spin, then it lands
  const [spin, setSpin] = useState<number | null>(null);
  useEffect(() => {
    if (live || result || !pr.ready) return;
    const final = firstCoin.current ?? PRACTICE_COINS[Math.floor(Math.random() * PRACTICE_COINS.length)]!;
    firstCoin.current = null;
    if (pending) { setCoin(final); return; }
    let n = 0;
    setSpin(0);
    const h = setInterval(() => {
      n++;
      if (n >= 10) { clearInterval(h); setSpin(null); setCoin(final); Haptics.selectionAsync(); return; }
      setSpin(n % PRACTICE_COINS.length);
    }, 90);
    return () => clearInterval(h);
  }, [live?.id, result, pr.ready]); // eslint-disable-line react-hooks/exhaustive-deps
  const rolling = spin !== null;
  const feed = useFeedPrice(live?.coin ?? coin);                    // a round in play is priced on its own coin, whatever the lobby shows
  const price = feed.last?.price ?? null;

  const history = pr.book?.clashes ?? [];
  const rec = useMemo(() => {
    const done = history.filter((c) => c.result && c.result !== 'abandoned');
    const won = done.filter((c) => c.result === 'won').length, lost = done.filter((c) => c.result === 'lost').length;
    let streak = 0;
    for (const c of done) { if (c.result === 'won') streak++; else if (c.result === 'lost') break; }
    return { won, lost, streak, net: done.reduce((a, c) => a + (c.pnl ?? 0), 0) };
  }, [history]);

  // the round: tick every 250 ms, knock out or ring the bell on a fresh price
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!live) return; const h = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(h); }, [live?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const settling = useRef<string | null>(null);
  useEffect(() => {
    if (!live || settling.current === live.id) return;
    const end = (exit: number, ko?: 'you' | 'bot') => {
      settling.current = live.id;
      pr.finishClash(live.id, exit, ko).then((c) => { setResult(c); trackClashDone(); Haptics.notificationAsync(c.result === 'won' ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning); })
        .catch((e) => { settling.current = null; setErr(errText(e)); });
    };
    const f = feed.last;
    // closed through the bell (no price was seen at it): the stake comes back
    if (Date.now() > live.endsAt + 30_000 && (!f || f.at * 1000 < live.endsAt)) {
      settling.current = live.id;
      pr.abandonClash(live.id).then(() => setResult({ ...live, result: 'abandoned', pnl: 0 })).catch(() => { settling.current = null; });
      return;
    }
    if (!f || !feedFresh(f) || f.at * 1000 < live.startedAt) return;
    const ko = knockout(live, f.price);
    if (ko) return end(f.price, ko);
    if (f.at * 1000 >= live.endsAt) end(f.price);
  }, [feed.last, live?.id, now]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The round's one decision: cash out now, at the round's fair value at the live price, less the stated cut. */
  const sigma = sigmaPerSec(feed.seen);
  const cashOutNow = () => {
    const f = feed.last;
    const at = Date.now();
    if (!live || settling.current === live.id || !f || !feedFresh(f) || !canCashOut(live, at)) return;
    // never lock in the whole stake: the bell can only do as well or better
    if (cashOutIsMaxLoss(live.stake, cashOut(live, f.price, (live.endsAt - at) / 1000, sigma).pnl)) return;
    settling.current = live.id;
    pr.finishClash(live.id, f.price, undefined, { at, sigma }).then((c) => { setResult(c); trackClashDone(); Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success); })
      .catch((e) => { settling.current = null; setErr(errText(e)); });
  };

  const start = async (call: Call) => {
    setErr(undefined); setResult(null);
    const f = feed.last;
    if (!f || !feedFresh(f)) { setErr(`No fresh ${coin} price yet. Try again soon.`); return; }
    setBusy(true);
    try {
      await pr.startClash(newRound({ coin, stake, lev, call, price: f.price, now: Date.now() }));
      settling.current = null;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };

  useEffect(() => {
    if (!pending || !pr.ready) return;
    if (live || result) { setPending(null); return; }              // a round is already on: it stays as it is
    const wanted = (PRACTICE_COINS as readonly string[]).includes(linkCoin ?? '') ? linkCoin : coin;
    if (coin !== wanted || !feed.last || !feed.fresh) return;
    setPending(null);
    router.setParams({ call: undefined });                         // a reload opens the lobby, not another round
    void start(pending);
  }, [pending, pr.ready, live?.id, result, coin, feed.last, feed.fresh]); // eslint-disable-line react-hooks/exhaustive-deps

  const cash = pr.book?.balance ?? 0;
  /** Share this round (or, with null, just a practice challenge). The link unfurls as a card for this round and carries
   *  the player's code: their handle when signed in, else a stable guest code, so every share can be credited. */
  const share = async (c: PaperClash | null) => {
    const ref = await myRef(me?.name);
    const coinN = c ? coinName(c.coin) : coinName(coin);
    const text = !c ? 'Settle it in 60 seconds: clash me in a free practice round on Clashy ⚔️'
      : c.cashedOut ? `I cashed out ${c.result === 'won' ? 'ahead' : c.result === 'lost' ? 'behind' : 'level'} against Clashy Bot on ${coinN} (${signed(c.pnl ?? 0)} practice money). Think you read it better? ⚔️`
      : c.result === 'won' ? `I ${c.ko === 'bot' ? 'knocked Clashy Bot out' : 'beat Clashy Bot'} on ${coinN} in 60 seconds (${signed(c.pnl ?? 0)} practice money). Think you read it better? ⚔️`
      : c.result === 'lost' ? `Clashy Bot ${c.ko === 'you' ? 'knocked me out' : 'beat me'} on ${coinN} this round. Think you read it better? ⚔️`
      : `I just played a 60-second practice clash on ${coinN}. Think you read it better? ⚔️`;
    const done = c && (c.result === 'won' || c.result === 'lost' || c.result === 'tie') ? c.result : null;
    // the card says "cashed out" for an early exit, with the price move next to the share of the stake
    const mv = c && c.exit ? ((c.exit / c.entry - 1) * 100).toFixed(3) : undefined;
    const how = await shareUrl(practiceLink(ref, c && done ? { slug: `bot-${c.coin}-${done}${c.cashedOut ? '-cashout' : ''}`, pct: ((c.pnl ?? 0) / c.stake) * 100, q: mv ? { mv } : undefined } : undefined), text);
    setShareNote(how === 'copied' ? 'Link copied · send it to a friend' : how === 'shared' ? 'Sent · your friend gets a free practice clash' : undefined);
  };
  const left = live ? Math.max(0, (live.endsAt - now) / 1000) : null;
  const since = live ? feed.seen.filter((x) => x.t * 1000 >= live.startedAt - 1000).map((x) => x.p) : [];
  const ret = live && price !== null ? sideReturns(live, price) : null;
  const ts = useTourScroll<ComponentRef<typeof ScrollView>>();
  // the tour lights the lobby's pickers, so it waits for the paper book and plays outside a round
  useScreenTour('practiceclash', pr.ready && !live && !result && !pending);

  // the finished round's own prices, for the line behind the result
  const played = result ? feed.seen.filter((x) => x.t * 1000 >= result.startedAt - 1000 && x.t * 1000 <= (result.endedAt ?? result.endsAt)).map((x) => x.p) : [];
  const pnl = result?.pnl ?? 0;
  const again = () => { setShareNote(undefined); setResult(null); };
  const off = busy || rolling || !pr.ready || !feed.fresh;
  const [whole, cents] = price === null || rolling ? ['', ''] : (price >= 1000 ? Math.round(price).toLocaleString('en-US') : price.toFixed(2)).split('.');
  const big = desk ? 96 : 68;
  const lobbyH = useSceneH(336 + insets.top);
  const problem = err ?? (feed.error ? feed.error : !feed.fresh && feed.last ? (live ? 'The price feed is quiet. Your round waits.' : `No fresh ${coin} price yet. Try again soon.`) : null);

  // the round's one decision: from 10 s in until 10 s before the bell, settle now at the round's fair value less the cut
  const offer = (() => {
    if (!live) return null;
    const quote = price !== null ? cashOut(live, price, (live.endsAt - now) / 1000, sigma).pnl : 0;
    // an offer of the whole stake is no offer: cashing out could only lose against riding it to the bell
    const maxLoss = price !== null && cashOutIsMaxLoss(live.stake, quote);
    const inWindow = canCashOut(live, now);
    const open = price !== null && feed.fresh && inWindow && !maxLoss;
    const el = (now - live.startedAt) / 1000;
    const title = open ? `Cash out ${signed(quote)}` : el < CASH_OUT_FROM ? `Cash out in ${Math.ceil(CASH_OUT_FROM - el)}`
      : inWindow && !maxLoss ? 'Waiting for a price' : 'Ride it to the bell';
    return { open, title, gain: quote >= 0 };
  })();

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView ref={ts.ref} onScroll={ts.onScroll} scrollEventThrottle={16} style={{ flex: 1 }} contentContainerStyle={{ ...col, paddingTop: insets.top + 4, paddingHorizontal: S.gutter, paddingBottom: insets.bottom + dockSpace + (result ? 70 : 0) }}>
        <TourScroll value={ts.scroller}>
        <Row style={{ gap: 10, height: 48 }}>
          <BackBtn onPress={back} />
          <View style={{ flex: 1 }} />
          {live ? <Txt v="label" style={{ fontVariant: ['tabular-nums'] }}>${live.stake}</Txt> : null}
          <PaperBadge />
          {!live && !result ? <TourChip id="practiceclash" /> : null}
        </Row>

        {live ? (
          <Animated.View entering={FadeIn.duration(220)}>
            <LiveBoard rival={{ name: 'Bot' } as Profile} line={since}
              myPnl={ret ? ret.you * 100 : 0} theirPnl={ret ? ret.bot * 100 : 0} myCall={live.call === 'up' ? 1 : 2} theirCall={live.botCall === 'up' ? 1 : 2}
              sym={live.coin} price={price} entry={live.entry} left={left} onRollup={left !== null && left > 0}
              perps={live.lev > 1 ? { myLev: live.lev, theirLev: live.lev, myKo: false, theirKo: false } : undefined} />
          </Animated.View>
        ) : result ? (
          <Animated.View entering={FadeIn.duration(220)}>
            <ResultStage end={result.result === 'won' ? 'won' : result.result === 'lost' ? 'lost' : 'tie'}
              title={result.cashedOut ? 'Cashed out' : result.result === 'won' ? (result.ko === 'bot' ? 'Knockout!' : 'You win!') : result.result === 'lost' ? (result.ko === 'you' ? 'Knocked out' : 'Bot wins') : result.result === 'abandoned' ? 'Stake back' : 'Dead heat'}
              amount={signed(pnl)} amountColor={pnl > 0 ? C.up : pnl < 0 ? C.down : C.ink}
              sub={result.result === 'abandoned' ? undefined : `${result.coin} ${fmtUsd(result.entry)} → ${fmtUsd(result.exit ?? result.entry)}`}
              line={result.exit ? [result.entry, ...played, result.exit] : []} entry={result.entry}
              you={{ text: 'You', chip: result.lev > 1 ? `${result.call === 'up' ? 'Long' : 'Short'} ${result.lev}×` : result.call === 'up' ? '▲ Higher' : '▼ Lower' }}
              them={{ text: 'Bot', chip: result.lev > 1 ? `${result.botCall === 'up' ? 'Long' : 'Short'} ${result.lev}×` : result.botCall === 'up' ? '▲ Higher' : '▼ Lower' }} />
            <Row style={{ gap: 10, marginTop: 14 }}>
              <BigBtn title="Share" bg={C.s2} fg={C.ink} h={52} onPress={() => share(result)} />
              <BigBtn title="Challenge a friend" bg={C.s2} fg={C.ink} h={52} onPress={() => share(null)} />
            </Row>
            {shareNote ? <Txt v="small" color={C.ink} style={{ textAlign: 'center', marginTop: 10 }}>{shareNote}</Txt> : null}
          </Animated.View>
        ) : (
          <Animated.View entering={FadeIn.duration(220)}>
            <Wide>
              {(sw) => (
                <ArenaStage w={sw} h={lobbyH} line={rolling ? [] : feed.seen.map((x) => x.p)} sky={desk ? 176 : 132}
                  mePlate={{ text: me?.name ? `@${me.name}` : 'You', chip: rec.won ? `${rec.won} won` : undefined }} themPlate={{ text: 'Bot', chip: rec.lost ? `${rec.lost} won` : undefined }}>
                  <View style={{ position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center' }}>
                    <TourTarget id="pc-coins">
                      <Row style={{ gap: 12 }}>
                        {PRACTICE_COINS.map((c, i) => {
                          const on = rolling ? i === spin : c === coin;
                          return <View key={c} accessibilityLabel={on && !rolling ? `${coinName(c)} is up` : undefined} style={{ opacity: on ? 1 : 0.28, transform: [{ scale: on ? 1 : 0.8 }] }}><CoinToken sym={c} size={desk ? 48 : 40} /></View>;
                        })}
                      </Row>
                    </TourTarget>
                    <Text accessibilityLabel={price === null || rolling ? 'Rolling the coin' : `${coinName(coin)} is ${fmtUsd(price)}`} style={{ ...FONT.bold, fontSize: big, lineHeight: big * 1.14, letterSpacing: -big * 0.045, color: C.ink, fontVariant: ['tabular-nums'] }}>
                      {whole ? <>${whole}{cents ? <Text style={{ color: C.muted }}>.{cents}</Text> : null}</> : ' '}
                    </Text>
                  </View>
                </ArenaStage>
              )}
            </Wide>
            <TourTarget id="pc-mode" style={{ marginTop: 14 }}>
              <Segs items={PRACTICE_LEVERAGE} value={lev as (typeof PRACTICE_LEVERAGE)[number]} onChange={setLev} label={(x) => (x === 1 ? 'Classic' : `${x}×`)} name="Mode" />
            </TourTarget>
            <TourTarget id="pc-stake" style={{ marginTop: 10 }}>
              <Segs items={PRACTICE_STAKES} value={stake as (typeof PRACTICE_STAKES)[number]} onChange={setStake} label={(x) => `$${x}`} name="Stake" />
            </TourTarget>
            <Row style={{ justifyContent: 'space-between', marginTop: 10, paddingHorizontal: 6 }}>
              <Txt v="small" style={{ fontVariant: ['tabular-nums'] }}>{usd2(cash)} left</Txt>
              {lev > 1 ? <Txt v="small" color={C.ink}>A {(100 / lev).toFixed(lev > 25 ? 1 : 0)}% move knocks you out</Txt> : null}
            </Row>
          </Animated.View>
        )}
        {problem ? <ErrorLine msg={problem} /> : null}

        {!live && !result && history.length ? (
          <TourTarget id="pc-history" style={{ marginTop: 26 }}>
            <Row style={{ justifyContent: 'space-between', marginBottom: 6 }}>
              <Txt v="h2">Rounds</Txt>
              <Txt v="label" color={rec.net > 0 ? C.up : rec.net < 0 ? C.down : C.muted} style={{ fontVariant: ['tabular-nums'] }}>{signed(rec.net)}</Txt>
            </Row>
            {history.slice(0, 6).map((c) => (
              <Row key={c.id} style={{ gap: 12, minHeight: 60 }}>
                <CoinToken sym={c.coin} size={38} />
                <Txt v="label" lines={1} style={{ flex: 1 }}>{c.cashedOut ? 'Cashed out' : c.result === 'won' ? (c.ko ? 'Knockout' : 'Won') : c.result === 'lost' ? (c.ko ? 'Knocked out' : 'Lost') : c.result === 'abandoned' ? 'Stake back' : 'Dead heat'}</Txt>
                <Txt v="small">{c.call === 'up' ? '▲' : '▼'}{c.lev > 1 ? ` ${c.lev}×` : ''}</Txt>
                <Txt v="label" color={(c.pnl ?? 0) > 0 ? C.up : (c.pnl ?? 0) < 0 ? C.down : C.muted} style={{ minWidth: 84, textAlign: 'right', fontVariant: ['tabular-nums'] }}>{signed(c.pnl ?? 0)}</Txt>
              </Row>
            ))}
          </TourTarget>
        ) : null}
        </TourScroll>
      </ScrollView>

      <Dock>
        {live && offer ? (
          <View testID="pc-cashout">
            <Row><BigBtn title={offer.title} hint={offer.open ? `less a ${Math.round(CASH_OUT_CUT * 100)}% cut` : undefined} bg={offer.open ? (offer.gain ? '#FFC94A' : C.ink) : '#17171C'} fg={offer.open ? '#1A1206' : C.ink} onPress={cashOutNow} disabled={!offer.open} /></Row>
            <Txt v="small" style={{ textAlign: 'center', marginTop: 8 }}>{offer.open ? `After a ${Math.round(CASH_OUT_CUT * 100)}% cut` : ' '}</Txt>
          </View>
        ) : result ? (
          <View style={{ gap: 10 }}>
            <Row><BigBtn title="Rematch" onPress={again} /></Row>
            <Row><BigBtn title={w.status === 'out' ? 'Sign in to clash a real player' : MONEY.playReal} bg="#17171C" fg={C.ink} h={54} onPress={() => (w.status === 'out' ? w.login?.() : router.push(`/clash?mode=${result.lev > 1 ? 'perps' : 'crypto'}` as Href))} /></Row>
          </View>
        ) : (
          <TourTarget id="pc-call">
            <Row style={{ gap: 10 }}>
              <CallBtn call="up" onPress={() => start('up')} disabled={off} />
              <CallBtn call="down" onPress={() => start('down')} disabled={off} />
            </Row>
          </TourTarget>
        )}
      </Dock>
    </View>
  );
}
