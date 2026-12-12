// MIT · Copyright (c) 2026 Nivesh Gajengi
// GET /api/ko-card?d=<duel address> → a 1200×630 PNG share card for a finished Clashy duel, drawn from the on-chain
// result (players, coin, returns, stake). Used as the og:image of /ko/<duel> and posted by ClashyBot.
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLUSTER, NET_LABEL, NotFound, pct, readDuel, type Duel } from './_duel.js';

const root = join(process.cwd(), 'api');
const file = (p: string) => readFileSync(join(root, p));
export const fonts = [
  { name: 'Readex Pro', data: file('_fonts/Readex_Pro_wght_700.ttf'), weight: 700 as const, style: 'normal' as const },
  { name: 'Inter', data: file('_fonts/Inter_wght_500.ttf'), weight: 500 as const, style: 'normal' as const },
  { name: 'Inter', data: file('_fonts/Inter_wght_700.ttf'), weight: 700 as const, style: 'normal' as const },
];
const png = (p: string) => `data:image/png;base64,${file(p).toString('base64')}`;
const KO_ART = png('_art/ko-burst.png');
export const DUO_ART = png('_art/hero-duo.png');

export const C = { bg: '#000', s1: '#111113', ink: '#f5f5f7', muted: '#9a9aa6', you: '#5b6cff', opp: '#f0468c', gold: '#ffc94a', up: '#30d158', down: '#ff453a' };
export type Node = { type: string; props: Record<string, unknown> };
export const h = (type: string, style: Record<string, unknown>, ...children: (Node | string)[]): Node =>
  ({ type, props: { style: { display: 'flex', ...style }, children: children.length === 1 ? children[0] : children } });
export const img = (src: string, style: Record<string, unknown>): Node => ({ type: 'img', props: { src, style } });
export const fit = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function player(name: string, bps: number, color: string, label: string) {
  return h('div', { flexDirection: 'column', gap: 6, padding: '18px 24px', borderRadius: 22, background: C.s1, minWidth: 250 },
    h('div', { fontFamily: 'Inter', fontWeight: 500, fontSize: 22, color: C.muted }, label),
    h('div', { fontFamily: 'Readex Pro', fontSize: 34, color }, fit(name, 14)),
    h('div', { fontFamily: 'Inter', fontWeight: 700, fontSize: 40, color: bps >= 0 ? C.up : C.down }, pct(bps)));
}

export function card(d: Duel): Node {
  const title = d.draw ? 'DRAW' : d.ko ? 'KNOCKOUT!' : 'VICTORY';
  return h('div', { width: 1200, height: 630, background: C.bg, color: C.ink, padding: '52px 60px', flexDirection: 'column', justifyContent: 'space-between', position: 'relative' },
    img(d.ko ? KO_ART : DUO_ART, { position: 'absolute', right: d.ko ? 40 : 20, top: d.ko ? 120 : 150, width: d.ko ? 360 : 520 }),
    h('div', { alignItems: 'center', gap: 14, fontFamily: 'Readex Pro', fontSize: 30 },
      h('div', { width: 18, height: 18, borderRadius: 9, background: C.you }), h('div', { width: 18, height: 18, borderRadius: 9, background: C.opp, marginLeft: -6 }),
      h('div', { marginLeft: 8 }, 'Clashy')),
    h('div', { flexDirection: 'column', gap: 10 },
      h('div', { fontFamily: 'Readex Pro', fontSize: 92, color: C.gold, lineHeight: 1 }, title),
      h('div', { fontFamily: 'Inter', fontWeight: 500, fontSize: 30, color: C.muted }, `${d.coin} · ${d.lenSecs < 120 ? `${d.lenSecs}s` : `${Math.round(d.lenSecs / 60)} min`} clash · ${d.stakeUsd.toFixed(2)} ${CLUSTER === 'devnet' ? 'test USDC' : 'USDC'} each`)),
    h('div', { gap: 20, alignItems: 'center' },
      player(d.winner.name, d.winner.pnlBps, C.you, d.draw ? 'Player' : 'Winner'),
      h('div', { fontFamily: 'Readex Pro', fontSize: 34, color: C.muted }, 'vs'),
      player(d.loser.name, d.loser.pnlBps, C.opp, d.draw ? 'Player' : d.ko ? 'Knocked out' : 'Lost')),
    h('div', { justifyContent: 'space-between', fontFamily: 'Inter', fontWeight: 500, fontSize: 22, color: C.muted },
      h('div', {}, `On-chain result · ${NET_LABEL}`), h('div', { color: C.ink }, 'Clash back at clashy.fun')));
}

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get('d') ?? '';
  try {
    const d = await readDuel(id);
    const svg = await satori(card(d) as never, { width: 1200, height: 630, fonts });
    const body = new Resvg(svg, { fitTo: { mode: 'width', value: 1200 } }).render().asPng();
    return new Response(body, { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400, immutable' } });
  } catch (e) {
    const status = e instanceof NotFound ? 404 : 502;
    return new Response(`${(e as Error).message}\n`, { status, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });
  }
}
