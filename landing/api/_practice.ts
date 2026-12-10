// MIT · Copyright (c) 2026 Nivesh Gajengi
// A practice share link, /p/<slug>: what the sharer played, read from the slug alone. Practice runs on the player's
// device with practice money, so nothing here is on chain and the card says so. Slugs:
//   challenge                       a free practice clash invite
//   bot-<COIN>-<won|lost|tie>        a practice clash against Clashy Bot
//   own-<COIN>-<won|lost|tie>        an own-trade practice clash (each side's own simulated Phoenix order)
//   game-<game id>-<won|lost|tie>    one of the practice games (?n= the game's name)
// ?x= the sharer's return in percent (shown as sent, clamped to a plain number); ?ref= the sharer's referral code.
export type Practice =
  | { kind: 'challenge' }
  | { kind: 'bot' | 'own'; coin: string; result: Result; pct: string | null }
  | { kind: 'game'; game: string; name: string; result: Result; pct: string | null };
type Result = 'won' | 'lost' | 'tie';

const RESULT = /^(won|lost|tie)$/;
export const REF = /^[A-Za-z0-9_.-]{1,44}$/;

export function parsePractice(slug: string, q: URLSearchParams): Practice | null {
  const x = q.get('x');
  const pct = x && /^[+-]?\d{1,5}(\.\d{1,3})?$/.test(x) ? `${x.startsWith('-') ? '−' : '+'}${x.replace(/^[+-]/, '')}%` : null;
  if (slug === 'challenge') return { kind: 'challenge' };
  const m = /^(bot|own)-([A-Z0-9]{2,8})-([a-z]+)$/.exec(slug);
  if (m && RESULT.test(m[3])) return { kind: m[1] as 'bot' | 'own', coin: m[2], result: m[3] as Result, pct };
  const g = /^game-([a-z0-9-]{1,48})-([a-z]+)$/.exec(slug);
  if (g && RESULT.test(g[2])) {
    const n = (q.get('n') ?? '').replace(/[^\p{L}\p{N} '&!.:-]/gu, '').trim().slice(0, 32);
    return { kind: 'game', game: g[1], name: n || 'a practice game', result: g[2] as Result, pct };
  }
  return null;
}

/** Where the link sends a browser: the same practice mode in the app, with the sharer's code. */
export function practiceTarget(p: Practice | null, app: string, ref: string | null) {
  const path = p?.kind === 'game' ? `/games/${p.game}` : p?.kind === 'own' ? '/practice/own' : '/practice/clash';
  return `${app}${path}${ref && REF.test(ref) ? `?ref=${encodeURIComponent(ref)}` : ''}`;
}

/** The card's headline and line, and the page's title and description. */
export function practiceCopy(p: Practice | null) {
  if (!p || p.kind === 'challenge') return {
    tag: 'FREE PRACTICE CLASH', title: 'Settle it in 60 seconds', line: 'Call higher or lower on live prices. No sign-in, practice money.',
    desc: 'Settle it in 60 seconds. Free practice clash, no sign-in.',
  };
  const verb = p.result === 'won' ? 'won' : p.result === 'lost' ? 'lost' : 'tied';
  if (p.kind === 'game') return {
    tag: 'PRACTICE GAME', title: `${p.result === 'won' ? 'Won' : p.result === 'lost' ? 'Lost' : 'Tied'} ${p.name}`, line: `${p.pct ? `${p.pct} · ` : ''}Practice money on live prices. Your turn, free.`,
    desc: `I ${verb} a round of ${p.name} on Clashy. Practice money, live prices, no sign-in. Your turn.`,
  };
  const who = p.kind === 'own' ? 'Own-trade clash' : 'vs Clashy Bot';
  return {
    tag: p.kind === 'own' ? 'OWN-TRADE CLASH · PRACTICE' : 'PRACTICE CLASH',
    title: `${p.result === 'won' ? 'Won' : p.result === 'lost' ? 'Lost' : 'Tied'} on ${p.coin}`,
    line: `${who}${p.pct ? ` · ${p.pct}` : ''} · 60 s`,
    desc: `I ${verb} a 60-second ${p.kind === 'own' ? 'own-trade' : 'practice'} clash on ${p.coin} on Clashy. Free practice, no sign-in. Think you read it better?`,
  };
}
