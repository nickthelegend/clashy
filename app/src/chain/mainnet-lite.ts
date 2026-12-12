// MIT · Copyright (c) 2026 Nivesh Gajengi
// Mainnet Lite: real-money clashes with no Clashy program and nothing held by Clashy. Each leg is the player's own
// Phoenix order from their own wallet; the Mainnet Lite server (chain/scripts/mainnet-lite/server.ts) builds it
// unsigned and scores the clash from the chain. No pot: the win is Elo and trophies.
// Pure: no React Native imports, so the rules and the copy are unit-tested in Node (tests/mainnet-lite.test.ts).

/** The Mainnet Lite server for this build; empty means the screen says "Setup required". */
export const LITE_URL = (process.env.EXPO_PUBLIC_CLASHY_LITE ?? '').replace(/\/$/, '');
export const NO_POT = 'No pot on mainnet yet: you keep your own position; the win is Elo and trophies.';
export const CONNECT = 'Connect a wallet';
/** Mainnet's rent for a 1,520-byte Phoenix trader account, read from mainnet's Rent sysvar on Dec 12, 2026
 *  (2,575 lamports per byte): 0.0042436 SOL. The server reports its cluster's live figure; this is the fallback. */
export const MAINNET_TRADER_RENT_SOL = 0.0042436;
export const registerTitle = (rentSol = MAINNET_TRADER_RENT_SOL) => `Register your Phoenix trader (≈${rentSol.toFixed(4)} SOL rent, paid by you)`;
export const REGISTER = registerTitle();
export const DEVICE_REFUSED = 'The device test wallet never signs on mainnet. Sign in with Privy or a wallet app.';

/** The device-held test key lives in plain app storage: fine for local stacks and devnet test money, never mainnet. */
export function deviceKeyAllowed(net: string | undefined): boolean {
  return !(net ?? '').trim().toLowerCase().startsWith('mainnet');
}

export type LiteCluster = 'mainnet' | 'fork';
export type LiteTrader = { registered: boolean; collateralUsd?: number; lots?: string; rentSol?: number };
export type LiteStepKey = 'setup' | 'connect' | 'device' | 'register' | 'deposit' | 'ready';
export type LiteStep = { key: LiteStepKey; title: string; body: string };

/** What the screen asks for next, in order: a server, a wallet that may sign there, a Phoenix trader, margin. */
export function liteStep(o: { server: string; cluster: LiteCluster | null; wallet: { kind: 'privy' | 'device' | 'mwa' } | null; trader: LiteTrader | null }): LiteStep {
  if (!o.server) return { key: 'setup', title: 'Setup required', body: 'EXPO_PUBLIC_CLASHY_LITE (the Mainnet Lite server) is not set in this build.' };
  if (!o.wallet) return { key: 'connect', title: CONNECT, body: 'Your own wallet signs every order. Clashy never holds a key or your money.' };
  if (o.wallet.kind === 'device' && o.cluster !== 'fork') return { key: 'device', title: 'Use your own wallet', body: DEVICE_REFUSED };
  if (!o.trader?.registered) return { key: 'register', title: registerTitle(o.trader?.rentSol), body: "Phoenix's onboarding opens a trader account in your wallet's name, once." };
  if (!(Number(o.trader.collateralUsd) > 0)) return { key: 'deposit', title: 'Add USDC margin', body: 'Move USDC from your wallet into your own Phoenix margin. You can withdraw it on Phoenix any time.' };
  return { key: 'ready', title: 'Ready', body: `${Number(o.trader.collateralUsd).toFixed(2)} USDC of Phoenix margin in your account.` };
}

export type LiteSeat = { wallet: string; side: 'long' | 'short'; open?: { signature: string; baseLots: string }; close?: { signature: string } };
export type LiteClash = {
  id: string; market: string; usd: number; windowSecs: number; graceSecs: number; startsAt: number | null; endsAt: number | null; seats: LiteSeat[];
  result: null | { state: 'scored' | 'void'; winner: string | null; tie: boolean; why: string; returns: { wallet: string; returnBps: number | null }[] };
  receipts: { wallet: string; signature: string }[];
};

/** One line for where the clash stands, for the player `me`. */
export function clashLine(c: LiteClash, me: string, nowSecs: number): string {
  const seat = c.seats.find(s => s.wallet === me);
  if (c.result) {
    if (c.result.state === 'void') return `Void: ${c.result.why}`;
    if (c.result.tie) return 'A tie: equal returns';
    return c.result.winner === me ? `You win: ${c.result.why}` : `Your rival wins: ${c.result.why}`;
  }
  if (c.startsAt === null || c.endsAt === null) return `Waiting for a rival. Share the code ${c.id}`;
  if (!seat) return 'You are not in this clash';
  const left = c.endsAt - nowSecs;
  if (!seat.open) return left > 0 ? `Open your ${seat.side} leg: ${left} s left in the window` : 'The window closed before your open';
  if (!seat.close) return left > 0 ? `Holding your ${seat.side}: ${left} s to the bell` : `The bell rang: close your leg within ${Math.max(0, c.endsAt + c.graceSecs - nowSecs)} s`;
  return "Closed. Waiting for your rival's close";
}

export class LiteApiError extends Error {
  code: string | undefined;
  status: number;
  constructor(message: string, code: string | undefined, status: number) { super(message); this.code = code; this.status = status; }
}
/** A call to the Mainnet Lite server; a refusal comes back as its readable reason. */
export async function liteApi<T>(method: 'GET' | 'POST', path: string, body?: unknown, base = LITE_URL): Promise<T> {
  if (!base) throw new LiteApiError('Setup required: EXPO_PUBLIC_CLASHY_LITE', 'setup', 0);
  let r: Response;
  try {
    r = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { throw new LiteApiError("Can't reach the Mainnet Lite server. Check your connection.", 'setup', 0); }
  const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` })) as T & { error?: string; code?: string };
  if (!r.ok) throw new LiteApiError(j.error ?? `HTTP ${r.status}`, j.code, r.status);
  return j;
}
