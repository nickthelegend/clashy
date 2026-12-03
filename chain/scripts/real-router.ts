// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * The Clashy order router (real mode), an HTTP service: it builds each player's own Phoenix orders with Clashy's
 * builder code, simulates them on mainnet, and returns them UNSIGNED for the player's wallet to sign and send. It holds
 * no keys and moves no money. Logic and rails: scripts/real/orders.ts.
 *
 *   CLASHY_PHOENIX_RPC=<mainnet RPC> [CLASHY_FLIGHT_BUILDER=<builder pubkey>] npx tsx scripts/real-router.ts
 *
 *   GET  /real/info                                  limits, builder, mainnet check
 *   GET  /real/account/<wallet>                      Phoenix registration, collateral, positions, limits
 *   POST /real/register        { wallet }            -> unsigned register tx
 *   POST /real/register/send   { wallet, tx }        signed register tx -> Phoenix co-signs and sends
 *   POST /real/deposit         { wallet, usd }       -> unsigned deposit tx
 *   POST /real/withdraw        { wallet, usd }       -> unsigned withdraw tx
 *   POST /real/open            { wallet, symbol, side, notionalUsd, venue?, collateralUsd? } -> player order
 *   POST /real/close           { wallet, symbol, venue?, side?, position? } -> full position close
 * Jupiter responses include the relay URL and action. The client signs the original transaction as owner.
 * Every built transaction comes with its mainnet simulation; a refused call answers 400 with the reason.
 */
import http from 'node:http';
import * as phx from './phoenix/venue.ts';
import * as R from './real/orders.ts';

const PORT = Number(process.env.CLASHY_REAL_PORT ?? 8793);
const rpc = process.env.CLASHY_PHOENIX_RPC;
const conn = rpc ? phx.mainnetConnection(rpc) : null;
let setupRequired: string | null = rpc ? null : 'CLASHY_PHOENIX_RPC (a Solana mainnet RPC; Phoenix runs on mainnet only)';
if (conn && (await conn.getGenesisHash()) !== phx.MAINNET_GENESIS) setupRequired = 'CLASHY_PHOENIX_RPC is not a mainnet RPC';
if (!setupRequired && !R.BUILDER) console.warn('[real] no CLASHY_FLIGHT_BUILDER: orders carry no builder code (Clashy earns nothing on them)');

const body = (req: http.IncomingMessage) => new Promise<any>((ok, bad) => {
  let s = ''; req.on('data', (c) => { s += c; if (s.length > 1e5) req.destroy(); });
  req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch { bad(new R.Refused('body must be JSON')); } });
});

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type');
  res.setHeader('content-type', 'application/json');
  if (req.method === 'OPTIONS') return res.end();
  const send = (code: number, x: unknown) => { res.statusCode = code; res.end(JSON.stringify(x, (_, v) => (typeof v === 'bigint' ? v.toString() : v))); };
  const url = new URL(req.url ?? '/', 'http://x');
  try {
    if (url.pathname === '/real/info') return send(200, { setupRequired, venue: 'phoenix-perps', venues: ['phoenix', 'jupiter'], perpsPreference: process.env.CLASHY_PERPS_VENUE ?? 'phoenix', builder: R.BUILDER ? { authority: R.BUILDER, bps: R.BUILDER_BPS } : null, limits: { maxNotionalUsd: R.MAX_USD, maxLev: R.MAX_LEV } });
    if (setupRequired || !conn) return send(503, { error: `Setup required: ${setupRequired}` });
    const acct = url.pathname.match(/^\/real\/account\/([1-9A-HJ-NP-Za-km-z]{32,44})$/);
    if (acct && req.method === 'GET') return send(200, await R.account(acct[1]));
    if (req.method !== 'POST') return send(404, { error: 'not found' });
    const b = await body(req);
    switch (url.pathname) {
      case '/real/register': return send(200, await R.register(conn, b.wallet));
      case '/real/register/send': return send(200, await R.sendRegister(String(b.tx), b.wallet));
      case '/real/deposit': return send(200, await R.deposit(conn, b.wallet, Number(b.usd)));
      case '/real/withdraw': return send(200, await R.withdraw(conn, b.wallet, Number(b.usd)));
      case '/real/open': return send(200, await R.open(conn, b.wallet, String(b.symbol), b.side, Number(b.notionalUsd), { venue: b.venue, collateralUsd: b.collateralUsd }));
      case '/real/close': return send(200, await R.close(conn, b.wallet, String(b.symbol), { venue: b.venue, side: b.side, position: b.position }));
      default: return send(404, { error: 'not found' });
    }
  } catch (e: any) {
    return send(e instanceof R.Refused ? 400 : 502, { error: e.message?.slice(0, 400) ?? String(e) });
  }
});
server.listen(PORT, process.env.CLASHY_REAL_BIND ?? '127.0.0.1', () => console.log(`[real] order router on :${PORT}${setupRequired ? ` · Setup required: ${setupRequired}` : ''}`));
