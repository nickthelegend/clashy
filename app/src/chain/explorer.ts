// Links to Solana Explorer. It opens mainnet unless told otherwise, so a devnet link without its network says "not found".

/** `rpc` is where the thing lives; a rollup or a local chain is opened through its own address. */
export function explorerUrl(kind: 'tx' | 'address', id: string, rpc: string, rollup = false): string {
  const net = rollup || /127\.0\.0\.1|localhost/.test(rpc) ? `?cluster=custom&customUrl=${encodeURIComponent(rpc)}` : /devnet/.test(rpc) ? '?cluster=devnet' : '';
  return `https://explorer.solana.com/${kind}/${id}${net}`;
}
