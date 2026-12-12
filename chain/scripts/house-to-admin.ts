// MIT · Copyright (c) 2026 Nivesh Gajengi
// Devnet test helper: the admin moves free test USDC out of the house vault to its own wallet with withdraw_house
// (admin only; open trades stay backed in their own vaults). Used to refill the test-USDC bank the on-chain tests
// fund their throwaway players from (CLASHY_TEST_USDC_FROM).
//   source .devnet.env && npx tsx scripts/house-to-admin.ts <usdc>
import { BN } from '@coral-xyz/anchor';
import { PublicKey } from '@solana/web3.js';
import { IS_LOCAL, IS_MAINNET, USDC, authority, baseProgram, tokenBalance, usdcAta } from '../tests/common.ts';

const T = { house: PublicKey.findProgramAddressSync([Buffer.from('house')], baseProgram.programId)[0] };

if (IS_LOCAL || IS_MAINNET) throw new Error('devnet only');
const amount = Number(process.argv[2]);
if (!(amount > 0)) throw new Error('usage: house-to-admin.ts <usdc>');
const before = await tokenBalance(T.house);
const sig = await baseProgram.methods.withdrawHouse(new BN(amount * USDC)).accountsPartial({ authority: authority.publicKey, house: T.house, to: usdcAta(authority.publicKey) }).rpc();
console.log('withdraw_house', amount, 'test USDC', sig, 'house', before / USDC, '->', (await tokenBalance(T.house)) / USDC);
process.exit(0);
