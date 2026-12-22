// A squad war, for anyone (/war/<war address>): no sign-in, read-only, straight from the chain (src/chain/war-view.ts).
// Both squads face to face with their returns and the result, the stake and the window, who enlisted on each side and
// their share of it, every war trade (call, entry and bell price while its record exists), and the war's transaction
// trail with explorer links. Wars played by the e2e test squads say so; nothing here is sample data.
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Linking, Pressable, ScrollView, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NET, PublicKey } from '@/chain/client';
import { readPrices, usePoll, useProfiles } from '@/chain/social';
import { missedEntry, returnNow, tradePnl } from '@/chain/war-rules';
import { errText, short } from '@/chain/useChain';
import { WAR_STATUS, accountLink, neverStarted, readWar, txLink, type WarPage, type WarSide, type WarTrade } from '@/chain/war-view';
import { CoinToken } from '@/ui/clash';
import { fmtSquadScore } from '@/chain/squads';
import { SectionHead, SquadVersus, fmtLeft } from '@/ui/chest';
import { Sheet } from '@/ui/sheet';
import { Big, BigBtn } from '@/ui/stage';
import { ART, BackBtn, Bone, ErrorLine, Pending, Row, SkeletonRows, Txt } from '@/ui/kit';
import { useDeskColumn, useLayout } from '@/ui/layout';
import { Badge, Facts, GOLD } from '@/ui/squads/parts';
import { C, S, fmtUsd } from '@/ui/tokens';

const usd = (u: number) => u / 1e6;
const pct = (bps: number) => `${bps > 0.5 ? '+' : bps < -0.5 ? '−' : ''}${(Math.abs(bps) / 100).toFixed(2)}%`;
const utc = (t: number) => new Date(t * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
const hhmmss = (t: number) => new Date(t * 1000).toISOString().slice(11, 19);
const len = (s: number) => (s >= 86_400 ? `${Math.round(s / 86_400)} day${s >= 172_800 ? 's' : ''}` : s >= 3600 ? `${Math.round(s / 3600)} hour${s >= 7200 ? 's' : ''}` : `${Math.round(s / 60)} min`);
const parseKey = (s?: string | string[]) => { try { return s ? new PublicKey(Array.isArray(s) ? s[0] : s) : null; } catch { return null; } };
const open = (url: string) => void Linking.openURL(url);

type Load = { status: 'loading' } | { status: 'error'; error: string } | { status: 'missing' } | { status: 'ready'; data: WarPage };

export default function WarView() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(820);
  const { id } = useLocalSearchParams<{ id?: string }>();
  const key = parseKey(id);
  const [s, setS] = useState<Load>({ status: 'loading' });
  const [n, setN] = useState(0);
  const [now, setNow] = useState(() => Date.now() / 1000);
  const profiles = useProfiles();
  const names = profiles.status === 'ready' ? profiles.data : null;
  const nameOf = (k: PublicKey) => names?.get(k.toBase58())?.name ?? short(k.toBase58());

  // a live or declared war moves: re-read it every 10 s; a finished one is read once
  const moving = useRef(true);
  useEffect(() => {
    if (!key) return;
    let alive = true;
    const run = () => readWar(key).then((data) => { if (!alive) return; moving.current = !data || data.status <= 1; setS(data ? { status: 'ready', data } : { status: 'missing' }); })
      .catch((e) => alive && setS((p) => (p.status === 'ready' ? p : { status: 'error', error: `Cannot read this war from ${NET.label}: ${errText(e)}` })));
    run();
    const h = setInterval(() => { if (moving.current) run(); }, 10_000);
    const c = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => { alive = false; clearInterval(h); clearInterval(c); };
  }, [id, n]); // eslint-disable-line react-hooks/exhaustive-deps

  const w = s.status === 'ready' ? s.data : null;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/war' as Href));
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView contentContainerStyle={{ ...col, paddingTop: insets.top + 6, paddingHorizontal: S.gutter, paddingBottom: insets.bottom + 48 }}>
        <Row style={{ height: 48, gap: 10 }}>
          <BackBtn onPress={back} />
          <View style={{ flex: 1 }} />
          {w && (w.sides[0].test || w.sides[1].test) ? <Badge text="Test war" color={GOLD} /> : null}
        </Row>
        {!key ? <ErrorLine msg="That isn't a war address." />
          : s.status === 'loading' ? (<View><Bone w="100%" h={300} r={28} /><View style={{ height: 18 }} /><SkeletonRows n={4} square /></View>)
          : s.status === 'error' ? <ErrorLine msg={s.error} onRetry={() => setN((x) => x + 1)} />
          : s.status === 'missing' ? (
            <Pending art={ART.tileWar} title="No war here" body="Its record may be closed." action="All wars" onAction={() => router.replace('/war' as Href)} />
          ) : w ? <WarBody w={w} now={now} nameOf={nameOf} /> : null}
      </ScrollView>
    </View>
  );
}

function WarBody({ w, now, nameOf }: { w: WarPage; now: number; nameOf: (k: PublicKey) => string }) {
  const [A, B] = w.sides;
  const live = w.status === 1, settled = w.status === 2;
  // war trades close only at the bell, so the live score counts the open ones at the price now
  const px = usePoll(() => (live ? readPrices() : Promise.resolve({} as Record<string, number>)), 3000, [live]);
  const priceOf = (t: WarTrade) => (live && px.status === 'ready' ? px.data[t.coin] ?? null : null);
  const pnlNow = (t: WarTrade) => (t.open && t.entry !== null && t.notional !== null && t.dir !== null && t.lev !== null && priceOf(t) ? tradePnl({ side: t.dir, lev: t.lev, notional: t.notional, entry: t.entry }, priceOf(t)) : null);
  const ret = (i: 0 | 1) => { const s = w.sides[i]; return s.ret === null || !live ? s.ret : returnNow((s.ret * s.capital) / 10_000, w.trades.reduce((sum, t) => sum + (t.side === i ? pnlNow(t) ?? 0 : 0), 0), s.capital); };
  const [ra, rb] = [ret(0), ret(1)];
  const left = Math.max(0, w.endTs - now);
  const legacy = !w.pool;
  const winnerName = w.winner === 1 ? A.name : w.winner === 2 ? B.name : null;
  const { desk } = useLayout();
  const [proof, setProof] = useState(false);
  const stake = usd(w.pool && w.pool.stake ? w.pool.stake : w.stake);
  const head = live ? (left ? fmtLeft(left) : 'Final bell') : settled ? (w.winner === 3 ? 'It’s a tie' : `${winnerName} won`) : w.status === 0 ? (neverStarted(w, now) ? 'Never started' : 'Waiting for a yes') : WAR_STATUS[w.status] ?? 'War';
  const cols = legacy ? [] : [A, B];
  return (
    <>
      <Animated.View entering={FadeInDown.springify()}>
        <Big center size={desk ? 68 : live ? 76 : 44} style={{ fontVariant: ['tabular-nums'], marginTop: 4, marginBottom: 22 }}>{head}</Big>
        <SquadVersus us={A.crest} them={B.crest} usName={A.name} themName={B.name} usScore={ra !== null ? pct(ra) : undefined} themScore={rb !== null ? pct(rb) : undefined} />
        <View style={{ marginTop: 26 }}>
          <Facts size={26} items={[
            { k: w.status === 0 ? 'Pot, up to' : 'Pot', v: fmtUsd(2 * stake), color: GOLD },
            { k: 'Length', v: len(w.duration) },
            { k: 'Trades', v: String(w.trades.length) },
          ]} />
        </View>
      </Animated.View>

      {w.trades.length ? <SectionHead title="Trades" /> : null}
      {w.trades.map((t, i) => <TradeRow key={`${t.fireSig ?? i}`} t={t} squad={w.sides[t.side].name} now={priceOf(t)} pnlNow={pnlNow(t)} missed={t.onRecord && t.firedAt !== null && missedEntry({ entry: t.entry ?? 0, open: !!t.open, openedAt: t.firedAt }, now)} />)}
      {w.trades.some((t) => !t.onRecord) ? <Txt v="small" style={{ marginTop: 6 }}>Closed records show no prices.</Txt> : null}

      {/* who staked: the tickets, round 3 on */}
      {cols.some((x) => x.holders.length || x.enlisted) ? (
        <>
          <SectionHead title="Fighters" />
          <Row style={{ gap: 24, alignItems: 'flex-start' }}>{cols.map((side, i) => <Holders key={i} side={side} nameOf={nameOf} />)}</Row>
        </>
      ) : null}

      <View style={{ marginTop: 30 }}><Row><BigBtn title="See the proof" bg={C.s2} fg={C.ink} h={54} onPress={() => setProof(true)} /></Row></View>
      <Sheet open={proof} onClose={() => setProof(false)} title="On chain">
        {settled ? (
          <View style={{ marginBottom: 14 }}>
            {[A, B].map((side, i) => (
              <Row key={i} style={{ gap: 10, minHeight: 44 }}>
                <Txt v="label" lines={1} style={{ flex: 1, minWidth: 0 }}>{side.name}</Txt>
                <Txt v="label" color={(side.ret ?? 0) >= 0 ? C.up : C.down} style={{ fontVariant: ['tabular-nums'] }}>{side.ret !== null ? pct(side.ret) : '…'}</Txt>
                {side.payout !== null ? <Txt v="small" style={{ fontVariant: ['tabular-nums'], minWidth: 88, textAlign: 'right' }}>paid {fmtUsd(usd(side.payout))}</Txt> : null}
              </Row>
            ))}
            <Txt v="small" style={{ marginTop: 4 }}>Return is the trade score over the squad’s chest at the start. {legacy ? `Each captain staked ${fmtUsd(stake)} from the chest.` : 'Only enlisted members staked.'}</Txt>
          </View>
        ) : null}
        {w.trail.map((st, i) => (
          <Pressable key={`${st.sig}-${i}`} onPress={() => open(txLink(st.sig))} accessibilityRole="link" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, opacity: pressed ? 0.6 : 1 })}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Txt v="label" lines={2}>{st.what}</Txt>
              <Txt v="small">{hhmmss(st.at)} UTC{st.side !== null && !/declared|accepted|settled|voided|record/i.test(st.what) ? `, ${w.sides[st.side].name}` : ''}</Txt>
            </View>
            <Txt v="small" color={C.brandSoft}>{short(st.sig)} ↗</Txt>
          </Pressable>
        ))}
        {!w.trail.length ? <Txt v="small" style={{ paddingVertical: 12 }}>No transactions found.</Txt> : null}
        <Row style={{ marginTop: 12 }}><BigBtn title="Open in the explorer" bg={C.s2} fg={C.ink} h={54} onPress={() => open(accountLink(w.key.toBase58()))} /></Row>
      </Sheet>
    </>
  );
}

function Holders({ side, nameOf }: { side: WarSide; nameOf: (k: PublicKey) => string }) {
  const total = side.enlisted ?? 0;
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <Txt v="small" lines={1}>{side.name}</Txt>
      <Txt v="h2" style={{ fontVariant: ['tabular-nums'] }}>{fmtUsd(usd(total))}</Txt>
      {side.holders.slice(0, 8).map((h) => (
        <Row key={h.wallet.toBase58()} style={{ gap: 8, minHeight: 40 }}>
          <Txt v="label" lines={1} style={{ flex: 1, minWidth: 0 }}>{nameOf(h.wallet)}</Txt>
          <Txt v="small" style={{ fontVariant: ['tabular-nums'] }}>{total ? `${Math.round((h.amount * 100) / total)}%` : ''}</Txt>
        </Row>
      ))}
      {side.holders.length > 8 ? <Txt v="small">and {side.holders.length - 8} more</Txt> : null}
      {!side.holders.length && total ? <Txt v="small">Claimed</Txt> : null}
    </View>
  );
}

function TradeRow({ t, squad, now, pnlNow, missed }: { t: WarTrade; squad: string; /** While it's open: the price now and what it makes at it. */ now: number | null; pnlNow: number | null; missed: boolean }) {
  const up = t.dir === 1;
  const pending = t.open === true && t.entry === null && !missed;
  const end = t.exit ?? (t.open ? now : null), pnl = t.pnl ?? pnlNow;
  return (
    <Pressable onPress={() => (t.fireSig ? open(txLink(t.fireSig)) : undefined)} disabled={!t.fireSig} accessibilityRole="link"
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 76, opacity: pressed ? 0.7 : 1 })}>
      <CoinToken sym={t.coin} size={52} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt v="label" lines={1}>{t.dir === null ? t.coin : `${up ? 'Long' : 'Short'} ${t.coin}`}{t.lev ? ` ${t.lev}×` : ''}</Txt>
        <Txt v="small" lines={1} style={{ fontVariant: ['tabular-nums'] }}>{squad}{t.onRecord && t.entry !== null ? ` · ${fmtUsd(t.entry)}${end !== null ? ` → ${fmtUsd(end)}` : ''}` : ''}</Txt>
      </View>
      {pnl !== null && !pending && !missed ? <Txt v="h2" color={pnl > 0 ? C.up : pnl < 0 ? C.down : C.ink} style={{ fontVariant: ['tabular-nums'] }}>{fmtSquadScore(usd(pnl))}</Txt>
        : <Txt v="small">{missed ? 'Missed its price' : pending ? 'Next price' : t.open ? 'Live' : 'Closed'}</Txt>}
    </Pressable>
  );
}
