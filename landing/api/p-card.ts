// MIT · Copyright (c) 2026 Nivesh Gajengi
// GET /api/p-card?s=<slug>&x=<pct> → a 1200×630 PNG for a practice share link (/p/<slug>). Drawn from the slug alone
// (./_practice.ts): practice runs on the player's device, so the card says "practice money · not on chain".
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import { C, DUO_ART, fit, fonts, h, img, type Node } from './ko-card.js';
import { parsePractice, practiceCopy, type Practice } from './_practice.js';

function card(p: Practice | null): Node {
  const t = practiceCopy(p);
  const tone = p && p.kind !== 'challenge' && p.kind !== 'pvp' ? (p.result === 'won' ? C.up : p.result === 'lost' ? C.down : C.gold) : C.gold;
  return h('div', { width: 1200, height: 630, background: C.bg, color: C.ink, padding: '52px 60px', flexDirection: 'column', justifyContent: 'space-between', position: 'relative' },
    img(DUO_ART, { position: 'absolute', right: 20, top: 150, width: 520 }),
    h('div', { alignItems: 'center', gap: 14, fontFamily: 'Readex Pro', fontSize: 30 },
      h('div', { width: 18, height: 18, borderRadius: 9, background: C.you }), h('div', { width: 18, height: 18, borderRadius: 9, background: C.opp, marginLeft: -6 }),
      h('div', { marginLeft: 8 }, 'Clashy')),
    h('div', { flexDirection: 'column', gap: 12, maxWidth: 600 },
      h('div', { fontFamily: 'Inter', fontWeight: 700, fontSize: 28, color: C.opp }, t.tag),
      // the headline wraps to two lines and steps down a size when long, never clipped ("Settle it in 60 seconds")
      h('div', { fontFamily: 'Readex Pro', fontSize: t.title.length > 16 ? 66 : 76, color: tone, lineHeight: 1.05, width: 600, flexWrap: 'wrap' }, fit(t.title, 40)),
      h('div', { fontFamily: 'Inter', fontWeight: 500, fontSize: 27, color: C.muted }, t.line)),
    h('div', { justifyContent: 'space-between', fontFamily: 'Inter', fontWeight: 500, fontSize: 22, color: C.muted },
      h('div', {}, 'Practice money · not on chain'), h('div', { color: C.ink }, 'Free at play.clashy.fun · no sign-in')));
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const p = parsePractice(url.searchParams.get('s') ?? 'challenge', url.searchParams);
  try {
    const svg = await satori(card(p) as never, { width: 1200, height: 630, fonts });
    const body = new Resvg(svg, { fitTo: { mode: 'width', value: 1200 } }).render().asPng();
    return new Response(body, { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' } });
  } catch (e) {
    return new Response(`${(e as Error).message}\n`, { status: 500, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });
  }
}
