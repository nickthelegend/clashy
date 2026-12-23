// Fight LASER: sixty seconds, one live price. Hold Higher while it climbs or Lower while it drops and every real move is a
// blow; let go when he aims and Bo ducks the shot. The rules are in engine.ts, the motion in motion.ts, the picture in
// stage.tsx. Free practice: no stake, nothing on chain, and no price that isn't live.
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { router, useIsFocused, type Href } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, BackHandler, Platform, Pressable, Text, View, useWindowDimensions } from 'react-native';
import Animated, { Easing, FadeIn, FadeOut, ZoomIn, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSequence, withSpring, withTiming, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CallArrow } from '@/ui/clash-hero';
import { FX } from '@/ui/fx';
import { Back, Bolt } from '@/ui/icons';
import { Press } from '@/ui/kit';
import { useLayout } from '@/ui/layout';
import { BigBtn, Segs } from '@/ui/stage';
import { C, FONT, fmtUsd } from '@/ui/tokens';
import { BLOW, blowLines, chargeMs, FIGHT_MS, hold, newFight, powered, step, tick, usePower as spendPower, HP, type FightEvent, type FightState, type Side } from './engine';
import { Hold, Pad } from './hold';
import { after, loadFight, NEW_SAVE, storeFight, type FightSave } from './save';
import { useFightStage } from './parts';
import { FightStage, numberSpot, type ChartApi } from './stage';
import { COINS, Tape, type Coin, type TapeState } from './tape';
import { SoundBtn } from './sound-btn';
import { useSfx } from './use-sfx';

const num = { fontVariant: ['tabular-nums' as const] };
const buzz = (s: Haptics.ImpactFeedbackStyle) => { void Haptics.impactAsync(s).catch(() => {}); };
type Phase = 'ready' | 'count' | 'fight' | 'over';
type Pop = { id: number; who: 0 | 1; text: string; big: boolean; color: string };
type Cue = '' | 'hold' | 'letgo' | 'down' | 'quiet' | 'leave';
const CUES: Record<Exclude<Cue, ''>, string> = { hold: 'Hold the way it moves', letgo: 'Let go!', down: 'Stay down', quiet: 'Price paused', leave: 'Back again to leave' };

/** A health bar with a pale trail that drains after the blow, so you see how much it took. */
function Health({ v, color, right }: { v: SharedValue<number>; color: string; right?: boolean }) {
  const now = useAnimatedStyle(() => ({ width: `${v.get() * 100}%` }));
  const lag = useSharedValue(1);
  const trail = useAnimatedStyle(() => { if (lag.get() < v.get()) lag.set(v.get()); return { width: `${Math.max(v.get(), lag.get()) * 100}%` }; });
  useEffect(() => { const h = setInterval(() => { lag.set(withTiming(v.get(), { duration: 420, easing: Easing.out(Easing.quad) })); }, 520); return () => clearInterval(h); }, [lag, v]);
  const side = right ? { left: 0 } : { right: 0 };
  return (
    <View style={{ height: 18, borderRadius: 9, backgroundColor: '#26242F', overflow: 'hidden' }}>
      <Animated.View style={[{ position: 'absolute', top: 0, bottom: 0, borderRadius: 9, backgroundColor: '#F7E7C4' }, side, trail]} />
      <Animated.View style={[{ position: 'absolute', top: 0, bottom: 0, borderRadius: 9, backgroundColor: color }, side, now]} />
    </View>
  );
}
/** A blow's number: jumps up off the fighter and is gone in under a second. */
function PopText({ p, x, y, desk }: { p: Pop; x: number; y: number; desk: boolean }) {
  const t = useSharedValue(0), o = useSharedValue(1);
  useEffect(() => { t.set(withSpring(1, { damping: 11, stiffness: 260 })); o.set(withDelay(430, withTiming(0, { duration: 240 }))); }, [t, o]);
  const st = useAnimatedStyle(() => ({ opacity: o.get(), transform: [{ translateY: -34 * t.get() }, { scale: 0.5 + 0.5 * t.get() }] }));
  const size = (p.big ? 54 : 38) * (desk ? 1.25 : 1);
  return <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: x - 120, width: 240, top: y - size, alignItems: 'center' }, st]}><Text style={{ ...FONT.bold, fontSize: size, lineHeight: size * 1.1, letterSpacing: -size * 0.05, color: p.color, ...num }}>{p.text}</Text></Animated.View>;
}
/** The combo, which kicks on every blow. */
function Combo({ n }: { n: number }) {
  const s = useSharedValue(1);
  useEffect(() => { if (n > 1) s.set(withSequence(withTiming(1.35, { duration: 50 }), withSpring(1, { damping: 9, stiffness: 300 }))); }, [n, s]);
  const st = useAnimatedStyle(() => ({ transform: [{ scale: s.get() }] }));
  if (n < 2) return null;
  return <Animated.View style={[{ alignSelf: 'flex-start', transformOrigin: 'left' }, st]}><Text style={{ ...FONT.bold, fontSize: 32, lineHeight: 36, letterSpacing: -1, color: '#FFC94A', ...num }}>{n} hits</Text></Animated.View>;
}

export function FightGame() {
  const insets = useSafeAreaInsets();
  const { width: w, height: winH } = useWindowDimensions();
  const { desk } = useLayout();
  const calm = useReducedMotion();
  const { frame, sparks, api } = useFightStage(calm, true, useIsFocused());
  const chart = useRef<ChartApi>(null);
  const [save, setSave] = useState<FightSave>(NEW_SAVE);
  const [coin, setCoin] = useState<Coin>('BTC');
  const [phase, setPhase] = useState<Phase>('ready');
  const [feed, setFeed] = useState<TapeState>('connecting');
  const [count, setCount] = useState(3);
  const [left, setLeft] = useState(FIGHT_MS / 1000);
  const [price, setPrice] = useState<number | null>(null);
  const [armed, setArmed] = useState(false);          // the coin's own speed is known, so blows can be sized
  const [side, setSide] = useState<Side>(0);
  const [cue, setCue] = useState<Cue>('');
  const [combo, setCombo] = useState(0);
  const [full, setFull] = useState(false);
  const [pops, setPops] = useState<Pop[]>([]);
  const [stamp, setStamp] = useState<{ id: number; src: number } | null>(null);
  const [end, setEnd] = useState<{ win: boolean; ko: boolean; best: number; ducks: number } | null>(null);
  const sfx = useSfx(false);
  const you = useSharedValue(1), laser = useSharedValue(1), power = useSharedValue(0);

  // what the loop reads and writes every frame lives outside React
  const box = useRef({ tape: null as Tape | null, s: null as FightState | null, ticks: [] as number[], phase: 'ready' as Phase, held: [] as (1 | -1)[], id: 0, secs: 60, price: 0, cue: '' as Cue, fights: 0, shown: 0, backAt: -1e9 });
  useEffect(() => { box.current.phase = phase; }, [phase]);

  useEffect(() => {
    let on = true;
    loadFight().then((s) => { if (!on) return; setSave(s); box.current.fights = s.wins + s.losses; });
    return () => { on = false; };
  }, []);
  useEffect(() => {
    const g = box.current, t = new Tape(coin); g.tape = t; g.ticks = []; setFeed('connecting'); setPrice(null); setArmed(false);
    t.onTick = (p) => { g.ticks.push(p); }; t.onState = setFeed; t.open();
    return () => { t.close(); if (g.tape === t) g.tape = null; };
  }, [coin]);

  const say = useCallback((who: 0 | 1, text: string, color: string, big = false) => {
    const id = ++box.current.id; setPops((a) => [...a.slice(-5), { id, who, text, color, big }]);
    setTimeout(() => setPops((a) => a.filter((x) => x.id !== id)), 720);
  }, []);
  const slam = useCallback((src: number, ms = 800) => { const id = ++box.current.id; setStamp({ id, src }); setTimeout(() => setStamp((x) => (x?.id === id ? null : x)), ms); }, []);

  const handle = useCallback((ev: FightEvent[], s: FightState) => {
    const g = box.current, fx = sfx.current;
    for (const e of ev) {
      if (e.k === 'blow') {
        const big = Math.min(1, e.dmg / 18);
        if (e.by === 'you') {
          api.strike(0, big); fx?.play((['punch1', 'punch2', 'punch3'] as const)[s.landed % 3]!, { vol: 0.55 + 0.45 * big, rate: 0.96 + (s.landed % 4) * 0.03 });
          if (e.combo > 1) fx?.play('combo', { vol: 0.5, rate: Math.min(2, 0.9 + e.combo * 0.12) });
          buzz(big > 0.6 ? Haptics.ImpactFeedbackStyle.Heavy : Haptics.ImpactFeedbackStyle.Medium);
          say(1, `${e.dmg}`, e.power ? '#FFC94A' : C.ink, big > 0.6); laser.set(withTiming(s.laser / s.laserMax, { duration: 90 }));
        } else {
          api.strike(1, big); fx?.play('hurt', { vol: 0.6 + 0.4 * big, rate: 1.05 - 0.15 * big }); buzz(Haptics.ImpactFeedbackStyle.Heavy);
          say(0, `${e.dmg}`, C.down, big > 0.6); you.set(withTiming(s.you / HP, { duration: 90 }));
        }
        setCombo(e.combo);
      } else if (e.k === 'charge') { api.charge(e.ms); fx?.play('charge', { vol: 0.6, rate: 1350 / e.ms }); } else if (e.k === 'beam') {
        fx?.stop('charge'); fx?.play('burn', { vol: e.hit === 'burn' ? 0.9 : 0.4 }); api.fire(e.hit === 'burn' ? 1 : 0);
        if (e.hit === 'burn') { say(0, `${e.dmg}`, C.down, true); you.set(withTiming(s.you / HP, { duration: 90 })); setCombo(0); buzz(Haptics.ImpactFeedbackStyle.Heavy); } else if (e.hit === 'perfect') { slam(FX.perfect); fx?.play('perfect'); void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {}); } else { fx?.play('block', { vol: 0.7 }); buzz(Haptics.ImpactFeedbackStyle.Light); }
      } else if (e.k === 'full') { setFull(true); fx?.play('full'); } else if (e.k === 'power') { if (e.on) { fx?.play('power'); buzz(Haptics.ImpactFeedbackStyle.Heavy); } } else if (e.k === 'last') { fx?.music(1.14); } else if (e.k === 'quiet') { fx?.music(e.on ? null : s.last ? 1.14 : 1); } else if (e.k === 'end') {
        fx?.music(null); fx?.stop('charge'); fx?.play(e.ko ? 'ko' : 'bell'); api.finish(e.win, e.ko); buzz(Haptics.ImpactFeedbackStyle.Heavy);
        g.held = []; setSide(0); g.cue = ''; setCue(''); setFull(false); if (e.ko) slam(FX.ko, 1500);
        setEnd({ win: e.win, ko: e.ko, best: s.best, ducks: s.ducks }); g.fights++;
        setSave((x) => { const n = after(x, { win: e.win, best: s.best }); void storeFight(n); return n; });
        setTimeout(() => { fx?.play(e.win ? 'win' : 'lose'); setPhase('over'); }, e.ko ? 1500 : 700);
        g.phase = 'over';
      }
    }
    power.set(withTiming(powered(s) ? 1 - (s.t - (s.powerUntil - 6000)) / 6000 : s.power / 100, { duration: 120 }));
  }, [api, laser, power, say, slam, you]);

  // the loop: real ticks in, time forward, the picture out
  useEffect(() => {
    const g = box.current; let raf = 0, was = performance.now(), n = 0, on = true;
    const loop = (now: number) => {
      if (!on) return;
      raf = requestAnimationFrame(loop);
      const dt = now - was; was = now; n++;
      const s = g.s, t = g.tape, ticks = g.ticks; g.ticks = [];
      if (s && g.phase === 'fight' && !s.over) {
        if (dt > 1000) { if (ticks.length) s.price = ticks[ticks.length - 1]!; g.held = []; hold(s, 0); api.side(0); setSide(0); } else {   // the app was in the background: nobody lost anything
          const ev: FightEvent[] = []; for (const p of ticks) ev.push(...tick(s, p)); ev.push(...step(s, dt));
          if (ev.length) handle(ev, s); else if (powered(s) && n % 6 === 0) power.set(withTiming((s.powerUntil - s.t) / 6000, { duration: 120 }));
          if (!s.over) {
            const secs = Math.ceil((FIGHT_MS - s.t) / 1000); if (secs !== g.secs) { g.secs = secs; setLeft(secs); if (secs <= 5) sfx.current?.play('count', { vol: 0.5, rate: 1.2 }); }
            const charging = s.fireAt !== null;
            api.rest(powered(s) && !(charging && !s.side) ? 'fire' : s.side ? 'ready' : charging ? 'duck' : 'idle', charging ? 'charge' : s.laser < s.laserMax * 0.25 ? 'panic' : s.sinceTick < 1e9 && s.t - s.blowAt < 900 && s.combo === 0 && s.taken ? 'taunt' : 'idle');
            const c: Cue = now - g.backAt < 2000 ? 'leave' : s.quiet ? 'quiet' : charging ? (s.side ? 'letgo' : 'down') : !s.side && s.landed + s.taken < 3 && g.fights < 3 ? 'hold' : '';
            if (c !== g.cue) { g.cue = c; setCue(c); }
          }
        }
      }
      if (n % 20 === 0 && g.phase === 'ready' && t && t.sigma() !== null) setArmed(true);
      if (n % 2 === 0 && t?.points.length) {
        const at = performance.now(), last = t.points[t.points.length - 1]!;
        const lines = s && g.phase === 'fight' ? blowLines(s) : null, sig = s && g.phase !== 'ready' ? s.sigma : (g.shown ||= t.sigma() ?? 0);
        const pts = t.points.slice(-1200).map((x) => ({ ago: at - x.t, p: x.p })); if (at - last.t > 0) pts.push({ ago: 0, p: last.p });
        chart.current?.show({ pts, hit: lines?.hit ?? null, hurt: lines?.hurt ?? null, tone: !lines || !s ? 'none' : s.run >= 0 ? 'up' : 'down', unit: (sig || 0.00003) * BLOW });
        if (n % 6 === 0 && last.p !== g.price) { g.price = last.p; setPrice(last.p); }
      } else if (!t?.points.length && n % 30 === 0) chart.current?.show({ pts: [], hit: null, hurt: null, tone: 'none', unit: 0 });
      const qa = (globalThis as { __clashyQa?: { fight?: unknown; frames?: number[] } }).__clashyQa;   // the test that plays it reads the fight here
      if (qa) { qa.fight = s; qa.frames?.push(dt); }
    };
    raf = requestAnimationFrame(loop);
    return () => { on = false; cancelAnimationFrame(raf); };
  }, [api, handle, power]);

  const start = useCallback(() => {
    const g = box.current, t = g.tape; if (!t || t.state !== 'live' || t.price === null || t.sigma() === null) return;
    sfx.current?.unlock(); api.reset(); g.shown = 0; you.set(withTiming(1, { duration: 250 })); laser.set(withTiming(1, { duration: 250 })); power.set(0);
    setEnd(null); setPops([]); setCombo(0); setFull(false); setLeft(60); g.secs = 60; g.s = null; setCount(3); setPhase('count');
  }, [api, laser, power, you]);
  useEffect(() => {
    if (phase !== 'count') return; const g = box.current;
    if (count > 0) { sfx.current?.play('count'); buzz(Haptics.ImpactFeedbackStyle.Medium); const h = setTimeout(() => setCount((x) => x - 1), 640); return () => clearTimeout(h); }
    const t = g.tape, sig = t?.sigma() ?? null, p = t?.price ?? null;
    if (!t || sig === null || p === null || t.state !== 'live') { setPhase('ready'); return; }       // the price went away during the count
    g.s = newFight({ level: save.level, sigma: sig, price: p, seed: (Date.now() ^ 0x5bd1e995) | 0 });
    const now = g.held[g.held.length - 1]; if (now) { hold(g.s, now); api.side(now); setSide(now); }
    g.phase = 'fight'; setPhase('fight'); slam(FX.go, 520); sfx.current?.play('go'); sfx.current?.play('bell', { vol: 0.6 }); sfx.current?.music(1);
  }, [phase, count, save.level, api, slam]);

  // hands: the last side touched counts; letting go of it falls back to one still held
  const hands = useCallback((held: (1 | -1)[]) => {
    const g = box.current; g.held = held;
    const now: Side = g.held[g.held.length - 1] ?? 0, s = g.s;
    if (!s || g.phase !== 'fight' || s.over) return;
    if (now !== s.side) { hold(s, now); api.side(now); setSide(now); if (now) { sfx.current?.play('tap'); void Haptics.selectionAsync().catch(() => {}); } }
  }, [api]);
  const grip = useCallback((d: 1 | -1, down: boolean) => { const rest = box.current.held.filter((x) => x !== d); hands(down ? [...rest, d] : rest); }, [hands]);
  const boost = useCallback(() => { const g = box.current, s = g.s; if (!s || g.phase !== 'fight') return; const ev = spendPower(s); if (ev.length) { setFull(false); handle(ev, s); } }, [handle]);
  const drop = useCallback(() => { for (const d of [...box.current.held]) grip(d, false); }, [grip]);
  useEffect(() => {
    const g = box.current, sub = AppState.addEventListener('change', (x) => { if (x !== 'active') { drop(); sfx.current?.music(null); } else if (g.phase === 'fight') sfx.current?.music(g.s?.last ? 1.14 : 1); });
    if (Platform.OS !== 'web') return () => sub.remove();
    const key = (e: KeyboardEvent, down: boolean) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const d = e.key === 'ArrowUp' || e.key === 'w' ? 1 : e.key === 'ArrowDown' || e.key === 's' ? -1 : 0;
      if (d) { e.preventDefault(); if (!e.repeat) grip(d, down); } else if (e.key === ' ' && g.phase === 'fight') { e.preventDefault(); if (down && !e.repeat) boost(); }
    };
    const dn = (e: KeyboardEvent) => key(e, true), up = (e: KeyboardEvent) => key(e, false);
    window.addEventListener('keydown', dn); window.addEventListener('keyup', up); window.addEventListener('blur', drop);
    return () => { sub.remove(); window.removeEventListener('keydown', dn); window.removeEventListener('keyup', up); window.removeEventListener('blur', drop); };
  }, [boost, drop, grip]);

  // a thumb held still for a minute mustn't let the screen sleep, and a thumb that slides in from the edge mustn't end the
  // fight: Android's back asks once while it is on
  const playing = phase === 'count' || phase === 'fight';
  useEffect(() => {
    if (!playing) return;
    const g = box.current; g.backAt = -1e9;
    void activateKeepAwakeAsync('fight').catch(() => { /* this browser has no wake lock */ });
    const back = Platform.OS === 'android' ? BackHandler.addEventListener('hardwareBackPress', () => { const t = performance.now(); if (t - g.backAt < 2000) return false; g.backAt = t; return true; }) : null;
    return () => { back?.remove(); void deactivateKeepAwake('fight').catch(() => {}); };
  }, [playing]);

  const leave = () => (router.canGoBack() ? router.back() : router.replace('/arena' as Href));

  const barsTop = insets.top + (desk ? 18 : 8), padX = desk ? Math.max(40, (w - 1240) / 2) : 16, btnX = desk ? Math.max(40, (w - 640) / 2) : 16;
  const controls = (desk ? 168 : 196) + Math.max(insets.bottom, 12);
  const h = Math.max(320, winH - controls);
  const live = phase === 'fight' || phase === 'count' || (phase === 'over' && !!end);
  const spot = useMemo(() => [numberSpot(w, h, 0), numberSpot(w, h, 1)] as const, [w, h]);
  const level = end?.win ? save.level - 1 : save.level;
  const chargeShort = chargeMs(level) < 900;

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <FightStage w={w} h={h} top={barsTop + (desk ? 150 : 158)} quiet={phase === 'ready' || phase === 'over'} frame={frame} sparks={sparks} chart={chart} />
      {pops.map((p) => <PopText key={p.id} p={p} x={spot[p.who].x} y={spot[p.who].y} desk={desk} />)}

      {/* clock, health, price */}
      <View pointerEvents="box-none" style={{ position: 'absolute', left: padX, right: padX, top: barsTop }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 56 }}>
          <Press onPress={leave} label="Back" style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: C.s2, alignItems: 'center', justifyContent: 'center' }}><Back size={22} color={C.ink} /></Press>
          <Text accessibilityLabel={`${left} seconds left`} style={{ ...FONT.bold, fontSize: 54, lineHeight: 58, letterSpacing: -2.4, color: left <= 10 && live ? C.down : C.ink, ...num }}>{live ? left : 60}</Text>
          <SoundBtn />
        </View>
        <View style={{ flexDirection: 'row', gap: 12, marginTop: 6 }}>
          <View style={{ flex: 1, gap: 4 }}><Health v={you} color="#5B6CFF" /><Text style={{ ...FONT.bold, fontSize: 16, color: C.ink }}>You</Text></View>
          <View style={{ flex: 1, gap: 4 }}><Health v={laser} color={C.opp} right /><Text style={{ ...FONT.bold, fontSize: 16, color: C.ink, textAlign: 'right' }}>LASER {level}</Text></View>
        </View>
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 86, alignItems: 'center' }}>
          <Text style={{ ...FONT.semi, fontSize: desk ? 26 : 21, lineHeight: 30, letterSpacing: -0.5, color: C.ink, ...num }}>{coin} {price === null ? '…' : price < 1000 ? `$${price.toFixed(3)}` : fmtUsd(price)}</Text>
        </View>
        {phase === 'fight' ? <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 118 }}><Combo n={combo} /></View> : null}
      </View>

      {stamp ? <Animated.View key={stamp.id} pointerEvents="none" entering={calm ? FadeIn : ZoomIn.springify().damping(9).stiffness(260)} exiting={FadeOut.duration(160)} style={{ position: 'absolute', left: 0, right: 0, top: h * 0.3, alignItems: 'center' }}><Image source={stamp.src} style={{ width: desk ? 300 : 230, height: desk ? 300 : 230 }} contentFit="contain" /></Animated.View> : null}
      {phase === 'count' && count > 0 ? <Animated.View key={count} pointerEvents="none" entering={calm ? FadeIn : ZoomIn.springify().damping(9).stiffness(260)} exiting={FadeOut.duration(120)} style={{ position: 'absolute', left: 0, right: 0, top: h * 0.3, alignItems: 'center' }}><Image source={count === 3 ? FX.n3 : count === 2 ? FX.n2 : FX.n1} style={{ width: 200, height: 200 }} contentFit="contain" accessibilityLabel={`${count}`} /></Animated.View> : null}

      {/* the controls */}
      <View style={{ position: 'absolute', left: btnX, right: btnX, bottom: Math.max(insets.bottom, 12), height: controls - Math.max(insets.bottom, 12), justifyContent: 'flex-end', gap: 12 }}>
        {phase === 'fight' || phase === 'count' ? (
          <>
            <View pointerEvents="none" style={{ position: 'absolute', top: desk ? -58 : -46, left: 0, right: 0, alignItems: 'center' }}>
              {cue && !(cue === 'letgo' && chargeShort && level > 7) ? <View style={{ height: 44, borderRadius: 22, paddingHorizontal: 20, justifyContent: 'center', backgroundColor: cue === 'letgo' ? C.down : cue === 'down' ? '#2A2833' : C.brand }}><Text accessibilityLiveRegion="polite" style={{ ...FONT.bold, fontSize: 20, letterSpacing: -0.4, color: cue === 'letgo' ? '#1F0402' : cue === 'down' ? C.ink : C.onBrand }}>{CUES[cue]}</Text></View> : null}
            </View>
            <Pad onSides={hands} onPower={boost} powerH={50} buttonsH={desk ? 92 : 116} gap={12}>
            <PowerBar v={power} full={full} onPress={boost} hint={desk ? 'Space' : undefined} />
            <View style={{ flexDirection: 'row', gap: 12 }}>
              {([1, -1] as const).map((d) => (
                <Hold key={d} onDown={() => grip(d, true)} onUp={() => grip(d, false)} label={d > 0 ? 'Hold for higher' : 'Hold for lower'}
                  style={{ flex: 1, height: desk ? 92 : 116, borderRadius: 28, flexDirection: 'row', gap: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: d > 0 ? C.up : C.down, opacity: side && side !== d ? 0.45 : 1, transform: [{ scale: side === d ? 0.95 : 1 }] }}>
                  <CallArrow up={d > 0} size={desk ? 22 : 24} /><Text selectable={false} style={{ ...FONT.bold, fontSize: 26, letterSpacing: -0.7, color: d > 0 ? '#04120A' : '#1F0402' }}>{d > 0 ? 'Higher' : 'Lower'}</Text>
                </Hold>
              ))}
            </View>
            </Pad>
          </>
        ) : phase === 'ready' ? (
          <>
            {feed === 'down' ? <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}><Text accessibilityRole="alert" style={{ ...FONT.semi, fontSize: 18, color: C.ink }}>No live price</Text><BigBtn title="Retry" flex={false} h={48} bg={C.s2} fg={C.ink} onPress={() => box.current.tape?.retry()} /></View>
              : <Segs items={COINS} value={coin} onChange={(c) => { box.current.shown = 0; setCoin(c); }} label={(c) => c} name="Coin" />}
            <View style={{ flexDirection: 'row' }}><BigBtn title={feed === 'live' && price !== null && armed ? 'Fight' : 'Loading price'} h={64} disabled={feed !== 'live' || price === null || !armed} onPress={start} /></View>
          </>
        ) : end ? (
          <Animated.View entering={FadeIn.duration(220)} style={{ gap: 12 }}>
            <View style={{ flexDirection: 'row' }}><BigBtn title={end.win ? `Fight level ${save.level}` : 'Fight again'} h={64} disabled={feed !== 'live'} onPress={start} /></View>
            <View style={{ flexDirection: 'row' }}><BigBtn title="Find a rival" h={52} bg={C.s2} fg={C.ink} onPress={() => router.push('/clash' as Href)} /></View>
          </Animated.View>
        ) : null}
      </View>
      {phase === 'ready' ? <Title level={save.level} best={save.best} top={barsTop + 150} desk={desk} /> : null}
      {phase === 'over' && end ? <Ending end={end} top={barsTop + 132} desk={desk} /> : null}
    </View>
  );
}

function Title({ level, best, top, desk }: { level: number; best: number; top: number; desk: boolean }) {
  return (
    <Animated.View pointerEvents="none" entering={FadeIn.duration(200)} exiting={FadeOut.duration(120)} style={{ position: 'absolute', left: 0, right: 0, top, alignItems: 'center' }}>
      <Text accessibilityRole="header" style={{ ...FONT.bold, fontSize: desk ? 92 : 58, lineHeight: desk ? 96 : 62, letterSpacing: desk ? -4.4 : -2.6, color: C.ink }}>Beat LASER</Text>
      <Text style={{ ...FONT.semi, fontSize: 18, color: C.ink, marginTop: 6 }}>{best > 1 ? `Level ${level} · Best ${best} hits · Free` : `Level ${level} · Free`}</Text>
    </Animated.View>
  );
}
function Ending({ end, top, desk }: { end: { win: boolean; ko: boolean; best: number; ducks: number }; top: number; desk: boolean }) {
  const title = end.ko ? (end.win ? 'Knockout!' : 'Knocked out') : end.win ? 'You win' : 'LASER keeps it';
  return (
    <Animated.View pointerEvents="none" entering={ZoomIn.springify().damping(14)} style={{ position: 'absolute', left: 0, right: 0, top, alignItems: 'center' }}>
      <Text accessibilityRole="header" style={{ ...FONT.bold, fontSize: desk ? 92 : 56, lineHeight: desk ? 98 : 62, letterSpacing: desk ? -4.4 : -2.6, color: end.win ? '#FFC94A' : C.ink }}>{title}</Text>
      <Text style={{ ...FONT.semi, fontSize: 18, color: C.ink, marginTop: 6, ...num }}>{end.best} hit combo · {end.ducks} ducked</Text>
    </Animated.View>
  );
}
/** ⚡ fills with every blow. Full, it becomes a button: six seconds of double blows, both ways. */
function PowerBar({ v, full, onPress, hint }: { v: SharedValue<number>; full: boolean; onPress: () => void; hint?: string }) {
  const fill = useAnimatedStyle(() => ({ width: `${v.get() * 100}%` }));
  const p = useSharedValue(1);
  useEffect(() => { p.set(full ? withRepeat(withSequence(withTiming(1.025, { duration: 260 }), withTiming(1, { duration: 260 })), -1) : withTiming(1, { duration: 120 })); }, [full, p]);
  const beat = useAnimatedStyle(() => ({ transform: [{ scale: p.get() }] }));
  return (
    <Animated.View style={beat}>
      <Pressable onPress={onPress} disabled={!full} accessibilityRole="button" accessibilityState={{ disabled: !full }} accessibilityLabel={full ? 'Double blows' : 'Power filling'}
        style={({ pressed }) => ({ height: 50, borderRadius: 25, backgroundColor: '#1E1C25', overflow: 'hidden', alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6, transform: [{ scale: pressed ? 0.97 : 1 }] })}>
        <Animated.View style={[{ position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: full ? '#FFC94A' : C.brand }, fill]} />
        <Bolt size={24} color={full ? '#241800' : C.ink} />{full ? <Text style={{ ...FONT.bold, fontSize: 19, letterSpacing: -0.4, color: '#241800' }}>Double blows{hint ? ` · ${hint}` : ''}</Text> : null}
      </Pressable>
    </Animated.View>
  );
}
