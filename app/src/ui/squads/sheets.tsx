// Squad drawers: start a squad (name + crest, createClan) and a squad's card from Discover (banner, level, members,
// chest, P&L, Join). Both write through the sponsor relay with the player's own wallet signing; errors are shown as
// the program reports them.
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Pressable, TextInput, useWindowDimensions, View } from 'react-native';
import { PublicKey } from '@solana/web3.js';
import { P, USDC_MINT, base } from '@/chain/client';
import { saveSelected, fmtSquadScore, pnlColor, type SquadRank } from '@/chain/squads';
import type { Profile } from '@/chain/social';
import { errText, short, type useChain } from '@/chain/useChain';
import { ART, Btn, CRESTS, ErrorLine, Row, Txt } from '@/ui/kit';
import { Sheet } from '@/ui/sheet';
import { C, FONT } from '@/ui/tokens';
import { Facts, GOLD, LevelBar, MemberStack, crestSrc } from './parts';

type Chain = ReturnType<typeof useChain>;

/** Runs a write with its own busy flag and readable error. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setErr(undefined);
    try { await fn(); Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {}); } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  return { busy, err, setErr, run };
}

/** join_clan and create_clan need the player account; make it first if this wallet has none (sponsored). */
async function ensurePlayer(chain: Chain) {
  const { me, progs, sponsor, onBase } = chain;
  if (!me || !progs || !sponsor) throw new Error("Sending is offline right now.");
  if (!(await base.getAccountInfo(P.player(me)))) await onBase('Create player account', () => progs.base.methods.initPlayer().accountsPartial({ owner: me, payer: sponsor }).rpc());
  return { me, progs, sponsor };
}

export function CreateSquadSheet({ open, onClose, chain, onCreated }: { open: boolean; onClose: () => void; chain: Chain; onCreated: (clan: PublicKey) => void }) {
  const { width } = useWindowDimensions();
  const [name, setName] = useState('');
  const [crest, setCrest] = useState(0);
  const a = useAction();
  useEffect(() => { if (open) a.setErr(undefined); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  // sheet: 18 px padding each side + 1 px border each side, three 10 px gaps
  const cell = Math.floor((Math.min(width, 560) - 38 - 3 * 10) / 4) - 1;
  const bytes = new TextEncoder().encode(name.trim()).length;
  const create = () => a.run(async () => {
    const n = name.trim();
    if (!n) throw new Error('Name your squad');
    if (bytes > 24) throw new Error('24 bytes max');
    const clan = P.clan(n);
    if (await base.getAccountInfo(clan)) throw new Error(`“${n}” is taken on chain`);
    const { me, progs, sponsor } = await ensurePlayer(chain);
    await chain.onBase(`Create squad ${n}`, () => progs.base.methods.createClan(n, crest)
      .accountsPartial({ founder: me, payer: sponsor, clan, chest: P.chest(clan), member: P.member(clan, me), usdcMint: USDC_MINT }).rpc());
    await saveSelected(clan);
    setName('');
    onCreated(clan);
  });
  return (
    <Sheet open={open} onClose={onClose} title="Start a squad">
      <View style={{ alignItems: 'center', marginBottom: 16 }}>
        <Image source={CRESTS[crest]} style={{ width: 128, height: 128, borderRadius: 34 }} contentFit="cover" />
      </View>
      <View style={{ height: 56, borderRadius: 18, backgroundColor: '#1F1F26', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, marginBottom: 14 }}>
        <TextInput value={name} onChangeText={setName} placeholder="Squad name" accessibilityLabel="Squad name" placeholderTextColor={C.muted} maxLength={24} autoCorrect={false} autoCapitalize="none"
          onSubmitEditing={create} style={{ flex: 1, color: C.ink, ...FONT.semi, fontSize: 18, height: 54, ...({ outlineStyle: 'none' } as object) }} />
        {bytes > 18 ? <Txt v="small" color={bytes > 24 ? C.down : C.muted} style={{ fontVariant: ['tabular-nums'] }}>{24 - bytes}</Txt> : null}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {CRESTS.map((src, i) => (
          <Pressable key={i} onPress={() => setCrest(i)} accessibilityRole="radio" accessibilityState={{ checked: crest === i }} accessibilityLabel={`Logo ${i + 1}`}
            style={{ width: cell, height: cell, borderRadius: 22, borderWidth: 3, borderColor: crest === i ? C.ink : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
            <Image source={src} style={{ width: cell - 12, height: cell - 12, borderRadius: 16 }} contentFit="cover" />
          </Pressable>
        ))}
      </View>
      {a.err ? <ErrorLine msg={a.err} /> : null}
      <Btn title={a.busy ? 'Creating…' : 'Create squad'} h={58} style={{ marginTop: 16 }} disabled={a.busy || !name.trim() || bytes > 24} onPress={create} />
    </Sheet>
  );
}

export function SquadSheet({ squad, rank, mine, profiles, chain, onClose, onOpen }: {
  squad: SquadRank | null; rank: number; mine: boolean; profiles: Map<string, Profile>; chain: Chain; onClose: () => void; onOpen: (clan: PublicKey) => void;
}) {
  const a = useAction();
  useEffect(() => { a.setErr(undefined); }, [squad?.key.toBase58()]); // eslint-disable-line react-hooks/exhaustive-deps
  const s = squad;
  const join = () => a.run(async () => {
    if (!s) return;
    if (!chain.me) { chain.wallet.login?.(); return; }
    const { me, progs, sponsor } = await ensurePlayer(chain);
    await chain.onBase(`Join ${s.name}`, () => progs.base.methods.joinClan().accountsPartial({ wallet: me, payer: sponsor, clan: s.key, member: P.member(s.key, me) }).rpc());
    await saveSelected(s.key);
    onOpen(s.key);
  });
  const capt = s ? profiles.get(s.captain.toBase58()) : undefined;
  const names = s ? s.wallets.map((w) => profiles.get(w.toBase58())?.name ?? short(w.toBase58())) : [];
  return (
    <Sheet open={!!s} onClose={onClose}>
      {s ? (
        <View>
          <Row style={{ gap: 16 }}>
            <Image source={crestSrc(s.crest)} style={{ width: 96, height: 96, borderRadius: 26 }} contentFit="cover" />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Txt v="title" lines={1}>{s.name}</Txt>
              <Row style={{ gap: 6, marginTop: 4 }}>
                <Image source={ART.crown} accessibilityLabel="Captain" style={{ width: 20, height: 20 }} contentFit="contain" />
                <Txt v="label" lines={1} color={GOLD} style={{ flexShrink: 1 }}>{capt?.name ? `@${capt.name}` : short(s.captain.toBase58())}</Txt>
              </Row>
              {rank > 0 ? <Txt v="small" lines={1}>#{rank}{s.atWar ? ' · at war' : ''}</Txt> : null}
            </View>
          </Row>
          <View style={{ marginTop: 18 }}><LevelBar level={s.level} xp={s.xp} floor={s.levelFloor} next={s.levelNext} /></View>
          <View style={{ marginTop: 18 }}>
            <Facts size={24} items={[
              { k: 'Score', v: s.priced ? fmtSquadScore(s.pnl) : '…', color: pnlColor(s.pnl, C.up, C.down, C.ink) },
              { k: 'Chest', v: `$${s.chest.toFixed(2)}` },
              { k: 'Wars', v: s.wins + s.losses ? `${s.wins} – ${s.losses}` : 'None' },
            ]} />
          </View>
          <Row style={{ gap: 12, marginTop: 20 }}>
            <MemberStack profiles={s.wallets.map((w) => profiles.get(w.toBase58()))} total={s.wallets.length} size={40} />
            <Txt v="label" lines={1} style={{ flex: 1 }}>{names.slice(0, 2).join(', ')}</Txt>
          </Row>
          {a.err ? <ErrorLine msg={a.err} /> : null}
          {mine
            ? <Btn title="Open squad" h={58} style={{ marginTop: 20 }} onPress={() => onOpen(s.key)} />
            : <Btn title={a.busy ? 'Joining…' : chain.me ? 'Join for free' : 'Sign in to join'} h={58} style={{ marginTop: 20 }} disabled={a.busy} onPress={join} />}
          <View style={{ height: 4 }} />
        </View>
      ) : <View />}
    </Sheet>
  );
}
