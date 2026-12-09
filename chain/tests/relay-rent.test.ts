// MIT · Copyright (c) 2026 Nivesh Gajengi
// Audit N-4 (round 2): the relay's rent-sponsorship limits, without a chain. A Sybil farm that rotates IPs inside one
// /24 hits the network's new-wallet cap and its share of the day's rent budget; one IP can't spend more than its share;
// lasting-rent instructions wait for a warmed-up player account.
// Run: npx tsx --test tests/relay-rent.test.ts
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  IP_NEW_WALLETS_PER_DAY, NET_NEW_WALLETS_PER_DAY, Quotas, RentBudget, Refusal, Warmup, needsWarmup, netOf,
} from '../scripts/relay-guard.ts';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 9, 12);
const wallet = (i: number) => `wallet-${i}`;

describe('relay rent limits (audit N-4, round 2)', () => {
  test('networks: /24 for IPv4 and IPv4-mapped IPv6, /64 for IPv6', () => {
    assert.equal(netOf('203.0.113.7'), '203.0.113.0/24');
    assert.equal(netOf('::ffff:203.0.113.250'), '203.0.113.0/24');
    assert.equal(netOf('2001:db8:1:2:aaaa::1'), '2001:db8:1:2::/64');
    assert.equal(netOf('2001:db8::1'), '2001:db8:0:0::/64');
    assert.equal(netOf('2001:0db8:0001:0002:0:0:0:9'), '2001:db8:1:2::/64');
    assert.notEqual(netOf('203.0.113.7'), netOf('203.0.114.7'));
  });

  test('a farm rotating IPs inside one /24 is capped at NET_NEW_WALLETS_PER_DAY new wallets', () => {
    const q = new Quotas();
    let n = 0;
    let refused: Refusal | null = null;
    // each IP stays under its own cap, so only the network cap can stop it
    for (let ip = 1; ip < 250 && !refused; ip++) {
      for (let k = 0; k < IP_NEW_WALLETS_PER_DAY - 1 && !refused; k++) {
        const w = wallet(n);
        try { q.take(w, `198.51.100.${ip}`, ['init_player'], [w], T0); n++; } catch (e) { refused = e as Refusal; }
      }
    }
    assert.equal(n, NET_NEW_WALLETS_PER_DAY);
    assert.equal(refused?.status, 429);
    assert.match(refused!.message, /network block/);
    // a different block is untouched, and the next UTC day the block can onboard again
    q.take(wallet(9_000), '198.51.101.1', ['init_player'], [wallet(9_000)], T0);
    q.take(wallet(9_001), '198.51.100.9', ['init_player'], [wallet(9_001)], T0 + DAY);
  });

  test('one IP spends at most its share of the rent budget; one network at most its share; the day caps everything', () => {
    const b = new RentBudget(1_000_000_000, 1_000, 2_500); // 1 SOL: 0.1 per IP, 0.25 per /24
    assert.deepEqual([b.ipCap(), b.netCap()], [100_000_000, 250_000_000]);
    b.check('203.0.113.1', T0);
    b.charge('203.0.113.1', 100_000_000, T0);
    assert.throws(() => b.check('203.0.113.1', T0), (e: Refusal) => e.status === 429 && /network address/.test(e.message));
    // other IPs in the same /24 share the network's 0.25 SOL
    b.charge('203.0.113.2', 100_000_000, T0);
    b.check('203.0.113.3', T0);
    b.charge('203.0.113.3', 50_000_000, T0);
    assert.throws(() => b.check('203.0.113.4', T0), (e: Refusal) => e.status === 429 && /network block/.test(e.message));
    // the rest of the internet still gets the remaining budget, until the day's total is spent
    for (let i = 0; i < 7; i++) b.charge(`192.0.${10 + i}.1`, 100_000_000, T0);
    assert.equal(b.state(T0).remainingLamports, 50_000_000);
    b.check('192.0.2.200', T0);
    b.charge('192.0.2.200', 50_000_000, T0);
    assert.throws(() => b.check('8.8.8.8', T0), (e: Refusal) => e.status === 503);
    const s = b.state(T0);
    assert.equal(s.spentLamports, 1_000_000_000);
    assert.equal(s.remainingLamports, 0);
    // a new UTC day starts from zero
    b.check('203.0.113.1', T0 + DAY);
    assert.equal(b.state(T0 + DAY).remainingLamports, 1_000_000_000);
  });

  test('bad shares are refused at startup', () => {
    assert.throws(() => new RentBudget(1, 0, 100), /Setup required/);
    assert.throws(() => new RentBudget(1, 100, 10_001), /Setup required/);
  });

  test('lasting rent waits for a warmed-up player; getting set up and playing do not', async () => {
    assert.equal(needsWarmup(['init_player', 'create_profile', 'ata', 'create_session']), false);
    assert.equal(needsWarmup(['open_trade']), false);
    assert.equal(needsWarmup(['create_clan']), true);
    assert.equal(needsWarmup(['create_tournament']), true);
    assert.equal(needsWarmup(['claim_captain']), true);
    const created = new Map<string, number | null>([['old', T0 / 1000 - 3600], ['new', T0 / 1000 - 60], ['none', null]]);
    let lookups = 0;
    const w = new Warmup(10, async (p) => { lookups++; return created.get(p) ?? null; });
    await w.require(['old'], T0);
    await assert.rejects(w.require(['new'], T0), (e: Refusal) => e.status === 429 && /9 min from now/.test(e.message));
    await assert.rejects(w.require(['none'], T0), (e: Refusal) => e.status === 403);
    await w.require(['new'], T0 + 9 * 60_000 + 1);
    const before = lookups;
    await w.require(['old', 'new'], T0 + DAY);
    assert.equal(lookups, before, 'a warmed-up player is not looked up again');
    // 0 minutes (the local stack) never looks anything up
    await new Warmup(0, async () => { throw new Error('no lookup expected'); }).require(['x'], T0);
  });
});
