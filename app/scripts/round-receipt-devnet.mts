// Plays one Trending War and one Fresh Pool round on live CoinGecko data and writes each round receipt to Solana devnet
// through the app's own code path (src/chain/receipt-send.ts → sendSponsored → the sponsor relay). The player is a fresh
// device test wallet; the relay pays the fee. Nothing here invents a price, a candle or a signature.
//
//   (chain) CLASHY_BASE=https://api.devnet.solana.com CLASHY_ER=https://devnet.magicblock.app \
//           CLASHY_ER_VALIDATOR=MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo CLASHY_ROLE=relay CLASHY_RELAY_DEV_OPEN=1 \
//           CLASHY_SPONSOR=<devnet sponsor keypair path> CLASHY_SPONSOR_PORT=8795 npx tsx scripts/sponsor.ts
//   (app)   EXPO_PUBLIC_CLASHY_NET=devnet EXPO_PUBLIC_CLASHY_BASE=https://api.devnet.solana.com \
//           EXPO_PUBLIC_CLASHY_SPONSOR=http://127.0.0.1:8795 npx tsx --tsconfig tsconfig.json scripts/round-receipt-devnet.mts
// CoinGecko is read with the server's own proxy handlers, on the plan its environment selects (keyless by default).
import { Keypair } from '@solana/web3.js';
import { featuredCoins, poolCandles, solanaPools, status } from '../../server/src/coingecko.ts';
import type { RoundReceipt } from '../src/chain/round-receipt.ts';
// the app's modules are CommonJS under tsx (app/package.json has no "type"), so they load through import()
const cjs = async <T,>(m: Promise<T & { default?: T }>) => { const x = await m; return (x.default ?? x) as T; };
const { deviceSigner, base } = await cjs(import('../src/chain/client.ts'));
const { receiptBlocker, sendRoundReceipt } = await cjs(import('../src/chain/receipt-send.ts'));
const { MINUTE, nextMinute, scorePoolMinute } = await cjs(import('../src/games/pool-minute.ts'));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const signer = deviceSigner(Keypair.generate());
const blocked = receiptBlocker(signer);
if (blocked) throw new Error(blocked);
console.log('player (device test wallet):', signer.publicKey.toBase58());

async function trendingWar(): Promise<RoundReceipt> {
  const live = (await featuredCoins()).filter((c) => c.featured && c.quote && Date.now() - c.quote.t < 90_000);
  if (live.length < 2) throw new Error('Fewer than two trending coins with fresh CoinGecko prices right now.');
  const [mine, bot] = live;
  console.log(`Trending War: you back ${mine!.id} at $${mine!.quote!.p}, Clashy Bot backs ${bot!.id} at $${bot!.quote!.p}`);
  const bell = Date.now() + 60_000;
  await sleep(60_000);
  // the first CoinGecko observation at or after the bell settles each side, as in the game
  for (let i = 0; i < 12; i++) {
    const now = new Map((await featuredCoins()).map((c) => [c.id, c.quote]));
    const a = now.get(mine!.id), b = now.get(bot!.id);
    if (a && b && a.t >= bell - 60_000 && a.t > mine!.quote!.t && b.t > bot!.quote!.t) {
      const ma = a.p / mine!.quote!.p - 1, mb = b.p / bot!.quote!.p - 1;
      const mult = ma === mb ? 1 : ma > mb ? 2 : 0;
      console.log(`  bell: ${mine!.id} ${(ma * 100).toFixed(3)}% vs ${bot!.id} ${(mb * 100).toFixed(3)}% → x${mult}`);
      return { mode: 'trending-war', mult,
        you: { id: mine!.id, p0: mine!.quote!.p, t0: mine!.quote!.t, p1: a.p, t1: a.t },
        bot: { id: bot!.id, p0: bot!.quote!.p, t0: bot!.quote!.t, p1: b.p, t1: b.t } };
    }
    await sleep(15_000);
  }
  throw new Error('No new CoinGecko observation came in after the bell.');
}

async function freshPool(): Promise<RoundReceipt> {
  const { fresh, source } = await solanaPools();
  if (!fresh.length) throw new Error('No new pump.fun pool in the current Solana lists.');
  for (const pool of fresh.slice(0, 6)) {
    const target = nextMinute(Date.now());
    console.log(`Fresh Pool: call "up" on ${pool.name} (${pool.address}) for ${new Date(target).toISOString()} · data: ${source}`);
    await sleep(Math.max(0, target + MINUTE + 5_000 - Date.now()));
    for (;;) {
      const result = scorePoolMinute(target, 'up', Date.now(), await poolCandles(pool.address).catch(() => []));
      if (result.kind === 'settled') {
        const bar = result.candle;
        console.log(`  candle ${new Date(bar.t).toISOString()}: open ${bar.o} close ${bar.c} volume $${bar.v} → x${result.multiplier}`);
        return { mode: 'fresh-pool', pool: pool.address, source: source === 'CoinGecko' ? 'coingecko' : 'geckoterminal', side: 'up', minute: bar.t, o: bar.o, c: bar.c, v: bar.v, mult: result.multiplier };
      }
      if (result.kind === 'refund') { console.log('  no traded candle for that minute (refund in the game); next pool'); break; }
      await sleep(20_000);
    }
  }
  throw new Error('None of the fresh pools traded in the called minute.');
}

const rounds = await Promise.allSettled([trendingWar(), freshPool()]);
for (const r of rounds) {
  if (r.status === 'rejected') { console.log('round not played:', (r.reason as Error).message); continue; }
  const sent = await sendRoundReceipt(signer, r.value);
  const tx = await base.getTransaction(sent.signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
  const logged = tx?.meta?.logMessages?.find((l) => l.includes('Memo (len'));
  console.log(`${r.value.mode} receipt: ${sent.signature}\n  ${sent.url}\n  memo: ${sent.memo}\n  fee payer: ${tx?.transaction.message.getAccountKeys().get(0)?.toBase58()} · slot ${tx?.slot} · log: ${logged ?? '(no memo log)'}`);
}
console.log('CoinGecko proxy:', JSON.stringify(status()));
