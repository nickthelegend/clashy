// On-chain Royale: entries escrowed on Solana, the tournament handed to a MagicBlock rollup, every round each
// player calls up or down on one coin, wrong or missing calls cost a life, and the survivors split the pot on
// Solana. Any player's device resolves a round once its timer runs out (resolve_round is permissionless).
// The look lives in ui/royale.tsx; wallet and transaction proof live in the bottom drawer.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BN, COIN_SYMBOLS, NET, P, PublicKey, USDC, USDC_MINT, priceOf, random32, readTour, usdcAta, type TourView, ensureSession, feedOf, feeVault, hasKeeper,
} from '@/chain/client';
import { reader } from '@/chain/reads';
import { isTestAccount, useProfiles, useRakeBps, type Profile } from '@/chain/social';
import { TxStrip, WalletCard, errText, short, useChain } from '@/chain/useChain';
import { sharePage } from '@/ui/challenge';
import { CallButtons } from '@/ui/clash';
import { FX, Hit, RoundBanner } from '@/ui/fx';
import { ART, BackBtn, ErrorLine, LiveChart, Pending, Row, Txt } from '@/ui/kit';
import { useDeskColumn, useLayout } from '@/ui/layout';
import { Big, BigBtn, Dock, Scene, Segs, dockSpace, fmtScorePct } from '@/ui/stage';
import { TourScroll, TourTarget, useScreenTour, useTourScroll } from '@/tour';
import { GOLD, HeartPicker, Hearts, OpenRoyale, RoundRing, Table, TableRoll, type Seat } from '@/ui/royale';
import { Sheet } from '@/ui/sheet';
import { C, FONT, S, fmtUsd } from '@/ui/tokens';
import { Sprite } from '@/ui/sprite';
import { MONEY, usdcAmt } from '@/ui/money-copy';
import { MoneyGateBanner, useMoneyGate } from '@/ui/money-gate';

const ACTIVE = 'clashy:chain:tour';
const NO_COIN = 255;
/** A coin the VRF oracle has rolled: any of the config's markets (crypto or a tokenized stock), never NO_COIN. */
const rolled = (coin: number) => coin !== NO_COIN && coin < COIN_SYMBOLS.length;
/** Royale entry, in USDC. */
const ENTRY_USDC = 2;
const ROUND_SECS = 10;
const MAX_ROUNDS = 10;
/** Lobbies older than this go under "Older": they are real and still open, but most likely abandoned. */
const STALE_MIN = 30;
/** The Royale coin is rolled from the three cryptos. */
const POOL = COIN_SYMBOLS.slice(0, 3);
const ago = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 1) return 'opened just now';
  if (m < 60) return `opened ${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `opened ${h} h ago` : `opened ${Math.round(h / 24)} days ago`;
};
/** What the survivors share once a table is full: every entry minus the program's live rake (config.rakeBps), as the
 *  program computes it. */
const potAfterRake = (entryBase: number, n: number, bps: number) => (entryBase * n - Math.floor((entryBase * n * bps) / 10_000)) / USDC;

export default function OnchainRoyale() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(720);
  const chain = useChain(['Resolve round']);
  const { me: wallet, sponsor, progs, hasPlayer, bal, busy, guard, onBase, onEr, err, setErr } = chain;
  const gate = useMoneyGate();
  const profiles = useProfiles();
  const rake = useRakeBps();
  const feeTxt = rake.status === 'ready' ? `${(rake.data / 100).toFixed(rake.data % 100 ? 1 : 0)}% fee` : 'fee …';
  const names: Map<string, Profile> = profiles.status === 'ready' ? profiles.data : new Map();
  const bps = rake.status === 'ready' ? rake.data : 0;

  const [active, setActive] = useState<PublicKey | null>(null);
  const [tour, setTour] = useState<TourView | null>(null);
  const [lobby, setLobby] = useState<TourView[]>([]);
  const [lobbyReady, setLobbyReady] = useState(false);
  // an invite link: /onchain-royale?join=<royale>
  const invitedTo = useLocalSearchParams<{ join?: string }>().join || null;
  const [lobbyErr, setLobbyErr] = useState<string>();
  const [price, setPrice] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now() / 1000);
  const [proof, setProof] = useState(false);
  const [showOld, setShowOld] = useState(false);
  const inflight = useRef(new Set<string>());
  /** My hearts as last seen, to flash a broken heart the moment I lose one. */
  const myLives = useRef<number | null>(null);
  const [lostK, setLostK] = useState(0);

  // host form (the coin is rolled by MagicBlock VRF once the Royale is created)
  const [seats, setSeats] = useState<'2' | '4' | '8' | '16'>('4');
  const [lives, setLives] = useState<'1' | '2' | '3'>('2');

  const setActiveTour = async (k: PublicKey | null) => {
    setActive(k); setTour(null); myLives.current = null;
    if (k) await AsyncStorage.setItem(ACTIVE, k.toBase58()); else await AsyncStorage.removeItem(ACTIVE);
  };
  useEffect(() => { AsyncStorage.getItem(ACTIVE).then((v) => v && setActive(new PublicKey(v))).catch(() => {}); }, []);
  useEffect(() => { const h = setInterval(() => setNow(Date.now() / 1000), 250); return () => clearInterval(h); }, []);

  // lobby: open tournaments on Solana
  // the lobby is public: shown whether or not this device has signed in
  useEffect(() => {
    const rp = progs?.base ?? reader;
    let alive = true;
    const load = async () => {
      try {
        const all = await rp.account.tournament.all();
        const open = await Promise.all(all.filter((a) => a.account.status === 0).map((a) => readTour(rp, a.publicKey)));
        if (alive) {
          setLobby((open.filter(Boolean) as TourView[]).filter((t) => t.status === 0 && !t.onEr).sort((a, b) => b.nonce - a.nonce));
          setLobbyErr(undefined); setLobbyReady(true);
        }
      } catch (e) { if (alive) setLobbyErr(`Can't load Royales: ${errText(e)}`); }
    };
    load();
    const h = setInterval(load, 3000);
    return () => { alive = false; clearInterval(h); };
  }, [progs]);

  /** When this device first saw the finished Royale back on Solana (the settle Magic Action normally pays at once). */
  const homeAt = useRef<number | null>(null);
  // the active tournament's state machine, polled every second
  useEffect(() => {
    if (!active || !progs || !wallet || !sponsor) return;
    let alive = true;
    const step = async () => {
      const t = await readTour(progs.base, active).catch(() => null);
      if (!alive || !t) return;
      setTour(t);
      if (rolled(t.coin)) setPrice(await priceOf(progs.base, t.coin).catch(() => null));
      const host = t.creator.equals(wallet);
      const me = t.players.findIndex((p) => p.equals(wallet));
      const once = async (tag: string, fn: () => Promise<unknown>) => {
        if (inflight.current.has(tag)) return;
        inflight.current.add(tag);
        try { await fn(); } catch (e) {
          inflight.current.delete(tag);
          const again = await readTour(progs.base, active).catch(() => null);
          if (again && (again.status !== t.status || again.round !== t.round || again.onEr !== t.onEr)) return; // another device got there first
          setErr(errText(e));
        }
      };
      const cranked = await hasKeeper();
      // host: once delegated, start on the rollup. With MagicBlock cranks the start also schedules tick_round every
      // second: the rollup resolves each round at its bell and the keeper sends the Royale home with the payout.
      if (t.status === 0 && t.onEr && host) {
        const price = await feedOf(progs.base, t.coin);
        await once('start', () => cranked
          ? onEr('Start · MagicBlock crank resolves every round', progs.er.methods.startTournamentCranked().accountsPartial({ signer: wallet, game: active, price, magicFeeVault: feeVault() }))
          : onEr('Start on the rollup', progs.er.methods.startTournament().accountsPartial({ signer: wallet, tournament: active, price })));
      }
      // rounds resolve at their bell by MagicBlock's scheduled tick, or by the price crank (round 3: never by a player)
      // finished and home on Solana: the settle Magic Action pays out as it lands; by hand only if it is still unsettled
      if (t.status === 2 && !t.onEr) homeAt.current ??= Date.now(); else homeAt.current = null;
      if (t.status === 2 && !t.onEr && (me >= 0 || host) && Date.now() - (homeAt.current ?? Date.now()) > (host ? 8000 : 14000)) {
        await once('settle', () => onBase('Settle · pay the survivors', async () => {
          const cfg = await progs.base.account.config.fetch(P.config);
          return progs.base.methods.settleTournament().accountsPartial({ tournament: active, vault: P.vault(active), treasury: cfg.treasury, rentPayer: sponsor })
            .remainingAccounts(t.players.map((p) => ({ pubkey: usdcAta(p), isSigner: false, isWritable: true }))).rpc();
        }));
      }
    };
    step();
    const h = setInterval(step, 1000);
    return () => { alive = false; clearInterval(h); };
  }, [active, progs, wallet, sponsor]); // eslint-disable-line react-hooks/exhaustive-deps

  const host = guard('host', async () => {
    if (!(await gate.ensure())) return; // 18+ once, and not where money play is off (src/ui/money-gate.tsx)
    const nonce = Date.now();
    const key = P.tour(wallet!, nonce);
    await onBase('Host a Royale', () => progs!.base.methods
      .createTournament(new BN(nonce), new BN(ENTRY_USDC * USDC), +seats, NO_COIN, +lives, MAX_ROUNDS, ROUND_SECS)
      .accountsPartial({ creator: wallet!, payer: sponsor!, tournament: key, vault: P.vault(key), usdcMint: USDC_MINT }).rpc());
    await onBase('Join · escrow USDC entry', () => progs!.base.methods.joinTournament().accountsPartial({ player: wallet!, tournament: key, vault: P.vault(key), playerUsdc: usdcAta(wallet!) }).rpc());
    const cfg = await progs!.base.account.config.fetch(P.config);
    await onBase('Request VRF coin', () => progs!.base.methods.requestTournamentCoin([...random32()]).accountsPartial({ creator: wallet!, payer: sponsor!, tournament: key, oracleQueue: cfg.vrfQueue }).rpc());
    await setActiveTour(key);
  });
  const join = (t: TourView) => guard(`join-${t.nonce}`, async () => {
    if (!(await gate.ensure())) return;
    await onBase('Join · escrow USDC entry', () => progs!.base.methods.joinTournament().accountsPartial({ player: wallet!, tournament: t.key, vault: P.vault(t.key), playerUsdc: usdcAta(wallet!) }).rpc());
    await setActiveTour(t.key);
  })();
  const goLive = guard('live', () => onBase('Hand it to the rollup', () => progs!.base.methods.delegateTournament(tour!.creator, new BN(tour!.nonce))
    .accountsPartial({ host: wallet!, payer: sponsor!, tournament: active! }).remainingAccounts([{ pubkey: NET.erValidator, isSigner: false, isWritable: false }]).rpc()));
  const cancel = guard('cancel', async () => {
    await onBase('Cancel · refund every entry', () => progs!.base.methods.cancelTournament().accountsPartial({ signer: wallet!, tournament: active!, vault: P.vault(active!), rentPayer: sponsor! })
      .remainingAccounts(tour!.players.map((p) => ({ pubkey: usdcAta(p), isSigner: false, isWritable: true }))).rpc());
    await setActiveTour(null);
  });
  // each round's call is signed by this device's MagicBlock session key (one wallet signature for the session, none per round)
  const call = (dir: 1 | 2) => guard(`call-${dir}`, async () => {
    let created: string | undefined;
    const sess = await ensureSession(chain.signer!, (sig) => { created = sig; });
    if (created) await onBase('Create a MagicBlock session key (one signature)', async () => created!);
    await onEr(`Call ${dir === 1 ? 'up ▲' : 'down ▼'} · session key`, progs!.er.methods.callRoundSession(dir).accountsPartial({ signer: sess.kp.publicKey, player: wallet!, sessionToken: sess.token, tournament: active! }), [sess.kp]);
  })();

  const me = tour && wallet ? tour.players.findIndex((p) => p.equals(wallet)) : -1;
  const isHost = !!(tour && wallet && tour.creator.equals(wallet));
  const sym = tour && rolled(tour.coin) ? COIN_SYMBOLS[tour.coin] : null;
  const left = tour ? Math.max(0, tour.roundStartedAt + tour.roundSecs - now) : 0;
  const move = tour && price ? price - tour.roundPrice : 0;
  // this round's price line, so you read the chart before you call it
  const [roundLine, setRoundLine] = useState<{ round: number; p: number[] }>({ round: 0, p: [] });
  useEffect(() => {
    if (!tour || tour.status !== 1 || !price) return;
    setRoundLine((r) => (r.round !== tour.round ? { round: tour.round, p: [tour.roundPrice, price] } : r.p[r.p.length - 1] === price ? r : { round: r.round, p: [...r.p, price].slice(-120) }));
  }, [price, tour?.round, tour?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const [lineW, setLineW] = useState(0);
  const movePct = tour && price && tour.roundPrice ? (move / tour.roundPrice) * 100 : 0;
  const ready = hasPlayer && (bal ?? 0) >= ENTRY_USDC;
  /** The pot in USDC. */
  const pot = tour ? (tour.entry * tour.count) / USDC : 0;
  const top = tour ? Math.max(0, ...tour.lives) : 0;
  // payout exactly as the program does it: rake = floor(pot × config.rakeBps), survivors split the rest
  const survivors = tour && top > 0 ? tour.lives.filter((l) => l === top).length : 0;
  const payout = tour ? potAfterRake(tour.entry, tour.count, bps) : 0;
  const survived = !!tour && top > 0 && me >= 0 && tour.lives[me] === top;
  const share = survivors ? payout / survivors : 0;
  const aliveNow = tour ? tour.lives.filter((l) => l > 0).length : 0;

  // a broken heart flashes the moment a resolved round takes one of mine
  useEffect(() => {
    if (!tour || me < 0) return;
    const l = tour.lives[me];
    if (myLives.current !== null && l < myLives.current) setLostK((k) => k + 1);
    myLives.current = l;
  }, [tour?.lives.join(','), me]); // eslint-disable-line react-hooks/exhaustive-deps

  const nameOf = (k: PublicKey) => (wallet && k.equals(wallet) ? 'You' : names.get(k.toBase58())?.name ?? `Player ${k.toBase58().slice(0, 4)}`);
  const seatsOf = (t: TourView, winnersOnly = false): Seat[] => t.players.map((p, i) => ({
    key: p.toBase58(), profile: names.get(p.toBase58()), name: nameOf(p), lives: t.lives[i], you: !!wallet && p.equals(wallet), host: p.equals(t.creator),
    called: t.calls[i] !== 0, winner: winnersOnly && top > 0 && t.lives[i] === top,
  }));

  // lobbies a script opened (data/hidden.ts) stay off the public list; your own table always shows
  const shown = lobby.filter((t) => t.key.toBase58() !== invitedTo && ((!!wallet && t.players.some((p) => p.equals(wallet))) || !isTestAccount(names.get(t.creator.toBase58()))));
  const fresh = shown.filter((t) => Date.now() - t.nonce < STALE_MIN * 60_000);
  const older = shown.filter((t) => Date.now() - t.nonce >= STALE_MIN * 60_000);
  /** The Royale an invite link points at, while it still waits for players. */
  const invited = invitedTo ? lobby.find((t) => t.key.toBase58() === invitedTo) ?? null : null;
  const invitedIn = !!invited && !!wallet && invited.players.some((p) => p.equals(wallet));
  const invite = (t: TourView) => void sharePage(`/onchain-royale?join=${t.key.toBase58()}`, `Last one standing takes ${usdcAmt((t.entry * t.maxPlayers) / USDC, 0)}. Join my Royale on Clashy ⚔️`, true);
  const lobbyCard = (t: TourView, stale: boolean) => {
    const mine = !!wallet && t.players.some((p) => p.equals(wallet));
    return (
      <OpenRoyale key={t.key.toBase58()} host={names.get(t.creator.toBase58())} hostName={nameOf(t.creator)} taken={t.count} max={t.maxPlayers} lives={t.startLives}
        pot={(t.entry * t.count) / USDC} age={`${usdcAmt(t.entry / USDC, 0)} in · ${ago(Date.now() - t.nonce)}`} mine={mine} stale={stale}
        disabled={!!busy} onOpen={() => setActiveTour(t.key)} onJoin={() => (ready ? join(t) : setProof(true))} />
    );
  };

  const inGame = !!active && !!tour && tour.status < 3;
  const over = !!active && !!tour && tour.status >= 3;
  const ts = useTourScroll<ComponentRef<typeof ScrollView>>();
  // following an invite: an old finished Royale gives way to it
  useEffect(() => { if (invitedTo && over && active && active.toBase58() !== invitedTo) void setActiveTour(null); }, [invitedTo, over]); // eslint-disable-line react-hooks/exhaustive-deps

  // the lobby only: no tour while a Royale is open on this device (or still being looked up)
  useScreenTour('royale', !active);

  const { desk } = useLayout();
  const { height: winH } = useWindowDimensions();
  const fullPays = potAfterRake(ENTRY_USDC * USDC, +seats, bps);
  const facts = (items: string[]) => <Row style={{ justifyContent: 'space-between', height: 44 }}>{items.map((x) => <Txt key={x} v="label" style={{ fontVariant: ['tabular-nums'] }}>{x}</Txt>)}</Row>;

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView ref={ts.ref} onScroll={ts.onScroll} scrollEventThrottle={16} contentContainerStyle={{ ...col, paddingTop: insets.top + 4, paddingHorizontal: S.gutter, paddingBottom: insets.bottom + dockSpace + 60 }}>
        <TourScroll value={ts.scroller}>
        <Row style={{ gap: 10, height: 48 }}>
          <BackBtn onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
          <View style={{ flex: 1 }} />
          <TourTarget id="royale-wallet">
          <Pressable onPress={() => setProof(true)} accessibilityRole="button" accessibilityLabel="Wallet and transactions"
            style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.s2, borderRadius: 22, paddingHorizontal: 16, height: 44 }}>
            {bal === null ? null : <Image source={ART.logoUSDC} style={{ width: 20, height: 20 }} />}
            <Txt v="label" style={{ fontVariant: ['tabular-nums'] }}>{bal === null ? 'Wallet' : usdcAmt(bal)}</Txt>
          </Pressable>
          </TourTarget>
        </Row>
        {err ? <ErrorLine msg={err} /> : null}
        {!tour || over ? <MoneyGateBanner /> : null}

        {over && tour ? (
          tour.status === 3 ? (
            /* ---------- results ---------- */
            <Animated.View entering={FadeIn.duration(240)} style={{ alignItems: 'center' }}>
              <View style={{ marginTop: 8 }}>
                {me >= 0 ? <Sprite name={survived ? 'bo-trophy' : 'bo-ko'} size={desk ? 260 : 220} /> : <Image source={ART.tileRoyale} style={{ width: 200, height: 200 }} contentFit="contain" />}
              </View>
              <Txt v="h2">{me < 0 ? 'Royale over' : survived ? 'You survived!' : 'Knocked out'}</Txt>
              {/* gained or lost on the entry, like a clash: the pot is on the next line */}
              {me >= 0 ? <Big size={desk ? 92 : 68} center color={survived ? GOLD : C.ink} style={{ fontVariant: ['tabular-nums'] }}>{survived ? `+${Math.max(0, share - tour.entry / USDC).toFixed(2)}` : `−${(tour.entry / USDC).toFixed(2)}`}</Big> : null}
              <Txt v="label" color={C.muted} style={{ textAlign: 'center' }}>{usdcAmt(payout)} pot · {survivors} left standing</Txt>
              <View style={{ alignSelf: 'stretch', marginTop: 30 }}><Table seats={seatsOf(tour, true)} startLives={tour.startLives} /></View>
            </Animated.View>
          ) : (
            /* ---------- cancelled ---------- */
            <Pending art={ART.stash} title={`${usdcAmt(tour.entry / USDC)} is back`} body="The table was cancelled." />
          )
        ) : inGame && tour ? (
          <Animated.View entering={FadeIn.duration(240)}>
            {tour.status === 0 ? (
              /* ---------- waiting room ---------- */
              <View>
                <View style={{ marginTop: 10 }}><TableRoll pool={POOL} landed={sym} size={desk ? 140 : 120} /></View>
                <Row style={{ justifyContent: 'center', gap: 14, marginTop: 14 }}>
                  <Txt v="label" color={GOLD} style={{ fontVariant: ['tabular-nums'] }}>{usdcAmt(pot)} pot</Txt>
                  <Txt v="label">{tour.count} of {tour.maxPlayers} in</Txt>
                </Row>
                <View style={{ marginTop: 30 }}><Table seats={seatsOf(tour)} startLives={tour.startLives} empty={Math.max(0, tour.maxPlayers - tour.count)} /></View>
                {isHost && !tour.onEr ? (
                  <Pressable onPress={cancel} disabled={!!busy} accessibilityRole="button" style={{ marginTop: 20, height: 48, alignItems: 'center', justifyContent: 'center' }}>
                    <Txt v="label" color={C.muted}>{busy === 'cancel' ? 'Refunding…' : 'Cancel and refund all'}</Txt>
                  </Pressable>
                ) : null}
              </View>
            ) : tour.status === 1 ? (
              /* ---------- live round ---------- */
              <View>
                <RoundBanner round={tour.round} />
                {facts([`Round ${tour.round} of ${tour.maxRounds}`, `${aliveNow} left`])}
                <Row style={{ gap: 18, marginTop: 6 }}>
                  <View style={{ alignItems: 'center', justifyContent: 'center' }}>
                    <RoundRing sym={sym ?? 'SOL'} left={left} total={tour.roundSecs} size={desk ? 170 : 128} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text accessibilityLabel={`${Math.ceil(left)} seconds to call`} style={{ ...FONT.bold, fontSize: desk ? 88 : 68, lineHeight: desk ? 92 : 72, letterSpacing: -3.4, color: left > 0 && left < 3 ? C.opp : C.ink, fontVariant: ['tabular-nums'] }}>{left > 0 ? Math.ceil(left) : '…'}</Text>
                    <Text numberOfLines={1} style={{ ...FONT.semi, fontSize: 19, letterSpacing: -0.4, color: C.ink, fontVariant: ['tabular-nums'] }}>{price ? fmtUsd(price) : '…'} <Text style={{ color: move > 0 ? C.up : move < 0 ? C.down : C.muted }}>{fmtScorePct(movePct)}</Text></Text>
                  </View>
                </Row>
                <View onLayout={(e) => setLineW(Math.floor(e.nativeEvent.layout.width))} style={{ marginTop: 12, height: Math.max(110, Math.min(220, winH - 620)) }}>
                  {lineW > 0 && roundLine.round === tour.round && roundLine.p.length > 1
                    ? <LiveChart data={roundLine.p} w={lineW} h={Math.max(110, Math.min(220, winH - 620))} refLine={tour.roundPrice} color={move >= 0 ? C.up : C.down} minSpan={0.0004} hidden />
                    : null}
                </View>
                {me >= 0 && tour.lives[me] > 0 ? (
                  <Row style={{ justifyContent: 'center', gap: 14, marginTop: 6 }}>
                    <Sprite key={`me-${lostK}`} name={lostK > 0 ? 'bo-hit' : 'bo-idle'} size={96} />
                    <Hearts lives={tour.lives[me]} max={tour.startLives} size={44} gap={4} />
                  </Row>
                ) : me >= 0 ? (
                  <Row style={{ justifyContent: 'center', gap: 14, marginTop: 6 }}><Sprite name="bo-ko" size={96} /><Txt v="h2" color={C.down}>You’re out</Txt></Row>
                ) : null}
                <View style={{ marginTop: 26 }}><Table seats={seatsOf(tour)} startLives={tour.startLives} showCalls /></View>
              </View>
            ) : (
              /* ---------- final round resolved, paying out ---------- */
              <View style={{ alignItems: 'center' }}>
                <Image source={ART.tileRoyale} style={{ width: 200, height: 200, marginTop: 10 }} contentFit="contain" />
                <Big center>Final bell</Big>
                <Txt v="label" color={C.muted} style={{ marginTop: 6 }}>Paying the survivors…</Txt>
                <View style={{ alignSelf: 'stretch', marginTop: 30 }}><Table seats={seatsOf(tour, true)} startLives={tour.startLives} /></View>
              </View>
            )}
            <Hit k={lostK} src={FX.heartBroken} />
          </Animated.View>
        ) : (
          /* ---------- lobby ---------- */
          <Animated.View entering={FadeIn.duration(240)}>
            <TourTarget id="royale-intro">
              <Scene art={ART.bannerRoyale} focus="top" h={desk ? 400 : Math.min(330, Math.max(190, winH * 0.34))} />
              <View accessible accessibilityLabel={`Royale. A full table pays ${usdcAmt(fullPays)}. A wrong call costs a heart.`} style={{ alignItems: 'center', marginTop: desk ? -44 : -20 }}>
                <Txt v="label">{invited ? `${nameOf(invited.creator)}’s Royale` : 'Last one standing wins'}</Txt>
                <Big size={desk ? 104 : 80} center color={GOLD} style={{ fontVariant: ['tabular-nums'] }}>{rake.status === 'ready' ? (invited ? potAfterRake(invited.entry, invited.maxPlayers, bps) : fullPays).toFixed(2) : '…'}</Big>
                <Txt v="label" color={C.muted}>{MONEY.usdc}</Txt>
              </View>
            </TourTarget>
            {invitedTo && lobbyReady && !invited ? <Txt v="h2" style={{ textAlign: 'center', marginTop: 16 }}>That Royale has started</Txt> : null}
            {invited ? <View style={{ marginTop: 26 }}><Table seats={seatsOf(invited)} startLives={invited.startLives} empty={Math.max(0, invited.maxPlayers - invited.count)} /></View> : <>
            <View style={{ marginTop: 20 }}>
              <Segs items={['2', '4', '8', '16'] as const} value={seats} onChange={setSeats} label={(n) => (seats === n ? `${n} players` : n)} name="Players" />
            </View>
            <Row style={{ justifyContent: 'space-between', marginTop: 12, paddingLeft: 6, gap: 8 }}>
              <Txt v="small" style={{ flexShrink: 1 }}>Wrong call, lose a heart</Txt>
              <HeartPicker value={+lives} onChange={(n) => setLives(String(n) as '1' | '2' | '3')} size={38} />
            </Row></>}

            <TourTarget id="royale-open" style={{ marginTop: 18 }}>
              {lobbyErr ? <ErrorLine msg={lobbyErr} /> : null}
              {fresh.length ? <><Txt v="h2" style={{ marginBottom: 4 }}>Open tables</Txt>{fresh.map((t) => lobbyCard(t, false))}</> : null}
            </TourTarget>
            {older.length ? (
              <>
                <Pressable onPress={() => setShowOld((s) => !s)} accessibilityRole="button" accessibilityState={{ expanded: showOld }} style={{ height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Txt v="label" color={C.muted}>{older.length} older {older.length === 1 ? 'table' : 'tables'}</Txt>
                  <Txt v="label" color={C.brandSoft}>{showOld ? 'Hide' : 'Show'}</Txt>
                </Pressable>
                {showOld ? <><Txt v="small">The host may be gone.</Txt>{older.map((t) => lobbyCard(t, true))}</> : null}
              </>
            ) : null}
          </Animated.View>
        )}
        </TourScroll>
      </ScrollView>

      {over ? (
        <Dock><Row><BigBtn title="Back to Royale" onPress={() => setActiveTour(null)} /></Row></Dock>
      ) : inGame && tour ? (
        tour.status === 0 ? (
          <Dock><Row style={{ gap: 10 }}>
            {!tour.onEr && tour.count < tour.maxPlayers && tour.count >= 2 && isHost ? <BigBtn title="Invite" bg={C.s2} fg={C.ink} onPress={() => invite(tour)} /> : null}
            {!tour.onEr && tour.count < tour.maxPlayers && (tour.count < 2 || !isHost) ? <BigBtn title="Invite players" bg={GOLD} fg="#1A1206" onPress={() => invite(tour)} /> : <BigBtn bg={GOLD} fg="#1A1206"
            title={!isHost || tour.onEr ? (tour.onEr ? 'Starting…' : 'Waiting for the host') : busy === 'live' ? 'Starting…' : tour.count < 2 ? 'Waiting for players' : !rolled(tour.coin) ? 'Rolling the coin…' : `Start with ${tour.count}`}
            disabled={!isHost || tour.onEr || !!busy || tour.count < 2 || !rolled(tour.coin)} onPress={goLive} />}</Row></Dock>
        ) : tour.status === 1 && me >= 0 && tour.lives[me] > 0 ? (
          <Dock>{tour.calls[me]
            ? <Row><BigBtn title={tour.calls[me] === 1 ? '▲ You called higher' : '▼ You called lower'} bg="#17171C" fg={tour.calls[me] === 1 ? C.up : C.down} h={84} disabled={false} onPress={() => {}} /></Row>
            : <CallButtons onUp={() => call(1)} onDown={() => call(2)} disabled={!!busy || left <= 0} />}</Dock>
        ) : null
      ) : (
        <Dock>
          <TourTarget id="royale-host">
            <Row>{invited && !invitedIn ? <BigBtn title={busy === `join-${invited.nonce}` ? 'Joining…' : ready ? `Join for ${usdcAmt(invited.entry / USDC, 0)}` : chain.wallet.status === 'out' ? 'Sign in to join' : 'Add funds to play'} bg={GOLD} fg="#1A1206" disabled={!!busy}
              onPress={ready ? () => join(invited) : () => setProof(true)} /> : <BigBtn title={busy === 'host' ? 'Hosting…' : ready ? `Host for ${usdcAmt(ENTRY_USDC, 0)}` : chain.wallet.status === 'out' ? 'Sign in to play' : 'Add funds to play'} bg={GOLD} fg="#1A1206" disabled={!!busy} onPress={ready ? host : () => setProof(true)} />}</Row>
          </TourTarget>
        </Dock>
      )}

      <Sheet open={proof} onClose={() => setProof(false)} title="Wallet">
        <WalletCard chain={chain} need={ENTRY_USDC} />
        {active ? <Txt v="small" style={{ marginTop: 10 }}>Royale {short(active.toBase58())} · {NET.label}</Txt> : null}
        <TxStrip txs={chain.txs} />
      </Sheet>
    </View>
  );
}
