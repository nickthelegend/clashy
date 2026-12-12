// MIT · Copyright (c) 2026 Nivesh Gajengi
// GET /p/<slug> (rewritten to /api/p?s=…) → a practice share link. On X, Telegram or Discord it unfurls as the practice
// card (/api/p-card); in a browser it goes straight to the same practice mode in the app, carrying the sharer's ?ref=
// so the growth scorecard credits the invite (app/src/data/growth.ts).
import { REF, parsePractice, practiceCopy, practiceTarget } from './_practice.js';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const APP = process.env.CLASHY_APP_URL ?? 'https://play.clashy.fun';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const slug = url.searchParams.get('s') ?? 'challenge';
  const p = parsePractice(slug, url.searchParams);
  const ref = url.searchParams.get('ref');
  const to = practiceTarget(p, APP, ref);
  const t = practiceCopy(p);
  const title = p && p.kind !== 'challenge' ? `${t.title} · ${t.tag.toLowerCase()}` : t.title;
  const q = new URLSearchParams({ s: p ? slug : 'challenge' });
  const x = url.searchParams.get('x');
  if (p && x) q.set('x', x);
  if (p?.kind === 'game') q.set('n', p.name);
  if (p?.kind === 'pvp') q.set('vs', p.vs);
  const mv = url.searchParams.get('mv');
  if (p && mv && (p.kind === 'bot' || p.kind === 'own')) q.set('mv', mv);
  const img = `${url.origin}/api/p-card?${q}`;
  const sq = new URLSearchParams();
  for (const k of ['x', 'mv', 'n', 'vs', 'at']) { const v = url.searchParams.get(k); if (p && v) sq.set(k, v); }
  if (ref && REF.test(ref)) sq.set('ref', ref);
  const self = `${url.origin}/p/${encodeURIComponent(p ? slug : 'challenge')}${sq.toString() ? `?${sq}` : ''}`;
  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Clashy</title><meta name="description" content="${esc(t.desc)}"><meta name="theme-color" content="#000000">
<meta property="og:type" content="website"><meta property="og:site_name" content="Clashy"><meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(t.desc)}"><meta property="og:image" content="${esc(img)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:url" content="${esc(self)}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(t.desc)}"><meta name="twitter:image" content="${esc(img)}">
<meta http-equiv="refresh" content="0;url=${esc(to)}"><link rel="icon" href="/art/icon-64.png">
<style>body{margin:0;background:#000;color:#f5f5f7;font:16px/1.5 Inter,system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px 16px;text-align:center}
a{display:inline-flex;align-items:center;min-height:48px;padding:0 24px;border-radius:999px;background:#5b6cff;color:#fff;font-weight:600;text-decoration:none}</style></head>
<body><main><h1 style="font-size:24px;margin:0 0 8px">${esc(title)}</h1><p style="color:#9a9aa6;margin:0 0 20px">${esc(t.desc)}</p><a href="${esc(to)}">Play free in Clashy</a></main></body></html>`;
  return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300' } });
}
