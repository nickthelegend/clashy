// A challenge link: play.clashy.fun/c/<duel address> (or /c/<handle>). It opens the Clash screen with that challenge
// on top: a duel address shows that open clash with Accept; a handle shows that player's open clashes, if any.
import { Redirect, useLocalSearchParams, type Href } from 'expo-router';
import { PublicKey } from '@solana/web3.js';

/** A duel address (32–44 base58 characters); handles are at most 16. */
const isKey = (s: string) => { if (s.length < 32) return false; try { return !!new PublicKey(s); } catch { return false; } };

export default function ChallengeLink() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const v = (Array.isArray(id) ? id[0] : id ?? '').trim().replace(/^@/, '');
  if (!v) return <Redirect href={'/clash' as Href} />;
  return <Redirect href={(isKey(v) ? `/clash?join=${encodeURIComponent(v)}` : `/clash?from=${encodeURIComponent(v.toLowerCase())}`) as Href} />;
}
