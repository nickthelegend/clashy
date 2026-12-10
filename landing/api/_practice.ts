// MIT · Copyright (c) 2026 Nivesh Gajengi
// A practice share link, /p/<slug>: what the sharer played, read from the slug alone. Practice runs on the player's
// device with practice money, so nothing here is on chain and the card says so. Slugs:
//   challenge                       a free practice clash invite
//   bot-<COIN>-<won|lost|tie>        a practice clash against Clashy Bot (+ -cashout: the player cashed out early)
//   own-<COIN>-<won|lost|tie>        a perps clash, practice (each side's own simulated Phoenix order)
//   pvp-<COIN>                       a perps clash challenge: ?vs= the sharer's trade and score (side.lev.score.roi,
//                                    app/src/chain/own-challenge.ts), ?at= + ?mv= their minute (start, market move %);
//                                    the friend trades the same market and tries to beat it
//   game-<game id>-<won|lost|tie>    one of the practice games (?n= the game's name)
// ?x= the sharer's return in percent (shown as sent, clamped to a plain number); ?mv= the price move in percent;
// ?ref= the sharer's referral code.
export type Practice =
  | { kind: 'challenge' }
  | { kind: 'bot' | 'own'; coin: string; result: Result; pct: string | null; cashout?: boolean; move?: string | null }
  | { kind: 'pvp'; coin: string; vs: string; side: 'long' | 'short'; lev: number; score: string; at: string | null; mv: string | null }
  | { kind: 'game'; game: string; name: string; result: Result; pct: string | null };
type Result = 'won' | 'lost' | 'tie';

const RESULT = /^(won|lost|tie)$/;
export const REF = /^[A-Za-z0-9_.-]{1,44}$/;

export function parsePractice(slug: string, q: URLSearchParams): Practice | null {
  const x = q.get('x');
  const signedPct = (v: string | null) => (v && /^[+-]?\d{1,5}(\.\d{1,3})?$/.test(v) ? `${v.startsWith('-') ? '−' : '+'}${v.replace(/^[+-]/, '')}%` : null);
  const pct = signedPct(x);
  if (slug === 'challenge') return { kind: 'challenge' };
  const m = /^(bot|own)-([A-Z0-9]{2,8})-([a-z]+)(-cashout)?$/.exec(slug);
  if (m && RESULT.test(m[3])) return { kind: m[1] as 'bot' | 'own', coin: m[2], result: m[3] as Result, pct, cashout: m[1] === 'bot' && !!m[4], move: signedPct(q.get('mv')) };
  const v = /^pvp-(SOL|BTC|ETH)$/.exec(slug);
  const t = /^([ls])\.(\d{1,2})\.(-?\d{1,3}(?:\.\d{1,4})?)\.(-?\d{1,4}(?:\.\d{1,2})?)$/.exec(q.get('vs') ?? '');
  if (v && t && Number(t[2]) >= 1 && Number(t[2]) <= 50) {
    const sc = Number(t[3]);
    // the challenger's minute rides along to the app as sent (the app checks it again); anything malformed is dropped
    const at = q.get('at'), mv = q.get('mv');
    const minute = at && mv && /^\d{10}$/.test(at) && /^-?\d{1,2}(\.\d{1,4})?$/.test(mv);
    return { kind: 'pvp', coin: v[1], vs: t[0], side: t[1] === 'l' ? 'long' : 'short', lev: Number(t[2]), score: `${sc >= 0 ? '+' : '−'}${Math.abs(sc).toFixed(Math.abs(sc) < 1 ? 3 : 2)}%`, at: minute ? at : null, mv: minute ? mv : null };
  }
  const g = /^game-([a-z0-9-]{1,48})-([a-z]+)$/.exec(slug);
  if (g && RESULT.test(g[2])) {
    const n = (q.get('n') ?? '').replace(/[^\p{L}\p{N} '&!.:-]/gu, '').trim().slice(0, 32);
    return { kind: 'game', game: g[1], name: n || 'a practice game', result: g[2] as Result, pct };
  }
  return null;
}

/** Where the link sends a browser: the same practice mode in the app, with the sharer's code. */
export function practiceTarget(p: Practice | null, app: string, ref: string | null) {
  const path = p?.kind === 'game' ? `/games/${p.game}` : p?.kind === 'own' || p?.kind === 'pvp' ? '/practice/own' : '/practice/clash';
  // the friend lands on the same coin (and, for a challenge, the trade to beat)
  const q = new URLSearchParams();
  if (p && (p.kind === 'bot' || p.kind === 'own' || p.kind === 'pvp')) q.set('coin', p.coin);
  if (p?.kind === 'pvp') {
    q.set('vs', p.vs);
    if (p.at && p.mv) { q.set('at', p.at); q.set('mv', p.mv); }
  }
  if (ref && REF.test(ref)) q.set('ref', ref);
  const s = q.toString();
  return `${app}${path}${s ? `?${s}` : ''}`;
}

/** The card's headline and line, and the page's title and description. */
export function practiceCopy(p: Practice | null) {
  if (!p || p.kind === 'challenge') return {
    tag: 'FREE PRACTICE CLASH', title: 'Settle it in 60 seconds', line: 'Call higher or lower on live prices. No sign-in, practice money.',
    desc: 'Settle it in 60 seconds. Free practice clash, no sign-in.',
  };
  if (p.kind === 'pvp') return {
    tag: 'PERPS CLASH · CHALLENGE', title: `Beat my trade on ${p.coin}`,
    line: `${p.side === 'long' ? 'Long' : 'Short'} ${p.lev}× · ${p.score} on size · your own order, 60 s`,
    desc: `I scored ${p.score} on size with my own ${p.lev}× ${p.side} on ${p.coin}-PERP. Open your own order on the same market and beat it. Free practice, no sign-in.`,
  };
  const verb = p.result === 'won' ? 'won' : p.result === 'lost' ? 'lost' : 'tied';
  if (p.kind === 'game') return {
    tag: 'PRACTICE GAME', title: `${p.result === 'won' ? 'Won' : p.result === 'lost' ? 'Lost' : 'Tied'} ${p.name}`, line: `${p.pct ? `${p.pct} · ` : ''}Practice money on live prices. Your turn, free.`,
    desc: `I ${verb} a round of ${p.name} on Clashy. Practice money, live prices, no sign-in. Your turn.`,
  };
  if (p.kind === 'bot' && p.cashout) {
    const ahead = p.result === 'won' ? 'ahead' : p.result === 'lost' ? 'behind' : 'level';
    return {
      tag: 'PRACTICE CLASH · CASHED OUT', title: `Cashed out ${ahead} on ${p.coin}`,
      line: `vs Clashy Bot${p.pct ? ` · ${p.pct} of stake` : ''}${p.move ? ` · price ${p.move}` : ''}`,
      desc: `I cashed out ${ahead} early in a 60-second practice clash on ${p.coin} on Clashy. Free practice, no sign-in. Think you read it better?`,
    };
  }
  const who = p.kind === 'own' ? 'Perps clash' : 'vs Clashy Bot';
  return {
    tag: p.kind === 'own' ? 'PERPS CLASH · PRACTICE' : 'PRACTICE CLASH',
    title: `${p.result === 'won' ? 'Won' : p.result === 'lost' ? 'Lost' : 'Tied'} on ${p.coin}`,
    line: `${who}${p.pct ? ` · ${p.pct}${p.kind === 'own' ? ' on size' : ''}` : ''}${p.move ? ` · price ${p.move}` : ''} · 60 s`,
    desc: `I ${verb} a 60-second ${p.kind === 'own' ? 'perps' : 'practice'} clash on ${p.coin} on Clashy. Free practice, no sign-in. Think you read it better?`,
  };
}
