// Records a Clashy deployment from the chain itself (read-only): every address the deploy made, the upgrade authority,
// balances, and the transaction signatures of the deploy, then writes them to a JSON file. With --readme it also fills
// the README's mainnet table (between the mainnet:start / mainnet:end markers) with Solscan links.
//   npx tsx scripts/mainnet-record.ts <out.json> [--readme]
import { PublicKey } from '@solana/web3.js';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { BASE_URL, ER_URL, IS_FORK, P, USDC, authority, base, baseProgram, crank, programId, sponsor, tokenBalance } from '../tests/common.ts';

const out = process.argv[2];
if (!out) throw new Error('usage: mainnet-record.ts <out.json> [--readme]');
const pda = (s: string) => PublicKey.findProgramAddressSync([Buffer.from(s)], programId)[0];
const UPGRADEABLE = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
const programData = PublicKey.findProgramAddressSync([programId.toBuffer()], UPGRADEABLE)[0];
const pd = await base.getAccountInfo(programData);
const upgradeAuthority = pd && pd.data[12] === 1 ? new PublicKey(pd.data.subarray(13, 45)).toBase58() : null;
const cfg = await baseProgram.account.config.fetch(P.config);
const desk = await baseProgram.account.desk.fetchNullable(pda('desk'));
const keeper = pda('keeper');
const sha = createHash('sha256').update(readFileSync(new URL('../target/deploy/clashy.so', import.meta.url))).digest('hex');
const sigsOf = async (k: PublicKey) => (await base.getSignaturesForAddress(k, { limit: 100 }).catch(() => [])).filter((s) => !s.err).map((s) => s.signature);
const deploySigs = [...new Set([...(await sigsOf(programId)), ...(await sigsOf(authority.publicKey))])];
const sol = async (k: PublicKey) => (await base.getBalance(k)) / 1e9;

const record = {
  at: new Date().toISOString(),
  network: IS_FORK ? 'mainnet fork (local validator cloning mainnet; no real money)' : 'mainnet',
  base: BASE_URL.replace(/api-key=[^&]+/, 'api-key=…'),
  rollup: ER_URL.replace(/token=[^&]+/, 'token=…'),
  program: programId.toBase58(),
  programData: programData.toBase58(),
  programSha256: sha,
  upgradeAuthority,
  config: P.config.toBase58(),
  vrfRequired: cfg.vrfRequired,
  vrfQueue: cfg.vrfQueue.toBase58(),
  rollupValidator: cfg.erValidator.toBase58(),
  crank: cfg.crank.toBase58(),
  treasuryUsdcAccount: cfg.treasury.toBase58(),
  coins: cfg.coins.slice(0, cfg.coinCount).map((c, i) => ({ index: i, symbol: Buffer.from(c.symbol).toString().replace(/\0+$/, ''), feed: c.feed.toBase58() })),
  keeper: keeper.toBase58(),
  desk: desk ? { address: pda('desk').toBase58(), house: pda('house').toBase58(), houseUsdc: (await tokenBalance(pda('house'))) / USDC, edgeBps: desk.edgeBps, markets: desk.marketCount } : null,
  wallets: { admin: authority.publicKey.toBase58(), adminSol: await sol(authority.publicKey), sponsor: sponsor.publicKey.toBase58(), sponsorSol: await sol(sponsor.publicKey), crank: crank.publicKey.toBase58(), crankSol: await sol(crank.publicKey) },
  signatures: deploySigs,
};
writeFileSync(out, JSON.stringify(record, null, 2) + '\n');
console.log(`recorded ${record.network}: program ${record.program}, ${deploySigs.length} signatures, upgrade authority ${upgradeAuthority} -> ${out}`);

if (process.argv.includes('--readme')) {
  if (IS_FORK) throw new Error('--readme is for the real mainnet deploy only');
  const s = (k: string, kind = 'account') => `[\`${k.slice(0, 4)}…${k.slice(-4)}\`](https://solscan.io/${kind}/${k})`;
  const rows = [
    ['Program `clashy`', s(record.program)],
    ['Program data (upgrade authority ' + (upgradeAuthority ? s(upgradeAuthority) : 'none') + ')', s(record.programData)],
    ['Config (VRF required, MagicBlock base queue)', s(record.config)],
    ['Rollup validator (MagicBlock mainnet TEE)', s(record.rollupValidator)],
    ['Keeper (MagicBlock cranks + Magic Actions)', s(record.keeper)],
    ...(record.desk ? [['Game-trade desk / house vault', `${s(record.desk.address)} / ${s(record.desk.house)} (${record.desk.houseUsdc} USDC)`]] : []),
    ...record.coins.map((c) => [`Coin ${c.symbol} price account`, s(c.feed)]),
    ['Deploy transactions', `${deploySigs.length}: ${deploySigs.slice(0, 3).map((x) => s(x, 'tx')).join(', ')}${deploySigs.length > 3 ? ', … (all in docs/proof/mainnet.json)' : ''}`],
  ];
  const table = `| What | Address |\n|---|---|\n${rows.map(([a, b]) => `| ${a} | ${b} |`).join('\n')}`;
  const p = new URL('../../README.md', import.meta.url);
  const readme = readFileSync(p, 'utf8');
  const re = /<!-- mainnet:start -->[\s\S]*?<!-- mainnet:end -->/;
  if (!re.test(readme)) throw new Error('README.md has no <!-- mainnet:start --> / <!-- mainnet:end --> markers');
  writeFileSync(p, readme.replace(re, `<!-- mainnet:start -->\nDeployed ${record.at.slice(0, 10)} (read back from mainnet by scripts/mainnet-record.ts):\n\n${table}\n<!-- mainnet:end -->`));
  console.log('README mainnet table filled');
}
