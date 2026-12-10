// The daily CoinGecko leaderboard (Long Tail edition): the call line under a Fresh Pool or Pick the Pump result, and
// today's table on the Games page. Only calls the player's wallet committed on Solana devnet before their minute
// count, and Clashy's server scores them itself on CoinGecko candles (server/src/leaderboard.ts).
import { useEffect, useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { devnetTxUrl } from '@/chain/round-receipt';
import { getLeaderboard, type BoardRow } from '@/data/coingecko';
import { useWallet } from '@/chain/wallet';
import { ErrorLine, Row, Txt } from './kit';
import { C, FONT } from './tokens';

export type CallState =
  | { kind: 'sending' } | { kind: 'sent'; signature: string } | { kind: 'blocked'; why: string } | { kind: 'failed'; why: string };
export type BoardState = { kind: 'checking' } | { kind: 'counted'; outcome: string } | { kind: 'void' } | { kind: 'refused'; why: string };

/** Under the result: the committed call and whether today's leaderboard counted it. */
export function CallLine({ call, board, shownWhy }: { call: CallState; board: BoardState | null; shownWhy?: string }) {
  return <View style={{ marginTop: 8, gap: 4 }}>
    {call.kind === 'sending' ? <Txt v="small">Committing your call on Solana devnet…</Txt> : null}
    {call.kind === 'sent' ? <Pressable accessibilityRole="link" hitSlop={6} onPress={() => void Linking.openURL(devnetTxUrl(call.signature))}>
      <Txt v="small" color={C.brandSoft}>Call committed before the minute · {call.signature.slice(0, 8)}… · View on Solana Explorer</Txt>
    </Pressable> : null}
    {call.kind === 'blocked' && call.why !== shownWhy ? <Txt v="small">Not on the leaderboard. {call.why}</Txt> : null}
    {call.kind === 'failed' ? <Txt v="small" color={C.down}>Call not committed, so this round can't rank: {call.why}</Txt> : null}
    {board?.kind === 'checking' ? <Txt v="small">Clashy is scoring your call on CoinGecko candles…</Txt> : null}
    {board?.kind === 'counted' ? <Txt v="small" color={C.ink} style={{ ...FONT.semi }}>On today’s leaderboard: scored {board.outcome} by Clashy on CoinGecko candles.</Txt> : null}
    {board?.kind === 'void' ? <Txt v="small">No trades in your minute, so it doesn’t count on the leaderboard.</Txt> : null}
    {board?.kind === 'refused' ? <Txt v="small" color={C.down}>Leaderboard: {board.why}</Txt> : null}
  </View>;
}

const short = (a: string) => a.slice(0, 4) + '…' + a.slice(-4);

/** Today's table: wins, then win rate. Refreshes every minute. */
export function TodayBoard() {
  const { signer } = useWallet();
  const me = signer?.publicKey.toBase58();
  const [state, set] = useState<{ rows?: BoardRow[]; rule?: string; error?: string }>({});
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const run = () => getLeaderboard().then((b) => { if (alive) set({ rows: b.rows, rule: b.rule }); })
      .catch((e) => { if (alive) set((p) => ({ ...p, error: (e as Error).message })); })
      .finally(() => { if (alive) timer = setTimeout(run, 60_000); });
    void run();
    return () => { alive = false; clearTimeout(timer); };
  }, []);
  const rows = state.rows;
  const mine = rows && me ? rows.findIndex((r) => r.player === me) : -1;
  return <View style={{ gap: 6 }}>
    <Txt v="label">Today’s leaderboard</Txt>
    {state.error && !rows ? <ErrorLine msg={state.error} /> : !rows ? <Txt v="small">Loading today’s table…</Txt>
      : !rows.length ? <Txt v="small">No scored calls yet today (UTC). Commit a Fresh Pool or Pick the Pump call to open the table.</Txt>
      : rows.slice(0, 5).map((r, i) => <Row key={r.player} style={{ justifyContent: 'space-between', gap: 10 }}>
        <Txt v="small" color={r.player === me ? C.brand : C.ink} style={{ ...FONT.semi }}>{i + 1}. {r.player === me ? 'You' : short(r.player)}</Txt>
        <Txt v="small" color={C.ink} style={{ fontVariant: ['tabular-nums'] }}>{r.won} won · {r.rounds} {r.rounds === 1 ? 'call' : 'calls'} · {Math.round((100 * r.won) / r.rounds)}%</Txt>
      </Row>)}
    {mine >= 5 ? <Txt v="small" color={C.brand}>You’re #{mine + 1} today.</Txt> : null}
    <Txt v="small" color={C.dim}>Calls committed on Solana devnet before their minute, one per wallet per minute, scored by Clashy on CoinGecko candles.</Txt>
  </View>;
}
