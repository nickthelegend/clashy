# Nick’s mainnet recording run

1. **Choose the two signers.** Use the dedicated house trading wallet for Phoenix onboarding and Flight builder registration. Use a separate player wallet for the venue rounds. Start with a player wallet that has no open positions. Switch accounts in Phantom before reviewing each transaction. The admin and upgrade authorities have no role here.

   Budget about **0.1 SOL for builder registration**. Allow additional SOL for trader account rent on each new Phoenix account and transaction fees. Carry 0.05 SOL per new trader as a working allowance and inspect the wallet’s actual debit before signing. Fund the player with 20 USDC for the Phoenix deposit and another 10 USDC for the Jupiter round. These amounts are collateral. A $20 Phoenix fill at a 5 bps builder fee costs about $0.01 per side in builder fees, plus venue fees and spread. Jupiter quotes its open and close fees for the actual size. Funding, price movement, price impact and transaction fees affect the ending balance.

2. **Prepare the router and the local review page.** From the repository root, in a shell with the read-only mainnet RPC already in `CLASHY_PHOENIX_RPC`, enter the two public addresses. The router builds and simulates. The review page uses Phantom to sign only after you press its button.

   ```bash
   cd chain
   read -r -p 'Builder public address: ' BUILDER
   read -r -p 'Player public address: ' PLAYER
   export CLASHY_FLIGHT_BUILDER="$BUILDER" CLASHY_FLIGHT_BPS=5
   export REVIEW="$(mktemp -d)" ROUTER=http://127.0.0.1:8793
   mkdir -p ../docs/proof/mainnet
   cp scripts/real/review.html "$REVIEW/index.html"
   cp node_modules/@solana/web3.js/lib/index.iife.min.js "$REVIEW/web3.js"
   python3 -m http.server 8794 --bind 127.0.0.1 --directory "$REVIEW" &
   REVIEW_PID=$!
   node_modules/.bin/tsx scripts/real-router.ts &
   ROUTER_PID=$!
   curl -fsS "$ROUTER/real/info" | jq
   ```

   Use Bash for these commands. Check the builder address, fee and limits in the response. On Solana Explorer, select Mainnet Beta and open each wallet address to confirm its SOL and USDC balances.

3. **Use this review procedure for each order below.** Define the two shell functions once. `build` refreshes the unsigned order file after a successful simulation. Open or refresh `http://127.0.0.1:8794`, inspect its summary and the transaction in Phantom, then choose **Review in Phantom**. Save the downloaded file as `signed.json` inside the directory printed by the command below, replacing the previous signed transaction. Sign and submit promptly. If the blockhash expires, rebuild and review that step again after checking the wallet’s history.

   ```bash
   echo "$REVIEW"
   build() {
     rm -f "$REVIEW/order.json" "$REVIEW/signed.json"
     curl -fsS -H 'Content-Type: application/json' -d "$2" "$ROUTER/real/$1" > "$REVIEW/next.json" &&
       jq -e '.simulation.ok == true and (.tx | type == "string")' "$REVIEW/next.json" >/dev/null &&
       mv "$REVIEW/next.json" "$REVIEW/order.json"
   }
   submit() {
     node --input-type=module -e '
       import fs from "node:fs";
       import {Connection,VersionedTransaction} from "@solana/web3.js";
       const read = name => JSON.parse(fs.readFileSync(process.env.REVIEW + "/" + name + ".json"));
       const tx = VersionedTransaction.deserialize(Buffer.from(read("signed").tx,"base64"));
       const order = VersionedTransaction.deserialize(Buffer.from(read("order").tx,"base64"));
       if (!Buffer.from(tx.message.serialize()).equals(Buffer.from(order.message.serialize()))) throw Error("Signed order mismatch");
       const c = new Connection(process.env.CLASHY_PHOENIX_RPC,"confirmed");
       if (await c.getGenesisHash() !== "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d") throw Error("Wrong cluster");
       const signature = await c.sendRawTransaction(tx.serialize(),{maxRetries:0});
       console.log(signature);'
   }
   ```

   For each confirmed transaction below, open the signature in Solana Explorer, verify **Success**, the fee payer, instructions, balance changes and any inner instructions. Record the **confirmed** signature with the indicated step name. For example, run `read -r SIG`, paste the signature, then run `printf '%s\n' "$SIG" > ../docs/proof/mainnet/phoenix-open.txt`. Use a new filename for each step and each recording.

4. **Register each new Phoenix trader.** Run the account lookup with `W="$BUILDER"` first and then with `W="$PLAYER"`. If registered, proceed to the next wallet. Otherwise build, review in that wallet and separately submit via the onboarding endpoint so Phoenix can co-sign.

   ```bash
   W="$BUILDER"
   curl -fsS "$ROUTER/real/account/$W" | jq
   build register "$(jq -n --arg w "$W" '{wallet:$w}')"
   # After wallet review
   curl -fsS -H 'Content-Type: application/json' --data-binary @"$REVIEW/signed.json" "$ROUTER/real/register/send" | jq
   ```

   Repeat with `W="$PLAYER"`. Verify the trader account creation and rent debit on the explorer and `registered: true` on the account endpoint. Record `builder-trader-register.txt` and `player-trader-register.txt` as applicable.

5. **Register the 5 bps Flight builder.** Select the builder wallet. Run the unsigned form of the trader command, review the builder address and fee, sign through the review page and enter `submit` separately.

   ```bash
   node_modules/.bin/tsx scripts/phoenix-trader.ts builder 5 --unsigned "$BUILDER" > "$REVIEW/order.json"
   ```

   Verify the Flight program’s Register Builder instruction, the authority and rent debit. Record `flight-builder-register.txt`.

6. **Open, observe and close one Phoenix round.** Select the player wallet. Execute each build separately, refresh the review page, sign, then run `submit`. Wait for confirmation after each submission.

   ```bash
   build deposit "$(jq -n --arg w "$PLAYER" '{wallet:$w,usd:20}')"
   curl -fsS "$ROUTER/real/account/$PLAYER" | jq
   build open "$(jq -n --arg w "$PLAYER" '{wallet:$w,venue:"phoenix",symbol:"SOL",side:"long",notionalUsd:20}')"
   ```

   After deposit, check the 20 USDC movement into Phoenix. Before signing the open, check the response shows `venue: phoenix` and the registered Flight authority. After open, verify the Flight and Phoenix order instructions, a nonzero SOL position in `/real/account/$PLAYER` and the fee to the builder. Observe entry, mark and unrealised P&L in the player's Phoenix account. At the 60-second bell, build the close, review, sign and submit.

   ```bash
   build close "$(jq -n --arg w "$PLAYER" '{wallet:$w,venue:"phoenix",symbol:"SOL",side:"long"}')"
   ```

   Verify reduce-only execution and zero SOL lots. Record `phoenix-deposit.txt`, `phoenix-open.txt` and `phoenix-close.txt`.

7. **Record a Race pair trade on Phoenix.** Roll Coin Clash until it shows SOL against ETH. Back SOL and confirm Clashy Bot backs ETH. Use the funded player account from step 6. Check that both markets are flat and that the account has enough margin for the $20 stake, split into $10 per side. Keep the race clock and the Phoenix positions visible together.

   In the real-money game, sign the two opens and the two reduce-only closes offered by the wallet. Save the four signatures and readbacks. For a manual recording using the commands below, play the round in Practice and place its orders through the router. Use one signing method for the whole round.

   Build, review, sign and confirm each open separately using the procedure in step 3.

   ```bash
   build open "$(jq -n --arg w "$PLAYER" '{wallet:$w,venue:"phoenix",symbol:"SOL",side:"long",notionalUsd:10}')"
   # After confirmation, repeat the signing procedure for the other leg.
   build open "$(jq -n --arg w "$PLAYER" '{wallet:$w,venue:"phoenix",symbol:"ETH",side:"short",notionalUsd:10}')"
   curl -fsS "$ROUTER/real/account/$PLAYER" | jq
   ```

   Verify positive SOL lots and negative ETH lots. Record each fill's quantity, entry, mark and unrealised P&L. If one side fails or fills partially, record the imbalance and flatten any filled exposure immediately. At the bell, build, review, sign and confirm each reduce-only close.

   ```bash
   build close "$(jq -n --arg w "$PLAYER" '{wallet:$w,venue:"phoenix",symbol:"SOL",side:"long"}')"
   # After confirmation, repeat for the short.
   build close "$(jq -n --arg w "$PLAYER" '{wallet:$w,venue:"phoenix",symbol:"ETH",side:"short"}')"
   curl -fsS "$ROUTER/real/account/$PLAYER" | jq
   ```

   Verify both positions are flat. Save the four confirmed signatures under separate race, market and action filenames. Record realised P&L after fees per leg and their sum.

8. **Open, observe and close one Jupiter Perps round.** Use the player wallet with 10 USDC available outside Phoenix. Build a $20 SOL long. Review and sign; Jupiter requires the originally attested transaction through its relay. For each signed Jupiter order use the separate relay command below, including the action in the order response.

   ```bash
   build open "$(jq -n --arg w "$PLAYER" '{wallet:$w,venue:"jupiter",symbol:"SOL",side:"long",notionalUsd:20,collateralUsd:10}')"
   # After wallet review, once for open and once for close
   jq -n --slurpfile o "$REVIEW/order.json" --slurpfile s "$REVIEW/signed.json" '
     if $o[0].venue != "jupiter" then error("Expected Jupiter") else
     {action:$o[0].execution.action, serializedTxBase64:$s[0].tx} end' |
     curl -fsS -H 'Content-Type: application/json' --data-binary @- https://perps-api.jup.ag/v2/transaction/execute | jq
   ```

   Verify the increase fill and the player's position account on the explorer. Check side, size, entry, current mark and P&L on Jupiter. At the 60-second bell enter the position address returned by the open. Build, review and sign the close, then use the relay command above again.

   ```bash
   read -r -p 'Jupiter position address: ' POS
   build close "$(jq -n --arg w "$PLAYER" --arg p "$POS" '{wallet:$w,venue:"jupiter",symbol:"SOL",side:"long",position:$p}')"
   curl -fsSG --data-urlencode "walletAddress=$PLAYER" https://perps-api.jup.ag/v2/positions | jq '.dataList'
   ```

   Confirm zero residual size, the USDC payout in the player wallet and any keeper fill signature. A pending request alone does not establish a fill. Record `jupiter-open.txt`, `jupiter-close.txt` and any separate keeper fill.

9. **Withdraw the remaining Phoenix collateral.** After both venues show flat, read the actual available balance, enter the withdrawable amount, build and review, then sign and enter `submit`. If withdrawing accumulated builder fees too, repeat using the builder wallet and its own available balance.

   ```bash
   W="$PLAYER"
   curl -fsS "$ROUTER/real/account/$W" | jq
   read -r -p 'Available USDC to withdraw: ' USD
   build withdraw "$(jq -n --arg w "$W" --argjson usd "$USD" '{wallet:$w,usd:$usd}')"
   ```

   Verify the transfer back to the correct wallet, the remaining collateral and all open positions. Record `phoenix-withdraw.txt`. Jupiter’s full close returns its collateral to the player. Leave rents and any rounding dust visible in the receipt. Stop the two local processes with `kill "$ROUTER_PID" "$REVIEW_PID"` and remove the temporary review directory after retaining the confirmed signatures.
