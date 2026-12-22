// The Stash: the savings side of Clashy. A USDC jar only you can open, with a goal; round-ups on every payment you
// make; a share of every win; real tokenized stocks (xStocks) bought and sold through Orca from the Stash, with the
// cost kept on chain; and the limits you set on yourself, which the program enforces on every stake.
import { router } from 'expo-router';
import { useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ComputeBudgetProgram, PublicKey, Transaction } from '@solana/web3.js';
import { Image } from 'expo-image';
import { BN, P, STASH_FEE_BPS, USDC, sendSponsored, treasuryOf, usdcAta, usdcPayIxs } from '@/chain/client';
import { errText, short, useChain } from '@/chain/useChain';
import { readPortfolio, readProfile, readStash, usePoll, usePrices } from '@/chain/social';
import { SHARE, STOCKS, createStockAtaIx, minSharesFor, minUsdcFor, swapAccounts, useStockBuys, type Stock } from '@/chain/stocks';
import { GlideMoney, Stagger } from '@/ui/motion';
import { ClayLoop } from '@/ui/clay';
import { Lottie } from '@/ui/lottie';
import { STOCK_ART } from '@/ui/feed';
import { ART, BackBtn, Btn, ErrorLine, Money, Row, Txt } from '@/ui/kit';
import { AmountSheet } from '@/ui/amount';
import { Sheet, SheetTile } from '@/ui/sheet';
import { useDeskColumn } from '@/ui/layout';
import { Head, Stat } from '@/ui/practice-kit';
import { BigBtn, SignInStage } from '@/ui/stage';
import { TourScroll, TourTarget, useScreenTour, useTourScroll } from '@/tour';
import { C, FONT, S, fmtUsd } from '@/ui/tokens';

const field = { color: C.ink, ...FONT.medium, fontSize: 16, backgroundColor: C.s2, borderRadius: 16, paddingHorizontal: 14, height: 52 } as const;

/** One row of a settings group: art, title, the current value, a chevron; opens that setting's drawer. */
const SetRow = ({ art, title, value, onPress }: { art: number; title: string; value: string; onPress: () => void }) => (
  <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 74, opacity: pressed ? 0.7 : 1 })}>
    <Image source={art} style={{ width: 52, height: 52 }} contentFit="contain" />
    <Txt v="label" style={{ flex: 1 }}>{title}</Txt>
    <Txt v="label" color={value === 'Off' ? C.muted : C.brandSoft}>{value}</Txt>
  </Pressable>
);
/** A selectable option row inside a drawer, with a check on the current choice. */
const Choice = ({ title, line, on, busy, onPress }: { title: string; line: string; on: boolean; busy?: boolean; onPress: () => void }) => (
  <Pressable accessibilityRole="button" onPress={onPress} disabled={busy} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 20, marginBottom: 8, backgroundColor: on ? '#2B2640' : pressed ? '#2A2A33' : C.s2, opacity: busy ? 0.6 : 1 })}>
    <View style={{ flex: 1 }}><Txt v="label">{title}</Txt><Txt v="small">{line}</Txt></View>
    <View style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: on ? C.brand : '#4A4A56', backgroundColor: on ? C.brand : 'transparent', alignItems: 'center', justifyContent: 'center' }}>{on ? <Text style={{ color: C.onBrand, ...FONT.bold, fontSize: 14 }}>✓</Text> : null}</View>
  </Pressable>
);
const Opt = ({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) => (
  <Pressable accessibilityRole="button" onPress={onPress} style={{ flex: 1, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? C.ink : C.s2 }}><Txt v="label" color={on ? '#000' : C.ink}>{label}</Txt></Pressable>
);

export default function StashScreen() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(720);
  const chain = useChain();
  const { me, progs, sponsor, bal, onBase, openStash, signer, wallet, hasProfile } = chain;
  const buys = useStockBuys();
  const stash = usePoll(() => (me ? readStash(me) : Promise.resolve(null)), 4000, [me?.toBase58(), chain.tick]);
  const profile = usePoll(() => (me ? readProfile(me) : Promise.resolve(null)), 5000, [me?.toBase58(), chain.tick]);
  const port = usePoll(() => (me ? readPortfolio(me) : Promise.resolve([])), 5000, [me?.toBase58(), chain.tick]);
  const prices = usePrices();
  const [busy, setBusy] = useState<string | null>(null);
  const [coin, setCoin] = useState(0);
  const [dropping, setDropping] = useState(false);
  const [amt, setAmt] = useState<{ kind: 'add' | 'out' | 'buy'; st?: Stock } | null>(null);
  const [pickStock, setPickStock] = useState(false);
  const after = () => { setCoin((c) => c + 1); setDropping(true); chain.refresh(); stash.reload(); port.reload(); };
  const [err, setErr] = useState<string>();
  const [payTo, setPayTo] = useState('');
  const [payAmt, setPayAmt] = useState('');
  const [goalAmt, setGoalAmt] = useState('');
  const [goalName, setGoalName] = useState('');
  type Panel = 'goal' | 'roundup' | 'wins' | 'limit' | 'break' | 'pay';
  const [panel, setPanel] = useState<Panel | null>(null);
  const [sell, setSell] = useState<Stock | null>(null);
  const s = stash.status === 'ready' ? stash.data : null;
  const prof = profile.status === 'ready' ? profile.data : null;
  const px = prices.status === 'ready' ? prices.data : {};
  const openPanel = (x: Panel) => { setErr(undefined); setPanel(x); };
  const run = (name: string, fn: () => Promise<unknown>) => async () => {
    if (busy) return;
    setBusy(name); setErr(undefined);
    try { await fn(); if (/^(save|buy|pay)/.test(name)) { setCoin((n) => n + 1); setDropping(true); } chain.refresh(); stash.reload(); port.reload(); profile.reload(); } catch (e) { setErr(errText(e)); } finally { setBusy(null); }
  };
  const save = (usdc: number) => run(`save${usdc}`, async () => {
    if ((bal ?? 0) < usdc) throw new Error(`Your wallet has ${(bal ?? 0).toFixed(2)} USDC`);
    await openStash();
    await onBase(`Save ${usdc} USDC`, () => progs!.base.methods.stashSave(new BN(usdc * USDC), 0).accountsPartial({ owner: me!, ownerUsdc: usdcAta(me!) }).rpc());
  });
  const takeOut = (usdc: number) => run(`out${usdc}`, async () => {
    await onBase(`Take ${usdc.toFixed(2)} USDC out`, () => progs!.base.methods.stashWithdraw(new BN(Math.round(usdc * USDC))).accountsPartial({ owner: me!, ownerUsdc: usdcAta(me!) }).rpc());
  });
  const buyNow = async (st: Stock, usdc: number) => {
    await openStash();
    const raw = Math.round(usdc * USDC);
    const pre = [ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), createStockAtaIx(sponsor!, me!, st)];
    const inStash = Math.round((s?.balance ?? 0) * USDC);
    if (inStash < raw) {
      if ((bal ?? 0) * USDC < raw - inStash) throw new Error(`Add ${((raw - inStash) / USDC).toFixed(2)} USDC first`);
      pre.push(await progs!.base.methods.stashSave(new BN(raw - inStash), 0).accountsPartial({ owner: me!, ownerUsdc: usdcAta(me!) }).instruction());
    }
    const min = await minSharesFor(st, raw - Math.floor((raw * STASH_FEE_BPS) / 10_000));
    const sw = await swapAccounts(me!, st, true);
    const treasury = await treasuryOf(progs!.base);
    await onBase(`Buy ${usdc} USDC of ${st.symbol}`, () => progs!.base.methods.stashInvest(new BN(raw), new BN(min))
      .accountsPartial({ treasury, owner: me!, payer: sponsor!, holding: P.holding(me!, new PublicKey(st.mint)), sw }).preInstructions(pre).rpc());
  };
  const sellAll = (st: Stock, shares: number) => run(`sell${st.symbol}`, async () => {
    const raw = Math.floor(shares * SHARE);
    const min = Math.floor(((await minUsdcFor(st, raw)) * (10_000 - STASH_FEE_BPS)) / 10_000);
    const sw = await swapAccounts(me!, st, false);
    const treasury = await treasuryOf(progs!.base);
    await onBase(`Sell ${st.symbol}`, () => progs!.base.methods.stashSell(new BN(raw), new BN(min))
      .accountsPartial({ treasury, owner: me!, payer: sponsor!, holding: P.holding(me!, new PublicKey(st.mint)), sw })
      .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 })]).rpc());
  });
  const setControls = (patch: { limit?: number; saveBps?: number; roundup?: number }) => run('limits', async () => {
    if (patch.saveBps || patch.roundup) await openStash();
    await onBase('Update your limits', () => progs!.base.methods.setLimits(new BN(Math.round((patch.limit ?? (prof!.pendingAt ? prof!.pendingLimit : prof!.dailyLimit)) * USDC)), patch.saveBps ?? prof!.saveBps, new BN(Math.round((patch.roundup ?? prof!.roundupStep) * USDC)))
      .accountsPartial({ owner: me! }).rpc());
  });
  const takeBreak = (days: number) => run('break', async () => {
    await onBase(`Take a ${days}-day break`, () => progs!.base.methods.takeBreak(new BN(days * 86_400)).accountsPartial({ owner: me! }).rpc());
  });
  const setGoal = run('goal', async () => {
    const g = Number(goalAmt);
    if (!(g > 0)) throw new Error('Enter a goal in USDC');
    await openStash();
    await onBase('Set your goal', () => progs!.base.methods.setGoal(new BN(Math.round(g * USDC)), goalName.trim().slice(0, 24)).accountsPartial({ owner: me! }).rpc());
    setGoalAmt(''); setGoalName(''); setPanel(null);
  });
  /** Pay anyone in USDC; the change up to your round-up step goes to the Stash in the same transaction. */
  const pay = run('pay', async () => {
    let to: PublicKey;
    try { to = new PublicKey(payTo.trim()); } catch { throw new Error('That is not a Solana address'); }
    const amt = Number(payAmt);
    if (!(amt > 0)) throw new Error('Enter an amount');
    const units = Math.round(amt * USDC);
    const step = Math.round((prof?.roundupStep ?? 0) * USDC);
    const roundup = step > 0 && units % step !== 0 ? step - (units % step) : 0;
    if ((units + roundup) / USDC > (bal ?? 0)) throw new Error(`You have ${(bal ?? 0).toFixed(2)} USDC`);
    if (roundup > 0) await openStash();
    const tx = new Transaction().add(...usdcPayIxs(sponsor!, me!, to, units));
    if (roundup > 0) tx.add(await progs!.base.methods.stashSave(new BN(roundup), 1).accountsPartial({ owner: me!, ownerUsdc: usdcAta(me!) }).instruction());
    await onBase(`Pay ${amt} USDC to ${short(to.toBase58())}${roundup ? ` · ${(roundup / USDC).toFixed(2)} round-up saved` : ''}`, () => sendSponsored(tx, 'base', signer!));
    setPayAmt(''); setPanel(null);
  });

  const goal = s?.goal ?? 0;
  const pct = goal > 0 ? Math.min(1, (s?.balance ?? 0) / goal) : 0;
  const invested = port.status === 'ready' ? port.data.reduce((a, x) => a + x.shares * (px[x.stock.symbol] ?? 0), 0) : 0;
  const stockProfit = port.status === 'ready' ? port.data.reduce((a, x) => a + (x.shares > 0 ? x.shares * (px[x.stock.symbol] ?? 0) - x.cost : 0), 0) : 0;
  const now = Date.now() / 1000;
  const stakedToday = prof && prof.day === Math.floor(now / 86_400) ? prof.stakedToday : 0;
  const ts = useTourScroll<ComponentRef<typeof ScrollView>>();
  useScreenTour('stash', !!me && hasProfile === true);

  return (
    <ScrollView ref={ts.ref} onScroll={ts.onScroll} scrollEventThrottle={16} style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ ...col, paddingTop: insets.top + 8, paddingHorizontal: S.gutter, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
      <TourScroll value={ts.scroller}>
      <Stagger>
      <Row style={{ height: 48 }}>
        <BackBtn onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
      </Row>

      {!me || hasProfile === false ? (
        <SignInStage loop="stash" title={wallet.status === 'out' ? 'Feed your Stash' : 'Name first'} action={wallet.status === 'out' ? 'Sign in' : 'Go to Home'} onPress={() => (wallet.status === 'out' ? wallet.login?.() : router.replace('/'))} />
      ) : (
        <>
          {/* the total, the way the best money apps lead: one big number, cents dimmed */}
          <View style={{ alignItems: 'center' }}>
            {dropping ? <View style={{ width: 220, height: 220, alignItems: 'center', justifyContent: 'center' }}><Lottie key={coin} name="coin" size={150} onDone={() => setDropping(false)} /></View>
              : <ClayLoop name="stash" size={220} />}
            <GlideMoney value={(s?.balance ?? 0) + invested} size={64} color={C.ink} centsColor={C.dim} style={FONT.bold} />
            {invested > 0 ? <Txt v="label" color={stockProfit >= 0 ? C.up : C.down} style={{ marginTop: 2 }}>{stockProfit >= 0 ? '+' : '−'}${Math.abs(stockProfit).toFixed(2)} on stocks</Txt> : null}
          </View>
          <TourTarget id="stash-actions" style={{ marginTop: 16 }}>
          <Row style={{ gap: 8 }}>
            <BigBtn title="Add" onPress={() => setAmt({ kind: 'add' })} />
            <BigBtn title="Take out" bg={C.s2} fg={C.ink} disabled={!s || s.balance <= 0} onPress={() => setAmt({ kind: 'out' })} />
            {buys !== false ? <BigBtn title="Invest" bg={C.s2} fg={C.ink} onPress={() => setPickStock(true)} /> : null}
          </Row>
          </TourTarget>
          {s ? (
            <Row style={{ gap: 8, marginTop: 24 }}>
              {[['Put in', s.savedManual], ['Round-ups', s.savedRoundup], ['From wins', s.savedWins]].map(([k, v]) => <Stat key={k as string} label={k as string} value={fmtUsd(v as number)} />)}
            </Row>
          ) : null}
          {err ? <ErrorLine msg={err} /> : null}

          {/* the goal */}
          <TourTarget id="stash-goal" style={{ marginTop: 22 }}>
          <Pressable accessibilityRole="button" onPress={() => openPanel('goal')} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: 28, padding: 18, minHeight: 116, backgroundColor: '#7BE495', transform: [{ scale: pressed ? 0.98 : 1 }] })}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ ...FONT.bold, fontSize: 26, letterSpacing: -1, color: '#06230F' }} numberOfLines={1}>{goal > 0 ? (s?.goalName || 'My goal') : 'Set a goal'}</Text>
              {goal > 0 ? (
                <>
                  <View style={{ height: 14, borderRadius: 7, backgroundColor: 'rgba(6,35,15,0.18)', overflow: 'hidden', marginTop: 10 }}><View style={{ width: `${pct * 100}%`, height: 14, backgroundColor: '#06230F', borderRadius: 7 }} /></View>
                  <Text style={{ ...FONT.semi, fontSize: 15, color: '#06230F', marginTop: 6, fontVariant: ['tabular-nums'] }}>{fmtUsd(s?.balance ?? 0)} of {fmtUsd(goal)}</Text>
                </>
              ) : null}
            </View>
            <Image source={ART.goal} style={{ width: 92, height: 92 }} contentFit="contain" />
          </Pressable>
          </TourTarget>

          {/* stocks */}
          <Head title="Stocks" right={buys === false ? 'Buy on mainnet' : undefined} />
          {STOCKS.map((st) => {
            const pos = port.status === 'ready' ? port.data.find((x) => x.stock.symbol === st.symbol) : undefined;
            const price = px[st.symbol];
            const held = !!pos && pos.shares > 0;
            const value = held && price ? pos!.shares * price : 0;
            const profit = held && pos!.cost > 0 ? value - pos!.cost : 0;
            return (
              <Row key={st.symbol} style={{ gap: 14, minHeight: 74 }}>
                <Pressable accessibilityRole="button" onPress={() => router.push(`/stock/${st.symbol}` as never)} style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                <Image source={STOCK_ART[st.symbol]} style={{ width: 52, height: 52 }} contentFit="contain" />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Txt v="label" lines={1}>{st.name}</Txt>
                  <Txt v="small" lines={1}>{held ? `${pos!.shares.toFixed(4)} shares` : price ? fmtUsd(price) : '…'}</Txt>
                </View>
                </Pressable>
                {held ? (
                  <Pressable accessibilityRole="button" onPress={() => setSell(st)} style={{ alignItems: 'flex-end', marginRight: 4 }}>
                    <Txt v="label">{fmtUsd(value)}</Txt>
                    <Txt v="small" color={profit >= 0 ? C.up : C.down} style={{ ...FONT.semi }}>{profit >= 0 ? '+' : '−'}{fmtUsd(Math.abs(profit))}</Txt>
                  </Pressable>
                ) : null}
                {buys !== false ? (
                  <Pressable accessibilityRole="button" onPress={() => setAmt({ kind: 'buy', st })} disabled={!!busy} style={({ pressed }) => ({ paddingHorizontal: 20, height: 44, borderRadius: 22, justifyContent: 'center', backgroundColor: C.s2, transform: [{ scale: pressed ? 0.95 : 1 }] })}>
                    <Txt v="label">Buy</Txt>
                  </Pressable>
                ) : null}
              </Row>
            );
          })}

          {/* automatic saving and your limits */}
          <Head title="Autopilot" />
          <TourTarget id="stash-autopilot">
          <View>
            <SetRow art={ART.roundup} title="Round-ups" value={(prof?.roundupStep ?? 0) > 0 ? `To next $${prof!.roundupStep}` : 'Off'} onPress={() => openPanel('roundup')} />
            <SetRow art={ART.spend} title="Pay someone" value="Pay" onPress={() => openPanel('pay')} />
            <SetRow art={ART.gift} title="Save from wins" value={(prof?.saveBps ?? 0) > 0 ? `${prof!.saveBps / 100}%` : 'Off'} onPress={() => openPanel('wins')} />
          </View>
          </TourTarget>
          <Head title="Your limits" />
          <TourTarget id="stash-limits">
          <View>
            <SetRow art={ART.limits} title="Daily limit" value={prof ? `${fmtUsd(stakedToday)} of ${fmtUsd(prof.dailyLimit)}` : '…'} onPress={() => openPanel('limit')} />
            <SetRow art={ART.breakMoon} title="Take a break" value={prof && prof.breakUntil > now ? `Until ${new Date(prof.breakUntil * 1000).toLocaleDateString()}` : 'Off'} onPress={() => openPanel('break')} />
          </View>
          </TourTarget>
        </>
      )}
      <AmountSheet open={amt?.kind === 'add'} onClose={() => setAmt(null)} title="Add to your Stash" sub={`You have $${(bal ?? 0).toFixed(2)}`} max={bal ?? 0} presets={[5, 10, 25]}
        confirm={(n) => `Save $${n.toFixed(2)}`} success="Saved to your Stash"
        onConfirm={async (n) => { await openStash(); await onBase(`Save ${n} USDC`, () => progs!.base.methods.stashSave(new BN(Math.round(n * USDC)), 0).accountsPartial({ owner: me!, ownerUsdc: usdcAta(me!) }).rpc()); after(); }} />
      <AmountSheet open={amt?.kind === 'out'} onClose={() => setAmt(null)} title="Take out" sub={`You have $${(s?.balance ?? 0).toFixed(2)}`} max={s?.balance ?? 0} presets={[5, 10]}
        confirm={(n) => `Take out $${n.toFixed(2)}`} success="Back in your wallet"
        onConfirm={async (n) => { await onBase(`Take ${n} USDC out`, () => progs!.base.methods.stashWithdraw(new BN(Math.round(n * USDC))).accountsPartial({ owner: me!, ownerUsdc: usdcAta(me!) }).rpc()); after(); }} />
      <AmountSheet open={amt?.kind === 'buy'} onClose={() => setAmt(null)} title={amt?.st ? `Buy ${amt.st.name}` : 'Buy'} sub={amt?.st ? `${amt.st.symbol} at ${px[amt.st.symbol] ? fmtUsd(px[amt.st.symbol]) : '…'}` : undefined}
        art={amt?.st ? <Image source={STOCK_ART[amt.st.symbol]} style={{ width: 80, height: 80 }} contentFit="contain" /> : undefined} min={1} max={(s?.balance ?? 0) + (bal ?? 0)} presets={[5, 10, 25]}
        confirm={(n) => `Buy $${n.toFixed(2)} of ${amt?.st?.symbol ?? ''}`} success={`You own more ${amt?.st?.name ?? ''}`} successSub="In your wallet"
        onConfirm={async (n) => { if (amt?.st) { await buyNow(amt.st, n); after(); } }} />
      <Sheet open={panel === 'goal'} onClose={() => setPanel(null)} title={goal > 0 ? 'Change your goal' : 'Set a goal'}>
        <View style={{ alignItems: 'center', marginBottom: 12 }}><Image source={ART.goal} style={{ width: 86, height: 86 }} contentFit="contain" /></View>
        <TextInput value={goalName} onChangeText={setGoalName} placeholder={s?.goalName || 'What for? A new phone'} placeholderTextColor={C.muted} maxLength={24} style={field} />
        <TextInput value={goalAmt} onChangeText={setGoalAmt} placeholder={goal > 0 ? `${goal} USDC` : 'How much? 200'} placeholderTextColor={C.muted} keyboardType="decimal-pad" style={[field, { marginTop: 8 }]} />
        <Row style={{ gap: 8, marginTop: 8 }}>{[50, 200, 500, 1000].map((n) => <Opt key={n} label={`$${n}`} on={goalAmt === String(n)} onPress={() => setGoalAmt(String(n))} />)}</Row>
        {err ? <ErrorLine msg={err} /> : null}
        <Btn title={busy === 'goal' ? 'Saving…' : 'Save goal'} style={{ marginTop: 14 }} disabled={!!busy || !goalAmt} onPress={async () => { await setGoal(); }} />
      </Sheet>
      <Sheet open={panel === 'roundup'} onClose={() => setPanel(null)} title="Round-ups">
        {[0, 1, 5].map((n) => <Choice key={n} title={n === 0 ? 'Off' : `Next $${n}`} line={n === 0 ? 'Exact amount' : `$3.40 → $${(n - 3.4 % n).toFixed(2)} saved`} on={(prof?.roundupStep ?? 0) === n} busy={busy === 'limits'} onPress={setControls({ roundup: n })} />)}
        {err ? <ErrorLine msg={err} /> : null}
      </Sheet>
      <Sheet open={panel === 'wins'} onClose={() => setPanel(null)} title="Save from wins">
        {[0, 1000, 2500, 5000].map((b) => <Choice key={b} title={b === 0 ? 'Off' : `${b / 100}% of wins`} line={b === 0 ? 'All to wallet' : `$10 win → $${(10 * b / 10_000).toFixed(2)} saved`} on={(prof?.saveBps ?? 0) === b} busy={busy === 'limits'} onPress={setControls({ saveBps: b })} />)}
        {err ? <ErrorLine msg={err} /> : null}
      </Sheet>
      <Sheet open={panel === 'limit'} onClose={() => setPanel(null)} title="Daily stake limit">
        {prof?.pendingAt ? <Txt v="small" style={{ marginBottom: 12 }}>{`${fmtUsd(prof.pendingLimit)} from ${new Date(prof.pendingAt * 1000).toLocaleString()}`}</Txt> : null}
        {[10, 25, 50, 100].map((n) => <Choice key={n} title={`$${n} a day`} line={prof && n < prof.dailyLimit ? 'Applies now' : prof && n > prof.dailyLimit ? 'Applies in 24 hours' : 'Your limit'} on={prof?.dailyLimit === n} busy={busy === 'limits'} onPress={setControls({ limit: n })} />)}
        {err ? <ErrorLine msg={err} /> : null}
      </Sheet>
      <Sheet open={panel === 'break'} onClose={() => setPanel(null)} title="Take a break">
        <Txt v="small" style={{ marginBottom: 12 }}>Stops every stake. Can't be shortened.</Txt>
        {prof && prof.breakUntil > now ? <Txt v="label" color={C.up} style={{ marginBottom: 10 }}>On a break until {new Date(prof.breakUntil * 1000).toLocaleString()}</Txt> : null}
        {[1, 7, 30].map((d) => <Choice key={d} title={`${d} day${d > 1 ? 's' : ''}`} line={`Until ${new Date((now + d * 86_400) * 1000).toLocaleDateString()}`} on={false} busy={busy === 'break'} onPress={takeBreak(d)} />)}
        {err ? <ErrorLine msg={err} /> : null}
      </Sheet>
      <Sheet open={panel === 'pay'} onClose={() => setPanel(null)} title="Pay someone">
        <Txt v="small" style={{ marginBottom: 12 }}>{(prof?.roundupStep ?? 0) > 0 ? `Round-up to next $${prof!.roundupStep}` : 'Round-ups off'}</Txt>
        <TextInput value={payTo} onChangeText={setPayTo} placeholder="Solana address" placeholderTextColor={C.muted} autoCapitalize="none" autoCorrect={false} style={field} />
        <TextInput value={payAmt} onChangeText={setPayAmt} placeholder="Amount in USDC" placeholderTextColor={C.muted} keyboardType="decimal-pad" style={[field, { marginTop: 8 }]} />
        {err ? <ErrorLine msg={err} /> : null}
        <Btn title={busy === 'pay' ? 'Paying…' : 'Pay'} style={{ marginTop: 14 }} disabled={!!busy || !payTo || !payAmt} onPress={pay} />
      </Sheet>
      <Sheet open={!!sell} onClose={() => setSell(null)} title={sell ? `Sell ${sell.name}` : 'Sell'}>
        {sell ? (() => {
          const pos = port.status === 'ready' ? port.data.find((x) => x.stock.symbol === sell.symbol) : undefined;
          const value = pos && px[sell.symbol] ? pos.shares * px[sell.symbol] : 0;
          return (
            <>
              <View style={{ alignItems: 'center' }}>
                <Image source={STOCK_ART[sell.symbol]} style={{ width: 80, height: 80 }} contentFit="contain" />
                <Money value={value} size={40} />
                <Txt v="small">You paid {fmtUsd(pos?.cost ?? 0)}</Txt>
              </View>
              {err ? <ErrorLine msg={err} /> : null}
              <Btn title={busy === `sell${sell.symbol}` ? 'Selling…' : 'Sell to Stash'} h={60} style={{ marginTop: 16 }} disabled={!!busy || !pos} onPress={async () => { if (pos) { await sellAll(sell, pos.shares)(); setSell(null); } }} />
            </>
          );
        })() : null}
      </Sheet>
      <Sheet open={pickStock} onClose={() => setPickStock(false)} title="Invest in">
        {STOCKS.map((st) => (
          <SheetTile key={st.symbol} art={<Image source={STOCK_ART[st.symbol]} style={{ width: 50, height: 50 }} contentFit="contain" />} title={st.name} line={px[st.symbol] ? fmtUsd(px[st.symbol]) : '…'}
            onPress={() => { setPickStock(false); setTimeout(() => setAmt({ kind: 'buy', st }), 260); }} />
        ))}
      </Sheet>
      </Stagger>
      </TourScroll>
    </ScrollView>
  );
}
