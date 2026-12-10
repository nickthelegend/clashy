# Nick: Clashy next steps (Nov 30, 2026): Perps & PM, then mainnet

Only these steps need you. Run each command from `projects/clashy/chain` unless it says otherwise. Earlier notes
(Blitz v10) start further down.

## Ops steps only you can do (Dec 10, 2026)

These need your accounts or your keys, so no agent did them. Details are in the
[deploy runbook](DEPLOY-RUNBOOK.md).

1. **Turn the VPS alerts on.** The `watch` service on the VPS checks 9 things every minute but only logs: there is no
   Telegram token. The alerts use their **own alert-only bot**, not ClashyBot: the relay faces the internet, so it never
   holds the public bot's token (judge 3 round 6, N6-L2). Exact steps:
   1. In Telegram, message @BotFather, send `/newbot`, pick a name (e.g. "Clashy Ops Alerts") and a username ending in
      `bot`; it answers with the bot token. Use a new bot even if ClashyBot already exists.
   2. Add the bot to your ops group (or open a chat with it) and send any message there. Then open
      `https://api.telegram.org/bot<token>/getUpdates` in a browser: the chat id is `"chat":{"id":…}` (a group's id
      starts with `-`).
   3. On the VPS: `ssh -i ~/.ssh/hackathon_vps root@201.18.198.162`, then `nano /opt/hk/clashy/env/alerts.env` (empty
      today) and add two lines, `CLASHY_ALERT_TELEGRAM_TOKEN=<alert bot token>` and `CLASHY_TG_OPS_CHAT=<chat id>` (the
      file stays mode 600; only relay, watch and watchdog load it). ClashyBot's own token, when it goes live, goes in
      `env/telegram.env` as `CLASHY_TELEGRAM_TOKEN`, which only the `bot` service loads.
   4. `cd /opt/hk/clashy && docker compose -f deploy/compose.vps.yml up -d --no-build --no-deps watch relay`
      (since Dec 10 the VPS runs the repo's compose file, which no longer blanks the chat in the `watch` service).
   5. `docker logs clashy-watch-1 | head -3` should say "alerts to Telegram". To get one real alert as evidence, stop
      the hedger for two minutes (`docker stop clashy-phoenix-1`, then `docker start clashy-phoenix-1`): the ops chat
      gets "hedger failing", then "back". Optional: `docker compose -f deploy/compose.vps.yml --profile watchdog up -d
      watchdog` adds the relay/crank/indexer `/health` watchdog, which uses the same two settings.
2. **An external uptime check** (the VPS can't report its own death). Any free pinger with an account
   (UptimeRobot, Better Stack, healthchecks.io): HTTP checks every 5 minutes on
   `https://clashy-relay.201-18-198-162.sslip.io/health` (200; 503 means the sponsor is paused),
   `https://clashy-social.201-18-198-162.sslip.io/health` and `https://play.clashy.fun`, alerting your email or phone.
   Exact steps with UptimeRobot (free): sign up at uptimerobot.com, then **+ New monitor** three times: type HTTP(s),
   the URL above, interval 5 minutes, alert contact your email (add the mobile app for push). For the relay, set
   **Advanced → HTTP status** so 503 counts as down (the default already does). Until then the outside checks are the
   Live checks workflow (`scripts/hosted-health.mjs` and the devnet live check) on every push and on demand. Its 6-hour
   schedule had not fired on either mirror by Dec 10 10:45 UTC (slots 00:17 and 06:17 passed); on Dec 10 the cron moved
   to `41 */6 * * *` and the workflow was disabled and re-enabled on both mirrors to re-register it. The 12:41 UTC slot, the first after the change, **did not fire either**:
   `actions/runs?event=schedule` was still 0 on both mirrors at 12:57 UTC (every Live checks run so far is `push` or
   `workflow_dispatch`). Live checks now also warns (an annotation and a job-summary line) when the first hosted probe
   fails even though the recheck passes, and when the docs' VPS/play commits lag what is live. GitHub emails a
   failed scheduled run to the account that last changed its cron line.
   **If it still hasn't fired by the next day** (`gh api 'repos/KristenAB/clashy/actions/runs?event=schedule' --jq
   .total_count` is 0), drive it from outside instead: at github.com → Settings → Developer settings → Fine-grained
   tokens, make a token for `KristenAB/clashy` only with **Actions: Read and write**, then at cron-job.org (free
   account) add a job every 6 hours: `POST https://api.github.com/repos/KristenAB/clashy/actions/workflows/live.yml/dispatches`,
   headers `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`, body `{"ref":"main"}`. A run then
   shows event `workflow_dispatch` in the Actions tab.
3. **Back up the keys and the data** (runbook section 9): an encrypted offline copy of the VPS keys and
   env files (`/opt/hk/clashy/keys` and `/opt/hk/clashy/env`, plus `/opt/hk/clashy/backups/env.devnet.pre-split-dec10`,
   the old all-secrets env file from before the Dec 10 per-service split; put it in the same encrypted archive, then
   delete it from the VPS yourself once the archive is checked: no agent deletes anything on the VPS), the Mac's
   `chain/.keys/` and the Android release keystore (the file
   `/Volumes/Extreme SSD/Projects/clockin/.keys/clashy-signing.properties` and the keystore its `storeFile` names; it
   stays where it is, only the encrypted copy goes offline), plus the nightly volume snapshot cron. Losing
   the crank key stops stock prices for 2+ days (the admin timelock); losing the keystore means the APK can never be
   updated.
4. **DNS names for the VPS services (before the next APK after 2.3.0).** The 2.2.0 and 2.3.0 APKs (versionCodes 3 and 4) shipped on the
   `*.201-18-198-162.sslip.io` names, so a VPS move would strand it. clashy.fun's DNS is at **Hostinger** (nameservers
   `artemis.dns-parking.com` / `hermes.dns-parking.com`), not Vercel, so no agent can add records. In hPanel: **Domains →
   clashy.fun → DNS / Nameservers → Manage DNS records**, then add four records, each **Type A**, **Points to
   `201.18.198.162`**, TTL 300:
   | Name | Serves |
   |---|---|
   | `relay` | the sponsor relay |
   | `social` | the social server |
   | `hedger` | the Phoenix hedger status |
   | `router` | the real-perps router |

   Don't touch the existing `@`, `www` and `play` records (Vercel). Then tell the agent "DNS is in": once
   `dig +short relay.clashy.fun` shows `201.18.198.162` it turns on the routers that are ready in
   `deploy/compose.dns.yml` (not before: an unresolved name makes Let's Encrypt rate-limit the whole VPS), checks
   `https://relay.clashy.fun/health`, moves the app, landing and checks to the new names and redeploys the web app;
   the lead cuts the next APK on them. The sslip.io names keep working for 2.2.0 and 2.3.0 phones (2.3.0 shipped Dec 10 on sslip.io because the records weren't in yet).

## Product judge round 3 (Dec 10, 2026): what only you can do

The product fixes were pushed to both mirrors and deployed (play.clashy.fun and clashy.fun) on Dec 10. These need you:

1. **Deploy the landing and the web app.** Guest share links and game results now point at `clashy.fun/p/<slug>`, which
   unfurls a practice card (`landing/api/p.ts`, `p-card.ts`). Until the landing is deployed those links 404, and the
   deck's slide 15 says the practice cards "ship with the next deploy". Deploy the landing first, then the web app.
2. **Terms: the legal entity and jurisdiction.** The Terms still name no company and no governing law. Pick the entity
   (or say "Nivesh Gajengi, sole trader" for the beta) and the country whose law applies, then have the lawyer review
   the draft before any real-money mode.
3. **A closed alpha of 20 people.** The deck's launch plan starts with a closed alpha (20 to 50 testers, devnet test
   USDC). Nobody has been invited yet; the judge counts "no users" against the score. Only you can pick and invite them.
   Don't claim traction until they have played.
4. **Default avatars (judge's IP concern, not changed).** The judge flagged that some default avatars look like known
   characters. You picked that set, so it stays as it is. Decide whether to swap the ones that could raise an IP
   question before mainnet or any paid promotion.
5. **The deck PDF.** `docs/deck/Clashy-Nivesh-Gajengi.pptx` was edited (slides 1, 3, 5, 15), but no renderer is
   installed on the Mac, so `Clashy-Nivesh-Gajengi.pdf` still shows the old text. Open the .pptx in Keynote or
   PowerPoint, check that slides 1, 5 and 15 still fit their boxes, and export the PDF again. Slide 3's label now says
   +10.00 (today's 0% devnet fee); if its screenshot still shows +9.70 from Nov 27, replace the screenshot or the label.
6. **Slide 16, "Unit economics today."** It shows $0.20 in against $0.25 out per round today, which is negative, and
   the $0.05 is a projection. Decide whether to keep it as it is or label it as a target.

1. ~~Prior code~~ **Allowed** (you confirmed with the organizers, Nov 29). Still open: is the deadline one week or 14
   days after launch ([HACKATHON_SUBMISSION_FORM-perps-pm.md](../HACKATHON_SUBMISSION_FORM-perps-pm.md))?
2. ~~Send devnet SOL~~ **Done Nov 29** (you sent 5): the program is upgraded on devnet, the desk is open with a 2,000
   test-USDC house, and the game-trade suite passes 6/6 on devnet. The admin key keeps about 10.4 devnet SOL.
3. **Mainnet, only when you decide to.** Real money: read [MAINNET.md](MAINNET.md) first (lawyer, geofence, the
   budget).
   **Keys are made (Nov 30, `bash scripts/mainnet-keys.sh`; only the public addresses were printed).** Back up the four
   `chain/.keys/mainnet-*.json` files somewhere off this SSD before funding anything.
   - Admin (fund this one with **6.7 SOL + 100 USDC**): `F6YPB7FGV9e1DgbDutadk65MxEtKG5rh6MPNfLzgVxvm`
   - Sponsor `4R2a1hcATnFYff8ps8yz5GLYPzRLz19pQ34vvWi1PvKE` and crank `FZ3R8VpXMtz4x3jba4i3MqDjkoZMzTNiDEQZGjAUdAqm`: topped up from the admin key by the deploy
   - Phoenix house trader + Flight builder (fund with **0.1 SOL + 100 USDC**): `58GaY4jUG5KAnJs8LvnYE9TLEEQGFrtnrg2dzjyGYKij`

   About 5.22 of the 6.7 SOL is program rent (the current `anchor build` is 2,026,112 bytes at mainnet's Dec 10 rent rate; [MAINNET.md](MAINNET.md) shows the arithmetic), which comes back if the program is ever closed. Then:
   ```bash
   export CLASHY_AUTHORITY=.keys/mainnet-admin.json CLASHY_SPONSOR=.keys/mainnet-sponsor.json CLASHY_CRANK=.keys/mainnet-crank.json
   export CLASHY_TREASURY=<your USDC wallet for the 3% rake> CLASHY_BASE=<paid mainnet RPC URL> CLASHY_SWEEP_TO=<your wallet>
   CLASHY_MAINNET_GO=yes bash scripts/mainnet-deploy.sh --real-money
   ```
   It deploys, sets up MagicBlock (TEE rollup, oracle, keeper), opens the desk with the house USDC, writes
   `docs/proof/mainnet.json`, fills the README table and sweeps the leftover SOL back to you. Then:
   - Move the upgrade authority to a Squads multisig (the command is printed at the end).
   - Copy `.keys/mainnet-sponsor.json` and `.keys/mainnet-crank.json` (never the admin key) to the VPS. Fill
     `deploy/mainnet.env` there and run `bash deploy/up.sh mainnet`.
   - The mainnet web build already uses XORR's RPC proxy (`app/env/mainnet.env`, serves any origin). From `app/`:
     `NETWORK=mainnet bash scripts/build-web.sh`, then deploy `dist-mainnet` to Vercel. Privy allows every origin
     today (its allowed-origins list is empty); if you lock that list, add the mainnet web origin.
   - Real stakes stay off until you build with `EXPO_PUBLIC_CLASHY_REAL_MONEY=1`.
4. **The Phoenix hedge (real order book behind every game trade), after step 3.** Make the house's Phoenix trader, fund
   it with 0.1 SOL and 100 USDC, register and deposit (each transaction is simulated first):
   ```bash
   export CLASHY_PHOENIX_RPC=<mainnet RPC> CLASHY_PHOENIX_TRADER=.keys/mainnet-phoenix.json
   CLASHY_MAINNET_GO=yes npx tsx scripts/phoenix-trader.ts register
   CLASHY_MAINNET_GO=yes npx tsx scripts/phoenix-trader.ts deposit 100
   CLASHY_MAINNET_GO=yes npx tsx scripts/phoenix-trader.ts builder 5   # Clashy's Flight builder code: 5 bps on routed player orders
   ```
   Then set `CLASHY_PHOENIX_MODE=live` with those two variables in `deploy/mainnet.env` on the VPS and rerun
   `bash deploy/up.sh mainnet`. Until then the hedger simulates every order on mainnet and the app says "Setup required".
   Note: the Phoenix module is adapted from xorrpad's (your MIT code); the Nov 15 REAL-TRADES note kept XORR's adapters
   out of Clashy until you decided, and your Nov 29 order (every game takes a real Phoenix trade) is taken as that decision.

---

# Earlier: Clashy submission, Solana Blitz v10

**Deadline: Fri Nov 27, 2026 14:00 UTC (19:30 IST).** Form: https://build.magicblock.app/?stage=blitz#submit
(Telegram login). Paste-ready answers: [HACKATHON_SUBMISSION_FORM.md](../HACKATHON_SUBMISSION_FORM.md). Film plan:
`grokbot/research/films/clashy/FILM-DRAFT.md`. Written Nov 26, 2026, 05:10 UTC.

## Morning checklist (in order; "latest" times keep a 90-minute buffer)

| # | Step | Latest (UTC) | Latest (IST) |
|---|---|---|---|
| 1 | Run the read-only live check: `cd projects/clashy/chain && npx tsx scripts/devnet-livecheck.ts`; expect `no FAIL` (Nov 26 result below). | Nov 27 03:30 | 09:00 |
| 2 | Decide on eligibility: pre-kickoff code is disclosed in the form; if unsure, ask in the Blitz Telegram group now, not at 13:00. | Nov 27 03:30 | 09:00 |
| 3 | Done: every commit is pushed (`git -C projects/clashy log --oneline origin/main..main` is empty). | Nov 27 03:45 | 09:15 |
| 4 | Make `github.com/nickthelegend/clashy` public (Settings → General → Change visibility), or invite GitHub user `jonasXchen` (Settings → Collaborators); the secrets audit below is clean. | Nov 27 04:00 | 09:30 |
| 5 | Website URL: paste the repo URL (zero work), or deploy `web/` as a static site on your Vercel/Netlify and point `clashy.fun` at it; never paste the parked page. | Nov 27 05:00 | 10:30 |
| 6 | Second player: book a friend for a 20-minute slot to play player B in a second browser window on your Mac; fallback is two device-wallet players, said on screen. | Nov 27 05:30 | 11:00 |
| 7 | Rebuild the devnet web app and start the relay and price crank (commands below); the Nov 25 build predates the a6a7fa9 duel-screen fix. | Nov 27 06:00 | 11:30 |
| 8 | Record per FILM-DRAFT.md: live product in the first 15 s, a fresh devnet duel (not the Nov 25 one), explorer tabs, Royale, squads, landing. | Nov 27 08:30 | 14:00 |
| 9 | Approve the cut and upload it unlisted (YouTube, or Drive "anyone with the link"); that link is Pitch & Demo. | Nov 27 11:00 | 16:30 |
| 10 | Log in with Telegram, connect the payout wallet, fill About you, paste Proof of Work and Boost from HACKATHON_SUBMISSION_FORM.md (every `NICK:` field). | Nov 27 12:00 | 17:30 |
| 11 | Submit; check the GitHub field shows no "can't see repo" warning and the submission appears under the event. | Nov 27 12:30 | 18:00 |
| 12 | Stop the relay, crank and app server you started (Ctrl-C in each terminal). | after 11 | after 11 |

If you are up on Nov 26, the same steps work today; only the deadline is fixed.

### Commands for step 7 (from `projects/clashy`)

The other session's uncommitted app edits (see "Conflict" below) would go into this build: commit or discard them first.

```bash
# the devnet web build with device test wallets (each tab is its own player); drop DEV_WALLET=1 for Privy sign-in
cd app && EXPO_PUBLIC_CLASHY_NET=devnet EXPO_PUBLIC_CLASHY_BASE=https://rpc.magicblock.app/devnet \
  EXPO_PUBLIC_CLASHY_ER=https://devnet-tee.magicblock.app EXPO_PUBLIC_CLASHY_ER_VALIDATOR=MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo \
  EXPO_PUBLIC_CLASHY_USDC_MINT=8Jb66CfujsctN5VuoqJWBjhQcz2G7MZAtszgAziJEXiN EXPO_PUBLIC_CLASHY_DEV_WALLET=1 \
  npx expo export -p web --output-dir dist-devwallet
node scripts/serve-web.mjs 8098 dist-devwallet                       # http://127.0.0.1:8098

# relay on devnet (second terminal); DEV_OPEN is loopback-only and refuses to start on a public bind
cd chain && source .devnet.env && CLASHY_ROLE=relay CLASHY_SPONSOR_PORT=8790 CLASHY_APP_ORIGIN=http://127.0.0.1:8098 \
  CLASHY_RELAY_DEV_OPEN=1 npx tsx scripts/sponsor.ts

# price crank (third terminal), only needed for a stock clash; SOL/BTC/ETH come from MagicBlock's oracle
cd chain && source .devnet.env && CLASHY_ROLE=crank npx tsx scripts/crank.ts
```

The relay faucet allows 5 test-USDC claims per IP per hour (two per take); restarting the loopback relay resets it.
`grokbot/marketing/clashy-x/demo/duo-rec.mjs` records two phone-sized windows through one real duel, as it did for the
Nov 25 first cut. After the duel, `cd chain && npx tsx scripts/devnet-proof.ts <duel>` prints its explorer trail.

## Devnet live check

Read-only (`chain/scripts/devnet-livecheck.ts`: no key loaded, nothing signed or sent). Nov 26, 2026 05:06 UTC:

| Check | Result |
|---|---|
| Program `FQKy8f…1wdS` | PASS: executable, upgrade authority `6XdpT4…nYbe`, last deployed at slot 526211835 (the Nov 25 `3LJSPdfk` upgrade; the local build has the same sha256 `707e9cb8…`) |
| Last program activity on Solana | Nov 25, 17:46 UTC (the duel recorded for the first demo cut) |
| Config | PASS: rake 300 bps, `vrf_required` true, VRF queue `Cuj97g…`, rollup validator `MTEWGu…`, 8 coins |
| MagicBlock TEE rollup `devnet-tee` | PASS: up, magicblock-core 1.1.1, identity `MTEWGu…` matches the config. A throwaway key got a TEE auth token (30 days) and an authenticated `getSlot` returned 200 (`scripts/tee-token.ts`) |
| Keeper PDA `TRpZrv…` | PASS: delegated to the TEE validator; 554 crank ticks and 13 games finished so far |
| Keeper action escrow (pays Magic Actions) | PASS: 0.0507 SOL |
| SOL, BTC, ETH prices (MagicBlock oracle on the rollup) | PASS: 71.11, 60,924.47, 1,699.83, published 0–1 s before the read |
| NVDA, TSLA, AAPL, SPY, GOOGL (Clashy crank feeds) | WARN: last pushed 12.4 h ago; start the crank before any stock clash. A crypto duel does not need it |
| MagicBlock VRF queue `Cuj97g…` | PASS: owned by the VRF program; last activity 6 min before the read, so their devnet oracle is serving |
| Fee sponsor (relay) `AjdLmw…` | PASS: 0.6176 SOL, about 8 film takes at ~0.07 each |
| Price crank key `GGeCjD…` | PASS: 0.2895 SOL (base pushes cost about 0.09 SOL a day) |
| Rake treasury, test USDC | PASS: 7.44 test USDC collected; mint supply 18,200 (no value) |

The escrow row's label is the script's own. The escrow has never been debited on devnet (0.05065024 SOL before the
Nov 25 runs and on Nov 27), so no Magic Action has been charged to it so far.

What it cannot prove without sending a transaction: that MagicBlock's scheduler accepts a new crank task today. The
last proof is the keeper's 13th finished game, on Nov 25 evening. The relay, crank, social server and app are not running
anywhere: they only ever ran on the Mac. Every explorer link in the README, the form, docs/DEVNET.md and docs/MAGICBLOCK.md (40 unique) was checked
on chain on Nov 26: all resolve, including the Nov 22 ones on devnet-as. One is a deliberately failed transaction (the second
SettleTournament refused with WrongStatus), as the form says.

## Secrets audit (before the repo goes public)

**Result: clean. No key, seed phrase, token or `.env` file is in the git history.** Nothing needs rotating and the
history does not need rewriting. Checked Nov 26 over all 188 commits on every branch and tag (`v2.0.0`), every blob
(2,891), and every commit message:
- gitleaks and trufflehog are not installed, so a regex scan ran instead: PEM private keys, 64-byte Solana keypair
  arrays (one line or several), base58 64-byte secrets, Anthropic / OpenAI / OpenRouter / AWS / GitHub / Google / Slack
  keys, JWTs, `?api-key=` style URL keys, `SECRET`/`PRIVATE_KEY`/`API_KEY`/`PASSWORD`/`TOKEN`/`MNEMONIC` assignments,
  hex keys, `fromSecretKey([...])` and `bs58.decode("...")` literals, and runs of 12 or more BIP39 words.
- No file named `.env`, `*.devnet.env`, `chain/.keys/*`, a keypair, a wallet or a credentials file was ever committed.
  `chain/.env`, `chain/.devnet.env`, `chain/.keys/` (10 keypairs), `.env`, `app/.env.local` and `deploy/*.env` are all
  gitignored today.
- Hits, all false positives: `CLASHY_PRIVY_APP_SECRET` appears only as a variable name (`chain/scripts/sponsor.ts`,
  `deploy.sh`, `preflight.ts`, `tests/sponsor.test.ts`, `chain/README.md`, commits `20a36a0`, `7830713`); the
  `deploy/*.env.example` files have every secret value empty (commits `7830713`, `d1e6bb4`, `253e078`);
  `chain/scripts/indexer.ts` reads `process.env.CLASHY_INDEXER_SECRET` (`7830713`); four base58-looking runs are
  base64 PNG data inside `app/assets/lottie/squad-war.json` and `onboard-squad.json` (`5878387`); the BIP39 run is
  emoji names in `app/src/stickers/emoji.json` (`a52f368`).
- Public by design: the Privy app id (`cmwisksg…`), program and account addresses, the commit author
  `nickthelegend@users.noreply.github.com`.
- The 28 test logs and the Nov 26 logs added to `chain/evidence/` were scanned the same way first; they contain no
  secrets (they do contain local paths under `/Volumes/Extreme SSD/Projects/grokbot/projects/clashy`).
- One thing to know: when a local deploy retries, `solana program deploy` in `chain/scripts/localnet.sh` prints a
  recovery phrase for its temporary upload buffer to the terminal. It is a local test validator's buffer with no
  value, but don't paste `localnet.sh` output anywhere public. Never paste devnet deploy output (`scripts/deploy.sh`)
  publicly either: a devnet buffer's phrase would control the SOL in that buffer.

If a secret is ever found in history later, rotate it first (new Privy app secret in the Privy dashboard; new
keypairs, then move SOL and program authority to them), then either publish a fresh repo from a clean tree
(`git archive HEAD`, new repo, one commit) or rewrite with `git filter-repo --path <file> --invert-paths` and
force-push a new repo. Never force-push over the existing remote.

## Conflict: another session's uncommitted app work

On Nov 26 at 04:30 UTC the repo had uncommitted changes that this session did not make and did not touch:
`app/src/app/onchain-royale.tsx`, `app/src/app/onchain.tsx`, `app/src/games/kit/screen.tsx`,
`app/src/games/kit/ui.tsx` (20 lines added, 2 removed), and a Clashy iOS simulator was running. This session worked
only on docs, `chain/scripts/devnet-livecheck.ts`, `chain/evidence/` and `.gitignore`. Commit or discard that work
before rebuilding the app for the film. The app lint and type check were not run for the same reason.

## What this session changed (local commits, not pushed)

| Commit | What |
|---|---|
| `ebfc4e9` | The 28 test logs the docs cite, published in `chain/evidence/` (the `*.log` ignore rule had kept them out) |
| `e9478b3` | `chain/scripts/devnet-livecheck.ts`, the read-only live check |
| `8d1998e` | `TESTING.md`: every local suite re-run on Nov 26, 56 of 56 pass, logs in `chain/evidence/*-nov26.log` |
| `3363bb2` | README: the loop and "devnet, test USDC" up top, architecture, how to run, current counts |
| `06d2eac` | The form re-checked against the live form's code: field limits, reviewer `jonasXchen`, `NICK:` marks |
| this file | `docs/NICK.md` |

## Still not real (say so if asked)

Devnet only, test USDC, no mainnet and no real money. Not hosted. Stash stock buys need an Orca xStock pool, which
exists only on mainnet. The 0-SOL sponsored sign-in through Privy was never shown on devnet (it needs a real Privy
login; locally it passes). One deployer key can upgrade the program. Pre-kickoff code exists and is disclosed.

## Solana Perps & Prediction Markets hackathon (checked Nov 27, 2026, 16:30 UTC)
Source: https://hackathons.solana.com/hackathons/perps-and-prediction-markets (the event page; no rules, FAQ or terms
page is linked from it or from https://hackathons.solana.com).

| Item | What the page says |
|---|---|
| Start | "Launches Dec 1, 2026" (no time or timezone given) |
| Deadline | **Not stated.** The subtitle says "One week to build perpetuals and prediction markets on Solana". The Dec 5 date in our notes is not on this page. |
| Build-during rule | **Not stated.** Only "One week to build". Nothing on code written before Dec 1. |
| Entry limit | **Not stated.** |
| Prizes | $101,000 = $100,000 main track (1st $50,000, 2nd $30,000, 3rd $20,000, "Awarded by the Solana Foundation, judged across every submission") + $1,000 bounty |
| Bounties | "Best use of the pm-AMM by PREDICT": a $1,000 investment (not a grant), "The pm-AMM must be a core part of the product", "Working code with a public repo and a short demo", traction weighs most. OrbitFlare: free RPC Developer plan for a week (no cash). |
| Named sponsors | PREDICT / Spark, OrbitFlare. MagicBlock, Drift, Phoenix, Pacifica and Jupiter are not named. |

**Open before building (needs Nick):**
1. **Which entry.** On Nov 12 Nick made **XORR v2 the entry** for this hackathon (main track plus the pm-AMM bounty).
   The Nov 27 request is to build Clashy's games-take-trades for the same event. The entry limit isn't published, so
   two entries may not be allowed. Decide: Clashy replaces XORR, Clashy is a second entry, or this is Clashy product
   work, not an entry.
2. **Pre-existing code.** Clashy was built Nov 15-27 and submitted to MagicBlock Blitz v10. The page says "One week to
   build" from Dec 1. Work written before Dec 1 for this entry may count as pre-existing. Ask the organizers, or start
   the trade layer on Dec 1.
3. **Overlap with XORR.** `docs/REAL-TRADES.md` (Nov 15) keeps XORR's venue adapters out of Clashy until Nick decides.
   That still holds: the trade layer would use fresh code (Clashy's own program on devnet and the MagicBlock rollup),
   not XORR's code.

**Decided Nov 27 (relayed by the orchestrator session):** Clashy is an **additional** Perps & PM entry next to xorrpad and
Orak Solana; XORR v2 was not named for this event. Building starts now, not Dec 1.
- If the organizers state a one-entry rule, Nick picks which one goes in.
- **Before submitting, ask the organizers** whether a project that existed before Dec 1 (Clashy: built Nov 15–27,
  submitted to MagicBlock Blitz v10) may enter with its new work. The README and the form list exactly what is new for
  this event, with dates and commits.

**Game trades: BLOCKED on devnet SOL.** The Clashy admin key `6XdpT4cYBZBMMNXnxzoRYWMxtQk3FuooB98bAp79nYbe` holds
7.02 devnet SOL (Nov 29). The upgrade needs about 10 SOL up front: 1.02 to extend the program by 200,000 bytes, and
8.94 for the upgrade buffer of the 1.76 MB build, which comes back when the upgrade lands (`solana rent`). Send about
3 more devnet SOL: faucet.solana.com, signed in with GitHub. The RPC
faucet answers 410 and the CLI airdrop is rate-limited. Then, from `chain/` with `.devnet.env` sourced:
1. `solana program extend FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS 200000 --url devnet` (the program is now 1,760,000 bytes, 154,760 more than the 1,605,240 on devnet; this leaves headroom; it grew 143,544 at first
   bytes), then upgrade with the same command as the Nov 25 upgrades.
2. `CLASHY_ROLE=admin npx tsx scripts/desk-setup.ts`, which opens the desk, sets the volatility and funds the house
   with test USDC. Since Nov 28 the test-USDC mint authority is the hosted server's faucet key (`BFExriE5…`, in
   `/opt/hk/clashy/keys` on the VPS; see HOSTING.md), so the house top-up runs there:
   `docker compose -f compose.vps.yml run --rm -e CLASHY_ROLE=admin ... relay npx tsx scripts/desk-setup.ts` with the
   admin key mounted read-only for that one run, or mint to the house vault with the faucet key on the server.
3. `npx tsx --test --test-concurrency=1 tests/trades.test.ts`.
