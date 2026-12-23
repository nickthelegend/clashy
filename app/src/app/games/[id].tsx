// One game: /games/[id]. The hero says what it is, the engine (../../games/engines) draws the setup and the live round,
// and the result card settles it with a receipt of real prices. A signed-in player picks the money before the round:
// practice, or their wallet's USDC (the round's trade on Solana, kit/useGameTrade.tsx). Everyone else plays practice.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePractice, type GameRun } from '@/chain/practice';
import { errText } from '@/chain/useChain';
import { REAL_MONEY, IS_MAINNET, USDC } from '@/chain/client';
import eligibility from '@/games/perp-markets.json';
import directMarkets from '@/games/perp-direct.json';
import { QUIZ_LABEL, isQuiz } from '@/games/types';
import { GAMES } from '@/games/catalog';
import { ENGINES } from '@/games/engines';
import { poolOf, tickerOf, useFeed, useInfo } from '@/games/feed';
import { GameArena, GameDock, GameHero, GameSound, MarketClosedBanner, RoundEnd, RulesSheet, makeDock, makeStage, outcomeOf, StakeRow, STAKES, frozenFeed, freezeNow, winStreak, type Frozen, type GameApi, type Line, type Phase, type Started } from '@/games/kit';
import type { NoTrade, TradeCall } from '@/games/kit/trade-call';
import { useWallet } from '@/chain/wallet';
import { LEG_ENGINES, directional, realBoard, smallestWeight, type PerpPlan } from '@/games/kit/perp-plan';
import { startVenue, restoreVenue, finishVenue, observeVenue, currentVenue, fetchMinStake } from '@/games/kit/venue-round';
import { TradeStrip, VenueStrip, useGameTrade } from '@/games/kit/useGameTrade';
import { TRADE_COINS, priceOf, unitOf } from '@/games/kit/trade-call';
import { finePx, needsOdds, settledWords, walletKind, walletNote, walletPool } from '@/games/kit/wallet-round';
import { tradingNow } from '@/games/kit/screen';
import { useOracleFeed } from '@/games/oracle';
import { TourScroll, TourTarget, useScreenTour, useTourScroll } from '@/tour';
import { BackBtn, Bone, ErrorLine, Pending, Row, Txt } from '@/ui/kit';
import { SoundBtn } from '@/fight/sound-btn';
import { useSfx } from '@/fight/use-sfx';
import { useDeskColumn, useColumnWidth } from '@/ui/layout';
import { PaperBadge } from '@/ui/practice-kit';
import { BigBtn, Dock, dockSpace } from '@/ui/stage';
import { C, S } from '@/ui/tokens';
import { MONEY } from '@/ui/money-copy';
import { useFightersAhead } from '@/ui/fighters-ahead';
import { useMoneyGate } from '@/ui/money-gate';


const perpMode = REAL_MONEY || (!IS_MAINNET && process.env.EXPO_PUBLIC_CLASHY_PERP_MODE === '1');
const eligibleById: Record<string, string[]> = eligibility;
/** Markets the desk cannot quote but Phoenix lists on cross margin: the call opens a player-signed directional leg. */
const directById: Record<string, string[]> = directMarkets;
const back = () => (router.canGoBack() ? router.back() : router.replace('/games' as Href));
type Result = { run: GameRun; verdict: string };
const MONEY_KEY = 'clashy:games:money';
const PRACTICE_PICKED = 'practice';

export default function GameScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const def = useMemo(() => GAMES.find((x) => x.id === id), [id]);
  const insets = useSafeAreaInsets(), { height } = useWindowDimensions();
  const col = useDeskColumn(720);
  const column = useColumnWidth(720);
  const chartW = column - 2 * S.gutter;
  const pr = usePractice();
  const liveFeed = useFeed();
  const { info } = useInfo();
  const [stake, setStake] = useState(10);
  // Real mode, player-signed legs: the smallest stake at which the worst lineup this game can deal is at least one lot per leg.
  const [minReal, setMinReal] = useState<number | null>(null);
  useEffect(() => {
    const direct = def ? directById[def.id] : undefined;
    const pool = def && (LEG_ENGINES.has(def.engine) ? eligibleById[def.id] : direct);
    if (!perpMode || !def || !pool?.length) return;
    // A direct call is one leg carrying the whole stake.
    const weight = LEG_ENGINES.has(def.engine) ? smallestWeight(def, pool) : 1;
    let live = true;
    fetchMinStake(pool.map(symbol => ({ symbol, weight }))).then(min => { if (live) setMinReal(min); }).catch(e => { if (live) setErr(errText(e)); });
    return () => { live = false; };
  }, [def]);
  useEffect(() => { if (minReal && stake < minReal) setStake(STAKES.find(s => s >= minReal) ?? stake); }, [minReal]); // eslint-disable-line react-hooks/exhaustive-deps
  const [phase, setPhase] = useState<Phase>('setup');
  const [round, setRound] = useState(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const [result, setResult] = useState<Result | null>(null);
  const [rules, setRules] = useState(false);
  const runId = useRef<string | null>(null);
  // the bell freeze: once the round is settled, the engine draws the prices it was settled on (kit/freeze.ts)
  const [frozen, setFrozen] = useState<Frozen | null>(null);
  const [stage] = useState(makeStage), [dock] = useState(makeDock), [dockH, setDockH] = useState(0);
  // the tallest this round's board has been: the ring takes what it leaves, and never grows and shrinks with it
  const [board, setBoard] = useState({ round: 0, h: 0 });
  const sfx = useSfx(true);
  useFightersAhead();
  const ts = useTourScroll<React.ComponentRef<typeof ScrollView>>();
  const balance = pr.book?.balance ?? 0;
  const gt = useGameTrade();
  const gate = useMoneyGate();
  const { signer } = useWallet();
  // which money a round uses. The player sees it, and can change it, before the tap; the choice is remembered.
  const [useWalletMoney, setUseWalletMoney] = useState(true);
  useEffect(() => { AsyncStorage.getItem(MONEY_KEY).then((v) => { if (v === 'practice') setUseWalletMoney(false); }).catch(() => {}); }, []);
  const pickMoney = (on: boolean) => { setUseWalletMoney(on); AsyncStorage.setItem(MONEY_KEY, on ? 'wallet' : 'practice').catch(() => {}); };
  const kind = def ? walletKind(def) : null;
  const deskPool = useMemo(() => (def && gt.volBps ? walletPool(poolOf(def.pool), gt.volBps, tickerOf, needsOdds(def), tradingNow) : []), [def, gt.volBps]);
  const tradeable = !!def && !isQuiz(def) && (!perpMode || !!eligibleById[def.id]?.length) && (!IS_MAINNET || REAL_MONEY) && gt.bal >= STAKES[0]
    && (perpMode ? !!signer && gate.status === 'ok' : (gt.can || gt.needsAge) && !!kind && deskPool.length > 0);
  // the daily limit is the program's, so it caps desk trades only
  const most = perpMode ? gt.bal : Math.min(gt.bal, gt.left ?? 0);
  const canStake = tradeable && most >= STAKES[0];
  const needsAge = !perpMode && gt.needsAge;
  const wallet = canStake && useWalletMoney && !needsAge;
  // a new player sees their USDC before the first round; picking it asks the one-time 18+ line, and only a yes picks it
  const chooseMoney = async (on: boolean) => { if (!on || !needsAge || (await gate.ensure())) pickMoney(on); };
  /** The money this round started with: a changed balance or limit can't switch it halfway. */
  const [roundWallet, setRoundWallet] = useState(false);
  const staked = phase === 'setup' && !busy ? wallet : roundWallet;
  // wallet money: the game shows Solana's own price, the one that decides the trade
  const feed = useOracleFeed(liveFeed, staked && !perpMode, deskPool);
  const engineDef = useMemo(() => {
    const pool = def && eligibleById[def.id];
    if (!def || isQuiz(def) || !pool?.length) return def;
    if (perpMode) return LEG_ENGINES.has(def.engine) ? realBoard(def, pool) ?? def : { ...def, pool };
    // a wallet round only rolls markets its trade can be opened on
    return staked ? { ...def, pool: deskPool } : def;
  }, [def, staked, deskPool]);
  useEffect(() => { if (wallet && phase === 'setup' && stake > most) setStake([...STAKES].reverse().find((s) => s <= most) ?? STAKES[0]); }, [wallet, phase, stake, most]);
  const [venue, setVenue] = useState<ReturnType<typeof currentVenue>>();
  const [venueId, setVenueId] = useState<string | null>(null);
  useEffect(() => {
    const update = () => {
      const round = signer && currentVenue(signer);
      setVenue(round ? { ...round, legs: round.legs.map(leg => ({ ...leg })) } : undefined);
    };
    const detach = observeVenue(update);
    update();
    if (signer && perpMode) void restoreVenue(signer).catch(e => setErr(errText(e)));
    return detach;
  }, [signer]);
  const openLegs = (plan: PerpPlan, end: number, window?: number) => {
    const rid = runId.current;
    if (!rid || !def) return;
    const allowed = eligibleById[def.id] ?? [];
    // player-signed perps orders are a stake too: 18+ once, and none where money play is off
    if (signer && perpMode && gate.status === 'age') gate.ask();
    const why = !signer ? MONEY.signInToPlay : !perpMode ? QUIZ_LABEL
      : gate.status === 'blocked' ? 'Not available where you are · practice is'
      : gate.status !== 'ok' ? "Confirm you're 18+ once to send perps orders · practice round"
      : !realBoard(def, allowed) || plan.legs.some(l => !allowed.includes(l.symbol)) ? 'No perp lineup · practice' : !wallet ? PRACTICE_PICKED : null;
    if (why || !signer) {
      gt.start({ kind: 'none', why: why ?? QUIZ_LABEL }, stake, 0, 0);
      return;
    }
    setVenueId(rid);
    void (async () => {
      // Refuse a stake that leaves any leg of this exact lineup under one venue lot; the round stays practice.
      const min = await fetchMinStake(plan.legs.map(l => ({ symbol: l.symbol, weight: l.weight })));
      if (stake < min) {
        setVenueId(null);
        gt.start({ kind: 'none', why: `${MONEY.minOnchain(min)} · practice round` }, stake, 0, 0);
        return;
      }
      await startVenue(signer, rid, def.id, plan, stake, end, window);
    })().catch(e => setErr(errText(e)));
  };
  useScreenTour(def ? `game:${def.id}` : 'game:none', !!def && pr.ready);

  // a round starts and ends in the arena, at the top of the screen
  useEffect(() => { if (phase !== 'setup') ts.scroller.by(-10_000); }, [phase, ts.scroller]);

  const begin = useCallback(async (endsAt?: number, call?: TradeCall | NoTrade | PerpPlan) => {
    if (!def) return false;
    setErr(undefined); setBusy(true);
    // a call no single trade can carry (a path that turns, chips all over the wheel) is a practice round, and says so
    const real = wallet && !perpMode && call && (call.kind === 'above' || call.kind === 'inside' || call.kind === 'perp') ? call : null;
    setRoundWallet(perpMode ? wallet : !!real);
    try {
      // with the wallet's money the trade opens first, and the round starts when it does, at its entry and its bell
      let started: Started | undefined;
      if (real) started = await gt.open(real, stake, real.secs ?? Math.round((endsAt! - Date.now()) / 1000), GAMES.indexOf(def));
      const run = await pr.startGame({ gameId: def.id, name: def.name, stake, endsAt: endsAt && (started?.endsAt ?? endsAt) });
      runId.current = run.id;
      setPhase('live');
      if (started) { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); return started; }
      // the round's real trade, in the background: it never blocks or fails the game
      if (call?.kind === 'legs') {
        openLegs(call, endsAt!);
        return true;
      }
      if (perpMode && endsAt && call?.kind === 'above' && directById[def.id]?.includes(call.ticker)) {
        openLegs(directional(call.ticker, call.side === 'yes' ? 'long' : 'short', 'approximate'), endsAt);
        return true;
      }
      const allowed = def && eligibleById[def.id];
      const reason = isQuiz(def) ? QUIZ_LABEL : perpMode && !allowed?.length ? 'No perp market · practice' : perpMode && call?.kind !== 'none' && (!allowed?.length || (call && !allowed.some(s => (s.startsWith('k') ? s.slice(1) : s) === call.ticker)))
        ? 'No perp for this call · practice' : signer && !wallet && (perpMode || (gt.can && gt.bal >= stake)) ? PRACTICE_PICKED : IS_MAINNET && !REAL_MONEY ? 'Practice round · no order sent' : null;
      gt.start(reason ? { kind: 'none', why: reason } : call, stake, call && call.kind !== 'none' && call.secs ? call.secs : endsAt ? (endsAt - Date.now()) / 1000 : 0, GAMES.indexOf(def));
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      return true;
    } catch (e) { setErr(errText(e)); return false; } finally { setBusy(false); }
  }, [def, pr, stake, gt.start, gt.open, signer, gt.can, gt.bal, wallet, kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const end = useCallback((mult: number, verdict: string, lines: Line[]) => {
    const rid = runId.current;
    if (!rid) return;
    runId.current = null;
    setFrozen(freezeNow(feed));
    setPhase('done');
    if (signer) finishVenue(signer, rid);
    gt.finish();
    pr.finishGame(rid, mult, lines).then((run) => {
      // a number still counting up or a card still turning finishes before the result is said
      setTimeout(() => {
        setResult({ run, verdict });
        Haptics.notificationAsync(run.result === 'won' ? Haptics.NotificationFeedbackType.Success : run.result === 'lost' ? Haptics.NotificationFeedbackType.Error : Haptics.NotificationFeedbackType.Warning);
      }, stage.get().hold ?? 0);
    }).catch((e) => setErr(errText(e)));
  }, [pr, gt.finish, signer, stage]); // eslint-disable-line react-hooks/exhaustive-deps

  const abandon = useCallback((why: string) => {
    const rid = runId.current;
    if (!rid) return;
    runId.current = null;
    setFrozen(freezeNow(feed));
    setPhase('done');
    if (signer) finishVenue(signer, rid);
    gt.finish(); // the trade still settles at its own bell on the oracle price
    pr.abandonGame(rid).then(() => setResult({ run: { id: rid, gameId: def?.id ?? '', name: def?.name ?? '', stake, startedAt: Date.now(), result: 'abandoned', payout: stake, pnl: 0 }, verdict: why }))
      .catch((e) => setErr(errText(e)));
  }, [pr, def, stake, gt.finish, signer]); // eslint-disable-line react-hooks/exhaustive-deps

  const again = () => { stage.set({}); setFrozen(null); gt.reset(); setVenueId(null); setResult(null); setErr(undefined); setPhase('setup'); setRound((r) => r + 1); ts.scroller.by(-10_000); };

  if (!def) {
    return (
      <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: insets.top + 8, paddingHorizontal: S.gutter }}>
        <BackBtn onPress={back} />
        <Pending title="No such game" action="All games" onAction={() => router.replace('/games' as Href)} />
      </View>
    );
  }

  const Engine = ENGINES[def.engine];
  const api: GameApi = {
    def: engineDef!, feed: phase === 'done' && frozen ? frozenFeed(feed, frozen) : feed, info, stake, balance, phase, busy, round, width: chartW, stage, dock,
    begin, end, abandon, openLegs, fail: setErr,
    pays: (call) => (staked && !perpMode ? gt.pays(call, stake, call.secs ?? def.secs) : null),
    stakeRow: <StakeRow value={stake} onChange={setStake} balance={balance} disabled={phase !== 'setup'} minReal={minReal} 
      wallet={canStake ? { bal: gt.bal, max: most, on: wallet, pick: (on) => void chooseMoney(on) } : undefined} note={busy && staked ? 'Placing your trade…' : tradeable && gt.left !== null && gt.left < STAKES[0] ? (gt.onBreak ? 'You’re on a break. Practice is open.' : 'Daily limit reached. Practice until tomorrow.') : wallet && !perpMode ? walletNote(def) : undefined} />,
  };
  const history = (pr.book?.games ?? []).filter((x) => x.gameId === def.id && x.result !== 'abandoned').slice(0, 20);
  const wins = history.filter((x) => x.result === 'won').length;
  const net = history.reduce((a, x) => a + (x.pnl ?? 0), 0);
  // this round really has a trade behind it (a call with no market falls back to practice and says so)
  const trading = ['opening', 'live', 'settling', 'settled'].includes(gt.st.s) || (gt.st.s === 'failed' && !!gt.st.key);
  const onWallet = trading || (!!venue && venue.id === venueId);
  const settledMarket = gt.st.s === 'settled' ? gt.st.view.market : 0;
  const unit = gt.st.s === 'settled' ? unitOf(gt.st.call.ticker) : 1;
  const walletResult = !trading ? undefined : gt.st.s === 'settled' ? { net: (gt.st.view.payout - gt.st.view.stake) / USDC, why: settledWords(gt.st.view, TRADE_COINS[gt.st.view.market] ?? '', (raw) => finePx(priceOf(settledMarket, raw) * unit)) } : { net: null };
  const room = board.round === round ? height - insets.top - 82 - board.h - (dockH || 28 + insets.bottom) - (signer ? 64 : 0) : 0;
  const out = result ? outcomeOf(result.run, result.verdict, walletResult) : null;

  return (
    <GameSound value={sfx}>
    <View style={{ flex: 1, backgroundColor: C.bg }}>
    <ScrollView ref={ts.ref} onScroll={ts.onScroll} scrollEventThrottle={16} style={{ flex: 1, backgroundColor: C.bg }}
      contentContainerStyle={[{ paddingTop: insets.top + 8, paddingHorizontal: S.gutter, paddingBottom: insets.bottom + (result ? dockSpace : 40 + dockH) }, col]}>
      <TourScroll value={ts.scroller}>
        <Row style={{ justifyContent: 'space-between' }}>
          <BackBtn onPress={back} />
          <Row style={{ gap: 8 }}>
            {(phase === 'setup' ? wallet : onWallet) ? (
              <View style={{ backgroundColor: 'rgba(48,209,88,0.16)', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 }}>
                <Txt v="small" color={C.up} style={{ fontSize: 13 }}>{REAL_MONEY ? 'Real USDC' : IS_MAINNET ? 'USDC' : 'Test USDC'}</Txt>
              </View>
            ) : <PaperBadge />}
            {phase === 'setup' ? null : <SoundBtn />}
            <TourTarget id="g-rules">
              <Pressable onPress={() => setRules(true)} accessibilityRole="button" accessibilityLabel="How to play" hitSlop={6}
                style={({ pressed }) => ({ height: 44, paddingHorizontal: 18, borderRadius: 22, backgroundColor: pressed ? '#2A2A33' : C.s2, justifyContent: 'center' })}>
                <Txt v="label">How to play</Txt>
              </Pressable>
            </TourTarget>
          </Row>
        </Row>

        {/* before a round: what this game is; from Go on: the arena it's played in */}
        <TourTarget id="g-hero" style={{ marginTop: phase === 'setup' ? 14 : 6 }}>
          {phase === 'setup' ? <GameHero def={def} record={{ wins, played: history.length, net: wallet || onWallet ? undefined : net }} /> : <GameArena g={api} out={out} room={room} />}
        </TourTarget>

        {/* measured together: the arena takes only the height that the notes and the board leave */}
        <View onLayout={(e) => { const h = Math.ceil(e.nativeEvent.layout.height); if (phase === 'live') setBoard((b) => (b.round === round && b.h >= h ? b : { round, h })); }}>
          {!perpMode ? null : isQuiz(def) ? <Txt v="small" style={{ marginTop: 8 }}>{QUIZ_LABEL}</Txt> : !eligibleById[def.id]?.length ? <Txt v="small" style={{ marginTop: 8 }}>No perp market. Practice only.</Txt> : null}
          <MarketClosedBanner def={def} style={{ marginTop: 10 }} />
          <View testID={`game-${def.id}-${phase}`} style={{ marginTop: 14 }}>
            {!pr.ready ? <Bone w="100%" h={260} r={28} /> : <Engine key={`${round}:${String(engineDef!.pool)}`} g={api} />}
          </View>
        </View>
        {feed.error() ? <View style={{ marginTop: 12 }}><ErrorLine msg={`Live prices: ${feed.error()}`} /></View> : null}
        {err ? <View style={{ marginTop: 12 }}><ErrorLine msg={err} /></View> : null}
        {venue && venue.id === venueId && venue.game === def.id ? <VenueStrip round={venue} /> : phase === 'live' && !signer ? null /* the chip at the top says practice; the invitation waits for the end */ : <TradeStrip stake={stake} hidden={!!def.p?.blind && phase !== 'done'} st={gt.st} txs={gt.txs} />}

        {result ? <RoundEnd run={result.run} out={out} streak={winStreak(pr.book?.games ?? [])} wallet={trading} /> : null}
      </TourScroll>

      <RulesSheet def={def} open={rules} onClose={() => setRules(false)} />
    </ScrollView>
    {result ? (
      <Dock>
        <Row style={{ gap: 10 }}>
          <BigBtn title="More games" onPress={() => router.push('/games' as Href)} bg={C.s2} fg={C.ink} />
          <BigBtn title="Play again" onPress={again} bg={def.tint} fg="#0A0A0D" />
        </Row>
      </Dock>
    ) : phase === 'done' ? null : <GameDock store={dock} onHeight={setDockH} />}
    </View>
    </GameSound>
  );
}

