// The fight stage over a live clash: your clay mascot (left) against the rival, played by LASER (right). It only
// acts out the real scores it is given: when the lead swings your way the mascot lands a punch and LASER takes the hit,
// when it swings the other way LASER fires his laser eyes and the mascot takes it. At the bell (or a knockout) the
// leader celebrates and the other one loses, or is knocked out if the chain liquidated them. Between blows LASER panics
// while you lead and taunts while he leads; liquidated, he melts; beaten, he rages.
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Sprite, type SpriteName } from '@/ui/sprite';

type Pose = 'idle' | 'attack' | 'hit' | 'ko' | 'win' | 'lose';
const BO: Record<Pose, SpriteName> = { idle: 'bo-idle', attack: 'bo-punch', hit: 'bo-hit', ko: 'bo-ko', win: 'bo-win', lose: 'bo-lose' };
const LASER: Record<Pose, SpriteName> = { idle: 'laser-idle', attack: 'laser-attack', hit: 'laser-hit', ko: 'laser-melt', win: 'laser-win', lose: 'laser-rage' };
/** A lead change smaller than this (in percentage points of P&L) is noise, not a blow. */
const SWING = 0.004;
/** At most one exchange of blows this often. */
const GAP_MS = 1100;
/** A swing this big (percentage points) is the hardest blow there is. */
const HARD = 0.05;

export type Fight = {
  myPnl: number; theirPnl: number;
  /** The clash has ended (bell or knockout). */
  over: boolean;
  myKo?: boolean; theirKo?: boolean;
};
/** What each fighter does right now, for ArenaStage or FightStage. */
export function useFight({ myPnl, theirPnl, over, myKo = false, theirKo = false }: Fight): { me: SpriteName; them: SpriteName; meKey: string; themKey: string; big: number; onMeDone?: () => void } {
  const [poses, setPoses] = useState<{ me: Pose; them: Pose; n: number; big?: number }>({ me: 'idle', them: 'idle', n: 0 });
  const last = useRef({ lead: myPnl - theirPnl, at: 0 });

  useEffect(() => {
    if (over) return;
    const lead = myPnl - theirPnl;
    const now = Date.now();
    const swing = lead - last.current.lead;
    if (Math.abs(swing) < SWING || now - last.current.at < GAP_MS) return;
    last.current = { lead, at: now };
    const big = Math.min(1, 0.25 + Math.abs(swing) / HARD);
    setPoses((p) => (swing > 0 ? { me: 'attack', them: 'hit', n: p.n + 1, big } : { me: 'hit', them: 'attack', n: p.n + 1, big }));
  }, [myPnl, theirPnl, over]);

  useEffect(() => {
    if (!over) return;
    const lead = myPnl - theirPnl;
    if (myKo && !theirKo) setPoses((p) => ({ me: 'ko', them: 'win', n: p.n + 1 }));
    else if (theirKo && !myKo) setPoses((p) => ({ me: 'win', them: 'ko', n: p.n + 1 }));
    else if (lead > 0) setPoses((p) => ({ me: 'win', them: 'lose', n: p.n + 1 }));
    else if (lead < 0) setPoses((p) => ({ me: 'lose', them: 'win', n: p.n + 1 }));
    else setPoses((p) => ({ me: 'idle', them: 'idle', n: p.n + 1 }));
  }, [over]); // eslint-disable-line react-hooks/exhaustive-deps

  // between blows LASER panics while you lead and taunts while he leads
  const lead = myPnl - theirPnl;
  const laser: SpriteName = poses.them === 'idle' && !over ? (lead > SWING ? 'laser-panic' : lead < -SWING ? 'laser-taunt' : 'laser-idle') : LASER[poses.them];
  // a blow plays once, then both go back to their stance
  const settle = () => { if (!over) setPoses((p) => (p.me === 'idle' && p.them === 'idle' ? p : { me: 'idle', them: 'idle', n: p.n })); };
  return {
    me: BO[poses.me], them: laser, big: poses.big ?? 0.5, meKey: `${poses.n}-${poses.me}`, themKey: `${poses.n}-${laser}`,
    onMeDone: poses.me === 'attack' || poses.me === 'hit' ? settle : undefined,
  };
}

/** The two fighters on their own, with no arena under them. */
export function FightStage({ size = 104, ...fight }: Fight & { size?: number }) {
  const f = useFight(fight);
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', height: size, marginBottom: 6 }}>
      <Sprite key={`me-${f.meKey}`} name={f.me} size={size} onDone={f.onMeDone} />
      <Sprite key={`them-${f.themKey}`} name={f.them} size={size} />
    </View>
  );
}
