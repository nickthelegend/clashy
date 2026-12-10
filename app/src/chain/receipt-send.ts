// Signs and sends a round receipt (./round-receipt.ts) on Solana devnet: the player's wallet signs the memo, the sponsor
// relay pays the fee (chain/scripts/sponsor.ts allows Clashy round-receipt memos on devnet only). Nothing is faked: a
// missing wallet, network or relay comes back as a "Setup required" reason instead of a signature.
import { Transaction } from '@solana/web3.js';
import { IS_MAINNET, NET, sendSponsored, type WalletSigner } from './client';
import { devnetTxUrl, encodeCall, encodeReceipt, receiptInstruction, type CallCommit, type RoundReceipt } from './round-receipt';

/** Receipts go to devnet only: EXPO_PUBLIC_CLASHY_NET=devnet and a devnet RPC in EXPO_PUBLIC_CLASHY_BASE. */
export const RECEIPTS_ON = !IS_MAINNET && (process.env.EXPO_PUBLIC_CLASHY_NET ?? '').toLowerCase() === 'devnet';

/** Why this build can't write a receipt right now, or null when it can. */
export const SIGN_IN_WHY = 'Sign in to sign this round on Solana devnet and rank on today’s leaderboard.';
export function receiptBlocker(signer: WalletSigner | null | undefined, wallet?: { status: string; error?: string }): string | null {
  if (!RECEIPTS_ON) return 'Setup required: round receipts are written on Solana devnet (EXPO_PUBLIC_CLASHY_NET=devnet).';
  // a build without a sign-in provider can't be fixed by the player: name what the build is missing instead
  if (!signer && wallet?.status === 'setup') return wallet.error ?? 'Setup required: sign-in is not configured in this build.';
  if (!signer) return SIGN_IN_WHY;
  return null;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Only a failure before anything reached the relay is retried (no blockhash yet), so a receipt is never sent twice. */
const beforeSend = (e: unknown) => /failed to get recent blockhash/i.test(String((e as Error)?.message ?? e));

export const sendRoundReceipt = (signer: WalletSigner, receipt: RoundReceipt) => sendMemo(signer, encodeReceipt(receipt));
/** The call, committed on devnet before its minute: what the daily leaderboard scores. */
export const sendCallCommit = (signer: WalletSigner, call: CallCommit) => sendMemo(signer, encodeCall(call));

async function sendMemo(signer: WalletSigner, memo: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      const signature = await sendSponsored(new Transaction().add(receiptInstruction(signer.publicKey, memo)), 'base', signer);
      return { signature, memo, url: devnetTxUrl(signature), rpc: NET.base };
    } catch (e) {
      if (beforeSend(e) && attempt < 2) { await wait(4_000 * (attempt + 1)); continue; }
      if (beforeSend(e) && /429/.test(String((e as Error).message))) {
        throw new Error(`the Solana devnet RPC (${new URL(NET.base).host}) is rate-limiting this app. Try again in a minute, or set EXPO_PUBLIC_CLASHY_BASE to a devnet RPC with more room.`);
      }
      throw e;
    }
  }
}
