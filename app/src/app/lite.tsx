// Mainnet Lite: a 1v1 clash with real money and nothing held by Clashy. Each player's leg is their own Phoenix
// SOL-PERP order, built unsigned by the Mainnet Lite server, signed by the player's own wallet and read back from the
// chain to score the clash. No pot: the win is Elo and trophies. Every number here comes from the server's chain reads.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Buffer } from 'buffer';
import { Transaction, VersionedTransaction } from '@solana/web3.js';
import { useWallet } from '@/chain/walletCore';
import { LITE_URL, NO_POT, clashLine, liteApi, liteStep, type LiteClash, type LiteCluster, type LiteTrader } from '@/chain/mainnet-lite';
import { BackBtn, Btn, Chips, ErrorLine, Row, Txt } from '@/ui/kit';
import { useDeskColumn } from '@/ui/layout';
import { C, FONT, S } from '@/ui/tokens';

const CARD = '#0E0E13';
const SAVED = 'clashy:lite:clash';
const short = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;
type Health = { cluster: LiteCluster; genesis: string; builder: string | null };
type Built = { tx: string; genesis?: string };
type Board = { wallet: string; elo: number; trophies: number; wins: number; losses: number; ties: number }[];

function Card({ title, children, delay = 0 }: { title: string; children: React.ReactNode; delay?: number }) {
  return (
    <Animated.View entering={FadeInDown.delay(delay).duration(320)} style={{ backgroundColor: CARD, borderRadius: 24, padding: 16, marginTop: 14 }}>
      <Text style={{ ...FONT.semi, fontSize: 12.5, letterSpacing: 0.6, textTransform: 'uppercase', color: C.dim, marginBottom: 10 }}>{title}</Text>
      {children}
    </Animated.View>
  );
}
function Line({ k, v, href }: { k: string; v: string; href?: string }) {
  return (
    <Pressable disabled={!href} onPress={() => href && Linking.openURL(href)} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 7, gap: 12 }}>
      <Txt v="small" style={{ flexShrink: 1 }}>{k}</Txt>
      <Text style={{ ...FONT.semi, fontSize: 14, color: href ? C.brandSoft : C.ink, fontVariant: ['tabular-nums'], flexShrink: 1 }} numberOfLines={1}>{v}</Text>
    </Pressable>
  );
}

export default function MainnetLite() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(720);
  const wallet = useWallet();
  const me = wallet.signer?.publicKey.toBase58() ?? null;
  const [health, setHealth] = useState<Health | null>(null);
  const [trader, setTrader] = useState<LiteTrader | null>(null);
  const [clash, setClash] = useState<LiteClash | null>(null);
  const [board, setBoard] = useState<Board>([]);
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState<string | null>(null);
  const [side, setSide] = useState<'long' | 'short'>('long');
  const [windowSecs, setWindowSecs] = useState<'120' | '300'>('120');
  const [usd, setUsd] = useState<'10' | '25'>('10');
  const [code, setCode] = useState('');
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  const refresh = useCallback(async () => {
    if (!LITE_URL) return;
    try {
      const h = await liteApi<Health>('GET', '/lite/health');
      setHealth(h);
      setBoard((await liteApi<Board>('GET', '/lite/leaderboard')).slice(0, 5));
      if (me) setTrader(await liteApi<LiteTrader>('GET', `/lite/trader?wallet=${me}`));
      const id = await AsyncStorage.getItem(SAVED);
      if (id) setClash(await liteApi<LiteClash>('GET', `/lite/clash/${id}`));
      setErr(undefined);
    } catch (e) { setErr((e as Error).message); }
  }, [me]);
  useEffect(() => {
    const first = setTimeout(() => void refresh(), 0);
    const h = setInterval(() => { setNow(Math.floor(Date.now() / 1000)); void refresh(); }, 3000);
    return () => { clearTimeout(first); clearInterval(h); };
  }, [refresh]);

  const step = liteStep({ server: LITE_URL, cluster: health?.cluster ?? null, wallet: wallet.signer ? { kind: wallet.signer.kind } : null, trader });
  const where = health ? (health.cluster === 'mainnet' ? 'Solana mainnet' : 'Local mainnet fork') : LITE_URL ? 'Connecting…' : 'Not set up';

  /** The player's wallet signs the server's unsigned transaction; the server forwards it to its cluster. */
  const signAndSend = async (b64: string, forward = true) => {
    const s = wallet.signer!;
    const vt = VersionedTransaction.deserialize(Buffer.from(b64, 'base64'));
    const raw = vt.version === 'legacy'
      ? (await s.signTransaction(Transaction.from(Buffer.from(b64, 'base64')))).serialize({ requireAllSignatures: false })
      : (await s.signVersioned(vt)).serialize();
    const tx = Buffer.from(raw).toString('base64');
    if (!forward) return tx;
    return (await liteApi<{ signature: string }>('POST', '/lite/send', { tx })).signature;
  };
  /** The leg is recorded once the cluster has confirmed it: retry while the server can't find it yet. */
  const record = async (path: string, body: object) => {
    for (let i = 0; ; i++) {
      try { return await liteApi<LiteClash>('POST', path, body); } catch (e) {
        if ((e as { code?: string }).code !== 'not-found' || i >= 20) throw e;
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
  };
  const run = (label: string, fn: () => Promise<void>) => async () => {
    setBusy(label); setErr(undefined);
    try { await fn(); await refresh(); } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  };

  const register = run('register', async () => {
    const built = await liteApi<Built>('POST', '/lite/register', { wallet: me });
    await liteApi('POST', '/lite/register/send', { wallet: me, tx: await signAndSend(built.tx, false) });
  });
  const deposit = run('deposit', async () => { await signAndSend((await liteApi<Built>('POST', '/lite/deposit', { wallet: me, usd: Number(usd) })).tx); });
  const create = run('create', async () => {
    const c = await liteApi<LiteClash>('POST', '/lite/clash', { wallet: me, side, windowSecs: Number(windowSecs), usd: Number(usd) });
    await AsyncStorage.setItem(SAVED, c.id); setClash(c);
  });
  const join = run('join', async () => {
    const c = await liteApi<LiteClash>('POST', `/lite/clash/${code.trim()}/join`, { wallet: me });
    await AsyncStorage.setItem(SAVED, c.id); setClash(c);
  });
  const leg = (action: 'open' | 'close') => run(action, async () => {
    const built = await liteApi<Built>('GET', `/lite/clash/${clash!.id}/leg-tx?wallet=${me}&action=${action}`);
    const signature = await signAndSend(built.tx);
    setClash(await record(`/lite/clash/${clash!.id}/leg`, { wallet: me, action, signature, genesis: built.genesis }));
  });
  const receipt = run('receipt', async () => {
    const built = await liteApi<Built>('GET', `/lite/clash/${clash!.id}/receipt-tx?wallet=${me}`);
    const signature = await signAndSend(built.tx);
    setClash(await record(`/lite/clash/${clash!.id}/receipt`, { wallet: me, signature, genesis: built.genesis }));
  });
  const leave = async () => { await AsyncStorage.removeItem(SAVED); setClash(null); };

  const seat = clash && me ? clash.seats.find((s) => s.wallet === me) : undefined;
  const live = !!clash && clash.startsAt !== null && clash.endsAt !== null && !clash.result;
  const mine = (w: string) => (w === me ? 'You' : short(w));

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ ...col, paddingTop: insets.top + 6, paddingHorizontal: S.gutter, paddingBottom: insets.bottom + 40 }}>
      <Row style={{ gap: 10, marginBottom: 8 }}>
        <BackBtn onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
      </Row>
      <Text style={{ ...FONT.bold, fontSize: 32, letterSpacing: -1, color: C.ink }}>Mainnet Lite</Text>
      <Txt v="small" style={{ marginTop: 4 }}>{where} · your wallet, your position, nothing held by us</Txt>
      {err ? <ErrorLine msg={err} onRetry={() => void refresh()} /> : null}

      <Card title="The rule">
        <Txt v="body" style={{ lineHeight: 21 }}>{NO_POT}</Txt>
        <Txt v="small" style={{ marginTop: 8, lineHeight: 18 }}>Each leg is your own Phoenix SOL-PERP order, signed by your wallet. Both players trade the same window, one long and one short; the server reads both fills from the chain and the better % return wins. Fees are Phoenix&apos;s, paid from your margin.</Txt>
      </Card>

      <Card title="Your trader" delay={60}>
        <Txt v="h2">{step.title}</Txt>
        <Txt v="small" style={{ marginTop: 6, lineHeight: 18 }}>{step.body}</Txt>
        {step.key === 'connect' && wallet.login ? <Btn title="Sign in" kind="white" h={48} style={{ marginTop: 12 }} onPress={() => wallet.login?.()} /> : null}
        {step.key === 'register' ? <Btn title={busy === 'register' ? 'Waiting for your wallet…' : 'Register on Phoenix'} disabled={!!busy} style={{ marginTop: 12 }} onPress={register} /> : null}
        {step.key === 'deposit' || step.key === 'ready' ? (
          <>
            {trader?.collateralUsd !== undefined ? <Line k="Phoenix margin" v={`${trader.collateralUsd.toFixed(2)} USDC`} /> : null}
            <Chips items={[{ key: '10', label: '10 USDC' }, { key: '25', label: '25 USDC' }]} value={usd} onChange={setUsd} />
            <Btn title={busy === 'deposit' ? 'Waiting for your wallet…' : `Add ${usd} USDC margin`} kind={step.key === 'ready' ? 'ghost' : 'brand'} h={step.key === 'ready' ? 38 : 48} disabled={!!busy} onPress={deposit} />
          </>
        ) : null}
      </Card>

      {step.key === 'ready' ? (
        <Card title={clash ? `Clash ${clash.id}` : 'Clash'} delay={120}>
          {!clash ? (
            <>
              <Chips items={[{ key: 'long', label: 'Long' }, { key: 'short', label: 'Short' }]} value={side} onChange={setSide} />
              <Chips items={[{ key: '120', label: '2 min' }, { key: '300', label: '5 min' }]} value={windowSecs} onChange={setWindowSecs} />
              <Btn title={busy === 'create' ? 'Starting…' : `Start a ${usd} USD SOL clash`} kind={side === 'long' ? 'long' : 'short'} disabled={!!busy} onPress={create} />
              <Row style={{ gap: 8, marginTop: 12 }}>
                <TextInput value={code} onChangeText={setCode} placeholder="Rival's code" placeholderTextColor={C.dim} autoCapitalize="none" autoCorrect={false}
                  style={{ flex: 1, minWidth: 0, height: 44, borderRadius: 12, backgroundColor: C.s2, color: C.ink, paddingHorizontal: 12, ...FONT.medium, fontSize: 15 }} />
                <Btn title="Join" kind="white" h={44} disabled={!!busy || code.trim().length < 4} onPress={join} />
              </Row>
            </>
          ) : (
            <>
              <Txt v="body" style={{ lineHeight: 21 }}>{me ? clashLine(clash, me, now) : ''}</Txt>
              {clash.seats.map((s) => (
                <Line key={s.wallet} k={`${mine(s.wallet)} · ${s.side}`} v={s.close ? 'Closed' : s.open ? `Open · ${s.open.baseLots} lots` : 'No leg yet'} />
              ))}
              {clash.result?.returns.map((r) => <Line key={r.wallet} k={`${mine(r.wallet)} return`} v={r.returnBps === null ? 'No closed leg' : `${(r.returnBps / 100).toFixed(2)}%`} />)}
              {live && seat && !seat.open && clash.endsAt! > now ? <Btn title={busy === 'open' ? 'Waiting for your wallet…' : `Open my ${seat.side}`} kind={seat.side === 'long' ? 'long' : 'short'} disabled={!!busy} style={{ marginTop: 10 }} onPress={leg('open')} /> : null}
              {live && seat?.open && !seat.close ? <Btn title={busy === 'close' ? 'Waiting for your wallet…' : 'Close my leg'} kind="white" disabled={!!busy} style={{ marginTop: 10 }} onPress={leg('close')} /> : null}
              {clash.result && !clash.receipts.some((r) => r.wallet === me) ? <Btn title={busy === 'receipt' ? 'Waiting for your wallet…' : 'Save a receipt on chain (optional, you pay the fee)'} kind="ghost" h={38} disabled={!!busy} style={{ marginTop: 10 }} onPress={receipt} /> : null}
              {clash.receipts.map((r) => <Line key={r.signature} k={`Receipt by ${mine(r.wallet)}`} v={short(r.signature)} />)}
              <Pressable onPress={() => void leave()} style={{ alignItems: 'center', paddingTop: 12 }}><Txt v="small" color={C.brandSoft}>{clash.result ? 'New clash' : 'Leave this screen’s clash'}</Txt></Pressable>
            </>
          )}
        </Card>
      ) : null}

      <Card title="Leaderboard · Elo and trophies" delay={180}>
        {board.length === 0 ? <Txt v="small">No scored Mainnet Lite clashes yet.</Txt> : board.map((r, i) => (
          <Line key={r.wallet} k={`${i + 1}. ${mine(r.wallet)}`} v={`${r.elo} Elo · ${r.trophies} trophies · ${r.wins}-${r.losses}-${r.ties}`} />
        ))}
      </Card>
      <View style={{ height: 8 }} />
    </ScrollView>
  );
}
