// Rug check (Long Tail edition): a green, amber or red read of a fresh Solana pool before the player picks it. The
// proxy grades it from the token's mint account on Solana and CoinGecko's onchain token and pool data; every row here
// names the source that read it. A failed read says so, never a made-up grade.
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { getPoolCheck, type RugCheck, type RugSignal } from '@/data/coingecko';
import { GS, GT, TINTS } from '@/games/kit/tokens';
import { Row, Txt } from './kit';
import { C, FONT } from './tokens';

const GRADE = {
  green: { color: C.up, label: 'Looks clean' },
  amber: { color: TINTS.gold, label: 'Caution' },
  red: { color: C.down, label: 'High risk' },
} as const;
const LEVEL: Record<RugSignal['level'], string> = { ok: C.up, warn: TINTS.gold, bad: C.down, unknown: C.dim };

/** Reads one pool's rug check, refreshing every few minutes; `null` while loading, an error string if it failed. */
export function usePoolCheck(address?: string) {
  const [state, set] = useState<{ address?: string; check?: RugCheck; error?: string }>({});
  useEffect(() => {
    if (!address) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const run = () => getPoolCheck(address)
      .then((check) => { if (alive) set({ address, check }); })
      .catch((e) => { if (alive) set((p) => ({ address, check: p.address === address ? p.check : undefined, error: (e as Error).message })); })
      .finally(() => { if (alive) timer = setTimeout(run, 180_000); });
    void run();
    return () => { alive = false; clearTimeout(timer); };
  }, [address]);
  return state.address === address ? state : {};
}

export function GradeDot({ grade, size = 10 }: { grade: RugCheck['grade']; size?: number }) {
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: GRADE[grade].color }} />;
}

/** The badge: a coloured dot and one word, with every signal one tap away. */
export function RugCheckBadge({ address, compact }: { address?: string; compact?: boolean }) {
  const { check, error } = usePoolCheck(address);
  const [open, setOpen] = useState(false);
  if (!address) return null;
  if (!check) return <Txt v="small" color={error ? C.down : C.dim}>{error ? `Rug check unavailable: ${error}` : 'Rug check…'}</Txt>;
  const g = GRADE[check.grade];
  const worst = check.signals.find((s) => s.level === 'bad') ?? check.signals.find((s) => s.level === 'warn');
  return <View>
    <Pressable onPress={() => setOpen((o) => !o)} accessibilityRole="button" accessibilityLabel={`Rug check: ${g.label}. ${open ? 'Hide' : 'Show'} the signals`} hitSlop={6}
      style={({ pressed }) => ({ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 32, paddingHorizontal: 12, borderRadius: GS.radius.chip,
        backgroundColor: pressed ? GT.panelPressed : `${g.color}1F` })}>
      <GradeDot grade={check.grade} />
      <Txt v="small" color={g.color} style={{ ...FONT.bold }}>{compact ? g.label : `Rug check · ${g.label}`}</Txt>
      {!compact && worst ? <Txt v="small" color={C.muted} lines={1} style={{ flexShrink: 1 }}>{worst.label}: {worst.value}</Txt> : null}
      <Txt v="small" color={C.brandSoft}>{open ? '‹' : '›'}</Txt>
    </Pressable>
    {open ? <View style={{ marginTop: 8, gap: 6 }}>
      {check.signals.map((s) => <Row key={s.key} style={{ justifyContent: 'space-between', gap: 10 }}>
        <Row style={{ gap: 7, flexShrink: 1 }}><View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: LEVEL[s.level] }} /><Txt v="small" lines={1}>{s.label}</Txt></Row>
        <Txt v="small" color={C.ink} lines={1} style={{ ...FONT.semi, flexShrink: 1, textAlign: 'right' }}>{s.value}</Txt>
      </Row>)}
      <Txt v="small" color={C.dim}>Authorities: {check.signals.find((s) => s.key === 'mint')?.source ?? 'n/a'} · the rest: {check.signals.find((s) => s.key === 'liquidity')?.source ?? 'CoinGecko'} onchain data. A signal, not advice.</Txt>
    </View> : null}
  </View>;
}
