// The on-chain reads behind NFT pictures, against a real network: the app's devnet RPC (MagicBlock's, which also
// speaks DAS) unless TEST_RPC says otherwise; the public devnet endpoint rate-limits getTokenLargestAccounts hard.
// The holder of a real devnet NFT is found from the chain itself, then checked, and its name and image are read
// from its Metaplex metadata. Nothing is mocked. The two devnet tests only run with CLASHY_LIVE_TESTS=1
// (npm run test:live, and live.yml in CI), so `npm test` and ci.yml stay offline; the address and gateway rules always run.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeMetadata, gateway, metadataPda, privateAddress, Rpc } from '../src/nft.ts';

const rpc = new Rpc(process.env.TEST_RPC ?? 'https://rpc.magicblock.app/devnet', 'devnet');
const NFT = '14TaqRMuUYpUBhTBwXomMy7FHdyNANqv3i2T3W8DJwDz';
const STRANGER = '11111111111111111111111111111112';
/** Devnet reads run only when asked for: a skipped test says so, it never passes without the network. */
const live = process.env.CLASHY_LIVE_TESTS === '1' ? {} : { skip: 'live devnet RPC: run npm run test:live (CLASHY_LIVE_TESTS=1)' };
/** The public devnet RPC rate-limits some calls (HTTP 429): wait and ask again, a few times. */
async function patient<T>(f: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await f(); } catch (e) {
      if (i >= 4 || !/Too many requests|429/i.test((e as Error).message)) throw e;
      await new Promise((r) => setTimeout(r, 1500 * 2 ** i));
    }
  }
}

test('the metadata PDA is the account Metaplex wrote for the mint', live, async () => {
  const raw = await rpc.account(metadataPda(NFT));
  assert.ok(raw, 'the derived metadata account exists');
  const meta = decodeMetadata(raw!);
  assert.equal(meta?.mint, NFT);
  assert.ok(meta?.uri.startsWith('https://'), meta?.uri);
});

test('the current holder passes; a stranger and a fungible token do not', { ...live, timeout: 60_000 }, async () => {
  const largest = await patient(() => rpc.call<{ value: { address: string; amount: string }[] }>('getTokenLargestAccounts', [NFT]));
  const acc = largest.value.find((a) => a.amount === '1');
  assert.ok(acc, 'someone holds it');
  const info = await patient(() => rpc.call<{ value: { data: { parsed: { info: { owner: string } } } } }>('getAccountInfo', [acc!.address, { encoding: 'jsonParsed' }]));
  const holder = info.value.data.parsed.info.owner;
  assert.equal(await rpc.holds(holder, NFT), true);
  const pfp = await rpc.verify(holder, NFT);
  assert.equal(pfp.mint, NFT);
  assert.ok(pfp.name.length > 0);
  assert.match(pfp.image, /^https:\/\//);
  assert.equal(await rpc.holds(STRANGER, NFT), false);
  await assert.rejects(rpc.verify(STRANGER, NFT), (e: Error & { status?: number }) => e.status === 403);
  // devnet USDC: decimals 6, so never a picture even for a wallet that holds some
  assert.equal(await rpc.holds(STRANGER, '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU'), false);
  assert.equal(await rpc.stillHolds(holder, NFT), true);
  assert.equal(await rpc.stillHolds(STRANGER, NFT), false);
});

test('metadata is only fetched over https from public addresses', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.9', '172.20.1.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:10.0.0.1', '100.64.0.1']) assert.equal(privateAddress(ip), true, ip);
  for (const ip of ['8.8.8.8', '104.16.0.1', '2606:4700::1']) assert.equal(privateAddress(ip), false, ip);
  assert.equal(gateway('http://example.com/x.json'), null);
  assert.equal(gateway('file:///etc/passwd'), null);
  assert.match(gateway('ipfs://bafyabc/1.json')!, /^https:\/\/.+\/ipfs\/bafyabc\/1\.json$/);
  assert.equal(gateway('ar://abc'), 'https://arweave.net/abc');
});
