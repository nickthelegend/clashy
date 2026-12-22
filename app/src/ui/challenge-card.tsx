// A clash challenge as a card inside a chat (a DM or a squad's channel). It reads that clash from Solana, so it always
// shows the real stake and state: Accept while it waits, Play once it's on, Result when it's over.
import { Image } from 'expo-image';
import { router, type Href } from 'expo-router';
import { View } from 'react-native';
import { USDC, readDuel, type PublicKey } from '@/chain/client';
import { nonceLev } from '@/chain/match';
import { reader } from '@/chain/reads';
import { usePoll } from '@/chain/social';
import { ART, Btn, Row, Txt } from '@/ui/kit';
import { stakeAmt } from '@/ui/money-copy';
import { CARD } from '@/ui/squads/parts';
import { C, FONT } from '@/ui/tokens';

/** `me`: the viewer's wallet. `sent`: the viewer posted the message (used until the clash has loaded). */
export function ChallengeCard({ duel: key, me, sent }: { duel: PublicKey; me?: string; sent: boolean }) {
  const duel = usePoll(() => readDuel(reader, key), 4000, [key.toBase58()]);
  const d = duel.status === 'ready' ? duel.data : null;
  const mine = d ? d.creator.toBase58() === me : sent;
  const inIt = mine || (!!d && d.joiner.toBase58() === me);
  const open = !!d && d.status === 0 && d.expiresAt > Date.now() / 1000;
  const live = !!d && d.status >= 1 && d.status <= 4;
  const state = !d ? (duel.status === 'error' ? "Can't load" : 'Loading…')
    : d.status === 0 ? (open ? (mine ? 'Waiting' : 'Open') : 'Expired') : d.status === 6 ? 'Cancelled' : d.status === 5 ? 'Over' : 'On now';
  const lev = d ? nonceLev(d.nonce) : 1;
  const terms = d ? [stakeAmt(d.stake / USDC), lev > 1 ? `${lev}×` : null, d.lenSecs >= 3600 ? 'Stocks, 1 hour' : `${d.lenSecs} s`].filter(Boolean).join(' · ') : ' ';
  const go = (to: string) => () => router.push(to as Href);
  return (
    <View style={{ backgroundColor: CARD, borderRadius: 20, padding: 14, flexDirection: 'row', gap: 12, alignItems: 'center', maxWidth: 420 }}>
      <Image source={ART.tileDuel} style={{ width: 52, height: 52 }} contentFit="contain" />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt v="label" lines={1}>{mine ? 'Your challenge' : 'Clash me'}</Txt>
        <Txt v="small" lines={1}>{terms}</Txt>
        <Row style={{ gap: 6, marginTop: 3 }}>
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: open || live ? C.opp : C.dim }} />
          <Txt v="small" color={open || live ? C.opp : C.muted} style={{ ...FONT.semi }}>{state}</Txt>
        </Row>
      </View>
      {open && !mine ? <Btn title="Accept" h={46} onPress={go(`/clash?join=${key.toBase58()}`)} />
        : live && inIt ? <Btn title="Play" h={46} onPress={go('/clash')} />
        : d?.status === 5 ? <Btn title="Result" kind="ghost" h={46} onPress={go(`/match/${key.toBase58()}`)} /> : null}
    </View>
  );
}
