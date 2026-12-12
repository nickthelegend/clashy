// MIT · Copyright (c) 2026 Nivesh Gajengi
// Feed the signed local desk from actual MagicBlock PriceUpdateV2 readings when its native accounts are absent.
import fs from 'node:fs';
import { Connection, PublicKey, Transaction } from '@solana/web3.js';
import { BN, BASE_URL, ER_URL, IS_LOCAL, LOCAL_ER_VALIDATOR, P, authority, base, baseProgram, crank, er, erProgram, programId, sendEr, sleep, until } from '../tests/common.ts';

const loopback = (url: string) => ['localhost', '127.0.0.1'].includes(new URL(url).hostname);
if (!IS_LOCAL || !loopback(BASE_URL) || !loopback(ER_URL) || process.env.CLASHY_SIGNED_STILLS !== '1')
  throw new Error('The capture price relay requires the local desk and rollup');
const oracleOwner = new PublicKey('PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd');
const discriminator = Buffer.from([234, 161, 14, 36, 172, 239, 15, 232]);
const source = new URL(process.env.CLASHY_CAPTURE_ORACLE_RPC!);
if (source.protocol !== 'https:' || !source.hostname.endsWith('.magicblock.app'))
  throw new Error('Select the published MagicBlock rollup for read-only prices');
const upstream = new Connection(source.href, 'confirmed');
const markets: {sym: string; source: string; account: string}[] = JSON.parse(fs.readFileSync(new URL('../markets.json', import.meta.url), 'utf8')).markets;
const deskKey = PublicKey.findProgramAddressSync([Buffer.from('desk')], programId)[0];
const desk = await baseProgram.account.desk.fetch(deskKey);
const current = await er.getMultipleAccountsInfo(markets.map(m => new PublicKey(m.account)));
const assets = markets.flatMap((market, index) => {
  if (market.source !== 'magicblock' || current[index]?.owner.equals(oracleOwner)) return [];
  const id = 128 + index;
  return [{ market, index, id, source: new PublicKey(market.account), feed: P.feed(id), lastPublish: 0 }];
});
if (!assets.length) { console.log('Native desk price accounts available'); process.exit(0); }
// MagicBlock rollups return the same placeholder genesis hash. The desk base must have a local genesis.
if (['5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d', 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1'].includes(await base.getGenesisHash()))
  throw new Error('The signed capture desk requires a local base genesis');
const read = async () => (await upstream.getMultipleAccountsInfoAndContext(assets.map(a => a.source), 'confirmed')).value;
const initial = await read();
for (const [i, asset] of assets.entries()) {
  if (!initial[i]?.owner.equals(oracleOwner) || !initial[i]!.data.subarray(0, 8).equals(discriminator))
    throw new Error('Published oracle unavailable for ' + asset.market.sym);
  const info = await base.getAccountInfo(asset.feed);
  if (!info) await baseProgram.methods.initFeed(asset.id).accountsPartial({ authority: authority.publicKey, feed: asset.feed }).rpc();
  if (!info || info.owner.equals(programId)) {
    await baseProgram.methods.delegateFeed(asset.id).accountsPartial({ authority: authority.publicKey, feed: asset.feed })
      .remainingAccounts([{ pubkey: LOCAL_ER_VALIDATOR, isSigner: false, isWritable: false }]).rpc();
  }
  await until('delegated price account ' + asset.market.sym, 30000, async () => (await er.getAccountInfo(asset.feed))?.owner.equals(programId));
  await baseProgram.methods.setMarket(asset.index, asset.feed, desk.volBps[asset.index]!).accountsPartial({authority: authority.publicKey}).rpc();
}
console.log('Local desk markets consuming fresh published MagicBlock values:', assets.map(a => a.market.sym).join(', '));
let passes = 0;
let ready = false;
for (;;) {
  try {
    const updated = await read();
    const writes = [];
    const now = Date.now() / 1000;
    for (const [i, account] of updated.entries()) {
      const asset = assets[i];
      if (!account?.owner.equals(oracleOwner) || !account.data.subarray(0, 8).equals(discriminator)) continue;
      const data = account.data;
      const rawOffset = data[40] === 0 ? 74 : 73;
      const price = data.readBigInt64LE(rawOffset);
      const published = Number(data.readBigInt64LE(rawOffset + 20));
      if (price <= 0n || published <= asset.lastPublish || published > now + 1 || now - published > 3) continue;
      // the oracle's own publish time is the source time; the program bounds the move per second (audit H-4)
      const ix = await erProgram.methods.pushPrice(new BN(price.toString()), new BN(published)).accountsPartial({ crank: crank.publicKey, feed: asset.feed }).instruction();
      writes.push({ asset, published, ix });
    }
    const sends = [];
    for (let i = 0; i < writes.length; i += 9) {
      const batch = writes.slice(i, i + 9).filter(w => Date.now() / 1000 - w.published <= 3);
      if (!batch.length) continue;
      sends.push(sendEr({ transaction: async () => new Transaction().add(...batch.map(w => w.ix)) }, crank, crank)
        .then(() => { for (const w of batch) w.asset.lastPublish = w.published; }));
    }
    const results = await Promise.allSettled(sends);
    for (const result of results) if (result.status === 'rejected') throw result.reason;
    if (!ready && assets.every(a => Date.now() / 1000 - a.lastPublish < 15)) {
      ready = true;
      console.log('All local desk feeds have confirmed fresh prices.');
    }
    if (++passes === 1 || passes % 120 === 0) console.log(new Date().toISOString(), 'fresh observations', writes.length);
  } catch (e) {
    console.error('Price relay:', (e as Error).message.replace(/https?:\/\/\S+/g, '[endpoint omitted]').slice(0,170));
  }
  await sleep(1000);
}
