// The replay of one clash: /match/<clash account address>. Who won (big), both players face to face, each call and
// its return, the coin's move from the opening price to the closing one, the pot and the payout after Clashy's fee,
// when it ran, and the proof (the account and its transactions on the explorer). Every number is read from the clash
// account on chain; a clash that is still open, still running or was cancelled says exactly that.
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Image } from 'expo-image';
import { useEffect, useMemo, useState, type ComponentRef } from 'react';
import { Linking, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PublicKey } from '@solana/web3.js';
import { COIN_SYMBOLS, IS_LOCAL_NET, NET, P, base, readDuel, type DuelView } from '@/chain/client';
import { reader } from '@/chain/reads';
import { explorer } from '@/chain/useChain';
import { useWallet } from '@/chain/wallet';
import { ago, usePoll, useProfiles, type Profile } from '@/chain/social';
import { TourScroll, TourTarget, useScreenTour, useTourScroll } from '@/tour';
import { CoinToken, coinName } from '@/ui/clash';
import { ProfileAvatar } from '@/ui/feed';
import { Copy, Share, Shield } from '@/ui/icons';
import { sharePage } from '@/ui/challenge';
import { ART, BackBtn, Bone, Btn, ErrorLine, IconBtn, LiveDot, Row, Txt } from '@/ui/kit';
import { useDeskColumn, useLayout } from '@/ui/layout';
import { Big, BigBtn, Dock, dockSpace } from '@/ui/stage';
import { Sheet } from '@/ui/sheet';
import { C, FONT, S, fmtUsd } from '@/ui/tokens';
import { usdcAmt } from '@/ui/money-copy';

const CARD = '#111116';
const EDGE = '#1F1F27';
const GOLD = '#FFC94A';

const back = () => (router.canGoBack() ? router.back() : router.replace('/'));
const go = (to: string) => router.push(to as Href);
const short = (s: string) => `${s.slice(0, 4)}…${s.slice(-4)}`;
const nameOf = (p: Profile | undefined, key: PublicKey) => p?.name ?? short(key.toBase58());
const fullTime = (ts: number) => {
  const d = new Date(ts * 1000);
  return `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' })}`;
};
const length = (secs: number) => (secs >= 3600 ? `${secs / 3600 === 1 ? '1 hour' : `${(secs / 3600).toFixed(1)} hours`}` : secs >= 60 && secs % 60 === 0 && secs > 60 ? `${secs / 60} min` : `${secs} s`);
const price = (n: number) => (n >= 1000 ? fmtUsd(n) : `$${n.toFixed(n >= 100 ? 2 : n >= 1 ? 3 : 4)}`);
const pct = (bps: number) => `${bps >= 0 ? '+' : '−'}${Math.abs(bps / 100).toFixed(2)}%`;
/** The explorer page of an account, on the cluster it lives on right now (the rollup while a clash is live there). */
const explorerAddr = (key: string, onEr: boolean) => `https://explorer.solana.com/address/${key}${IS_LOCAL_NET || onEr
  ? `?cluster=custom&customUrl=${encodeURIComponent(onEr ? NET.er : NET.base)}`
  : /devnet/.test(NET.base) ? '?cluster=devnet' : ''}`;

type Match = DuelView & { endTs: number; rakeBps: number };
/** The clash from wherever it lives, plus the fields `readDuel` leaves out (its end time) and the program's fee. */
async function readMatch(key: PublicKey): Promise<Match | null> {
  const d = await readDuel(reader, key);
  if (!d) return null;
  const [raw, cfg] = await Promise.all([d.onEr ? Promise.resolve(null) : reader.account.duel.fetchNullable(key), reader.account.config.fetch(P.config)]);
  return { ...d, endTs: raw ? Number(raw.endTs) : 0, rakeBps: cfg.rakeBps };
}

/** Pot, fee and payout in base units, the way settle_duel splits the vault (a tie splits it with no fee). */
function money(m: Match) {
  const pot = m.stake * 2;
  const fee = m.winner === 1 || m.winner === 2 ? Math.floor((pot * m.rakeBps) / 10_000) : 0;
  return { pot: pot / 1e6, fee: fee / 1e6, payout: (pot - fee) / 1e6, stake: m.stake / 1e6 };
}

function Bar({ title, onShare }: { title: string; onShare?: () => void }) {
  return (
    <Row style={{ gap: 12, height: 48 }}>
      <BackBtn onPress={back} />
      <Txt v="h2" lines={1} style={{ flex: 1 }}>{title}</Txt>
      {onShare ? <IconBtn onPress={onShare} label="Share this clash"><Share size={18} color={C.ink} /></IconBtn> : null}
    </Row>
  );
}

const Line = ({ k, v, color, strong }: { k: string; v: string; color?: string; strong?: boolean }) => (
  <Row style={{ justifyContent: 'space-between', paddingVertical: 8, gap: 12 }}>
    <Txt v="small" style={{ fontSize: 15 }}>{k}</Txt>
    <Txt v="label" color={color} style={{ fontSize: strong ? 20 : 16, ...(strong ? FONT.bold : FONT.semi), fontVariant: ['tabular-nums'] }}>{v}</Txt>
  </Row>
);

/** One player's side of the clash: face, call and the return it made. Tap for their profile. */
function Side({ owner, p, label, side, lev, bps, tag }: { owner: PublicKey | null; p?: Profile; label: string; side: number; lev: number; bps: number | null; tag: 'win' | 'lose' | 'ko' | 'tie' | null }) {
  const up = side === 1;
  const call = side === 1 || side === 2;
  return (
    <Pressable accessibilityRole="button" onPress={() => owner && go(`/u/${owner.toBase58()}`)} disabled={!owner} accessibilityLabel={owner ? `Open ${label}'s profile` : label}
      style={({ pressed }) => ({ flex: 1, minWidth: 0, alignItems: 'center', gap: 4, opacity: tag === 'lose' || tag === 'ko' ? 0.62 : 1, transform: [{ scale: pressed ? 0.97 : 1 }] })}>
      {owner ? <ProfileAvatar p={p} size={92} /> : (
        <View style={{ width: 92, height: 92, borderRadius: 46, backgroundColor: C.s2, alignItems: 'center', justifyContent: 'center' }}><Big color={C.dim} size={40}>?</Big></View>
      )}
      <Txt v="label" lines={1} style={{ marginTop: 8, maxWidth: '100%' }}>{label}</Txt>
      {bps !== null ? <Text numberOfLines={1} style={{ ...FONT.bold, fontSize: 30, letterSpacing: -1.1, fontVariant: ['tabular-nums'], color: tag === 'tie' ? C.ink : bps >= 0 ? C.up : C.down }}>{pct(bps)}</Text> : null}
      {owner ? <Txt v="small" color={call ? (up ? C.up : C.down) : C.muted} style={{ ...FONT.semi }}>{call ? `${up ? '▲ Up' : '▼ Down'}${lev > 1 ? ` ${lev}x` : ''}` : 'Call sealed'}</Txt> : null}
      {tag === 'ko' ? <Txt v="small" color={C.down} style={{ ...FONT.semi }}>Knocked out</Txt> : null}
    </Pressable>
  );
}

/** The coin: what it was, where it opened and where it closed. */
function CoinPanel({ m, sym }: { m: Match; sym: string }) {
  const settled = m.status >= 4 && m.exitPrice > 0;
  const move = settled && m.entryPrice ? ((m.exitPrice - m.entryPrice) / m.entryPrice) * 100 : null;
  return (
    <Row style={{ gap: 14, marginTop: 30, backgroundColor: C.s1, borderRadius: 28, padding: 18 }}>
      <CoinToken sym={sym} size={60} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Row style={{ gap: 10 }}>
          <Txt v="h2" lines={1} style={{ flex: 1 }}>{coinName(sym)}</Txt>
          {move !== null ? <Text style={{ ...FONT.bold, fontSize: 22, letterSpacing: -0.7, fontVariant: ['tabular-nums'], color: move >= 0 ? C.up : C.down }}>{move >= 0 ? '+' : '−'}{Math.abs(move).toFixed(3)}%</Text> : null}
        </Row>
        <Txt v="small" lines={1} style={{ fontVariant: ['tabular-nums'] }}>{m.entryPrice ? price(m.entryPrice) : '…'} → {settled ? price(m.exitPrice) : '…'}</Txt>
      </View>
    </Row>
  );
}

/** The proof drawer: the clash account and its transactions, each one opening on the Solana explorer. */
function Proof({ open, onClose, m }: { open: boolean; onClose: () => void; m: Match }) {
  const key = m.key.toBase58();
  const sigs = usePoll(() => (open ? base.getSignaturesForAddress(m.key, { limit: 12 }) : Promise.resolve(null)), 20_000, [open, key]);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const nav = Platform.OS === 'web' ? (globalThis.navigator as Navigator | undefined) : undefined;
    if (nav?.clipboard) { await nav.clipboard.writeText(key).catch(() => {}); setCopied(true); setTimeout(() => setCopied(false), 1600); }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Proof">
      <Txt v="small">Clash address</Txt>
      <Text selectable style={{ ...FONT.medium, fontSize: 15, color: C.ink, marginTop: 4, lineHeight: 21 }}>{key}</Text>
      {Platform.OS === 'web' ? (
        <Pressable onPress={copy} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, alignSelf: 'flex-start' }}>
          <Copy size={16} color={C.brandSoft} /><Txt v="label" color={C.brandSoft}>{copied ? 'Copied' : 'Copy'}</Txt>
        </Pressable>
      ) : null}
      <Btn title="Open on Solana Explorer" h={58} style={{ marginTop: 12 }} onPress={() => Linking.openURL(explorerAddr(key, m.onEr))} />
      <Txt v="label" style={{ marginTop: 18 }}>Transactions</Txt>
      {sigs.status === 'loading' ? <View style={{ gap: 8, marginTop: 10 }}><Bone w="100%" h={40} r={10} /><Bone w="100%" h={40} r={10} /></View>
        : sigs.status === 'error' ? <ErrorLine msg={sigs.error} onRetry={sigs.reload} />
        : !sigs.data || sigs.data.length === 0 ? <Txt v="small" style={{ marginTop: 6 }}>No transactions on {NET.label}.</Txt>
        : sigs.data.map((s) => (
          <Pressable accessibilityRole="button" key={s.signature} onPress={() => Linking.openURL(explorer(s.signature, 'Solana'))}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, borderBottomWidth: 1, borderBottomColor: C.line, opacity: pressed ? 0.6 : 1 })}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: s.err ? C.down : C.up }} />
            <Txt v="label" style={{ flex: 1 }} lines={1}>{short(s.signature)}{s.err ? ', failed' : ''}</Txt>
            <Txt v="small">{s.blockTime ? `${ago(s.blockTime)} ago` : ''}</Txt>
            <Txt v="small" color={C.brandSoft}>›</Txt>
          </Pressable>
        ))}
    </Sheet>
  );
}

function Gone({ title, body, top }: { title: string; body: string; top: number }) {
  const col = useDeskColumn(680);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ ...col, paddingTop: top + 6, paddingHorizontal: S.gutter, paddingBottom: 40 }}>
      <Bar title="Clash" />
      <View style={{ alignItems: 'center', marginTop: 40 }}>
        <Image source={ART.duels} style={{ width: 210, height: 210 }} contentFit="contain" />
        <Big center size={36} style={{ marginTop: 10 }}>{title}</Big>
        <Txt v="body" color={C.muted} style={{ textAlign: 'center', marginTop: 8 }}>{body}</Txt>
        <Btn title="Start a clash" h={60} style={{ marginTop: 26, alignSelf: 'stretch' }} onPress={() => go('/clash')} />
      </View>
    </ScrollView>
  );
}

export default function MatchReplay() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(680);
  const { width } = useLayout();
  const key = useMemo(() => { try { return id ? new PublicKey(id) : null; } catch { return null; } }, [id]);
  // settled and cancelled clashes never change; running ones are polled fast
  const [ms, setMs] = useState(3000);
  const match = usePoll(() => (key ? readMatch(key) : Promise.resolve(null)), ms, [id, ms]);
  const profiles = useProfiles();
  const names: Map<string, Profile> = profiles.status === 'ready' ? profiles.data : new Map();
  const [proof, setProof] = useState(false);
  const chainMe = useWallet().signer?.publicKey;
  const m = match.status === 'ready' ? match.data : null;
  useEffect(() => {
    if (!m) return;
    setMs(m.status >= 5 ? 60_000 : m.status === 0 ? 5000 : 2000);
  }, [m?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  // a one-second clock for the countdown while the clash is live
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!m || m.status !== 3) return;
    const h = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(h);
  }, [m?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const ts = useTourScroll<ComponentRef<typeof ScrollView>>();
  useScreenTour('match', !!m);

  if (!key) return <Gone top={insets.top} title="No clash here" body="Not a clash address." />;
  if (match.status === 'ready' && !m) return <Gone top={insets.top} title="No clash here" body={`Not found on ${NET.label}.`} />;

  const pa = m ? names.get(m.creator.toBase58()) : undefined;
  const hasJoiner = !!m && !m.joiner.equals(PublicKey.default);
  const pb = m && hasJoiner ? names.get(m.joiner.toBase58()) : undefined;
  const sym = m ? (COIN_SYMBOLS[m.coin] ?? '?') : '?';
  const rolled = !!m && m.status >= 2 && m.status !== 6;
  const settled = m?.status === 5;
  const tie = settled && m!.winner === 3;
  const wi = settled && !tie ? m!.winner - 1 : -1;
  const koed = (i: number) => !!m && !!(m.ko & (1 << i));
  const cash = m ? money(m) : null;
  const names2 = m ? [nameOf(pa, m.creator), hasJoiner ? nameOf(pb, m.joiner) : 'a rival'] : ['', ''];

  const share = () => {
    if (!m || !cash) return;
    const msg = !settled ? `A ${usdcAmt(cash.stake)} clash on Clashy: ${names2[0]} vs ${names2[1]}.`
      : tie ? `${names2[0]} and ${names2[1]} tied a clash on ${coinName(sym)} (${price(m.entryPrice)} → ${price(m.exitPrice)}). Both got their ${usdcAmt(cash.stake)} back. On Clashy.`
      : `${names2[wi]} ${koed(1 - wi) ? 'knocked out' : 'beat'} ${names2[1 - wi]} on ${coinName(sym)}: called ${m.side[wi] === 1 ? 'UP' : 'DOWN'}, ${pct(m.pnlBps[wi])}, took home ${usdcAmt(cash.payout)}. On Clashy.`;
    void sharePage(settled ? `/ko/${m.key.toBase58()}` : `/match/${m.key.toBase58()}`, msg);
  };

  const winnerName = wi >= 0 ? names2[wi] : '';
  const heroLen = winnerName.length + 5;
  const heroSize = Math.max(30, Math.min(60, (Math.min(width, 680) - 2 * S.gutter) / (heroLen * 0.6)));
  const left = m && m.status === 3 && m.startTs ? Math.max(0, m.startTs + m.lenSecs - Date.now() / 1000) : null;
  const expired = !!m && m.status === 0 && m.expiresAt < Date.now() / 1000;
  // a rematch goes to the other player when this one is yours; an open clash is taken from its own challenge screen
  const mine = chainMe && m && hasJoiner ? (m.creator.equals(chainMe) ? m.joiner : m.joiner.equals(chainMe) ? m.creator : null) : null;
  const next = settled && mine ? `/clash?vs=${mine.toBase58()}` : m?.status === 0 && !expired ? `/clash?join=${m.key.toBase58()}` : '/clash';
  const tagOf = (i: number): 'win' | 'lose' | 'ko' | 'tie' | null => (!settled ? null : tie ? 'tie' : i === wi ? 'win' : koed(i) ? 'ko' : 'lose');

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView ref={ts.ref} onScroll={ts.onScroll} scrollEventThrottle={16} contentContainerStyle={{ ...col, paddingTop: insets.top + 6, paddingHorizontal: S.gutter, paddingBottom: insets.bottom + dockSpace }}>
        <TourScroll value={ts.scroller}>
        <Bar title="" />
        {match.status === 'error' ? <ErrorLine msg={match.error} onRetry={match.reload} /> : null}

        {match.status === 'loading' ? (
          <View style={{ alignItems: 'center', marginTop: 20, gap: 14 }}>
            <Bone w={120} h={120} r={60} />
            <Bone w="70%" h={38} r={10} />
            <Bone w="45%" h={14} />
            <Bone w="100%" h={220} r={24} style={{ marginTop: 10 }} />
            <Bone w="100%" h={140} r={24} />
          </View>
        ) : m && cash ? (
          <>
            {/* the result, or the honest state of a clash that has no result */}
            <TourTarget id={settled ? 'match-result' : 'match-status'}>
            <Animated.View entering={FadeInDown.springify()} style={{ alignItems: 'center' }}>
              {settled && !tie ? <Image source={koed(1 - wi) ? ART.ko : ART.crown} style={{ width: 84, height: 84 }} contentFit="contain" />
                : settled ? <Image source={ART.draw} style={{ width: 150, height: 150 }} contentFit="contain" />
                : m.status === 6 ? <Image source={ART.stash} style={{ width: 150, height: 150 }} contentFit="contain" />
                : m.status === 0 && expired ? <Image source={ART.tileDuel} style={{ width: 150, height: 150 }} contentFit="contain" />
                : (
                  <Row style={{ gap: 8, height: 34 }}>
                    <LiveDot color={m.status === 0 ? GOLD : C.opp} />
                    <Txt v="label">{m.status === 0 ? 'Waiting for a rival' : 'Live'}</Txt>
                  </Row>
                )}
              <Text numberOfLines={2} style={{ ...FONT.bold, fontSize: settled && !tie ? heroSize : 54, lineHeight: (settled && !tie ? heroSize : 54) * 1.08, color: C.ink, textAlign: 'center', marginTop: 4, letterSpacing: -2, fontVariant: ['tabular-nums'] }}>
                {settled && !tie ? `${winnerName} won`
                  : tie ? 'A tie'
                  : m.status === 6 ? 'Refunded'
                  : m.status === 0 ? (expired ? 'Nobody took it' : fmtUsd(cash.stake))
                  : m.status === 4 ? 'Final bell' : left !== null ? (left >= 60 ? `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}` : `${Math.ceil(left)}s`) : 'Getting ready'}
              </Text>
              {settled ? (
                <Text style={{ ...FONT.bold, fontSize: 34, letterSpacing: -1.2, color: tie ? C.muted : C.up, fontVariant: ['tabular-nums'] }}>{tie ? `${fmtUsd(cash.stake)} back` : `+${fmtUsd(cash.payout - cash.stake)}`}</Text>
              ) : m.status === 0 && expired ? <Txt v="body" color={C.muted}>{fmtUsd(cash.stake)} comes back on cancel</Txt> : null}
            </Animated.View>
            </TourTarget>

            {/* both players, face to face, with their calls */}
            <TourTarget id={hasJoiner ? 'match-players' : 'match-open'} style={{ marginTop: 26 }}>
            <Row style={{ gap: 8, alignItems: 'flex-start' }}>
              {[0, 1].map((i) => {
                const on = i === 0 || hasJoiner;
                const revealed = !!(m.picksRevealed & (1 << i));
                return <Side key={i} owner={!on ? null : i === 0 ? m.creator : m.joiner} p={i === 0 ? pa : pb} label={i === 0 ? names2[0] : hasJoiner ? names2[1] : 'You?'}
                  side={on && revealed ? m.side[i] : 0} lev={m.lev[i]} bps={on && m.status >= 3 && m.status !== 6 ? m.pnlBps[i] : null} tag={tagOf(i)} />;
              })}
            </Row>
            </TourTarget>

            {rolled ? <CoinPanel m={m} sym={sym} /> : null}

            {/* the money and the clock */}
            <TourTarget id="match-pot" style={{ marginTop: 22 }}>
              <Line k={hasJoiner ? 'Stake each' : 'Stake'} v={fmtUsd(cash.stake)} />
              {settled && !tie ? (
                <>
                  {cash.fee > 0 ? <Line k="Clashy fee" v={fmtUsd(cash.fee)} /> : null}
                  <Line k="Winner took" v={fmtUsd(cash.payout)} color={C.up} strong />
                </>
              ) : tie || m.status === 6 ? <Line k="Back to each" v={fmtUsd(cash.stake)} strong />
                : <Line k="Winner takes" v={fmtUsd(cash.stake * 2 * (1 - m.rakeBps / 10_000))} color={C.up} strong />}
              <Line k="Length" v={length(m.lenSecs)} />
              {m.status === 0 ? <Line k={expired ? 'Expired' : 'Open until'} v={fullTime(m.expiresAt)} />
                : m.startTs ? <Line k={settled || m.status === 4 ? 'Ended' : 'Ends'} v={fullTime(m.endTs || m.startTs + m.lenSecs)} /> : null}
            </TourTarget>

            {/* proof */}
            <TourTarget id="match-proof" style={{ marginTop: 4 }}>
            <Pressable onPress={() => setProof(true)} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, opacity: pressed ? 0.6 : 1 })}>
              <Shield size={18} color={C.brandSoft} />
              <Txt v="label" color={C.brandSoft}>See the proof</Txt>
            </Pressable>
            </TourTarget>

          </>
        ) : null}
        </TourScroll>
      </ScrollView>
      {/* what next: always under the thumb */}
      {m && cash ? (
        <Dock>
          <TourTarget id="match-next">
          <Row style={{ gap: 10 }}>
            <BigBtn title={settled ? 'Rematch' : m.status === 0 && !expired ? 'Take it on' : 'Start a clash'} onPress={() => go(next)} />
            <Pressable accessibilityRole="button" onPress={share} accessibilityLabel="Share this clash" style={({ pressed }) => ({ width: 60, height: 60, borderRadius: 20, backgroundColor: C.s2, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.95 : 1 }] })}>
              <Share size={22} color={C.ink} />
            </Pressable>
          </Row>
          </TourTarget>
        </Dock>
      ) : null}
      {m ? <Proof open={proof} onClose={() => setProof(false)} m={m} /> : null}
    </View>
  );
}
