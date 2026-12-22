// What comes after a settled duel: move part of a win into the Stash (automatically, at the share the player set
// on chain, or with one tap), see where the result put you in your clan, and share it to the calls feed.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { Linking, Platform, Share, View } from 'react-native';
import { PublicKey } from '@solana/web3.js';
import { BN, FEED_BOARD, NO_REPLY, P, USDC, usdcAta } from '@/chain/client';
import { errText, type useChain } from '@/chain/useChain';
import { readClanServer, readMyClan, readProfile, usePoll, useProfiles } from '@/chain/social';
import { reader } from '@/chain/reads';
import { ProfileAvatar } from './feed';
import { Lottie } from './lottie';
import { Btn, ErrorLine, Row, Txt } from './kit';
import { C, fmtUsd } from './tokens';

type Chain = ReturnType<typeof useChain>;
const RP_WIN = 25;

/** Clan members by rank points, and how many places this win moved you up. */
async function clanStanding(me: PublicKey) {
  const clan = await readMyClan(me);
  if (!clan) return null;
  const server = await readClanServer(clan);
  if (!server) return null;
  const players = await reader.account.player.fetchMultiple(server.members.map((m) => P.player(m)));
  const rows = server.members.map((m, i) => ({ owner: m, rp: players[i]?.rp ?? 0 })).sort((a, b) => b.rp - a.rp);
  const mine = rows.find((r) => r.owner.equals(me));
  if (!mine) return null;
  const now = rows.findIndex((r) => r.owner.equals(me));
  const before = rows.filter((r) => !r.owner.equals(me) && r.rp > mine.rp - RP_WIN).length;
  return { name: server.name, rows, place: now + 1, climbed: Math.max(0, before - now) };
}

export function WinExtras({ chain, duel, winnings }: { chain: Chain; duel: PublicKey; winnings: number }) {
  const { me, progs, onBase, onEr, openStash } = chain;
  const prof = usePoll(() => (me ? readProfile(me) : Promise.resolve(null)), 15000, [me?.toBase58()]);
  const standing = usePoll(() => (me ? clanStanding(me) : Promise.resolve(null)), 15000, [me?.toBase58(), duel.toBase58()]);
  const profiles = useProfiles();
  const names = profiles.status === 'ready' ? profiles.data : new Map();
  const [saved, setSaved] = useState<number | null>(null);
  const [shared, setShared] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string>();
  const flag = `clashy:won-saved:${duel.toBase58()}`;
  const save = async (share: number) => {
    if (!me || !progs) return;
    const amt = Math.floor(winnings * share * USDC);
    if (amt <= 0) return;
    setBusy('save'); setErr(undefined);
    try {
      await openStash();
      await onBase(`Save ${(amt / USDC).toFixed(2)} USDC of the win`, () => progs.base.methods.stashSave(new BN(amt), 2).accountsPartial({ owner: me, ownerUsdc: usdcAta(me) }).rpc());
      await AsyncStorage.setItem(flag, String(amt / USDC));
      setSaved(amt / USDC);
    } catch (e) { setErr(errText(e)); } finally { setBusy(null); }
  };
  // the player's own setting saves a share of every win automatically, once per duel
  useEffect(() => {
    const p = prof.status === 'ready' ? prof.data : null;
    if (!p || saved !== null) return;
    AsyncStorage.getItem(flag).then((v) => {
      if (v) setSaved(Number(v));
      else if (p.saveBps > 0) save(p.saveBps / 10_000);
    }).catch(() => {});
  }, [prof.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const share = async () => {
    if (!me || !progs) return;
    setBusy('share'); setErr(undefined);
    try {
      await onEr('Share the win', progs.er.methods.post(`Won a duel: +${winnings.toFixed(2)} USDC.`, 2, duel, NO_REPLY).accountsPartial({ author: me, board: P.board(FEED_BOARD) }));
      setShared(true);
    } catch (e) { setErr(errText(e)); } finally { setBusy(null); }
  };
  const st = standing.status === 'ready' ? standing.data : null;
  return (
    <View style={{ alignSelf: 'stretch', marginTop: 18, gap: 16 }}>
      {saved !== null ? (
        <Row style={{ gap: 8, minHeight: 48 }}>
          <Lottie name="coin" size={44} />
          <Txt v="label" color={C.up} style={{ flex: 1 }}>{fmtUsd(saved)} saved to your Stash</Txt>
        </Row>
      ) : (
        <View style={{ gap: 10 }}>
          <Txt v="label">Save some of it?</Txt>
          <Row style={{ gap: 10 }}>
            {[0.25, 0.5, 1].map((s) => <Btn key={s} title={busy === 'save' ? '…' : fmtUsd(winnings * s)} kind="ghost" h={48} style={{ flex: 1 }} disabled={!!busy} onPress={() => save(s)} />)}
          </Row>
        </View>
      )}
      {st ? (
        <View>
          <Txt v="label" style={{ marginBottom: 6 }}>{st.climbed > 0 ? `Up ${st.climbed} in ${st.name}` : `#${st.place} in ${st.name}`}</Txt>
          {st.rows.slice(0, 4).map((r, i) => (
            <Row key={r.owner.toBase58()} style={{ gap: 12, minHeight: 48 }}>
              <Txt v="label" color={C.muted} style={{ width: 18 }}>{i + 1}</Txt>
              <ProfileAvatar p={names.get(r.owner.toBase58())} size={34} />
              <Txt v="label" color={me && r.owner.equals(me) ? C.brandSoft : C.ink} style={{ flex: 1 }} lines={1}>{names.get(r.owner.toBase58())?.name ?? 'member'}</Txt>
              <Txt v="label" style={{ fontVariant: ['tabular-nums'] }}>{r.rp}</Txt>
            </Row>
          ))}
        </View>
      ) : null}
      {err ? <ErrorLine msg={err} /> : null}
      <Btn title={shared ? 'On the feed' : busy === 'share' ? 'Posting…' : 'Post it to the feed'} kind="ghost" disabled={shared || !!busy} onPress={share} />
    </View>
  );
}


/** The public share page of a finished duel: clashy.fun/ko/<duel> unfurls on X, Telegram and Discord as its KO card,
 *  drawn from the on-chain result. Uses the system share sheet where there is one, else opens a post on X. */
export const koLink = (duel: PublicKey) => `https://www.clashy.fun/ko/${duel.toBase58()}`;
export async function shareKo(duel: PublicKey, text: string) {
  const url = koLink(duel);
  const nav = Platform.OS === 'web' && typeof navigator !== 'undefined' ? (navigator as Navigator & { share?: (d: ShareData) => Promise<void> }) : null;
  try {
    if (nav?.share) return await nav.share({ text, url });
    if (Platform.OS !== 'web') return void (await Share.share({ message: `${text} ${url}`, url }));
  } catch { return; } // the player closed the share sheet
  await Linking.openURL(`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`);
}
