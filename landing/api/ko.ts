// MIT · Copyright (c) 2026 Nivesh Gajengi
// GET /ko/<duel address> (rewritten to /api/ko?d=…) → a share page for a finished Clashy duel. On X, Telegram or
// Discord the link unfurls as the KO card (/api/ko-card); in a browser it shows the card, the on-chain receipt and Play.
import { CLUSTER, NotFound, explorer, headline, pct, readDuel } from './_duel.js';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const APP = process.env.CLASHY_APP_URL ?? 'https://play.clashy.fun';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get('d') ?? '';
  try {
    const d = await readDuel(id);
    const title = headline(d);
    const desc = d.draw ? `${pct(d.winner.pnlBps)} each on ${d.coin}. Clash back on Clashy.` : `${d.winner.name} ${pct(d.winner.pnlBps)} vs ${d.loser.name} ${pct(d.loser.pnlBps)} on ${d.coin}, ${d.stakeUsd.toFixed(2)} ${CLUSTER === 'devnet' ? 'test USDC' : 'USDC'} each. Clash back on Clashy.`;
    const img = `${url.origin}/api/ko-card?d=${d.key}`;
    const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Clashy</title><meta name="description" content="${esc(desc)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Clashy"><meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}"><meta property="og:image" content="${img}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:url" content="${url.origin}/ko/${d.key}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}"><meta name="twitter:image" content="${img}">
<link rel="icon" href="/favicon.ico"><link href="https://fonts.googleapis.com/css2?family=Readex+Pro:wght@700&family=Inter:wght@500;600&display=swap" rel="stylesheet">
<style>:root{--bg:#000;--ink:#f5f5f7;--muted:#9a9aa6;--you:#5b6cff}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 Inter,system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px 16px}
main{width:100%;max-width:760px;display:flex;flex-direction:column;gap:18px}img{width:100%;height:auto;border-radius:18px;display:block;background:#111113}h1{font:700 26px/1.2 'Readex Pro',sans-serif;margin:0}
p{margin:0;color:var(--muted)}.row{display:flex;gap:12px;flex-wrap:wrap}a.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 22px;border-radius:999px;font-weight:600;text-decoration:none}
.primary{background:var(--you);color:#fff}.ghost{border:1px solid #26262b;color:var(--ink)}a:focus-visible{outline:2px solid #c9c2ff;outline-offset:3px}</style></head>
<body><main><img src="${img}" alt="${esc(title)}" width="1200" height="630"><h1>${esc(title)}</h1><p>${esc(desc)}</p>
<div class="row"><a class="btn primary" href="${APP}/onchain">Clash back</a><a class="btn ghost" href="${explorer(d.key)}" rel="noreferrer">On-chain receipt</a><a class="btn ghost" href="/">What is Clashy?</a></div></main></body></html>`;
    return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300' } });
  } catch (e) {
    const status = e instanceof NotFound ? 404 : 502;
    return new Response(`<!doctype html><meta charset="utf-8"><title>Clashy</title><body style="background:#000;color:#f5f5f7;font-family:system-ui;padding:40px 16px"><h1>No knockout here</h1><p>${esc((e as Error).message)}</p><p><a style="color:#c9c2ff" href="/">clashy.fun</a></p>`, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  }
}
