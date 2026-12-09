// Challenge a friend: an open clash has a public link, clashy.fun/c/<duel>. On X, Telegram or Discord it unfurls as a
// challenge card drawn from the clash on chain (landing/api/c.ts); opened, it sends the friend to play.clashy.fun/c/<duel>,
// which lands on the Clash screen with that challenge on top and an Accept button. Nothing is sent to anyone: the
// player shares the link themselves, from the system share sheet or by copying it.
import type { PublicKey } from '@solana/web3.js';
import { Linking, Platform, Share } from 'react-native';
import { isRef, track } from '@/data/growth';

/** `ref`: the sharer's referral code (their handle or the start of their wallet), so the scorecard can credit the invite. */
export const challengeLink = (duel: PublicKey | string, ref?: string | null) =>
  `https://www.clashy.fun/c/${typeof duel === 'string' ? duel : duel.toBase58()}${ref && isRef(ref) ? `?ref=${encodeURIComponent(ref)}` : ''}`;

/** A practice clash link for a friend: play.clashy.fun/practice/clash, with the sharer's handle as `ref` when they have one. */
export const practiceLink = (ref?: string | null) =>
  `https://play.clashy.fun/practice/clash${ref && isRef(ref) ? `?ref=${encodeURIComponent(ref)}` : ''}`;

/** Share the link: the system sheet where there is one, else copy it (web), else a post on X. Says what happened. */
export async function shareChallenge(duel: PublicKey | string, text: string, ref?: string | null): Promise<ShareOutcome> {
  return shareUrl(challengeLink(duel, ref), text);
}

export type ShareOutcome = 'shared' | 'copied' | 'opened' | 'closed';
/** Share any Clashy link the same way, and count it as an invite share on the growth scorecard. */
export async function shareUrl(url: string, text: string): Promise<ShareOutcome> {
  void track('invite_share');
  const nav = Platform.OS === 'web' && typeof navigator !== 'undefined'
    ? (navigator as Navigator & { share?: (d: ShareData) => Promise<void>; clipboard?: Clipboard }) : null;
  try {
    if (nav?.share) { await nav.share({ text, url }); return 'shared'; }
    if (Platform.OS !== 'web') { await Share.share({ message: `${text} ${url}`, url }); return 'shared'; }
  } catch { return 'closed'; } // the player closed the share sheet
  try { if (nav?.clipboard) { await nav.clipboard.writeText(`${text} ${url}`); return 'copied'; } } catch { /* no clipboard: post on X */ }
  await Linking.openURL(`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`);
  return 'opened';
}
