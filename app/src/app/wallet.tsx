// Wallet: the player's Privy wallet. It holds USDC only; Clashy's sponsor pays every network fee, so there is never
// SOL to buy. One big balance, Add / Send / Receive as round actions that open bottom drawers, the wallet's real USDC
// history from the chain, and the account rows (explorer, export key, sign out).
import { router, useLocalSearchParams } from 'expo-router';
import { Image } from 'expo-image';
import React, { useEffect, useState, type ComponentRef } from 'react';
import { Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IS_LOCAL_NET, IS_MAINNET, NET, PROGRAM_ID, USDC, base, faucetUsdc, usdcAta } from '@/chain/client';
import { SendUsdc, WalletCard, useChain } from '@/chain/useChain';
import { GlideMoney, Stagger } from '@/ui/motion';
import { useDeskColumn } from '@/ui/layout';
import { EmptyCard } from '@/ui/practice-kit';
import { SignInStage } from '@/ui/stage';
import { TourScroll, TourTarget, useScreenTour, useTourScroll } from '@/tour';
import { ART, BackBtn, Bone, ErrorLine, Row, SkeletonRows, Txt } from '@/ui/kit';
import { prepareCaptureWallet } from '@/games/kit/venue-round';
import { ArrowDown, ArrowUp, Plus } from '@/ui/icons';
import { Sheet } from '@/ui/sheet';
import { DepositSheet } from '@/ui/deposit';
import { C, FONT, S } from '@/ui/tokens';

type Move = { sig: string; at: number; delta: number; game: boolean; what: string | null };
const explorerTx = (sig: string) => `https://explorer.solana.com/tx/${sig}${IS_LOCAL_NET ? `?cluster=custom&customUrl=${encodeURIComponent(NET.base)}` : ''}`;

/** The last USDC moves of this wallet's USDC account, from the chain (token balance before/after each transaction). */
async function history(owner: import('@solana/web3.js').PublicKey): Promise<Move[]> {
  const ata = usdcAta(owner);
  const sigs = await base.getSignaturesForAddress(ata, { limit: 12 });
  const txs = await Promise.all(sigs.map((s) => base.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' }).catch(() => null)));
  return txs.flatMap((tx, i) => {
    if (!tx?.meta) return [];
    const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
    const idx = keys.indexOf(ata.toBase58());
    const amt = (list: typeof tx.meta.preTokenBalances) => Number(list?.find((b) => b.accountIndex === idx)?.uiTokenAmount.amount ?? 0);
    const delta = (amt(tx.meta.postTokenBalances) - amt(tx.meta.preTokenBalances)) / USDC;
    if (!delta) return [];
    const logs = (tx.meta.logMessages ?? []).join('\n');
    const what = /Instruction: StashInvest/.test(logs) ? 'Invested from the Stash' : /Instruction: StashSave/.test(logs) ? (/Instruction: TransferChecked/.test(logs) ? 'Paid · round-up saved' : 'Saved to the Stash')
      : /Instruction: StashWithdraw/.test(logs) ? 'Taken out of the Stash' : /Instruction: (DepositChest|WithdrawChest)/.test(logs) ? (delta < 0 ? 'Into the squad chest' : 'Out of the squad chest') : null;
    return [{ sig: sigs[i].signature, at: (sigs[i].blockTime ?? 0) * 1000, delta, game: keys.includes(PROGRAM_ID.toBase58()), what }];
  });
}

function Action({ label, icon, onPress, disabled, tint = C.s2 }: { label: string; icon: React.ReactNode; onPress: () => void; disabled?: boolean; tint?: string }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled} style={({ pressed }) => ({ flex: 1, alignItems: 'center', gap: 8, opacity: disabled ? 0.4 : 1, transform: [{ scale: pressed ? 0.94 : 1 }] })}>
      <View style={{ width: 68, height: 68, borderRadius: 24, backgroundColor: tint, alignItems: 'center', justifyContent: 'center' }}>{icon}</View>
      <Txt v="label">{label}</Txt>
    </Pressable>
  );
}

function SettingRow({ label, onPress, danger }: { label: string; onPress: () => void; danger?: boolean }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', height: 58, opacity: pressed ? 0.6 : 1 })}>
      <Txt v="label" color={danger ? C.down : C.ink} style={{ flex: 1 }}>{label}</Txt>
    </Pressable>
  );
}

const what = (m: Move) => m.what ?? (m.game ? (m.delta < 0 ? 'Played a game' : 'Back from a game') : m.delta < 0 ? 'Sent' : 'Received');

export default function Wallet() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(720);
  const chain = useChain();
  const { wallet, me, bal, busy, guard, faucet, err, tick, refresh } = chain;
  const [moves, setMoves] = useState<Move[] | null>(null);
  const [forkReady, setForkReady] = useState(false);
  const [sending, setSending] = useState(false);
  const { deposit } = useLocalSearchParams<{ deposit?: string }>();
  const [receiving, setReceiving] = useState(deposit === '1');

  useEffect(() => {
    if (!me) return;
    let alive = true;
    history(me).then((m) => alive && setMoves(m)).catch(() => alive && setMoves([]));
    return () => { alive = false; };
  }, [me, tick, bal]);

  const ts = useTourScroll<ComponentRef<typeof ScrollView>>();
  useScreenTour('wallet', !!me && moves !== null);

  const getTest = guard('faucet', async () => { await faucetUsdc(me!, wallet.signer); refresh(); });
  const explorer = () => me && Linking.openURL(`https://explorer.solana.com/address/${me.toBase58()}${IS_LOCAL_NET ? `?cluster=custom&customUrl=${encodeURIComponent(NET.base)}` : ''}`);

  return (
    <ScrollView ref={ts.ref} onScroll={ts.onScroll} scrollEventThrottle={16} style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ ...col, paddingTop: insets.top + 8, paddingHorizontal: S.gutter, paddingBottom: insets.bottom + 30 }}>
      <TourScroll value={ts.scroller}>
      <Stagger>
      <Row style={{ gap: 10 }}><BackBtn onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} /></Row>

      {!me ? (
        <SignInStage loop="spend" title="Your wallet" note={IS_MAINNET ? undefined : 'Test USDC'} reserve={390}><WalletCard chain={chain} need={0} /></SignInStage>
      ) : (
        <>
          <TourTarget id="wallet-balance" style={{ marginTop: 8 }}>
          <View style={{ alignItems: 'center' }}>
            {bal == null ? <Bone w={220} h={72} r={18} /> : <GlideMoney value={bal} size={72} color={C.ink} centsColor={C.dim} style={FONT.bold} />}
            <Row style={{ gap: 8, marginTop: 8 }}>
              <Image source={ART.logoUSDC} style={{ width: 22, height: 22, borderRadius: 11 }} contentFit="cover" />
              <Txt v="label" color={C.muted}>{IS_MAINNET ? 'USDC' : 'Test USDC'}</Txt>
            </Row>
          </View>
          </TourTarget>

          <TourTarget id="wallet-actions" style={{ marginTop: 26, marginBottom: 6 }}>
          <Row>
            {wallet.addFunds ? <Action label="Add" tint={C.up} icon={<Plus color="#04120A" />} onPress={wallet.addFunds} />
              : faucet ? <Action label={busy === 'faucet' ? 'Adding…' : 'Test USDC'} tint={C.up} icon={<Plus color="#04120A" />} disabled={!!busy} onPress={getTest} /> : null}
            <Action label="Send" icon={<ArrowUp />} disabled={!bal} onPress={() => setSending(true)} />
            <Action label="Deposit" icon={<ArrowDown />} onPress={() => setReceiving(true)} />
          </Row>
          </TourTarget>
          {IS_LOCAL_NET && process.env.EXPO_PUBLIC_CLASHY_CAPTURE === '1' && wallet.signer?.kind === 'device' ?
            <SettingRow label={forkReady ? 'Fork trader funded' : 'Prepare fork trader'} onPress={guard('fork', async () => {
              await prepareCaptureWallet(wallet.signer!);
              setForkReady(true);
            })} /> : null}
          {err ? <ErrorLine msg={err} /> : null}

          <TourTarget id="wallet-activity" style={{ marginTop: 26 }}>
          {moves && !moves.length ? null : <Text style={{ ...FONT.bold, fontSize: 26, letterSpacing: -0.95, color: C.ink, marginBottom: 6 }}>Activity</Text>}
          {moves === null ? <SkeletonRows n={3} /> : moves.length === 0 ? (
            <EmptyCard art={ART.coinsPile} title="No activity yet" />
          ) : moves.map((m) => (
            <Pressable accessibilityRole="button" key={m.sig} onPress={() => Linking.openURL(explorerTx(m.sig))} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 72, opacity: pressed ? 0.6 : 1 })}>
              <View style={{ width: 50, height: 50, borderRadius: 25, backgroundColor: m.delta >= 0 ? C.upBg : C.s2, alignItems: 'center', justifyContent: 'center' }}>
                {m.delta >= 0 ? <ArrowDown size={18} color={C.up} /> : <ArrowUp size={18} color={C.ink} />}
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Txt v="label" lines={1}>{what(m)}</Txt>
                <Txt v="small">{m.at ? new Date(m.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''}</Txt>
              </View>
              <Txt v="label" color={m.delta >= 0 ? C.up : C.ink}>{m.delta >= 0 ? '+' : '−'}${Math.abs(m.delta).toFixed(2)}</Txt>
            </Pressable>
          ))}
          </TourTarget>

          <Text style={{ ...FONT.bold, fontSize: 26, letterSpacing: -0.95, color: C.ink, marginTop: 30, marginBottom: 4 }}>Account</Text>
          <View>
            <SettingRow label="View on Explorer" onPress={explorer} />
            {wallet.exportKey ? <SettingRow label="Export key" onPress={wallet.exportKey} /> : null}
            {wallet.logout ? <SettingRow label="Sign out" danger onPress={wallet.logout} /> : null}
          </View>
        </>
      )}

      <Sheet open={sending} onClose={() => setSending(false)} title="Send USDC">
        {bal != null ? <Txt v="small">You have ${bal.toFixed(2)}</Txt> : null}
        <SendUsdc chain={chain} onDone={() => setSending(false)} />
      </Sheet>
      <DepositSheet open={receiving} onClose={() => setReceiving(false)} me={me} onTestUsdc={faucet && !wallet.addFunds ? getTest : undefined} testBusy={busy === 'faucet'} />
      </Stagger>
      </TourScroll>
    </ScrollView>
  );
}
