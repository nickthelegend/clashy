#!/usr/bin/env node
// MIT · Copyright (c) 2026 Nivesh Gajengi
// Probes the hosted devnet beta from outside the VPS (the Live checks workflow runs it every 6 hours): the sponsor
// relay's /health and /info, the social server's /health and the Phoenix hedger's /status. Read-only: plain GETs, no keys.
//   node scripts/hosted-health.mjs            # exit 1 on any FAIL
// Optional: CLASHY_RELAY_URL, CLASHY_SOCIAL_URL, CLASHY_PHOENIX_URL, CLASHY_SPONSOR_MIN_SOL (default 1).
const RELAY = process.env.CLASHY_RELAY_URL ?? 'https://clashy-relay.201-18-198-162.sslip.io';
const SOCIAL = process.env.CLASHY_SOCIAL_URL ?? 'https://clashy-social.201-18-198-162.sslip.io';
const PHOENIX = process.env.CLASHY_PHOENIX_URL ?? 'https://clashy-phoenix.201-18-198-162.sslip.io';
const MIN_SOL = Number(process.env.CLASHY_SPONSOR_MIN_SOL ?? 1);

const rows = [];
const add = (r, what, note) => rows.push([r, what, note]);
async function get(url) {
  const t0 = Date.now();
  const r = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  const text = await r.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, body, ms: Date.now() - t0, text };
}
async function step(what, f) {
  try { await f(); } catch (e) { add('FAIL', what, `error: ${e.message}${e.cause ? ` (${e.cause.code ?? e.cause.message})` : ''}`); }
}

await step('Relay /health', async () => {
  const { status, body, ms } = await get(`${RELAY}/health`);
  if (status !== 200 || !body?.ok) return add('FAIL', 'Relay /health', `HTTP ${status}${body?.paused ? `, paused: ${body.paused}` : ''} (${ms} ms)`);
  add('PASS', 'Relay /health', `200, not paused (${ms} ms)`);
  const sol = Number(body.sponsorSol);
  add(sol >= MIN_SOL ? 'PASS' : sol >= 0.2 ? 'WARN' : 'FAIL', 'Hosted sponsor balance', `${body.sponsor} · ${sol.toFixed(4)} SOL (alert under ${MIN_SOL})`);
  add('PASS', 'Sponsor spend today', `${Number(body.spentTodaySol).toFixed(4)} SOL of ${(body.dailyBudget / 1e9).toFixed(2)} SOL; rent ${(body.rent?.spentLamports ?? 0) / 1e9} of ${(body.rent?.dailyLamports ?? 0) / 1e9} SOL`);
});

await step('Relay /info', async () => {
  const { status, body } = await get(`${RELAY}/info`);
  if (status !== 200 || !body?.sponsor) return add('FAIL', 'Relay /info', `HTTP ${status}`);
  add(body.siws?.domain ? 'PASS' : 'FAIL', 'Relay /info (SIWS for wallet apps)', `sponsor ${body.sponsor} · SIWS ${body.siws?.domain ?? 'missing'} ${body.siws?.chain ?? ''}`.trim());
});

await step('Social /health', async () => {
  const { status, body, ms } = await get(`${SOCIAL}/health`);
  add(status === 200 && body?.ok ? 'PASS' : 'FAIL', 'Social server /health', `HTTP ${status}${status === 200 && body ? `, env ${body.env}, rpc ${body.rpc}, ${body.profiles} profiles, ${body.chat} chat` : ''} (${ms} ms)`);
});

await step('Phoenix /status', async () => {
  const { status, body, ms } = await get(`${PHOENIX}/status`);
  if (status !== 200 || !body) return add('FAIL', 'Phoenix hedger /status', `HTTP ${status} (${ms} ms)`);
  // simulate mode is the stated devnet setting; setupRequired or a recent error is reported, not hidden
  const r = body.setupRequired || body.lastError ? 'WARN' : 'PASS';
  add(r, 'Phoenix hedger /status', `mode ${body.mode}, ${body.hedges} hedges, ${body.open} open${body.setupRequired ? `, setup required: ${body.setupRequired}` : ''}${body.lastError ? `, last error: ${String(body.lastError).slice(0, 80)}` : ''}`);
});

const w = Math.max(...rows.map((r) => r[1].length));
console.log(`Clashy hosted health · ${new Date().toISOString()}`);
for (const [r, what, note] of rows) console.log(`${r.padEnd(4)}  ${what.padEnd(w)}  ${note}`);
const fails = rows.filter((r) => r[0] === 'FAIL').length;
console.log(fails ? `${fails} FAIL` : 'no FAIL');
process.exit(fails ? 1 : 0);
