// Share a CoinGecko round (Long Tail edition): the result in one line, the CoinGecko credit, and the devnet receipt
// when there is one. The system share sheet where there is one, else a post on X.
import { useState } from 'react';
import { Linking, Platform, Pressable, Share } from 'react-native';
import { devnetTxUrl, type RoundReceipt } from '@/chain/round-receipt';
import type { GameRun } from '@/chain/practice';
import { Txt } from './kit';
import { C, FONT } from './tokens';

const PLAY = 'https://play.clashy.fun/games/';
const routeOf: Record<RoundReceipt['mode'], string> = { 'trending-war': 'trending-war', 'fresh-pool': 'fresh-pool', 'pick-pump': 'pick-the-pump', 'category-war': 'category-war', 'survive-ten': 'survive-ten', 'whale-call': 'whale-call' };
const label: Record<RoundReceipt['mode'], string> = { 'trending-war': 'Trending War', 'fresh-pool': 'Fresh Pool', 'pick-pump': 'Pick the Pump', 'category-war': 'Category War', 'survive-ten': 'Survive Ten', 'whale-call': 'Whale Call' };

/** The share text: what happened, on whose data, with the receipt if the wallet wrote one. Nothing invented. */
export function shareText(memo: RoundReceipt, run: GameRun, verdict: string, source: string, signature?: string, streak = 0) {
  const head = run.result === 'won' ? `Won a ${label[memo.mode]} round on Clashy` : run.result === 'lost' ? `Lost a ${label[memo.mode]} round on Clashy` : `${label[memo.mode]} on Clashy: a push`;
  const credit = source === 'CoinGecko' ? 'Data: CoinGecko' : 'Data: GeckoTerminal by CoinGecko';
  return [`${head}. ${verdict}`, streak > 1 ? `${streak}-day streak.` : null, credit, signature ? `Receipt on Solana devnet: ${devnetTxUrl(signature)}` : null].filter(Boolean).join('\n');
}

export function ShareRoundButton({ memo, run, verdict, source, signature, streak }: { memo: RoundReceipt; run: GameRun; verdict: string; source: string; signature?: string; streak?: number }) {
  const [done, setDone] = useState(false);
  const share = async () => {
    const text = shareText(memo, run, verdict, source, signature, streak);
    const url = PLAY + routeOf[memo.mode];
    const nav = Platform.OS === 'web' && typeof navigator !== 'undefined' ? (navigator as Navigator & { share?: (d: ShareData) => Promise<void> }) : null;
    try {
      if (nav?.share) { await nav.share({ text, url }); return setDone(true); }
      if (Platform.OS !== 'web') { await Share.share({ message: `${text}\n${url}`, url }); return setDone(true); }
    } catch { return; } // the player closed the share sheet
    await Linking.openURL(`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`);
    setDone(true);
  };
  return <Pressable onPress={() => void share()} accessibilityRole="button" hitSlop={6}
    style={({ pressed }) => ({ marginTop: 10, height: 44, borderRadius: 22, backgroundColor: pressed ? '#24242C' : C.s2, alignItems: 'center', justifyContent: 'center' })}>
    <Txt v="small" color={C.ink} style={{ ...FONT.semi }}>{done ? 'Shared' : 'Share this round'}</Txt>
  </Pressable>;
}
