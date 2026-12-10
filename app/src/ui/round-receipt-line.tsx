// The result card's round receipt (Long Tail edition): the devnet memo the player's wallet signed, or why there is none.
import { Linking, Pressable, View } from 'react-native';
import { devnetTxUrl } from '@/chain/round-receipt';
import { GeckoCredit } from './gecko-credit';
import { Txt } from './kit';
import { C } from './tokens';

export type ReceiptState =
  | { kind: 'sending' }
  | { kind: 'sent'; signature: string; memo: string }
  | { kind: 'blocked'; why: string }
  | { kind: 'failed'; why: string };

export function RoundReceiptLine({ state, source, onRetry, onSignIn }: { state: ReceiptState; source: 'CoinGecko' | 'GeckoTerminal by CoinGecko'; onRetry?: () => void; onSignIn?: () => void }) {
  return (
    <View style={{ marginTop: 10, gap: 4 }} testID={`round-receipt-${state.kind}`}>
      {state.kind === 'sending' ? <Txt v="small">Writing your round receipt on Solana devnet…</Txt> : null}
      {state.kind === 'sent' ? (
        <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(devnetTxUrl(state.signature))} hitSlop={6}>
          <Txt v="small" color={C.brandSoft}>Round receipt on Solana devnet · {state.signature.slice(0, 8)}… · View on Solana Explorer</Txt>
        </Pressable>
      ) : null}
      {state.kind === 'sent' ? <Txt v="small" color={C.dim} lines={3}>Memo: {state.memo}</Txt> : null}
      {state.kind === 'blocked' ? <Txt v="small">{onSignIn ? '' : 'No round receipt. '}{state.why}</Txt> : null}
      {state.kind === 'blocked' && onSignIn ? (
        <Pressable accessibilityRole="button" onPress={onSignIn} hitSlop={6}><Txt v="small" color={C.brandSoft}>Sign in</Txt></Pressable>
      ) : null}
      {state.kind === 'failed' ? <Txt v="small" color={C.down} lines={4}>Round receipt not written: {state.why}</Txt> : null}
      {state.kind === 'failed' && onRetry ? (
        <Pressable accessibilityRole="button" onPress={onRetry} hitSlop={6}><Txt v="small" color={C.brandSoft}>Write the receipt again</Txt></Pressable>
      ) : null}
      <GeckoCredit source={source} />
    </View>
  );
}
