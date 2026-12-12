// MIT · Copyright (c) 2026 Nivesh Gajengi
// GET /api/c-card?d=<clash address> → a 1200×630 PNG for a challenge link: who opened the clash, the game and the stake,
// read from the clash on chain. The og:image of /c/<clash>. A clash that has started or ended still draws, without
// "waiting".
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import { CLUSTER, NET_LABEL, NotFound, readChallenge, type Challenge } from './_duel.js';
import { C, DUO_ART, fit, fonts, h, img, type Node } from './ko-card.js';

function card(c: Challenge): Node {
  return h('div', { width: 1200, height: 630, background: C.bg, color: C.ink, padding: '52px 60px', flexDirection: 'column', justifyContent: 'space-between', position: 'relative' },
    img(DUO_ART, { position: 'absolute', right: 20, top: 150, width: 520 }),
    h('div', { alignItems: 'center', gap: 14, fontFamily: 'Readex Pro', fontSize: 30 },
      h('div', { width: 18, height: 18, borderRadius: 9, background: C.you }), h('div', { width: 18, height: 18, borderRadius: 9, background: C.opp, marginLeft: -6 }),
      h('div', { marginLeft: 8 }, 'Clashy')),
    h('div', { flexDirection: 'column', gap: 12, maxWidth: 640 },
      h('div', { fontFamily: 'Inter', fontWeight: 700, fontSize: 28, color: C.opp }, c.open ? 'CHALLENGE · WAITING FOR A RIVAL' : 'CHALLENGE · CLOSED'),
      h('div', { fontFamily: 'Readex Pro', fontSize: 76, color: C.gold, lineHeight: 1.05 }, `${fit(c.name, 14)} wants a clash`),
      h('div', { fontFamily: 'Inter', fontWeight: 500, fontSize: 27, color: C.muted }, `${c.game} · ${c.lenSecs < 120 ? `${c.lenSecs} s` : `${Math.round(c.lenSecs / 60)} min`} · ${c.stakeUsd.toFixed(2)} ${CLUSTER === 'devnet' ? 'test USDC' : 'USDC'} each`)),
    h('div', { justifyContent: 'space-between', fontFamily: 'Inter', fontWeight: 500, fontSize: 22, color: C.muted },
      h('div', {}, `Sealed calls · ${NET_LABEL}`), h('div', { color: C.ink }, 'Think you call it better?')));
}

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get('d') ?? '';
  try {
    const c = await readChallenge(id);
    const svg = await satori(card(c) as never, { width: 1200, height: 630, fonts });
    const body = new Resvg(svg, { fitTo: { mode: 'width', value: 1200 } }).render().asPng();
    return new Response(body, { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=300' } });
  } catch (e) {
    const status = e instanceof NotFound ? 404 : 502;
    return new Response(`${(e as Error).message}\n`, { status, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });
  }
}
