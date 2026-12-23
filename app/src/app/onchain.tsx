// On-chain knockout duel: the real `clashy` program on Solana + a MagicBlock Ephemeral Rollup.
// Two devices (or two browser tabs) are two real players. Every step is a signed transaction; the strip at
// the bottom shows each signature, which layer it ran on, how long it took, and an explorer link.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { Image } from 'expo-image';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BN, COIN_SYMBOLS, MB, NET, P, USDC, USDC_MINT, base, ensureSession, er, feeVault, feedOf, hasKeeper, openDuels, permissionOf, priceOf, random32, readDuel, sha256, usdcAta, type DuelView, PublicKey } from '@/chain/client';
import { ComputeBudgetProgram } from '@solana/web3.js';
import { challengeText } from '@/chain/challenge-msg';
import { INVITE_SECS, QUICK_SECS, isQuick, moveTo, rivalsFor, type Waiting } from '@/chain/match';
import { reader } from '@/chain/reads';
import { social } from '@/chain/social-api';
import { TxStrip, WalletCard, alreadyDone, errText, short, useChain } from '@/chain/useChain';
import { FX, Hit } from '@/ui/fx';
import { WinExtras, shareKo } from '@/ui/result';
import { DuelVenues } from '@/games/kit/useGameTrade';
import { Sheet } from '@/ui/sheet';
import { ProfileAvatar } from '@/ui/feed';
import { isTestAccount, useProfiles, useRakeBps, winnerTakes } from '@/chain/social';
import { challengeLink, shareChallenge } from '@/ui/challenge';
import { Taunts } from '@/ui/taunts';
import { ArenaStage } from '@/ui/arena-stage';
import { CallButtons, CoinRoll, CoinToken, LiveBoard, OpenClash, PERPS_LEVERAGE, clashLev, coinName, duelPct, perpsNonce, symbolsIn } from '@/ui/clash';
import { CrankBeat, MagicBlockTrack, type MbStep } from '@/ui/magicblock';
import { ART, BackBtn, Btn, ErrorLine, Row, Txt } from '@/ui/kit';
import { Big, BigBtn, Dock, ResultStage, Scene, Segs, Wide, dockSpace, fmtScorePct, useSceneH } from '@/ui/stage';
import { PriceChart } from '@/ui/price-chart';
import { useDeskColumn, useLayout } from '@/ui/layout';
import { C, FONT, S } from '@/ui/tokens';
import { TourChip, TourScroll, TourTarget, useScreenTour, useTourScroll } from '@/tour';
import { MONEY, stakeAmt, stakeChip, usdcAmt } from '@/ui/money-copy';
import { MoneyGateBanner, useMoneyGate } from '@/ui/money-gate';

/** USDC base units with the build's unit ("5.00 test USDC" on devnet). */
const fmtUsdc = (units: number, dp = 2) => usdcAmt(units / USDC, dp);

type Secrets = { seed: number[]; salt?: number[]; side?: number; lev?: number; locked?: boolean };
/** The program's DUEL_SETUP_SECS: after this a matched duel that never reached the rollup can be aborted. */
const DUEL_SETUP_SECS = 600;
/** And its DUEL_REVEAL_SECS on top: after both, a private clash on the rollup where a player never made a call goes home. */
const DUEL_REVEAL_SECS = 300;
/** Each player's stake, in USDC. */
const STAKE_USDC = 5;
/** Three kinds of clash: a 60 s call on crypto, a slow one-hour call on a real stock (both without leverage), or perps:
 *  60 s on crypto with leverage, where a side that loses its whole stake is liquidated and loses on the spot. */
const MODES = {
  crypto: { mask: 0b0000_0111, secs: 60, label: 'Crypto · 60 s', note: 'SOL, BTC or ETH' },
  stocks: { mask: 0b1111_1000, secs: 3600, label: 'Stocks · 1 hour', note: 'NVIDIA, Tesla, Apple, S&P 500 or Alphabet' },
  perps: { mask: 0b0000_0111, secs: 60, label: 'Perps · 60 s', note: 'SOL, BTC or ETH with leverage' },
} as const;
type Mode = keyof typeof MODES;
const isMode = (m: unknown): m is Mode => typeof m === 'string' && m in MODES;
const secretKey = (duel: PublicKey) => `clashy:chain:secret:${duel.toBase58()}`;

export default function OnChainDuel() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(720);
  const chain = useChain(['Check duel']);
  // the Arena drawer links here as /clash?mode=perps (or stocks / crypto)
  const params = useLocalSearchParams<{ mode?: string; join?: string; from?: string; vs?: string }>();
  const [mode, setMode] = useState<Mode>(isMode(params.mode) ? params.mode : 'crypto');
  useEffect(() => { if (isMode(params.mode)) setMode(params.mode); }, [params.mode]);
  const [lev, setLev] = useState<number>(10);
  /** Arriving from the game picker (a ?mode= link) means "start a new one": a remembered clash that already
   *  ended (settled or cancelled) gives way to the lobby once, instead of showing its old result. */
  const freshFromPicker = useRef(!!(params.mode || params.vs || params.join || params.from));
  const [stake, setStake] = useState(STAKE_USDC);
  const { me: wallet, sponsor, progs, bal, hasPlayer, txs, err, setErr, busy, guard, onBase, onEr } = chain;
  const gate = useMoneyGate();
  const [board, setBoard] = useState<DuelView[]>([]);
  const [boardErr, setBoardErr] = useState<string>();
  /** The board has been read at least once (a challenge link waits for it before saying the clash is gone). */
  const [boardReady, setBoardReady] = useState(false);
  /** What sharing the challenge link did, shown under the button for a moment. */
  const [shared, setShared] = useState<string | null>(null);
  const [active, setActive] = useState<PublicKey | null>(null);
  const [duel, setDuel] = useState<DuelView | null>(null);
  const [price, setPrice] = useState<number | null>(null);
  const inflight = useRef(new Set<string>());
  /** When this device first saw the duel matched (for the VRF fallback timer). */
  const matchedAt = useRef<number | null>(null);
  /** When this device first saw the finished duel back on Solana (the joiner's settle backup timer). */
  const homeAt = useRef<number | null>(null);
  /** When this device first saw the duel in its current step; the joiner steps in if the creator stalls there. */
  const stepSeen = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  const [vrf, setVrf] = useState<{ queue: PublicKey; required: boolean } | null>(null);
  const [proof, setProof] = useState(false);
  /** Prices seen while the clash is live, for the chart. */
  const [hist, setHist] = useState<number[]>([]);
  const { height: winH } = useWindowDimensions();
  const profiles = useProfiles();
  const names = profiles.status === 'ready' ? profiles.data : new Map();
  /** The roll lands for a beat before the call buttons take over. */
  const [rolledSeen, setRolledSeen] = useState(false);
  /** MagicBlock mode of this deployment: cranked (a keeper exists, so MagicBlock cranks finish every clash) and private
   *  picks (the rollup is MagicBlock's TEE: each call is locked on the rollup, readable only by its player). */
  const [mbMode, setMbMode] = useState<{ cranked: boolean; private: boolean }>({ cranked: false, private: false });
  useEffect(() => { hasKeeper().then((k) => setMbMode({ cranked: k, private: k && MB.private })).catch(() => {}); }, []);
  /** My call, locked on the rollup (private picks) or committed on Solana. */
  const [myLock, setMyLock] = useState<{ side: number; lev: number; sent: boolean } | null>(null);
  // a new clash on this screen ("Clash again") starts with no call: the last clash's lock belongs to that clash only
  const lockFor = useRef<string | null>(null);
  /** MagicBlock crank ticks seen while this clash is live (read from the keeper on the rollup). */
  const [ticks, setTicks] = useState<{ start: number; now: number } | null>(null);

  // the challenge board
  // the board is public: shown whether or not this device has signed in
  useEffect(() => {
    const rp = progs?.base ?? reader;
    let alive = true;
    const tick = async () => {
      try { const b = await openDuels(rp); if (alive) { setBoard(b); setBoardErr(undefined); setBoardReady(true); } }
      catch (e) { if (alive) setBoardErr(`Can't load open clashes: ${errText(e)}`); }
    };
    tick();
    const h = setInterval(tick, 3000);
    return () => { alive = false; clearInterval(h); };
  }, [progs]);
  useEffect(() => { AsyncStorage.getItem('clashy:chain:active').then((v) => v && setActive(new PublicKey(v))).catch(() => {}); }, []);

  const mbModeRef = useRef(mbMode);
  mbModeRef.current = mbMode;
  // MagicBlock crank ticks while live: the keeper on the rollup counts every tick the crank runs
  useEffect(() => {
    if (!duel || duel.status !== 3 || !mbMode.cranked) { if (!duel || duel.status < 3) setTicks(null); return; }
    let alive = true;
    const read = async () => {
      const info = await er.getAccountInfo(P.keeper).catch(() => null);
      if (!alive || !info) return;
      const n = Number(new DataView(info.data.buffer, info.data.byteOffset, info.data.byteLength).getBigUint64(9, true));
      setTicks((t) => ({ start: t?.start ?? n, now: n }));
    };
    read();
    const h = setInterval(read, 1000);
    return () => { alive = false; clearInterval(h); };
  }, [duel?.status, mbMode.cranked]); // eslint-disable-line react-hooks/exhaustive-deps

  // the active duel's state machine, polled every second
  useEffect(() => {
    if (!active || !progs || !wallet || !sponsor) return;
    let alive = true;
    const step = async () => {
      const d = await readDuel(progs.base, active).catch(() => null);
      if (!alive || !d) return;
      setDuel(d);
      if (d.coin < 8) setPrice(await priceOf(progs.base, d.coin).catch(() => null));
      const me = d.creator.equals(wallet) ? 0 : d.joiner.equals(wallet) ? 1 : -1;
      // a duel remembered on this device from another wallet (signed in as someone else): not ours to show
      if (me < 0) { setActiveDuel(null); return; }
      const raw = await AsyncStorage.getItem(secretKey(active));
      const sec: Secrets | null = raw ? JSON.parse(raw) : null;
      if (sec?.side && mbModeRef.current.private) setMyLock((m) => (m && m.sent === !!sec.locked ? m : { side: sec.side!, lev: sec.lev ?? 1, sent: !!sec.locked }));
      const stepKey = `${d.status}:${d.picksRevealed}:${d.onEr}:${d.vrfPending}`;
      if (stepSeen.current.key !== stepKey) stepSeen.current = { key: stepKey, at: Date.now() };
      // the creator's device drives each step; if it stalls 8 s (closed tab, lost connection), the joiner's device does it
      const driver = me === 0 || Date.now() - stepSeen.current.at > 8_000;
      const once = async (tag: string, fn: () => Promise<unknown>) => {
        if (inflight.current.has(tag)) return;
        inflight.current.add(tag);
        try { await fn(); } catch (e) {
          inflight.current.delete(tag);
          if (alreadyDone(e)) return;
          // the other device often wins a race (both may settle); only a failure that left the duel where it was is real
          const now = await readDuel(progs.base, active).catch(() => null);
          if (now && (now.status !== d.status || now.onEr !== d.onEr || now.seedsRevealed !== d.seedsRevealed || now.picksRevealed !== d.picksRevealed)) return;
          setErr(errText(e));
        }
      };
      // MATCHED: the creator asks MagicBlock VRF to roll the coin; its oracle answers the callback.
      // Only if VRF is not required and no answer came within 15 s do both players reveal their seeds.
      if (d.status === 1) {
        matchedAt.current ??= Date.now();
        let cfg = vrf;
        if (!cfg) {
          const c = await progs.base.account.config.fetch(P.config);
          cfg = { queue: c.vrfQueue, required: c.vrfRequired };
          setVrf(cfg);
        }
        if (driver && !d.vrfPending) {
          await once('vrf', () => onBase('Request VRF roll', () => progs.base.methods.requestCoinRoll([...random32()]).accountsPartial({ player: wallet, payer: sponsor, duel: active, oracleQueue: cfg.queue }).rpc()));
        }
        if (!cfg.required && sec && !(d.seedsRevealed & (1 << me)) && Date.now() - matchedAt.current > 15_000) {
          await once(`seed-${me}`, () => onBase('Reveal roll seed (VRF fallback)', () => progs.base.methods.revealSeed(sec.seed).accountsPartial({ signer: wallet, duel: active }).rpc()));
        }
      } else {
        matchedAt.current = null;
      }
      const mode = mbModeRef.current;
      // PRIVATE PICKS (MagicBlock TEE rollup): the sponsor opens the two Pick accounts, a player hands the duel and both
      // picks to the rollup, each player locks their call there (only they can read it), then the cranked start.
      if (mode.private && (d.status === 1 || d.status === 2) && !d.onEr && d.picksCommitted === 0) {
        const opened = !!(await base.getAccountInfo(P.pick(active, d.creator)).catch(() => null));
        if (!opened && driver) {
          await once('picks', () => onBase('Open private picks (MagicBlock TEE)', () => progs.base.methods.openPrivatePicks().accountsPartial({ payer: sponsor, duel: active, pickA: P.pick(active, d.creator), pickB: P.pick(active, d.joiner) }).rpc()));
        }
        if (opened && d.status === 2 && driver) {
          await once('delegate-private', () => onBase('Hand the duel and both picks to the TEE rollup', () => progs.base.methods.delegatePrivateDuel(d.creator, new BN(d.nonce))
            .accountsPartial({ player: wallet, payer: sponsor, duel: active, pickA: P.pick(active, d.creator), pickB: P.pick(active, d.joiner) })
            .remainingAccounts([{ pubkey: NET.erValidator, isSigner: false, isWritable: false }])
            // delegating the duel and both pick accounts runs past the default 200k compute units
            .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 })]).rpc()));
        }
      }
      if (mode.private && d.status === 2 && d.onEr) {
        if (sec?.side && !sec.locked) {
          const pick = P.pick(active, wallet);
          await once(`lock-${me}`, async () => {
            // the call is signed by this device's MagicBlock session key (one wallet signature per few hours, none per move)
            let created: string | undefined;
            const sess = await ensureSession(chain.signer!, (sig) => { created = sig; });
            if (created) await onBase('Create a MagicBlock session key (one signature)', async () => created!);
            await onEr('Lock my call in the TEE · signed by session key', progs.er.methods.lockPickSession(sec.side!, sec.lev ?? 1)
              .accountsPartial({ signer: sess.kp.publicKey, player: wallet, sessionToken: sess.token, duel: active, pick, permission: permissionOf(pick) }), [sess.kp]);
            await AsyncStorage.setItem(secretKey(active), JSON.stringify({ ...sec, locked: true } satisfies Secrets));
            setMyLock({ side: sec.side!, lev: sec.lev ?? 1, sent: true });
          });
        }
        // both locked → start (a not-yet-locked rival just makes this fail with CommitsPending; it is tried again)
        if (sec?.locked && (me === 0 || Date.now() - stepSeen.current.at > 8_000) && Date.now() % 3000 < 1000 && !inflight.current.has('start-private')) {
          inflight.current.add('start-private');
          const price = await feedOf(progs.base, d.coin);
          await onEr('Start the clash · MagicBlock crank scheduled', progs.er.methods.startPrivateDuel().accountsPartial({
            signer: wallet, duel: active, pickA: P.pick(active, d.creator), pickB: P.pick(active, d.joiner),
            permissionA: permissionOf(P.pick(active, d.creator)), permissionB: permissionOf(P.pick(active, d.joiner)), price, magicFeeVault: feeVault(),
          })).catch(async (e) => {
            // a rival not locked yet (CommitsPending) is tried again; the other device starting it first is not an error
            // (the TEE reports it by name, as hex 0x1782 or as {"Custom":6018})
            if (/CommitsPending|0x1782|"Custom":\s*6018\b/.test(String(e))) return;
            const now = await readDuel(progs.base, active).catch(() => null);
            if (now && now.status !== 2) return;
            setErr(errText(e));
          }).finally(() => inflight.current.delete('start-private'));
        }
      }
      // SEALED ON SOLANA (commit-reveal): once both picks are committed, reveal mine
      if (!mode.private && d.status === 2 && sec?.salt && d.picksCommitted === 0b11 && !(d.picksRevealed & (1 << me))) {
        await once(`reveal-${me}`, () => onBase('Reveal sealed pick', () => progs.base.methods.revealPick(sec.side!, sec.lev!, sec.salt!).accountsPartial({ signer: wallet, duel: active }).rpc()));
      }
      // both revealed: the creator hands the duel to the rollup, then starts it there
      if (d.status === 2 && d.picksRevealed === 0b11 && driver && !d.onEr) {
        await once('delegate', () => onBase('Delegate duel to the rollup', () => progs.base.methods.delegateDuel(d.creator, new BN(d.nonce)).accountsPartial({ player: wallet, payer: sponsor, duel: active }).remainingAccounts([{ pubkey: NET.erValidator, isSigner: false, isWritable: false }]).rpc()));
      }
      if (d.status === 2 && d.picksRevealed === 0b11 && driver && d.onEr) {
        const price = await feedOf(progs.base, d.coin);
        await once('start', () => mode.cranked
          ? onEr('Start the clash · MagicBlock crank scheduled', progs.er.methods.startDuelCranked().accountsPartial({ signer: wallet, game: active, price, magicFeeVault: feeVault() }))
          : onEr('Start duel on the rollup', progs.er.methods.startDuel().accountsPartial({ signer: wallet, duel: active, price })));
      }
      // LIVE: with MagicBlock cranks the rollup checks the clash every second by itself and the keeper sends it home with
      // the payout attached; this device only steps in as a backup 10 s after the bell. Without cranks both devices check.
      const bell = d.startTs + d.lenSecs;
      const backup = me === 1 && Date.now() / 1000 >= bell;
      // nobody could finish it two minutes after the bell (prices stopped, the keeper is down): void it, both stakes come back
      if (d.status === 3 && d.onEr && Date.now() / 1000 > bell + 120) {
        await once('void', () => onEr('Refund a stuck duel', progs.er.methods.voidDuel().accountsPartial({ payer: sponsor, duel: active })));
      }
      // (round 3: only the price crank may check a duel, so players never time the entry or the bell; nothing to do here)
      void backup;
      // FINISHED and home on Solana: either player settles
      // FINISHED and home: the creator settles; the joiner settles only if it is still unsettled 6 s later
      if (d.status === 4 && !d.onEr) homeAt.current ??= Date.now(); else homeAt.current = null;
      // (the settle Magic Action normally pays out as the duel lands, so by hand only if it is still unsettled after 8 s)
      if (d.status === 4 && !d.onEr && Date.now() - (homeAt.current ?? Date.now()) > (me === 0 ? 8000 : 14000)) {
        await once('settle', () => onBase('Settle on Solana', async () => {
          const cfg = await progs.base.account.config.fetch(P.config);
          return progs.base.methods.settleDuel().accountsPartial({ duel: active, vault: P.vault(active), creatorUsdc: usdcAta(d.creator), joinerUsdc: usdcAta(d.joiner), creatorPlayer: P.player(d.creator), joinerPlayer: P.player(d.joiner), treasury: cfg.treasury, rentPayer: sponsor }).rpc();
        }));
      }
    };
    step();
    const h = setInterval(step, 1000);
    return () => { alive = false; clearInterval(h); };
  }, [active, wallet, sponsor, progs]); // eslint-disable-line react-hooks/exhaustive-deps

  // the live prices seen while you make your call (the pick screen's chart)
  const [pickSeen, setPickSeen] = useState<{ t: number; p: number }[]>([]);
  useEffect(() => {
    if (!duel || duel.status !== 2 || price === null) { if (!duel || duel.status < 2) setPickSeen([]); return; }
    setPickSeen((h) => (h[h.length - 1]?.p === price ? h : [...h, { t: Date.now(), p: price }].slice(-240)));
  }, [price, duel?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!duel || duel.status !== 3 || price === null) { if (!duel || duel.status < 3) setHist([]); return; }
    setHist((h) => (h[h.length - 1] === price ? h : [...h, price].slice(-240)));
  }, [price, duel?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!duel || duel.status !== 2) { if (!duel || duel.status < 2) setRolledSeen(false); return; }
    if (rolledSeen) return;
    const h = setTimeout(() => setRolledSeen(true), 1800);
    return () => clearTimeout(h);
  }, [duel?.status, duel?.key.toBase58()]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const k = duel?.key.toBase58() ?? null;
    if (k !== lockFor.current) { lockFor.current = k; setMyLock(null); setPickSeen([]); }
  }, [duel?.key.toBase58()]); // eslint-disable-line react-hooks/exhaustive-deps

  const waiting = (d: DuelView): Waiting => ({ id: d.key.toBase58(), creator: d.creator.toBase58(), nonce: d.nonce, stake: d.stake, mask: d.poolMask, secs: d.lenSecs, expiresAt: d.expiresAt });
  /** Automated test accounts only ever meet each other. */
  const sameCrowd = (creator: string) => isTestAccount(names.get(creator)) === isTestAccount(names.get(wallet?.toBase58() ?? ''));
  const setActiveDuel = async (key: PublicKey | null) => {
    setActive(key); setDuel(null); inflight.current.clear();
    if (key) await AsyncStorage.setItem('clashy:chain:active', key.toBase58()); else await AsyncStorage.removeItem('clashy:chain:active');
  };
  useEffect(() => { if (duel && duel.status >= 1) setErr(undefined); }, [duel?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!freshFromPicker.current || !duel) return;
    freshFromPicker.current = false;
    if (duel.status >= 5) setActiveDuel(null);
  }, [duel?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Opens a clash with these settings and waits: for anyone (Find a rival), or longer for a friend who gets the link. */
  const openFor = async (waitSecs: number): Promise<PublicKey | null> => {
    if (!progs || !wallet || !sponsor) return null;
    // a perps clash carries its leverage in the nonce, so the board and the joiner see it before anyone picks
    const nonce = mode === 'perps' ? perpsNonce(lev) : Date.now();
    const key = P.duel(wallet, nonce);
    const seed = random32();
    await AsyncStorage.setItem(secretKey(key), JSON.stringify({ seed: [...seed] } satisfies Secrets));
    const seedHash = [...(await sha256(seed))];
    await onBase('Open duel · escrow USDC stake', () => progs.base.methods.openDuel(new BN(nonce), new BN(stake * USDC), MODES[mode].mask, MODES[mode].secs, new BN(waitSecs), seedHash)
      .accountsPartial({ creator: wallet, payer: sponsor, duel: key, vault: P.vault(key), creatorUsdc: usdcAta(wallet), usdcMint: USDC_MINT }).rpc());
    await setActiveDuel(key);
    return key;
  };
  /** Joins `d`. `from` is this player's own waiting clash, given up in the same transaction: both happen or neither. */
  const joinOne = async (d: DuelView, from?: PublicKey) => {
    if (!progs || !wallet || !sponsor) return;
    const seed = random32();
    await AsyncStorage.setItem(secretKey(d.key), JSON.stringify({ seed: [...seed] } satisfies Secrets));
    await onBase('Join duel · escrow USDC stake', async () => {
      const m = progs.base.methods.joinDuel([...(await sha256(seed))]).accountsPartial({ joiner: wallet, duel: d.key, vault: P.vault(d.key), joinerUsdc: usdcAta(wallet) });
      if (from) m.preInstructions([await progs.base.methods.cancelDuel().accountsPartial({ signer: wallet, duel: from, vault: P.vault(from), creatorUsdc: usdcAta(wallet), rentPayer: sponsor }).instruction()]);
      return m.rpc();
    });
    await setActiveDuel(d.key);
  };
  const join = (d: DuelView) => guard('join', async () => { if (await gate.ensure()) await joinOne(d); })();
  /** Still open on Solana (a failed join on one that isn't means somebody else was faster). */
  const stillOpen = async (key: PublicKey) => (await readDuel(progs!.base, key))?.status === 0;
  /** Find a rival: whoever has waited longest with these settings, or a new clash when nobody is waiting. */
  const open = guard('open', async () => {
    if (!progs || !wallet) return;
    if (!(await gate.ensure())) return; // 18+ once, and not where money play is off (src/ui/money-gate.tsx)
    const now = await openDuels(progs.base);
    const want = { me: wallet.toBase58(), stake: stake * USDC, mask: MODES[mode].mask, secs: MODES[mode].secs, lev: mode === 'perps' ? lev : 1, now: Date.now() / 1000 };
    for (const r of rivalsFor(now.map(waiting), want, sameCrowd).slice(0, 3)) {
      const d = now.find((x) => x.key.toBase58() === r.id)!;
      try { return await joinOne(d); } catch (e) { if (await stillOpen(d.key)) throw e; }
    }
    await openFor(QUICK_SECS);
  });
  const invite = guard('open', async () => { if (await gate.ensure()) await openFor(INVITE_SECS); });
  // /clash?vs=<wallet> (a DM, a profile, a rematch): the clash is opened for that player and the challenge lands in your DM
  const vs = (() => { try { const k = params.vs ? new PublicKey(params.vs) : null; return k && !(wallet && k.equals(wallet)) ? k : null; } catch { return null; } })();
  const vsName = vs ? names.get(vs.toBase58())?.name ?? short(vs.toBase58()) : '';
  const challengeVs = guard('open', async () => {
    if (!vs || !(await gate.ensure())) return;
    const key = await openFor(INVITE_SECS);
    if (!key) return;
    try { await social(chain.wallet.signer, `/v1/dm/${vs.toBase58()}`, { method: 'POST', body: { body: challengeText(stakeAmt(stake), challengeLink(key)) } }); }
    catch { throw new Error(`Your clash is open, but ${vsName} couldn’t be messaged. Send the link instead.`); }
    setSentTo(vs.toBase58());
  });
  /** Who the waiting clash was sent to, once the message is in their DM. */
  const [sentTo, setSentTo] = useState<string | null>(null);
  // Two players who tap at the same moment both open a clash: the later one moves over to the earlier one by itself.
  // (A phone wallet app asks for every signature, so there the player taps "Join" instead.)
  const [lost, setLost] = useState<ReadonlySet<string>>(new Set());
  const rival = duel?.status === 0 && wallet && duel.creator.equals(wallet) && !busy
    ? moveTo(waiting(duel), board.map(waiting), Date.now() / 1000, sameCrowd, lost) : null;
  const rivalDuel = rival ? board.find((d) => d.key.toBase58() === rival.id) ?? null : null;
  const switchTo = (d: DuelView) => guard('join', async () => {
    try { await joinOne(d, duel!.key); } catch (e) {
      setLost((l) => new Set(l).add(d.key.toBase58()));
      // somebody took one of the two clashes first: nothing moved, and this one still waits or just got its rival
      if ((await stillOpen(d.key)) && (await stillOpen(duel!.key))) throw e;
    }
  })();
  useEffect(() => { if (rivalDuel && chain.signer?.kind !== 'mwa') void switchTo(rivalDuel); }, [rival?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (side: 1 | 2, lev: number) => guard('pick', async () => {
    if (!progs || !wallet || !active) return;
    const raw = await AsyncStorage.getItem(secretKey(active));
    const sec: Secrets = raw ? JSON.parse(raw) : { seed: [] };
    setMyLock({ side, lev, sent: false });
    if (mbModeRef.current.private) {
      // locked on MagicBlock's TEE rollup as soon as the duel is there (see the step machine): private, free, instant
      await AsyncStorage.setItem(secretKey(active), JSON.stringify({ ...sec, side, lev } satisfies Secrets));
      return;
    }
    const salt = random32();
    // the program binds the hash to this duel and this player, so a rival cannot copy it
    const hash = await sha256(active.toBytes(), wallet.toBytes(), new Uint8Array([side]), new Uint8Array(new Uint16Array([lev]).buffer), salt);
    await AsyncStorage.setItem(secretKey(active), JSON.stringify({ ...sec, salt: [...salt], side, lev } satisfies Secrets));
    await onBase('Commit sealed pick', () => progs.base.methods.commitPick([...hash]).accountsPartial({ signer: wallet, duel: active }).rpc());
  })();
  const cancel = guard('cancel', async () => {
    if (!progs || !wallet || !active || !sponsor) return;
    await onBase('Cancel · refund USDC stake', () => progs.base.methods.cancelDuel().accountsPartial({ signer: wallet, duel: active, vault: P.vault(active), creatorUsdc: usdcAta(wallet), rentPayer: sponsor }).rpc());
    await setActiveDuel(null);
  });
  // a matched duel that never reaches the rollup can be aborted by anyone after the program's 10 min setup window:
  // both stakes refunded (or, if only one player revealed after both locked, that player takes the pot)
  const abort = guard('abort', async () => {
    if (!progs || !duel || !sponsor) return;
    if (duel.onEr) { // the settle Magic Action pays both stakes back as it lands on Solana
      await onEr('Refund a clash nobody played', progs.er.methods.abandonPrivateDuel().accountsPartial({ payer: sponsor, duel: duel.key, pickA: P.pick(duel.key, duel.creator), pickB: P.pick(duel.key, duel.joiner) }));
      return;
    }
    const cfg = await progs.base.account.config.fetch(P.config);
    await onBase('Abort the stuck duel · refund', () => progs.base.methods.abortDuel().accountsPartial({
      duel: duel.key, vault: P.vault(duel.key), creatorUsdc: usdcAta(duel.creator), joinerUsdc: usdcAta(duel.joiner), treasury: cfg.treasury, rentPayer: sponsor,
    }).rpc());
  });
  // +3 s: the program needs its own clock strictly past the window, and the chain's clock can trail this device's by a second or two
  const refundAfter = duel?.onEr ? DUEL_SETUP_SECS + DUEL_REVEAL_SECS : DUEL_SETUP_SECS;
  const setupLeft = duel && (duel.onEr ? duel.status === 2 : duel.status === 1 || duel.status === 2) ? duel.matchedAt + refundAfter + 3 - Date.now() / 1000 : null;
  const me = duel && wallet ? (duel.creator.equals(wallet) ? 0 : duel.joiner.equals(wallet) ? 1 : -1) : -1;
  const canStake = (usdc: number) => hasPlayer && (bal ?? 0) >= usdc;
  const ready = canStake(stake);
  const myPnl = duel && me >= 0 ? duelPct(duel, me) : 0;
  const theirPnl = duel && me >= 0 ? duelPct(duel, 1 - me) : 0;

  const sym2 = duel ? (COIN_SYMBOLS[duel.coin] ?? '…') : '…';
  const rivalKey = duel && me >= 0 ? (me === 0 ? duel.joiner : duel.creator) : null;
  const rivalProf = rivalKey && !rivalKey.equals(PublicKey.default) ? names.get(rivalKey.toBase58()) : undefined;
  const left = duel && duel.status === 3 && duel.startTs ? Math.max(0, duel.startTs + duel.lenSecs - Date.now() / 1000) : duel && duel.status === 4 ? 0 : null;
  const won = duel && duel.status === 5 && duel.winner === me + 1;
  const tie = duel && duel.status === 5 && duel.winner === 3;
  // open clashes from the automated test wallets stay off the public board, like everywhere else
  const others = board.filter((d) => (!wallet || !d.creator.equals(wallet)) && !isTestAccount(names.get(d.creator.toBase58())));
  const signedOut = chain.wallet.status === 'out';
  /** Join an open clash, or say what's missing first: sign in, or a wallet with the stake in it. */
  const take = (d: DuelView) => (signedOut ? chain.wallet.login?.() : void gate.ensure().then((ok) => ok && (!canStake(d.stake / USDC) ? setProof(true) : join(d))));
  // a challenge link (/c/<duel> or /c/<handle>) puts that clash on top
  const joinKey = typeof params.join === 'string' ? params.join : null;
  const fromName = typeof params.from === 'string' ? params.from.toLowerCase() : null;
  const challenged = joinKey ? board.find((d) => d.key.toBase58() === joinKey) ?? null : null;
  const fromProf = fromName ? [...names.values()].find((p) => p.name === fromName) : undefined;
  const fromClashes = fromProf ? board.filter((d) => d.creator.equals(fromProf.owner)) : [];
  /** The one clash this link asks you to take: the screen is about it, and the big button accepts it. */
  const linked = challenged ?? (fromClashes.length === 1 ? fromClashes[0] : null);
  const dare = linked && !(wallet && linked.creator.equals(wallet)) ? linked : null;
  const dareName = dare ? names.get(dare.creator.toBase58())?.name ?? 'Someone' : '';
  const share = async (d: DuelView) => {
    const l = clashLev(d.nonce);
    const how = await shareChallenge(d.key, `${fmtUsdc(d.stake)} says I call ${l > 1 ? `${l}× perps` : d.lenSecs >= 3600 ? 'stocks' : 'crypto'} better than you. Clash me on Clashy ⚔️`, wallet ? (names.get(wallet.toBase58())?.name ?? wallet.toBase58().slice(0, 8)) : null);
    setShared(how === 'copied' ? 'Link copied' : how === 'shared' ? 'Shared' : how === 'opened' ? 'Opened a post on X' : null);
  };
  /** Challenge a friend: open a clash, and the waiting screen hands over its link. */
  // the money gate comes before funding: nobody tops up a wallet for a stake they can't make here
  const challengeFriend = () => (signedOut ? chain.wallet.login?.() : void gate.ensure().then((ok) => ok && (!ready ? setProof(true) : invite())));
  /** The leverage this clash was opened at (1 = a plain clash); both players pick at it. */
  const duelLev = duel ? clashLev(duel.nonce) : 1;
  const perps = duelLev > 1;
  const koMe = !!duel && me >= 0 && !!(duel.ko & (1 << me));
  const koThem = !!duel && me >= 0 && !!(duel.ko & (1 << (1 - me)));
  // the winner's share comes from the program's live fee (config.rakeBps), never a hard-coded rate
  const rake = useRakeBps();
  const bps = rake.status === 'ready' ? rake.data : null;
  const pot = bps === null ? null : winnerTakes(dare ? dare.stake / USDC : stake, bps);
  /** What MagicBlock is doing for this clash right now (from the duel account and the keeper; nothing simulated). */
  const mbSteps: MbStep[] = duel && duel.status >= 1 && duel.status <= 5 ? [
    { key: 'vrf', label: 'Coin rolled by MagicBlock VRF', detail: duel.status >= 2 ? coinName(sym2) : 'Rolling…', state: duel.status >= 2 ? 'done' : 'active' },
    { key: 'seal', label: mbMode.private ? 'Calls sealed in the TEE' : 'Calls sealed', detail: duel.status >= 3 ? 'Opened at the start' : mbMode.private ? (myLock?.sent ? 'Yours is locked' : myLock ? 'Locking…' : 'Tap your call') : 'Sealed until both lock', state: duel.status >= 3 ? 'done' : duel.status === 2 && rolledSeen ? 'active' : 'todo' },
    { key: 'live', label: 'Live on the rollup', detail: duel.status >= 4 ? (duel.ko ? 'Knockout' : 'Bell') : mbMode.cranked ? 'Crank checks every 1 s' : 'Checked every 2 s', state: duel.status >= 4 ? 'done' : duel.status === 3 ? 'active' : 'todo' },
    { key: 'pay', label: 'Paid on Solana by a Magic Action', detail: duel.status === 5 ? 'Paid in the commit step' : 'Settling…', state: duel.status === 5 ? 'done' : duel.status === 4 ? 'active' : 'todo' },
  ] : [];
  // first visit: a short tour of the setup (modes, stake, find a rival, open clashes, the proof strip)
  const ts = useTourScroll<React.ComponentRef<typeof ScrollView>>();
  useScreenTour('clash', !duel || duel.status === 6 || !active);

  const { desk } = useLayout();
  const lobby = !active || !duel || duel.status >= 5;
  const picking = !!duel && !lobby && duel.status === 2 && rolledSeen;
  const canPick = picking && me >= 0 && !(duel.picksCommitted & (1 << me)) && !(mbMode.private && myLock);
  const rivalName = rivalProf?.name ?? 'Rival';
  const plate = (side: number, l: number) => (l > 1 ? `${side === 2 ? 'Short' : 'Long'} ${l}×` : side === 2 ? '▼ Lower' : '▲ Higher');
  const sceneH = useSceneH(picking ? 470 : 300);
  const levels = [...PERPS_LEVERAGE];
  /** Opened for anyone (Find a rival), not for a friend. */
  const quick = !!duel && isQuick(waiting(duel));
  /** After a friend's challenge, the next one goes to the same friend; otherwise back to the lobby. */
  const again = () => { router.setParams({ join: '', from: '', vs: !quick && rivalKey ? rivalKey.toBase58() : '' }); void setActiveDuel(null); };
  const goBot = () => router.push('/practice/clash' as Href);
  const clashRow = (d: DuelView, who = names.get(d.creator.toBase58())) => <OpenClash key={d.key.toBase58()} who={who} stake={d.stake / USDC} secs={d.lenSecs} mask={d.poolMask ?? 0b111} lev={clashLev(d.nonce)} disabled={!!busy} onJoin={() => take(d)} />;

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView ref={ts.ref} onScroll={ts.onScroll} scrollEventThrottle={16} contentContainerStyle={{ ...col, paddingTop: insets.top + 4, paddingHorizontal: S.gutter, paddingBottom: insets.bottom + dockSpace + 40 }}>
        <TourScroll value={ts.scroller}>
        <Row style={{ gap: 10, height: 48 }}>
          <BackBtn onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
          <View style={{ flex: 1 }} />
          {lobby ? <TourChip id="clash" /> : null}
          <TourTarget id="clash-wallet">
          {/* a guest has no wallet yet: "Sign in", never a connected look */}
          <Pressable onPress={() => (signedOut ? chain.wallet.login?.() : setProof(true))} accessibilityRole="button" accessibilityLabel={signedOut ? 'Sign in' : 'Wallet and transactions'}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.s2, borderRadius: 22, paddingHorizontal: 16, height: 44 }}>
            {signedOut ? null : <Image source={ART.logoUSDC} style={{ width: 20, height: 20 }} />}
            <Txt v="label" style={{ fontVariant: ['tabular-nums'] }}>{signedOut ? 'Sign in' : bal === null ? '…' : usdcAmt(bal)}</Txt>
          </Pressable>
          </TourTarget>
        </Row>
        {err ? <ErrorLine msg={err} /> : null}
        {lobby ? <MoneyGateBanner /> : null}

        {duel && active && duel.status === 5 ? (
          /* ---------- the result ---------- */
          <Animated.View entering={FadeIn.duration(240)}>
            {/* what each player gained or lost on the stake: +5.00 against −5.00, not the whole pot against one stake */}
            <ResultStage end={won ? 'won' : tie ? 'tie' : 'lost'}
              title={won ? (koThem ? 'Knockout!' : 'You win!') : tie ? 'Dead heat' : koMe ? 'Liquidated' : `${rivalName} wins`}
              amount={won ? (bps === null ? '…' : `+${(winnerTakes(duel.stake / USDC, bps) - duel.stake / USDC).toFixed(2)}`) : tie ? (duel.stake / USDC).toFixed(2) : `−${(duel.stake / USDC).toFixed(2)}`}
              sub={`${tie ? `${MONEY.usdc} back` : MONEY.usdc} · ${sym2} ${duel.entryPrice.toFixed(2)} → ${duel.exitPrice.toFixed(2)}`}
              line={[duel.entryPrice, ...hist, duel.exitPrice]} entry={duel.entryPrice}
              you={{ text: 'You', chip: koMe ? 'Liquidated' : fmtScorePct(myPnl) }} them={{ text: rivalName, chip: koThem ? 'Liquidated' : fmtScorePct(theirPnl) }} />
            {won && bps !== null ? <WinExtras chain={chain} duel={active} winnings={winnerTakes(duel.stake / USDC, bps)} /> : null}
            {mbSteps.length ? <View style={{ marginTop: 16 }}><MagicBlockTrack steps={mbSteps} title="How this clash ran" /></View> : null}
          </Animated.View>
        ) : lobby ? (
          /* ---------- the lobby: the prize, the terms, the go ---------- */
          <Animated.View entering={FadeIn.duration(240)}>
            {duel && duel.status === 6 ? (
              <Row style={{ gap: 12, backgroundColor: '#141418', borderRadius: 24, padding: 12, marginTop: 8 }}>
                <Image source={ART.stash} style={{ width: 52, height: 52 }} contentFit="contain" />
                <View style={{ flex: 1 }}>
                  <Txt v="label">{fmtUsdc(duel.stake)} is back</Txt>
                  <Txt v="small">{duel.joiner.equals(PublicKey.default) ? 'No rival came in time' : duel.startTs ? 'No fair price came' : 'The clash never started'}</Txt>
                </View>
              </Row>
            ) : null}

            {dare ? (
              <Wide>
                {(w) => (
                  <ArenaStage w={w} h={sceneH - (desk ? 60 : 84)} line={[]} sky={desk ? 130 : 110} me="bo-idle" them="laser-faceoff" mePlate={{ text: 'You' }} themPlate={{ text: dareName }}>
                    <View style={{ position: 'absolute', top: 10, left: 0, right: 0, alignItems: 'center' }}>
                      <Big center>You’ve been{'\n'}challenged</Big>
                    </View>
                  </ArenaStage>
                )}
              </Wide>
            ) : joinKey || fromName ? (
              <View style={{ backgroundColor: '#1A1430', borderRadius: 28, padding: 16, marginTop: 10, gap: 12 }}>
                {!boardReady ? <Txt v="label">Reading the challenge…</Txt>
                  : challenged && wallet && challenged.creator.equals(wallet) ? (
                    <><Txt v="h2">Your challenge is open</Txt><Btn title="Send the link" kind="white" h={52} onPress={() => share(challenged)} /></>
                  ) : fromName && fromClashes.length ? <><Txt v="h2">@{fromName} wants a clash</Txt>{fromClashes.map((d) => clashRow(d, fromProf))}</>
                  : <><Txt v="h2">{fromName ? `@${fromName} isn’t waiting now` : 'That clash is gone'}</Txt><Btn title="Play the bot" kind="white" h={52} onPress={goBot} /></>}
              </View>
            ) : vs ? (
              <Wide>
                {(w) => (
                  <ArenaStage w={w} h={sceneH - (desk ? 60 : 170)} line={[]} sky={desk ? 130 : 96} me="bo-idle" them="laser-faceoff" mePlate={{ text: 'You' }} themPlate={{ text: vsName }}>
                    <View style={{ position: 'absolute', top: 10, left: 0, right: 0, alignItems: 'center' }}>
                      <Big center>Clash{'\n'}{vsName}</Big>
                    </View>
                  </ArenaStage>
                )}
              </Wide>
            ) : (
              <Scene loop="hero" soft={0.24} h={desk ? 330 : Math.min(270, Math.max(160, winH * 0.27))} />
            )}

            <View style={{ alignItems: 'center', marginTop: dare || vs ? 6 : joinKey || fromName ? 20 : desk ? -34 : -18 }} accessible accessibilityLabel={pot === null ? 'Reading the prize' : `The winner takes ${usdcAmt(pot)}`}>
              <Txt v="label">Winner takes</Txt>
              <Big size={desk ? 100 : 78} center style={{ fontVariant: ['tabular-nums'] }}>{pot === null ? (rake.status === 'error' ? '?' : '…') : pot.toFixed(2)}</Big>
              <Txt v="label" color={C.muted}>{rake.status === 'error' ? 'Couldn’t read the fee' : MONEY.usdc}</Txt>
            </View>

            {dare ? (
              <Txt v="label" color={C.muted} style={{ textAlign: 'center', marginTop: 10 }}>
                {clashLev(dare.nonce) > 1 ? `${clashLev(dare.nonce)}× · ` : dare.lenSecs >= 3600 ? 'Stocks · ' : ''}{dare.lenSecs >= 3600 ? '1 hour' : `${dare.lenSecs} seconds`} · tie pays you back
              </Txt>
            ) : <>
            <TourTarget id="clash-modes" style={{ marginTop: 18 }}>
              <Segs items={['crypto', 'perps', 'stocks'] as const} value={mode} onChange={setMode} h={60} name="Game"
                label={(m) => (
                  <Row style={{ gap: 7 }}>
                    <Row>{(m === 'stocks' ? ['NVDA', 'TSLA'] : m === 'perps' ? ['BTC'] : ['SOL', 'ETH']).map((x, i) => <View key={x} style={{ marginLeft: i ? -9 : 0 }}><CoinToken sym={x} size={24} /></View>)}</Row>
                    <Text style={{ ...FONT.semi, fontSize: 16, letterSpacing: -0.25, color: mode === m ? '#000' : C.ink }}>{m === 'crypto' ? 'Crypto' : m === 'perps' ? '50×' : 'Stocks'}</Text>
                  </Row>
                )} />
            </TourTarget>
            {mode === 'perps' ? (
              <Animated.View entering={FadeIn.duration(200)} style={{ marginTop: 10 }}>
                <Segs items={levels} value={lev as (typeof levels)[number]} onChange={setLev} label={(n) => `${n}×`} name="Leverage" />
              </Animated.View>
            ) : null}
            <TourTarget id="clash-stake" style={{ marginTop: 10 }}>
              <Segs items={[5, 10, 25] as const} value={stake as 5 | 10 | 25} onChange={setStake} label={(n) => stakeChip(n)} name={`Stake in ${MONEY.usdc}`} />
              <Row style={{ justifyContent: 'space-between', gap: 10, marginTop: 10, paddingHorizontal: 6 }}>
                <Txt v="small">{mode === 'stocks' ? '1 hour' : '60 seconds'} · tie pays you back</Txt>
                {mode === 'perps' ? <Txt v="small" color={C.ink}>−{(100 / lev).toFixed(lev >= 25 ? 1 : 0)}% = liquidated</Txt> : null}
              </Row>
            </TourTarget>

            <TourTarget id="clash-open" style={{ marginTop: 26 }}>
              {boardErr ? <ErrorLine msg={boardErr} /> : null}
              {others.length && !vs ? <><Txt v="h2" style={{ marginBottom: 4 }}>Waiting for you</Txt>{others.map((d) => clashRow(d))}</> : (
                <Row style={{ gap: 10 }}>
                  <BigBtn title="Play the bot" bg="#17171C" fg={C.ink} h={54} onPress={goBot} />
                  {vs ? <BigBtn title="Find a rival" bg="#17171C" fg={C.ink} h={54} disabled={!!busy} onPress={() => router.setParams({ vs: '' })} />
                    : <BigBtn title="Invite a friend" bg="#17171C" fg={C.ink} h={54} disabled={!!busy} onPress={challengeFriend} />}
                </Row>
              )}
            </TourTarget>
            </>}
          </Animated.View>
        ) : duel.status === 0 ? (
          /* ---------- waiting for a rival ---------- */
          <Animated.View entering={FadeIn.duration(240)}>
            <Wide>
              {(w) => (
                <ArenaStage w={w} h={sceneH} line={[]} sky={desk ? 160 : 130} me="bo-think" them={null} mePlate={{ text: 'You' }} themPlate={{ text: sentTo ? vsName : 'Rival?' }}>
                  <View style={{ position: 'absolute', top: 10, left: 0, right: 0, alignItems: 'center' }}>
                    <Big center>{sentTo ? 'Waiting for' : quick ? 'Finding' : 'Waiting for'}{'\n'}{sentTo ? vsName : quick ? 'a rival' : 'a friend'}</Big>
                  </View>
                </ArenaStage>
              )}
            </Wide>
            <Txt v="label" color={C.muted} style={{ textAlign: 'center', marginTop: 12 }}>{fmtUsdc(duel.stake)} locked in</Txt>
            {shared ? <Txt v="label" color={C.up} style={{ textAlign: 'center', marginTop: 8 }}>{shared}</Txt> : null}
            {me === 0 ? (
              <Row style={{ gap: 10, marginTop: 18 }}>
                <BigBtn title="Play the bot" bg="#17171C" fg={C.ink} h={54} onPress={goBot} />
                <BigBtn title={busy === 'cancel' ? 'Cancelling…' : 'Cancel'} bg="#17171C" fg={C.ink} h={54} disabled={!!busy} onPress={cancel} hint="your stake comes back" />
              </Row>
            ) : null}
          </Animated.View>
        ) : duel.status === 1 || (duel.status === 2 && !rolledSeen) ? (
          /* ---------- the roll ---------- */
          <Wide>
            {(w) => (
              <ArenaStage w={w} h={sceneH + 90} line={[]} sky={desk ? 200 : 200} me="bo-flip" them="laser-faceoff" mePlate={{ text: 'You' }} themPlate={{ text: rivalName }}>
                <View style={{ position: 'absolute', top: 8, left: 0, right: 0, alignItems: 'center' }}>
                  <CoinRoll pool={symbolsIn(duel.poolMask ?? 0b111)} landed={duel.status === 2 ? sym2 : null} size={desk ? 124 : 112} />
                </View>
              </ArenaStage>
            )}
          </Wide>
        ) : duel.status === 2 ? (
          canPick ? (
            /* ---------- read the chart, then call it ---------- */
            <Animated.View entering={FadeIn.duration(240)}>
              <Row style={{ gap: 12, marginTop: 8 }}>
                <CoinToken sym={sym2} size={56} />
                <View style={{ flex: 1 }}>
                  <Txt v="label">{sym2} in {duel.lenSecs >= 3600 ? '1 hour' : `${duel.lenSecs} seconds`}?</Txt>
                  <Text style={{ ...FONT.bold, fontSize: 38, lineHeight: 44, letterSpacing: -1.5, color: C.ink, fontVariant: ['tabular-nums'] }}>{price !== null ? '$' + price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: price < 10 ? 4 : 2 }) : '…'}</Text>
                </View>
              </Row>
              <View style={{ marginTop: 12 }}><PriceChart sym={sym2} samples={pickSeen} price={price ?? undefined} h={Math.max(150, Math.min(320, winH - 470))} start="1h" source="On-chain feed" /></View>
              <Row style={{ justifyContent: 'space-between', marginTop: 14, gap: 10 }}>
                <Row style={{ gap: 9, flexShrink: 1 }}><ProfileAvatar p={rivalProf} size={34} /><Txt v="label" lines={1}>vs {rivalName}</Txt></Row>
                <Txt v="label" color={C.muted}>{perps ? `${duelLev}× · −${(100 / duelLev).toFixed(duelLev >= 25 ? 1 : 0)}% = liquidated` : 'Same call = tie'}</Txt>
              </Row>
            </Animated.View>
          ) : (
            /* ---------- sealed: waiting for the other call ---------- */
            <Wide>
              {(w) => (
                <ArenaStage w={w} h={sceneH + 120} line={pickSeen.map((x) => x.p)} sky={desk ? 160 : 130} me="bo-streak" them={duel.picksCommitted === 0b11 ? 'laser-faceoff' : 'laser-bored'}
                  mePlate={{ text: 'You', chip: myLock ? plate(myLock.side, duelLev) : 'Sealed' }} themPlate={{ text: rivalName, chip: duel.picksCommitted & (1 << (1 - me)) ? 'Sealed' : 'Thinking' }}>
                  <View style={{ position: 'absolute', top: 10, left: 0, right: 0, alignItems: 'center' }}>
                    <Big center>{mbMode.private && myLock && !myLock.sent ? 'Sealing' : 'Sealed'}</Big>
                    <Txt v="label" color={C.muted} style={{ marginTop: 4 }}>{duel.picksCommitted === 0b11 ? 'Opening both calls…' : 'Nobody can see it'}</Txt>
                  </View>
                </ArenaStage>
              )}
            </Wide>
          )
        ) : (
          /* ---------- live ---------- */
          <>
            <LiveBoard line={hist} rival={rivalProf} myPnl={myPnl} theirPnl={theirPnl} myCall={duel.side[me]} theirCall={duel.side[1 - me]} sym={sym2} price={price} entry={duel.entryPrice} left={left} onRollup={duel.status === 3}
              perps={perps || duel.lev.some((l) => l > 1) ? { myLev: duel.lev[me] || duelLev, theirLev: duel.lev[1 - me] || duelLev, myKo: koMe, theirKo: koThem } : undefined} />
            <Taunts rival={rivalKey && !rivalKey.equals(PublicKey.default) ? rivalKey : null} since={duel.startTs || duel.matchedAt} rivalName={rivalName} />
            {active && me >= 0 ? <DuelVenues duel={active} me={me as 0 | 1} done={duel.status === 4} /> : null}
          </>
        )}
        {!lobby ? (
          <>
            {setupLeft !== null && setupLeft < refundAfter - 30 ? (
              setupLeft <= 0
                ? <Btn title={busy === 'abort' ? 'Refunding…' : `Refund ${fmtUsdc(duel.stake)}`} kind="white" h={56} style={{ marginTop: 18 }} disabled={!!busy} onPress={abort} />
                : <Txt v="small" style={{ marginTop: 14, textAlign: 'center', fontVariant: ['tabular-nums'] }}>Refund opens in {Math.floor(setupLeft / 60)}:{String(Math.floor(setupLeft % 60)).padStart(2, '0')}</Txt>
            ) : null}
            {mbSteps.length ? (
              <View style={{ marginTop: 16 }}>
                <MagicBlockTrack steps={mbSteps} />
                {duel.status === 3 && ticks && ticks.now > ticks.start ? <CrankBeat ticks={ticks.now - ticks.start} /> : null}
              </View>
            ) : null}
            <Hit k={duel.status === 4 && duel.ko ? 1 : 0} src={FX.ko} />
          </>
        ) : null}
        </TourScroll>
      </ScrollView>

      {duel && active && duel.status === 5 ? (
        <Dock>
          <Row style={{ gap: 10 }}>
            <BigBtn title="Share" bg={C.s2} fg={C.ink}
              onPress={() => shareKo(active, won ? (koThem ? `I just knocked out ${rivalProf?.name ?? 'my rival'} on ${coinName(sym2)} in Clashy ⚔️` : `I beat ${rivalProf?.name ?? 'my rival'} on ${coinName(sym2)} in Clashy ⚔️`) : `Clash on ${coinName(sym2)} in Clashy ⚔️ Rematch me`)} />
            <BigBtn title={quick ? 'Clash again' : 'Rematch'} onPress={again} />
          </Row>
        </Dock>
      ) : lobby ? (
        <Dock>
          <TourTarget id="clash-go">
            <Row>{dare ? <BigBtn title={busy === 'join' ? 'Joining…' : signedOut ? 'Sign in to clash' : canStake(dare.stake / USDC) ? `Clash ${dareName} · ${stakeAmt(dare.stake / USDC)}` : 'Add funds to play'} disabled={!!busy} onPress={() => take(dare)} />
              : <BigBtn title={busy === 'open' ? 'Opening…' : ready ? (vs ? `Clash ${vsName} · ${stakeAmt(stake)}` : `Find a rival · ${stakeAmt(stake)}`) : signedOut ? (vs ? 'Sign in to clash' : 'Sign in to find a rival') : 'Add funds to play'} disabled={!!busy} onPress={ready ? (vs ? challengeVs : open) : signedOut ? () => chain.wallet.login?.() : () => setProof(true)} />}</Row>
          </TourTarget>
        </Dock>
      ) : duel.status === 0 && me === 0 ? (
        <Dock><Row>{rivalDuel || busy === 'join' ? <BigBtn title={busy === 'join' ? 'Joining…' : 'Rival found · Join'} disabled={!!busy} onPress={() => rivalDuel && switchTo(rivalDuel)} /> : sentTo ? <BigBtn title={`Chat with ${vsName}`} onPress={() => router.push(`/dm/${sentTo}` as Href)} /> : <BigBtn title="Send a friend the link" onPress={() => share(duel)} />}</Row></Dock>
      ) : canPick ? (
        <Dock><CallButtons onUp={() => pick(1, duelLev)} onDown={() => pick(2, duelLev)} disabled={!!busy} {...(perps ? { upLabel: 'Long', downLabel: 'Short' } : {})} /></Dock>
      ) : null}

      <Sheet open={proof} onClose={() => setProof(false)} title="Wallet">
        <WalletCard chain={chain} need={STAKE_USDC} />
        <TxStrip txs={txs} />
        <Pressable onPress={() => { setProof(false); router.push('/magicblock' as Href); }} accessibilityRole="link" style={{ marginTop: 8, height: 48, alignItems: 'center', justifyContent: 'center' }}>
          <Txt v="label" color={C.brandSoft}>Live on MagicBlock</Txt>
        </Pressable>
      </Sheet>
    </View>
  );
}
