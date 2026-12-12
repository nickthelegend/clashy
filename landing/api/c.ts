// MIT · Copyright (c) 2026 Nivesh Gajengi
// GET /c/<clash address> (rewritten to /api/c?d=…) → a challenge link. On X, Telegram or Discord it unfurls as the
// challenge card (/api/c-card) with who opened the clash and the stake; in a browser it goes straight to the app
// (play.clashy.fun/c/<clash>), which shows that clash with Accept.
import { CLUSTER, NotFound, readChallenge } from './_duel.js';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const APP = process.env.CLASHY_APP_URL ?? 'https://play.clashy.fun';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get('d') ?? '';
  // the sharer's referral code rides along to the app, which credits the invite (app/src/data/growth.ts)
  const ref = url.searchParams.get('ref')
  const to = `${APP}/c/${encodeURIComponent(id)}${ref && /^[A-Za-z0-9_.-]{1,44}$/.test(ref) ? `?ref=${encodeURIComponent(ref)}` : ''}`;
  try {
    const c = await readChallenge(id);
    const unit = CLUSTER === 'devnet' ? 'test USDC' : 'USDC';
    const title = `${c.name} challenges you to a ${c.game}`;
    const desc = c.open
      ? `${c.stakeUsd.toFixed(2)} ${unit} each. One coin, two sealed calls, the better call takes the pot. Think you call it better?`
      : `This challenge was taken, closed or timed out. Open your own on Clashy.`;
    const img = `${url.origin}/api/c-card?d=${c.key}`;
    const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Clashy</title><meta name="description" content="${esc(desc)}"><meta name="theme-color" content="#000000">
<meta property="og:type" content="website"><meta property="og:site_name" content="Clashy"><meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}"><meta property="og:image" content="${img}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:url" content="${url.origin}/c/${c.key}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}"><meta name="twitter:image" content="${img}">
<meta http-equiv="refresh" content="0;url=${esc(to)}"><link rel="icon" href="/art/icon-64.png">
<style>body{margin:0;background:#000;color:#f5f5f7;font:16px/1.5 Inter,system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px 16px;text-align:center}
a{display:inline-flex;align-items:center;min-height:48px;padding:0 24px;border-radius:999px;background:#5b6cff;color:#fff;font-weight:600;text-decoration:none}</style></head>
<body><main><h1 style="font-size:24px;margin:0 0 8px">${esc(title)}</h1><p style="color:#9a9aa6;margin:0 0 20px">${esc(desc)}</p><a href="${esc(to)}">Open in Clashy</a></main></body></html>`;
    return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60' } });
  } catch (e) {
    const status = e instanceof NotFound ? 404 : 502;
    return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Clashy</title><body style="background:#000;color:#f5f5f7;font-family:system-ui;padding:40px 16px"><h1>No challenge here</h1><p>${esc((e as Error).message)}</p><p><a style="color:#c9c2ff" href="${APP}/clash">Open a clash on Clashy</a></p>`, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  }
}
