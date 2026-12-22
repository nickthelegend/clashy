// Shared on-chain plumbing for the duel, clan and tournament screens: the player's wallet (Privy on web), the player
// account, sponsored Solana and rollup sends with latency, readable errors, and the transaction strip.
// Players hold USDC only; the sponsor relay pays every fee and rent.
import idl from './idl.json';
import { ALREADY_DONE, programCode, programErrorText, relayText, stashWait } from './program-error';
import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Linking, Pressable, TextInput, View } from 'react-native';
import { PublicKey, type Transaction, Keypair } from '@solana/web3.js';
import { BN, IS_LOCAL_NET, NET, P, USDC_MINT, base, faucetUsdc, getSponsor, programs, sendSponsored, sendUsdc, usdcBalance } from './client';
import { useWallet } from './wallet';
import { Btn, Row, Txt } from '@/ui/kit';
import { C, FONT } from '@/ui/tokens';

export type Tx = { sig: string; layer: 'Solana' | 'Rollup'; label: string; ms: number; n?: number };
export const short = (s: string) => `${s.slice(0, 4)}…${s.slice(-4)}`;
export const explorer = (sig: string, layer: Tx['layer']) => (IS_LOCAL_NET || layer === 'Rollup'
  ? `https://explorer.solana.com/tx/${sig}?cluster=custom&customUrl=${encodeURIComponent(layer === 'Rollup' ? NET.er : NET.base)}`
  : `https://explorer.solana.com/tx/${sig}${/devnet/.test(NET.base) ? '?cluster=devnet' : ''}`);

/** Readable error: the Anchor error message or the failing program log, not web3's generic wrapper. */
export function errText(e: unknown): string {
  const plain = plainText(e);
  return relayText(plain) ?? programErrorText(plain, idl.errors) ?? plain;
}
/** True when a step failed only because the other phone (or the keeper) had already done it. */
export const alreadyDone = (e: unknown) => programCode(`${plainText(e)} ${(e as { message?: string })?.message ?? ''}`) === ALREADY_DONE;

function plainText(e: unknown): string {
  const x = e as { error?: { errorMessage?: string }; logs?: string[]; transactionLogs?: string[]; transactionMessage?: string; message?: string };
  if (x?.error?.errorMessage) return x.error.errorMessage;
  const logs = x?.logs ?? x?.transactionLogs ?? [];
  const hit = logs.find((l) => /Error Message:|failed:|insufficient/i.test(l));
  if (hit) return hit.replace(/^Program log: (AnchorError.*?Error Message: )?/, '');
  if (x?.transactionMessage) return x.transactionMessage;
  const first = String(x?.message ?? e).split('\n')[0];
  // a wallet error from the phone (MWA) gets the same plain wording as sign-in
  if (/TimeoutException|timed out waiting/i.test(first)) return 'The wallet took too long to answer. Try again.';
  return first.replace(/^(?:[a-z]+\.)+[A-Za-z]*(?:Exception|Error):\s*/, '');
}

export function useChain(foldLabels: string[] = []) {
  const wallet = useWallet();
  const signer = wallet.signer;
  const me: PublicKey | null = signer?.publicKey ?? null;
  const [sponsor, setSponsor] = useState<{ sponsor: PublicKey; faucet: boolean } | null>(null);
  /** USDC in the player's wallet (whole USDC). */
  const [bal, setBal] = useState<number | null>(null);
  const [hasPlayer, setHasPlayer] = useState(false);
  /** null until the first read: whether this wallet has picked a name (profile) and opened a Stash. */
  const [hasProfile, setHasProfile] = useState<boolean | null>(null);
  const [hasStash, setHasStash] = useState(false);
  const [txs, setTxs] = useState<Tx[]>([]);
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const progs = useMemo(() => (signer && sponsor ? programs(signer, sponsor.sponsor) : null), [signer, sponsor]);

  // the relay pays every fee: keep asking until it answers (it may come back after being offline)
  useEffect(() => {
    if (sponsor) return;
    let alive = true;
    const ask = () => getSponsor().then((s) => { if (alive) { setSponsor(s); setErr(undefined); } }).catch((e) => alive && setErr((e as Error).message));
    ask();
    const h = setInterval(ask, 5000);
    return () => { alive = false; clearInterval(h); };
  }, [sponsor]);

  // repeated labels (polling sends) fold into one row: latest signature, count, average latency
  const log = useCallback((t: Tx) => setTxs((x) => {
    const top = x[0];
    if (top && top.label === t.label && top.layer === t.layer && foldLabels.includes(t.label)) {
      const n = (top.n ?? 1) + 1;
      return [{ ...t, n, ms: Math.round((top.ms * (n - 1) + t.ms) / n) }, ...x.slice(1)];
    }
    return [t, ...x].slice(0, 30);
  }), [foldLabels.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps

  const onBase = useCallback(async (label: string, run: () => Promise<string>) => {
    const t0 = Date.now();
    const sig = await run();
    log({ sig, layer: 'Solana', label, ms: Date.now() - t0 });
    setTick((n) => n + 1);
    return sig;
  }, [log]);

  /** Rollup transaction, sponsored like every other one. `extra` co-signers (a MagicBlock session key) sign too. */
  const onEr = useCallback(async (label: string, builder: { transaction(): Promise<Transaction> }, extra: Keypair[] = []) => {
    if (!signer) throw new Error('Sign in first');
    const t0 = Date.now();
    const sig = await sendSponsored(await builder.transaction(), 'er', signer, extra);
    log({ sig, layer: 'Rollup', label, ms: Date.now() - t0 });
    setTick((n) => n + 1);
    return sig;
  }, [signer, log]);

  const guard = (name: string, fn: () => Promise<unknown>) => async () => {
    if (busy) return;
    setBusy(name); setErr(undefined);
    try { await fn(); Haptics.selectionAsync(); } catch (e) { setErr(errText(e)); } finally { setBusy(null); }
  };

  useEffect(() => {
    if (!me) return;
    let alive = true;
    const run = async () => {
      try {
        const [b, p, prof, st] = await Promise.all([usdcBalance(me), base.getAccountInfo(P.player(me)), base.getAccountInfo(P.profile(me)), base.getAccountInfo(P.stash(me))]);
        if (alive) { setBal(b); setHasPlayer(!!p); setHasProfile(!!prof); setHasStash(!!st); setErr((x) => (x?.startsWith(REACH) ? undefined : x)); }
      } catch (e) { if (alive) setErr(`${REACH} ${NET.label} right now (${plainNet((e as Error).message)}). Trying again…`); }
    };
    run();
    const h = setInterval(run, 3000);
    return () => { alive = false; clearInterval(h); };
  }, [me, tick]);

  /** Get started: test USDC from the local faucet (local fork only) and the player account (sponsored). */
  const setup = (need: number) => guard('setup', async () => {
    if (!me || !progs || !sponsor) return;
    if ((bal ?? 0) < need) {
      if (!sponsor.faucet) throw new Error(`Add at least ${need} USDC to ${me.toBase58()} to play`);
      await faucetUsdc(me, signer);
    }
    if (!hasPlayer) await onBase('Create player account', () => progs.base.methods.initPlayer().accountsPartial({ owner: me, payer: sponsor.sponsor }).rpc());
    setTick((n) => n + 1);
  });

  /** The Stash account, opened the first time it is needed: the relay doesn't pay for one in a player's first 10 minutes, so
   *  it can't be part of joining. Call before anything that saves, sets a goal or buys a stock. */
  const openStash = async () => {
    if (!me || !progs || !sponsor) throw new Error('The relay is offline; try again in a minute');
    if (hasStash || await base.getAccountInfo(P.stash(me))) return;
    try {
      await onBase('Open your Stash', () => progs.base.methods.openStash(new BN(0), '').accountsPartial({ owner: me, payer: sponsor.sponsor, usdcMint: USDC_MINT }).rpc());
    } catch (e) { throw new Error(stashWait((e as Error).message) ?? (e as Error).message); }
    setHasStash(true);
  };

  /** Joining Clashy: test USDC (local fork), then the player account, and the name and avatar. Sponsored. */
  const join = (name: string, avatar: number) => guard('join', async () => {
    if (!me || !progs || !sponsor) throw new Error('The relay is offline; try again in a minute');
    const handle = name.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,16}$/.test(handle)) throw new Error('Names are 3 to 16 characters: a-z, 0-9 and _');
    if (await base.getAccountInfo(P.handle(handle))) throw new Error(`@${handle} is taken`);
    if ((bal ?? 0) < 1 && sponsor.faucet) await faucetUsdc(me, signer);
    const pay = { payer: sponsor.sponsor };
    if (!hasPlayer) await onBase('Create player account', () => progs.base.methods.initPlayer().accountsPartial({ owner: me, ...pay }).rpc());
    if (!hasProfile) await onBase(`Claim @${handle}`, () => progs.base.methods.createProfile(handle, avatar).accountsPartial({ owner: me, ...pay, handle: P.handle(handle) }).rpc());
    setTick((n) => n + 1);
  });

  return {
    wallet, me, signer, sponsor: sponsor?.sponsor ?? null, faucet: !!sponsor?.faucet, progs, bal, hasPlayer, hasProfile, hasStash, txs, err, setErr, busy, guard,
    onBase, onEr, setup, join, openStash, tick, refresh: () => setTick((n) => n + 1),
  };
}

const field = { color: C.ink, ...FONT.medium, fontSize: 15, backgroundColor: C.s2, borderRadius: 12, paddingHorizontal: 12, height: 44 } as const;

/** Withdraw USDC to any Solana address (the sponsor pays the fee and the receiver's account rent). */
export function SendUsdc({ chain, onDone }: { chain: ReturnType<typeof useChain>; onDone: () => void }) {
  const { signer, bal, busy, guard, onBase, refresh } = chain;
  const [to, setTo] = useState('');
  const [amt, setAmt] = useState('');
  const send = guard('send', async () => {
    let dest: PublicKey;
    try { dest = new PublicKey(to.trim()); } catch { throw new Error('That is not a Solana address'); }
    const n = Number(amt);
    if (!(n > 0)) throw new Error('Enter an amount above 0');
    if (n > (bal ?? 0)) throw new Error(`You have ${(bal ?? 0).toFixed(2)} USDC`);
    await onBase(`Send ${n} USDC to ${short(dest.toBase58())}`, () => sendUsdc(signer!, dest, n));
    setTo(''); setAmt(''); refresh(); onDone();
  });
  return (
    <View style={{ marginTop: 12, gap: 8 }}>
      <TextInput value={to} onChangeText={setTo} placeholder="Solana address" placeholderTextColor={C.muted} autoCorrect={false} autoCapitalize="none" style={field} />
      <Row style={{ gap: 8 }}>
        <TextInput value={amt} onChangeText={setAmt} placeholder="USDC" placeholderTextColor={C.muted} keyboardType="decimal-pad" style={[field, { flex: 1 }]} />
        <Btn title="Max" kind="ghost" h={44} onPress={() => setAmt(String(Math.floor((bal ?? 0) * 100) / 100))} />
        <Btn title={busy === 'send' ? 'Sending…' : 'Send'} h={44} disabled={!!busy || !to || !amt} onPress={send} />
      </Row>
      <Txt v="small">USDC on Solana only. Fees are on Clashy.</Txt>
    </View>
  );
}

/** The player's wallet: sign in (Privy), USDC balance, get started. `need` is the USDC this screen needs. */
export function WalletCard({ chain, need = 1 }: { chain: ReturnType<typeof useChain>; need?: number }) {
  const { wallet, me, bal, hasPlayer, busy, setup, faucet, sponsor } = chain;
  const [sending, setSending] = useState(false);
  const ready = hasPlayer && (bal ?? 0) >= need;
  if (wallet.status === 'setup' || wallet.status === 'error') {
    return <View><Txt v="label">Setup required</Txt><Txt v="small" style={{ marginTop: 4 }}>{wallet.error}</Txt></View>;
  }
  if (wallet.status === 'out') {
    return (
      <View style={{ gap: 10 }}>
        <Btn title="Sign in" h={58} onPress={() => wallet.login?.()} />
        {wallet.error ? <Txt v="small" color="#FF8A8A" style={{ textAlign: 'center' }}>{wallet.error}</Txt> : <Txt v="small" style={{ textAlign: 'center' }}>{wallet.signInHint ?? 'Email or Google'}. No SOL needed.</Txt>}
      </View>
    );
  }
  if (!me) return <Txt v="small" style={{ textAlign: 'center' }}>{wallet.status === 'creating' ? 'Making your Clashy wallet…' : 'Loading your wallet…'}</Txt>;
  const links: [string, () => void][] = [];
  if (wallet.addFunds) links.push(['Add USDC', wallet.addFunds]);
  if ((bal ?? 0) > 0) links.push([sending ? 'Close' : 'Send USDC', () => setSending((v) => !v)]);
  links.push(['Explorer', () => void Linking.openURL(`https://explorer.solana.com/address/${me.toBase58()}${IS_LOCAL_NET ? `?cluster=custom&customUrl=${encodeURIComponent(NET.base)}` : ''}`)]);
  if (wallet.exportKey) links.push(['Export key', wallet.exportKey]);
  if (wallet.logout) links.push(['Sign out', wallet.logout]);
  return (
    <View>
      <Row style={{ justifyContent: 'space-between', gap: 12 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Txt v="label" lines={1}>{wallet.signer?.label}</Txt>
          <Txt v="small">{short(me.toBase58())}</Txt>
        </View>
        <Txt v="h2" style={{ fontVariant: ['tabular-nums'] }}>{bal === null ? '…' : `${bal.toFixed(2)} USDC`}</Txt>
      </Row>
      {!sponsor ? <Txt v="small" color="#FF8A8A" style={{ marginTop: 8 }}>The fee relay is offline. Actions wait until it is back.</Txt> : null}
      {!ready ? (
        <Btn
          title={busy === 'setup' ? 'Setting up…' : (bal ?? 0) < need ? (faucet ? 'Get 100 test USDC' : `Add ${need} USDC to start`) : 'Create player account'}
          h={54} style={{ marginTop: 14 }} disabled={!!busy || !sponsor || (!faucet && (bal ?? 0) < need)} onPress={setup(need)}
        />
      ) : null}
      {sending ? <SendUsdc chain={chain} onDone={() => setSending(false)} /> : null}
      <Row style={{ marginTop: 14, gap: 8, flexWrap: 'wrap' }}>
        {links.map(([t, go]) => (
          <Pressable key={t} onPress={go} accessibilityRole="button" style={({ pressed }) => ({ height: 44, borderRadius: 22, paddingHorizontal: 16, backgroundColor: C.s2, justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}><Txt v="label">{t}</Txt></Pressable>
        ))}
      </Row>
    </View>
  );
}

export function TxStrip({ txs }: { txs: Tx[] }) {
  return (
    <>
      <Txt v="h2" style={{ marginTop: 22, marginBottom: 8 }}>Transactions</Txt>
      {txs.length === 0 ? <Txt v="small">Your moves show up here.</Txt> : txs.map((t) => (
        <Pressable accessibilityRole="button" key={t.sig} onPress={() => Linking.openURL(explorer(t.sig, t.layer))} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: C.line }}>
          <View style={{ backgroundColor: t.layer === 'Rollup' ? 'rgba(171,159,242,0.18)' : C.s2, borderRadius: 7, paddingHorizontal: 7, paddingVertical: 3 }}><Txt v="small" color={t.layer === 'Rollup' ? C.brandSoft : C.ink} style={{ fontSize: 13 }}>{t.layer}</Txt></View>
          <View style={{ flex: 1 }}><Txt v="small" color={C.ink}>{t.label}{t.n ? ` ×${t.n}` : ''}</Txt><Txt v="small" style={{ fontSize: 13 }}>{short(t.sig)}</Txt></View>
          <Txt v="small" color={t.ms < 200 ? C.up : C.muted}>{t.n ? 'avg ' : ''}{t.ms} ms</Txt>
        </Pressable>
      ))}
    </>
  );
}

const REACH = 'Cannot reach';
/** The network failure in plain words, never a Java exception class. */
function plainNet(m: string) {
  if (/UnknownHost|resolve host/i.test(m)) return 'no DNS answer';
  if (/abort/i.test(m)) return 'the request was cancelled';
  if (/timeout|timed out/i.test(m)) return 'it timed out';
  return m.replace(/^(?:[a-z]+\.)+[A-Za-z]*(?:Exception|Error):\s*/, '').slice(0, 80);
}
