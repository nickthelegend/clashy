#!/usr/bin/env bash
# A local validator that clones what Clashy's mainnet deploy touches, from mainnet, so scripts/mainnet-deploy.sh can be
# rehearsed with no real money: MagicBlock's delegation and VRF programs, the VRF base queue, the three MagicBlock oracle
# price accounts the coins point at, mainnet USDC's mint, and the rollup validator's fee vault if it exists.
# The rehearsal's admin key gets a USDC account holding test USDC written into the fork (an injected account; the mint
# stays Circle's, so nothing else can mint).
#   bash scripts/mainnet-fork.sh <admin pubkey> <usdc amount>   ->  :8941 (faucet :9941), ledger in .mainnet-fork/
#   bash scripts/mainnet-fork.sh --stop
# One validator at a time on this Mac: the caller holds grokbot/.locks/chain (see research/next/MAINNET-READY-NOV29.md).
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
DIR="$HERE/.mainnet-fork"
PORT=8941
MAINNET="${CLASHY_MAINNET_RPC:-https://api.mainnet-beta.solana.com}"
if [ "${1:-}" = "--stop" ]; then
  [ -f "$DIR/pid" ] && kill "$(cat "$DIR/pid")" 2>/dev/null && echo "fork stopped" || echo "no fork running"
  rm -f "$DIR/pid"; exit 0
fi
ADMIN="${1:?usage: mainnet-fork.sh <admin pubkey> <usdc amount>}"
AMOUNT="${2:-100}"
rm -rf "$DIR"; mkdir -p "$DIR"
USDC=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v
# the admin's USDC associated token account, holding AMOUNT USDC (an SPL token account written by hand)
(cd "$HERE" && node -e "
const {PublicKey}=require('@solana/web3.js');
const T=new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'),A=new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const mint=new PublicKey('$USDC'),owner=new PublicKey('$ADMIN');
const ata=PublicKey.findProgramAddressSync([owner.toBuffer(),T.toBuffer(),mint.toBuffer()],A)[0];
const d=Buffer.alloc(165); mint.toBuffer().copy(d,0); owner.toBuffer().copy(d,32); d.writeBigUInt64LE(BigInt(Math.round($AMOUNT*1e6)),64); d[108]=1;
require('fs').writeFileSync('$DIR/admin-usdc.json',JSON.stringify({pubkey:ata.toBase58(),account:{lamports:2039280,data:[d.toString('base64'),'base64'],owner:T.toBase58(),executable:false,rentEpoch:0,space:165}}));
const fv=PublicKey.findProgramAddressSync([Buffer.from('magic-fee-vault'),new PublicKey('MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo').toBuffer()],new PublicKey('DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh'))[0];
console.log(ata.toBase58()+' '+fv.toBase58());" > "$DIR/derived")
read -r ATA FEEVAULT < "$DIR/derived"
ARGS=(--url "$MAINNET"
  --clone-upgradeable-program DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh
  --clone-upgradeable-program Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz
  --clone Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh
  --clone "$USDC"
  --clone ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu --clone 71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr --clone 5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG
  --account "$ATA" "$DIR/admin-usdc.json")
if curl -fsS "$MAINNET" -X POST -H 'content-type: application/json' -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"getAccountInfo\",\"params\":[\"$FEEVAULT\"]}" | grep -q '"owner"'; then
  ARGS+=(--maybe-clone "$FEEVAULT")
fi
solana-test-validator --ledger "$DIR/ledger" --rpc-port $PORT --faucet-port 9941 --gossip-port 8950 --dynamic-port-range 8951-8990 \
  --limit-ledger-size 5000000 "${ARGS[@]}" >"$DIR/fork.log" 2>&1 &
echo $! > "$DIR/pid"
for _ in $(seq 1 120); do
  curl -fsS "http://127.0.0.1:$PORT" -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' 2>/dev/null | grep -q ok && { echo "mainnet fork ready on :$PORT (admin USDC account $ATA holds $AMOUNT)"; exit 0; }
  sleep 2
done
echo "!! the fork never became healthy; see $DIR/fork.log" >&2; exit 1
