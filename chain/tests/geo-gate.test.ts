// MIT · Copyright (c) 2026 Nivesh Gajengi
// Growth item G6, the relay's half: a mainnet relay sponsors a money-opening instruction only with a fresh location
// answer signed by play.clashy.fun/api/geo for a place the list allows. Real HMAC-SHA256 tokens, no chain needed.
// Run: npx tsx --test tests/geo-gate.test.ts
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, test } from 'node:test';
import { MONEY_OPENING_IXS, geoGate } from '../scripts/geo-gate.ts';
import { Refusal } from '../scripts/relay-guard.ts';

const { GEO_TOKEN_TTL_MS, signGeo } = createRequire(import.meta.url)('../../app/api/geo-token.ts') as typeof import('../../app/api/geo-token.ts');

const SECRET = 's'.repeat(48);
const ON = { enforced: true, secret: SECRET };
const T0 = Date.UTC(2026, 11, 10, 12);
const refused = (fn: () => unknown, status: number, re: RegExp) => assert.throws(fn, (e: unknown) => {
  assert.ok(e instanceof Refusal, `a Refusal, got ${e}`);
  assert.equal(e.status, status, e.message);
  assert.match(e.message, re);
  return true;
});
/** A token signed with the right secret for any claims, as if the list had allowed the place when it was issued. */
const raw = (claims: object, secret = SECRET) => {
  const body = `g1.${Buffer.from(JSON.stringify(claims)).toString('base64url')}`;
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
};

describe('relay geofence (G6)', () => {
  test('a fresh token for an allowed country lets a duel open', () => {
    const { token, exp } = signGeo('BR', 'BR-SP', SECRET, T0);
    assert.equal(exp, T0 + GEO_TOKEN_TTL_MS);
    const c = geoGate(ON, ['open_duel'], token, T0 + 60_000);
    assert.equal(c?.c, 'BR');
    assert.equal(c?.r, 'BR-SP');
  });

  test('every money-opening instruction is gated; settling, cancelling and withdrawing are not', () => {
    for (const ix of MONEY_OPENING_IXS) refused(() => geoGate(ON, [ix], undefined, T0), 403, /location check/);
    for (const ix of ['settle_duel', 'cancel_duel', 'abort_duel', 'withdraw_chest', 'settle_trade', 'cancel_trade', 'init_player', 'post']) {
      assert.equal(geoGate(ON, [ix], undefined, T0), null, ix);
    }
    // one money instruction among others is enough to need the check
    refused(() => geoGate(ON, ['init_player', 'join_tournament'], undefined, T0), 403, /^join_tournament:/);
  });

  test('an expired token is refused', () => {
    const { token } = signGeo('BR', null, SECRET, T0);
    refused(() => geoGate(ON, ['open_trade'], token, T0 + GEO_TOKEN_TTL_MS), 403, /expired/);
  });

  test('a forged token is refused: another secret, an edited payload, a swapped signature, junk', () => {
    const { token } = signGeo('BR', null, 'x'.repeat(48), T0);
    refused(() => geoGate(ON, ['open_duel'], token, T0), 403, /not signed by Clashy/);
    const good = signGeo('BR', null, SECRET, T0).token;
    const [, , sig] = good.split('.');
    const edited = `g1.${Buffer.from(JSON.stringify({ c: 'IN', r: null, iat: T0, exp: T0 + 60_000 })).toString('base64url')}.${sig}`;
    refused(() => geoGate(ON, ['open_duel'], edited, T0), 403, /not signed by Clashy/);
    for (const junk of ['', 'g1', 'g1.a.b', 'g2.e30.' + sig, 'nope.nope.nope']) {
      refused(() => geoGate(ON, ['open_duel'], junk, T0), 403, /location check/);
    }
  });

  test('impossible times are refused even when signed: issued in the future, or living longer than the TTL', () => {
    refused(() => geoGate(ON, ['open_duel'], raw({ c: 'BR', r: null, iat: T0 + 10 * 60_000, exp: T0 + 15 * 60_000 }), T0), 403, /impossible/);
    refused(() => geoGate(ON, ['open_duel'], raw({ c: 'BR', r: null, iat: T0, exp: T0 + 24 * 3600_000 }), T0 + 1), 403, /impossible/);
  });

  test('a blocked place is refused, even with a validly signed token (the list changed after it was issued)', () => {
    assert.throws(() => signGeo('IN', null, SECRET, T0), /blocked/);
    refused(() => geoGate(ON, ['open_duel'], raw({ c: 'IN', r: null, iat: T0, exp: T0 + 60_000 }), T0), 451, /Not available where you are/);
    refused(() => geoGate(ON, ['join_duel'], raw({ c: 'US', r: 'US-CA', iat: T0, exp: T0 + 60_000 }), T0), 451, /US/);
    // a blocked region inside an otherwise allowed country
    assert.throws(() => signGeo('UA', 'UA-43', SECRET, T0), /blocked/);
    refused(() => geoGate(ON, ['open_duel'], raw({ c: 'UA', r: 'UA-43', iat: T0, exp: T0 + 60_000 }), T0), 451, /UA-43/);
    assert.equal(geoGate(ON, ['open_duel'], signGeo('UA', 'UA-30', SECRET, T0).token, T0)?.c, 'UA');
  });

  test('a mainnet relay without CLASHY_GEO_SECRET refuses with Setup required, never lets money through', () => {
    const { token } = signGeo('BR', null, SECRET, T0);
    refused(() => geoGate({ enforced: true, secret: undefined }, ['open_duel'], token, T0), 503, /Setup required: CLASHY_GEO_SECRET/);
    refused(() => geoGate({ enforced: true, secret: 'short' }, ['open_duel'], token, T0), 503, /at least 32/);
    assert.throws(() => signGeo('BR', null, undefined, T0), /Setup required/);
  });

  test('the gated names are real sponsored instructions, and the relay checks them after sign-in, before any quota or send', () => {
    const idl = JSON.parse(readFileSync(new URL('../../app/src/chain/idl.json', import.meta.url), 'utf8')) as { instructions: { name: string }[] };
    const relaySrc = readFileSync(new URL('../scripts/sponsor.ts', import.meta.url), 'utf8');
    const sponsored = new Set([...relaySrc.match(/const PLAYER_IXS = new Set\(\[([\s\S]*?)\]\);/)![1].matchAll(/'(\w+)'/g)].map((m) => m[1]));
    for (const ix of MONEY_OPENING_IXS) {
      assert.ok(idl.instructions.some((i) => i.name === ix), `${ix} is in the IDL`);
      assert.ok(sponsored.has(ix), `${ix} is a sponsored player instruction`);
    }
    const body = relaySrc.match(/async function relay\([\s\S]*?\n\}/)![0];
    const at = (s: string) => { const i = body.indexOf(s); assert.ok(i >= 0, s); return i; };
    assert.ok(at('await authorize(') < at('geoGate(GEO, creates, geo)'));
    assert.ok(at('geoGate(GEO, creates, geo)') < at('quotas.take('));
    assert.ok(at('geoGate(GEO, creates, geo)') < at('tx.partialSign(sponsor)'));
    assert.match(relaySrc, /const GEO: GeoGate = \{ enforced: IS_MAINNET, secret: process\.env\.CLASHY_GEO_SECRET \}/);
  });

  test('devnet and the local stack do not check (test USDC has no value)', () => {
    assert.equal(geoGate({ enforced: false, secret: undefined }, ['open_duel', 'join_duel'], undefined, T0), null);
  });
});
