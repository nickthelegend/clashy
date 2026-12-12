// MIT · Copyright (c) 2026 Nivesh Gajengi
// Hosted-relay mode for the browser drivers (e2e-game-trades.ts, e2e-duel.ts): CLASHY_E2E_HOSTED_RELAY=1 sends every
// sponsored transaction through the hosted relay (https://clashy-relay.201-18-198-162.sslip.io) instead of a loopback
// dev-open one, the way play.clashy.fun does:
//   - the page runs at origin https://play.clashy.fun: Playwright answers that origin's requests from a local web build
//     (CLASHY_E2E_LOCAL_URL, default http://127.0.0.1:8097) made with EXPO_PUBLIC_CLASHY_SPONSOR set to the hosted relay
//     and the device test wallet, so the relay's CORS check sees the app's real origin;
//   - the hosted relay requires a sign-in. The device-wallet build has no sign-in sheet, so the driver signs the same
//     Sign In With Solana message a wallet app signs (walletSiws.ts: domain play.clashy.fun, solana:devnet, 24 h) with the
//     player's own device key, and the page sends it as `Authorization: Bearer siws.…` on its POSTs to the relay. The
//     relay verifies the signature and refuses any transaction signed by another wallet.
// Nothing else changes: the relay checks, co-signs and sends the transactions itself.
//   cd app && EXPO_PUBLIC_CLASHY_SPONSOR=https://clashy-relay.201-18-198-162.sslip.io <the dist-devwallet env> \
//     npx expo export -p web --output-dir dist-devwallet-hosted && node scripts/serve-web.mjs 8097 dist-devwallet-hosted
import nacl from 'tweetnacl';
import type { BrowserContext } from 'playwright';
import type { Keypair } from '@solana/web3.js';
import * as siwsNs from '../../app/src/chain/walletSiws.ts';

// the app package is CommonJS to Node, so its named exports arrive on the default export
const { buildSignInInput, createSignInMessageText, readRelayToken, relayToken } = ((siwsNs as unknown as { default?: typeof siwsNs }).default ?? siwsNs) as typeof siwsNs;

export const HOSTED = process.env.CLASHY_E2E_HOSTED_RELAY === '1';
export const HOSTED_RELAY = process.env.CLASHY_E2E_RELAY ?? 'https://clashy-relay.201-18-198-162.sslip.io';
export const HOSTED_APP = 'https://play.clashy.fun';
const LOCAL = process.env.CLASHY_E2E_LOCAL_URL ?? 'http://127.0.0.1:8097';

/** A Sign In With Solana relay token signed by `kp` (what a wallet app's sign-in sheet returns). */
export function siwsToken(kp: Keypair) {
  const input = buildSignInInput('solana:devnet');
  const msg = Buffer.from(createSignInMessageText({ ...input, address: kp.publicKey.toBase58() }), 'utf8');
  const token = relayToken(msg, nacl.sign.detached(msg, kp.secretKey));
  const check = readRelayToken(token, { chainId: 'solana:devnet' });
  if (!check.ok) throw new Error(`SIWS token does not verify locally: ${check.reason}`);
  return token;
}

/** Serves https://play.clashy.fun from the local hosted-relay build and signs the player in to the hosted relay. */
export async function useHostedRelay(ctx: BrowserContext, kp: Keypair, onRelay?: (method: string, path: string, status: number, error?: string) => void) {
  const info = await fetch(`${HOSTED_RELAY}/info`).then((r) => r.json()) as { authRequired?: boolean; siws?: { domain: string } };
  if (!info.authRequired || info.siws?.domain !== 'play.clashy.fun') throw new Error(`the hosted relay ${HOSTED_RELAY} is not the signed-in relay the app uses: ${JSON.stringify(info)}`);
  await ctx.route(`${HOSTED_APP}/**`, async (route) => {
    const u = new URL(route.request().url());
    const r = await route.fetch({ url: `${LOCAL}${u.pathname}${u.search}` });
    await route.fulfill({ response: r });
  });
  const token = siwsToken(kp);
  await ctx.addInitScript(([relay, tok]) => {
    const f = window.fetch.bind(window);
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith(relay) && (init?.method ?? 'GET').toUpperCase() === 'POST') {
        const h = new Headers(init?.headers);
        h.set('authorization', `Bearer ${tok}`);
        init = { ...init, headers: h };
      }
      return f(input, init);
    };
  }, [HOSTED_RELAY, token] as const);
  // each relay answer, with the relay's own error text when it refused
  if (onRelay) ctx.on('response', (r) => {
    if (!r.url().startsWith(HOSTED_RELAY) || r.request().method() === 'OPTIONS') return;
    const at = [r.request().method(), new URL(r.url()).pathname, r.status()] as const;
    if (r.ok()) onRelay(...at);
    else void r.json().then((j: { error?: string }) => onRelay(...at, j.error), () => onRelay(...at, '(no body)'));
  });
}
