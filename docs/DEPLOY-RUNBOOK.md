# Deploy runbook: the hosted devnet beta

How Clashy's public devnet beta is hosted today (checked Dec 10, 2026), and the exact order to ship a new build: program,
backend, web app, landing, APK. Environment variables are named, never given values; secrets live only in gitignored
files on the machine that uses them. Mainnet is a separate, unrun procedure: [MAINNET.md](MAINNET.md).

**Current state** (the commits under markers are checked against the live services by
`node scripts/check-live-commits.mjs`, section 4): devnet runs the SBPF v3 build of `239693f` (round 6, tag
`<!-- n:devnet-tag -->v2.5.0-devnet<!-- /n -->`), upgraded at slot <!-- n:devnet-slot -->536,200,799<!-- /n --> (Dec 23 10:54 UTC,
[upgrade tx](https://explorer.solana.com/tx/2oFs272LqaAoWfAAdwv32uBxzsLfdbNBeQefXAbiybzeRem1Rocxu2Tj6E5HmpNXv6o3sQ7G3YV46kejqPwapVGD?cluster=devnet)),
program data <!-- n:devnet-data-length -->1,911,000<!-- /n --> bytes ([`chain/deployed/devnet.json`](../chain/deployed/devnet.json)). The
VPS runs commit `<!-- n:vps-commit -->8fac588<!-- /n -->`'s `chain/`, `bot/` and `deploy/` (relay, crank, indexer, hedger, router and
watch images stamped with it; the social image `8c423a5`, the last `server/` change), with per-service env files
(section 1). First redeployed Dec 10 12:37–12:38 UTC after the round-5 upgrade (`4a5d05c`), then at 13:02 UTC for the
alert-only bot (`env/alerts.env`, an empty file today; the relay and watch no longer load `env/telegram.env`): the crank prices war entries
(`mark_war_entries`) and marks the bell in slices (`mark_war_bell`), and `watch` reads the 123-instruction IDL.
play.clashy.fun serves `<!-- n:play-commit -->8fc24d5<!-- /n -->` (its `/version.json` gives the build time), with the round-5 war flow, the public war page `/war` and Mainnet Lite (`/lite`, reading the `lite` service at `https://clashy-lite.201-18-198-162.sslip.io`, deployed Dec 12 06:39 UTC from `9d124a0`). The APK on
`clashy.fun/download` is <!-- n:apk-version -->2.3.0<!-- /n --> (`<!-- n:apk-tag -->android-v2.3.0<!-- /n -->`).

## 1. Where everything runs

| Piece | Host | How it's deployed | Health |
|---|---|---|---|
| Program `FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS` | Solana devnet, upgrade authority = the deployer key `6XdpT4…nYbe` (on Nick's Mac, `chain/.keys/`) | `chain/scripts/build-v3.sh` (SBPF v3) + `solana program deploy` with the Agave 4.5 CLI from the Mac (section 3) | `solana program show <id> -u devnet` |
| Rollup | MagicBlock's devnet TEE, `https://devnet-tee.magicblock.app`, validator `MTEWGuqx…` | MagicBlock's | `cd chain && npx tsx scripts/devnet-livecheck.ts` |
| Sponsor relay (`chain/scripts/sponsor.ts`) | VPS `201.18.198.162`, `/opt/hk/clashy`, behind Coolify's Traefik | `docker compose -f deploy/compose.vps.yml up -d --build` (section 4) | `https://clashy-relay.201-18-198-162.sslip.io/health` (200; 503 while the sponsor is paused) |
| Price crank and keeper (`chain/scripts/crank.ts`) | same VPS, no public port | same compose file | the watchdog reads `http://crank:8789/health` |
| Indexer (`chain/scripts/indexer.ts`) | same VPS, no public port | same compose file | `http://indexer:8793/health` |
| Social server (`server/`) | same VPS | same compose file | `https://clashy-social.201-18-198-162.sslip.io/health` |
| Phoenix hedger (`chain/scripts/phoenix-hedger.ts`, simulate mode) | same VPS | same compose file | `https://clashy-phoenix.201-18-198-162.sslip.io/status` |
| Mainnet Lite (`chain/scripts/mainnet-lite/server.ts`, service `lite`, port 8794, state in volume `lite-data`) | same VPS | same compose file; reads mainnet through `CLASHY_PHOENIX_RPC` in `env/hedger.env`, holds no keys | `https://clashy-lite.201-18-198-162.sslip.io/lite/health` (`cluster` = `mainnet`) |
| Watch (`bot/src/watch.ts`, service `watch`) | same VPS | same compose file | runs 9 checks every minute (crank price age, stuck rounds, play.clashy.fun, clashy.fun, relay `/info`, social `/health`, hedger `/status`, the crank and sponsor balances) and logs `all 9 ok` or what fails (it logged the Dec 2-7 stale crank feed and the Dec 9 relay and crank outages: [log](../chain/evidence/vps-watch-failures-dec10.log)). **Its Telegram alerts are off:** `env/alerts.env` has no `CLASHY_ALERT_TELEGRAM_TOKEN` and no ops chat (Nick step in [NICK.md](NICK.md)); the alert bot is its own @BotFather bot, not ClashyBot. The repo's `watchdog` service (`chain/scripts/watchdog.ts`) is behind the `watchdog` profile and not running |
| Web app (Expo web) | Vercel project `clashy-play` → **play.clashy.fun** (alias `clashy-play.vercel.app`) | `bash scripts/deploy-web.sh devnet` from the Mac | open the site |
| Landing, `/download`, share cards (`/c/…`, `/ko/…`), `/api/*` | Vercel project `clashy` → **clashy.fun** / www | `cd landing && npm ci && vercel deploy --prod` | open the site |
| Android APK | a GitHub release; `clashy.fun/download` links to the URL in `landing/apk.json` | `bash scripts/build-android.sh devnet`, `gh release create`, then redeploy the landing (section 6) | `apksigner verify --print-certs` |

The VPS conventions (SSH, Traefik labels, `/opt/hk/<name>`) are in the hackathon hosting notes, not in this repo.

**Host names.** The public services answer on IP-derived `*.201-18-198-162.sslip.io` names, which the 2.2.0 and 2.3.0 APKs and the
web build use. Their `clashy.fun` names are ready in [`deploy/compose.dns.yml`](../deploy/compose.dns.yml), an override
with one Traefik router per name: `relay.clashy.fun`, `social.clashy.fun`, `hedger.clashy.fun` (the Phoenix hedger) and
`router.clashy.fun` (the real-perps router). **They don't resolve yet:** clashy.fun's DNS is at Hostinger (nameservers
`artemis`/`hermes.dns-parking.com`, registrar Hostinger), not Vercel, so the four A records are a Nick step
([NICK.md](NICK.md) step 4). The override is applied only after `dig` shows all four on `201.18.198.162`: Traefik
retries a certificate on every container change, and on Dec 10 the unresolved names hit Let's Encrypt's 429 within
minutes, which spends the ACME account every project on this VPS renews with. Then
`C="docker compose -f deploy/compose.vps.yml -f deploy/compose.dns.yml"` for relay, social, phoenix and real, the
certificates issue, the app's defaults move to the new names (`app/env/devnet.env`, `app/src/chain/live.ts`, the
landing's social URL, the checks), and the sslip.io routers stay for installed 2.2.0 and 2.3.0 APKs.

**The VPS runs this repo's compose file** ([`deploy/compose.vps.yml`](../deploy/compose.vps.yml)) since Dec 10, 08:28
UTC. Before that it ran a hand-kept Dec 7 copy, `/opt/hk/clashy/compose.vps.yml` (no healthchecks, every key in every
key-holding container), now kept as `compose.vps.yml.retired-dec10` with the earlier `.pre-*` backups. The repo file
carries everything the live one did (the `real` router, ClashyBot's `watch`, ClashyBot itself behind the `bot` profile,
the price-history volume, the four origins, the hedger's simulate address) plus a healthcheck on every service
(`docker compose -f deploy/compose.vps.yml ps` shows `healthy`), the relay-state volume, and the repo's `watchdog`
behind a `watchdog` profile until the Telegram settings are in (`watch` covers the minute checks).
The VPS keys were generated **on the server** in `/opt/hk/clashy/keys` (sponsor, crank, test-USDC faucet) and never
leave it; nothing from the Mac's `chain/.keys/` goes to the server. **Each container mounts only the key files its code
loads** (judge 3 round 4, N-M3): the relay `sponsor.json` and `faucet.json` (`CLASHY_ROLE=relay`), the crank
`crank.json` (`CLASHY_ROLE=crank`), and nothing for the hedger (`CLASHY_ROLE=reader`: read-only, a throwaway provider
key), the indexer, the router, `watch` or the social server. Check with
`docker inspect clashy-relay-1 -f '{{range .Mounts}}{{.Destination}} {{end}}'`.

### Environment variables (names only)

- **Server, one env file per service in `/opt/hk/clashy/env/`** (mode 600, owner root; since Dec 10, judge 3 round 5
  N5-M1). Each container loads only the variables its code reads (checked by following each entrypoint's imports and
  grepping `CLASHY_*`), so the internet-facing hedger and router never see the social session key:

  | File | Variables (names only) | Loaded by |
  |---|---|---|
  | `env/social.env` | `CLASHY_SOCIAL_SECRET` (signs every social session), `CLASHY_INDEXER_SECRET`, `CLASHY_OPS_TOKEN` | social |
  | `env/relay.env` | `CLASHY_PRIVY_APP_ID`, `CLASHY_PRIVY_APP_SECRET`; optional `CLASHY_SPONSOR_DAILY_SOL`, `CLASHY_SPONSOR_RESERVE_SOL` | relay |
  | `env/indexer.env` | `CLASHY_INDEXER_SECRET` | indexer |
  | `env/hedger.env` | `CLASHY_PHOENIX_RPC` (a mainnet RPC for the hedger's simulations and the router's market reads) | phoenix, real |
  | `env/alerts.env` | `CLASHY_ALERT_TELEGRAM_TOKEN` (an alert-only bot), `CLASHY_TG_OPS_CHAT` (and `CLASHY_SPONSOR_ALERT_SOL` if used). **Empty today**, so no alert reaches anyone | relay (ops alerts), watch, watchdog |
  | `env/telegram.env` | `CLASHY_TELEGRAM_TOKEN` (ClashyBot, the public bot) and `CLASHY_TG_FEED_CHAT`. Empty today | bot only (judge 3 round 6, N6-L2: the internet-facing relay never holds the public bot's token) |
  | none | | crank |

  Check it without printing values (names only):
  `for c in social relay crank indexer phoenix real watch; do echo "$c: $(docker inspect clashy-$c-1 -f '{{range .Config.Env}}{{println .}}{{end}}' | sed -n 's/^\(CLASHY_[A-Z_]*\(SECRET\|TOKEN\|PRIVY\|PHOENIX_RPC\)[A-Z_]*\)=.*/\1/p' | tr '\n' ' ')"; done`.
  The single `.env.devnet` these were split from is kept, unread by any service, as `backups/env.devnet.pre-split-dec10`
  (mode 600).
- **Server, in the compose file itself** (public settings): RPC, rollup, validator, treasury, USDC mint,
  `CLASHY_APP_ORIGIN`, `CLASHY_SIWS_DOMAIN`, and `CLASHY_TRUST_PROXY=1` on the relay and the social server (they sit
  behind Traefik, so the client address is the last `X-Forwarded-For` hop; without it every player shares Traefik's
  address and one per-IP quota).
- **Image build argument:** `GIT_SHA` (compose passes `CLASHY_GIT_SHA`): stamped into the chain and social images as
  `CLASHY_GIT_SHA` and the `org.opencontainers.image.revision` label; the relay's and the social server's `/health`
  report it as `commit` (the relay's also says `trustProxy` and where its day counters are saved, `limits`).
- **Web app build, `app/env/devnet.env`** (committed; every value ships in the browser): `EXPO_PUBLIC_CLASHY_NET`,
  `EXPO_PUBLIC_CLASHY_BASE`, `EXPO_PUBLIC_CLASHY_ER`, `EXPO_PUBLIC_CLASHY_ER_VALIDATOR`, `EXPO_PUBLIC_CLASHY_USDC_MINT`,
  `EXPO_PUBLIC_CLASHY_SPONSOR`, `EXPO_PUBLIC_CLASHY_SOCIAL`, `EXPO_PUBLIC_CLASHY_PHOENIX`; the Privy app id comes from
  `app/.env.local` (gitignored).
- **Mac, program and admin steps:** `CLASHY_AUTHORITY` (path to the admin keypair file), `CLASHY_BASE`.
- **Android release signing:** `CLASHY_SIGNING_PROPERTIES` (path to the signing properties file; keep an offline
  backup of the keystore: without it the dApp Store listing can never be updated).

## 2. What has to move together

The Dec 9 program changed account lists in 19 instructions and `push_price`'s arguments, so an old client fails
against the new program and the reverse. Ship in this order, in one sitting:

1. Program upgrade, `init_guard`, devnet rake to 0 (section 3).
2. Backend redeploy with the same commit (section 4): the crank must stamp `source_ts`, the relay must have the new IDL.
3. Web app (section 5), landing with `landing/api/_idl.json` updated (section 5), APK (section 6).
4. Checks (section 7), then flip the status lines: README "Devnet: upgrade to `<commit>` pending", docs/AUDIT.md
   "deploy pending", TESTING.md.

Live game trades at the moment of the upgrade have no tick scheduled; they are refunded by `void_trade` after their bell
window. Wars declared before it have no accept-by time, so anyone can cancel them (the stake returns).

## 3. Program upgrade (Mac)

Devnet only takes **SBPF v3** builds since Dec 9 (slot 528,768,000), and `anchor build` still makes v0. Build the
devnet artifact with `scripts/build-v3.sh` and upgrade with the Agave 4.5 CLI; chain/UPGRADE.md sections 0–2 have the
toolchain, the numbers and the local rehearsal (section 6).

```bash
cd chain
anchor build                                   # IDL + types; the IDL must equal app/src/chain/idl.json
cmp <(node -p 'JSON.stringify(require("./target/idl/clashy.json"))') <(node -p 'JSON.stringify(require("../app/src/chain/idl.json"))')
bash scripts/build-v3.sh                       # target/deploy-v3/clashy.so, e_flags 3 (5a4d50f: 1,832,632 bytes)
solana program show FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS -u devnet   # Data Length: <!-- n:devnet-data-length -->1,911,000<!-- /n --> since the round-6 upgrade (slot <!-- n:devnet-slot -->536,200,799<!-- /n -->)
export PATH="/Volumes/Extreme SSD/dev-cache/agave-4.5.0-rc.1/solana-release/bin:$PATH"   # Solana CLI 4.5.0-rc.1
solana program deploy target/deploy-v3/clashy.so --program-id FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS \
  --upgrade-authority .keys/devnet-deployer.json --keypair .keys/devnet-deployer.json -u devnet
```

**No extend.** (The numbers in this paragraph are the Dec 10 upgrade's.) The v3 build was smaller than devnet's program data, and devnet's SIMD-0433 makes `Upgrade` resize the
program data to the new ELF either way. The upload buffer holds the build while it is written: `solana rent 1706293 -u
devnet` = **4.394 SOL**. When the upgrade lands, the program data is set to exactly its rent (4.394 SOL for 1,706,301
bytes) and everything above that, the buffer plus the program data's current surplus (it holds 9.171 SOL today), goes
back to the deployer: **9.171 SOL**. So the deployer needs about **4.41 SOL** at the peak (buffer + about 0.009 for the
~1,700 write transactions) and ends about **4.77 SOL up**. If the upload stops halfway, the buffer keeps the SOL:
`solana program show --buffers -u devnet` lists it, `solana program close <buffer>` returns it.

Then the admin guard and the devnet rake (product decision: devnet clashes are a free showcase, so wins, ties and voids
cost nothing; the program applies a lower rake at once):

```bash
CLASHY_BASE=https://rpc.magicblock.app/devnet CLASHY_AUTHORITY=.keys/devnet-deployer.json \
  npx tsx ../scripts/devnet-post-upgrade.mts            # init_guard if missing, then update_config rake -> 0
CLASHY_BASE=https://rpc.magicblock.app/devnet npx tsx ../scripts/devnet-post-upgrade.mts --check   # exit 0 = done
```

## 4. Backend (VPS)

From the Mac, copy one **committed** tree's `chain/`, `server/`, `bot/`, `deploy/`, the committed IDL and the
Dockerfiles to the server (no keys, no `.env*`, no `node_modules`, no `target/`), and stamp the commit into the images:

```bash
# refuse uncommitted changes in anything the images are built from
[ -z "$(git status --porcelain -- chain server bot deploy app/src/chain/idl.json app/src/data/geo.ts app/api/geo-token.ts .dockerignore)" ] \
  || { echo "commit first: the deploy must be one commit"; exit 1; }
SHA=$(git rev-parse HEAD)
git archive HEAD chain server bot deploy app/src/chain/idl.json app/src/data/geo.ts app/api/geo-token.ts .dockerignore \
  | ssh <vps> 'tar -x -C /opt/hk/clashy'
ssh <vps> "cd /opt/hk/clashy && echo $SHA > REVISION"
ssh <vps>
cd /opt/hk/clashy
export CLASHY_GIT_SHA=$(cat REVISION)
C="docker compose -f deploy/compose.vps.yml"
$C build relay                      # the chain image (relay, crank, indexer, hedger, router); 2 vCPU, ~2 GB free
$C build social                     # only when server/ changed
$C build watch                      # ClashyBot's image (bot/ + the committed IDL): when bot/ or the IDL changed
# recreate one service at a time and wait for "(healthy)" before the next
for s in relay crank indexer phoenix real watch social; do $C up -d --no-build --no-deps $s; done
$C ps                               # every service "(healthy)"
curl -fsS https://clashy-relay.201-18-198-162.sslip.io/health    # "commit" = $SHA, "limits.restored" lists what came back
curl -fsS https://clashy-social.201-18-198-162.sslip.io/health   # "commit" = the last server/ change
```

**The keeper's war-entry fix (Dec 23).** Until v2.5.0 is on devnet the crank container alone runs `8fac588` plus one change
(branch `keeper-war-entry`), from `deploy/compose.keeper.yml` on the server, put there by
[deploy/hotfix/keeper-war-entry.sh](../deploy/hotfix/keeper-war-entry.sh); live since
Dec 23, 03:43 IST. `rollback` puts back the unpatched image, whose keeper files the script first checks are byte for byte the
ones that were running. A plain
`$C up -d crank` drops the fix, so either name both compose files or finish the v2.5.0 deploy and delete
`deploy/compose.keeper.yml`.

Then record what is live, so the "Current state" lines can't lag the deploy (judge 3 round 6, N6-L1):

```bash
node scripts/check-live-commits.mjs           # PASS/STALE per service: relay /health and play /version.json vs deploy/live.json
node scripts/check-live-commits.mjs --write   # after a deploy: records the live commits in deploy/live.json and rewrites
                                              # the <!-- n:vps-commit --> / <!-- n:play-commit --> markers; reread the
                                              # prose around them, then commit
```

`scripts/deploy-web.sh` runs the check at its end (play changes there); the Live checks workflow runs it too and leaves a
warning annotation when the docs and the live services disagree.

The paths in `deploy/compose.vps.yml` are relative to `deploy/`, so `../` is `/opt/hk/clashy`. The images take the
commit as a build argument (`args: { GIT_SHA: "${CLASHY_GIT_SHA:-}" }`); without `CLASHY_GIT_SHA` the stamp is empty and
`/health` says `"commit": null`. The hash is the KristenAB one; the nickthelegend mirror has the same tree under another
hash. `watch` builds from `bot/` and the committed IDL (since Dec 10; before that the archive skipped `bot/` and `watch`
ran a Nov 29 image with a 95-instruction IDL). Its log's first line and `/data/watch.json` name the commit and the IDL's
instruction count: `docker logs clashy-watch-1 2>&1 | grep commit | tail -1`.

The compose file reads each service's env file from `/opt/hk/clashy/env/` (`env_file`, section 1) and mounts single
key files read-only. The images copy `app/src/chain/idl.json` as the program's IDL, so no `anchor build` output is needed on the
server. The relay keeps its day counters (SOL budget start, rent shares, quotas, new-wallet caps, faucet claims) in the
`relay-state` volume (`/app/chain/.relay/state.json`) and reloads them on start, so a restart doesn't reset them; delete
that file on purpose to start the day's limits from zero. Set `CLASHY_ALERT_TELEGRAM_TOKEN` (an alert-only bot) and
`CLASHY_TG_OPS_CHAT` in `env/alerts.env` for alerts ([NICK.md](NICK.md) step 1), then recreate relay and watch. ClashyBot's
public token (`CLASHY_TELEGRAM_TOKEN`) goes only in `env/telegram.env`, which only the `bot` service loads.

Because the watchdog runs on the same VPS, also register one **external** uptime check (any free pinger) on the relay's
`/health` and the social server's `/health`: a dead VPS or Docker daemon can't alert about itself.

## 5. Web app and landing (Mac, Vercel)

```bash
bash scripts/deploy-web.sh devnet          # refuses uncommitted app/ changes; Expo web export with app/env/devnet.env -> Vercel clashy-play -> play.clashy.fun, plus /version.json naming the commit
cp app/src/chain/idl.json landing/api/_idl.json      # the share cards decode duels with it
cp app/src/chain/idl.json docs-site/public/idl/clashy.json
cd landing && npm ci && vercel deploy --prod         # Vercel project clashy -> clashy.fun
```

Commit the two IDL copies in the same change as the deploy. The landing also needs
`/.well-known/assetlinks.json` for the APK's signing certificate before a dApp Store submission.

**The desk's odds go stale.** Each market's 60-second volatility prices the yes/no game trades, and a wrong one is free money
for whoever notices (audit R6-7). Re-measure at least weekly, and before any deploy that opens the desk. It prints old and
new values and writes only with `--write`, which needs the admin key (`CLASHY_ROLE=admin`, `CLASHY_AUTHORITY`); without it,
`CLASHY_ROLE=reader` is enough. It takes about five minutes, because Pacifica limits candle requests.

```bash
cd chain && CLASHY_BASE=https://api.devnet.solana.com CLASHY_ER_VALIDATOR=MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo CLASHY_ROLE=reader npx tsx scripts/desk-refresh-vol.ts
```

## 6. Android APK (Mac)

```bash
bash scripts/build-android.sh devnet       # release-signed; prints the signer, sha256 and size
# bump app.json's android.versionCode first (the released APK has the one in landing/apk.json) so it replaces the
# installed one; the script refuses uncommitted app/ changes and stamps the commit (meta-data fun.clashy.commit)
gh release create <tag> app/android/app/build/outputs/apk/release/app-release.apk#clashy-devnet.apk \
  -R <the repo named in landing/apk.json> --title "Clashy devnet <version>" --notes "<what changed>"
```

Then point `landing/apk.json` (`url`, `size`, `version`, and `versionName`, `versionCode`, `sha256`, `bytes`, `tag`,
which `scripts/doc-numbers.mjs` checks the store kit and README against) at the new release asset and redeploy the
landing (section 5). After a program upgrade, update `chain/deployed/devnet.json` (slot, data length, executable hash,
tag) the same way. The release keystore is not in the repo: `CLASHY_SIGNING_PROPERTIES` (default
`/Volumes/Extreme SSD/Projects/clockin/.keys/clashy-signing.properties`) names it; it is on the backup list in section 9.
`clashy.fun/download` reads only that file.

## 7. Checks after a deploy

```bash
curl -fsS https://clashy-relay.201-18-198-162.sslip.io/health                # 200; 503 means paused by the SOL budget
curl -fsS https://clashy-relay.201-18-198-162.sslip.io/info                  # names the sponsor; has the siws field
curl -fsS https://clashy-social.201-18-198-162.sslip.io/health              # names its commit
curl -fsS https://play.clashy.fun/version.json                               # the web app's commit
node scripts/hosted-health.mjs                                               # relay, sponsor >= 1 SOL, social, hedger; also in live.yml (push, on demand, 6-h schedule)
cd chain && npx tsx scripts/devnet-livecheck.ts                               # read-only; no FAIL; the sponsor row reads the hosted relay's /info
CLASHY_BASE=https://rpc.magicblock.app/devnet npx tsx ../scripts/devnet-post-upgrade.mts --check
solana balance 6bhtfRbU979jnRLy7TipuNbqaqi8FmUfKUveRu3A7X2M -u devnet         # the hosted sponsor: keep it above 1 SOL
```

Play one clash on play.clashy.fun and keep its explorer links in `chain/evidence/` with the date.

## 8. Rollback

- **Backend:** check out the previous commit's files on the server (`git archive <prev> …` as in section 4), then
  `docker compose -f deploy/compose.vps.yml build relay` and recreate the services as in section 4. To go back to the
  pre-Dec 10 compose file: `docker compose -f compose.vps.yml.retired-dec10 up -d` from `/opt/hk/clashy` (it mounts
  every key into the relay, crank and hedger again).
- **Web and landing:** `vercel rollback` (or promote the previous deployment in the Vercel dashboard).
- **Program:** an upgrade can't be undone, only replaced, and devnet now takes only SBPF v3 builds (section 3), so the
  Nov 29 bytes (SBPF v0) can't go back on. A rollback means building the older source with `scripts/build-v3.sh` (only
  `eeeb42b` has been built and tested that way; older source may not compile with platform-tools v1.56) and deploying
  it as in section 3. The Dec 9 change rewrote the account lists of 19 instructions, so the relay, crank, indexer, web
  app, landing and APK must roll back to the same commit's IDL in the same sitting (section 2), and accounts created by
  the newer build (the guard, vote locks) stay. In practice a fix-forward is the safer path.

## 9. Backups and keys (Nick's step; not done as of Dec 10)

Nothing below has been backed up yet, and no agent copies a key: these steps are for Nick, on his own machines. Never
paste a key, seed or `.env` value into a chat, an issue, a CI secret you don't need, or a command whose error output
might echo it.

**What can't be rebuilt from git, and what losing it costs:**

| What | Where | If it's lost |
|---|---|---|
| Sponsor, crank and test-USDC faucet keys | VPS `/opt/hk/clashy/keys/` (`sponsor.json`, `crank.json`, `faucet.json`) | New keys must be funded; a new **crank** key goes through `set_crank`, which waits out the **2-day admin timelock** (`init_guard`), so stock prices stop for 2+ days |
| Server secrets | VPS `/opt/hk/clashy/env/*.env` (one per service, section 1), and the pre-split copy `backups/env.devnet.pre-split-dec10` (root, 600; not mounted, not in any image) until Nick archives and deletes it | A new `CLASHY_SOCIAL_SECRET` signs everyone out; the Privy secret can be re-issued in Privy's dashboard |
| Social data (profiles, follows, chat archive, the interest inbox, 18+ attestations) | Docker volume `clashy_social-data` (`social.db`, SQLite in WAL mode) | Gone for good |
| Hedge log, price history, ClashyBot state | volumes `clashy_phoenix-data`, `clashy_price-history`, `clashy_bot-data` | The hedger's record and the history charts restart empty |
| Program upgrade authority and admin (devnet) | Mac, `chain/.keys/devnet-deployer.json` | The devnet program can never be upgraded or reconfigured again |
| Mainnet keys (made Nov 30, unfunded) | Mac, `chain/.keys/mainnet-*.json` | Make new ones before funding (nothing is at stake yet) |
| Android release keystore and its properties file | Mac, `CLASHY_SIGNING_PROPERTIES` (default under `projects/clockin/.keys/`) | Installed APKs, and a dApp Store listing once there is one, can **never be updated**: a new key is a new app |

**1. An encrypted offline copy of the keys** (once, and again whenever a key changes). On the Mac, with
[age](https://github.com/FiloSottile/age) (`brew install age`) or `gpg --symmetric`:

```bash
# streams the VPS keys and env files straight into an encrypted archive; nothing is written in clear on the Mac.
# backups/env.devnet.pre-split-dec10 is the old all-secrets env file from before the Dec 10 per-service split
# (judge 3 round 6, N6-L5): it goes into the same archive; Nick deletes it from the VPS once the archive is checked
ssh <vps> 'tar -C /opt/hk/clashy -cz keys env backups/env.devnet.pre-split-dec10' | age -p > clashy-vps-keys-$(date +%F).tar.gz.age
# the Mac-side keys and the Android keystore (the properties file names the keystore's path)
tar -cz -C chain .keys | age -p > clashy-mac-keys-$(date +%F).tar.gz.age
P="${CLASHY_SIGNING_PROPERTIES:-/Volumes/Extreme SSD/Projects/clockin/.keys/clashy-signing.properties}"
KS="$(sed -n 's/^storeFile=//p' "$P")"          # the keystore the properties file names (an absolute path)
tar -cz -C / "${P#/}" "${KS#/}" | age -p > clashy-android-signing-$(date +%F).tar.gz.age
```

Keep the `.age` files on two offline media (not this SSD), and the passphrase in a password manager. Check a copy
once: `age -d clashy-vps-keys-<date>.tar.gz.age | tar -tz` lists the files without writing them.

**2. Nightly snapshots of the volumes.** SQLite in WAL mode can't be copied file by file while it runs; `VACUUM INTO`
writes a consistent copy (tested on the live container on Dec 10 with an integrity check, then deleted). A root
crontab line on the VPS, keeping 14 days:

```bash
17 3 * * * mkdir -p /opt/hk/backups && D=$(date +\%F) && docker exec clashy-social-1 node -e "new (require('node:sqlite').DatabaseSync)('/data/social.db').exec(\"VACUUM INTO '/tmp/social-$D.db'\")" && docker cp clashy-social-1:/tmp/social-$D.db /opt/hk/backups/ && docker exec clashy-social-1 rm /tmp/social-$D.db && for v in phoenix-data price-history bot-data; do docker run --rm -v clashy_$v:/v:ro -v /opt/hk/backups:/out alpine tar -czf /out/$v-$D.tgz -C /v .; done && find /opt/hk/backups -mtime +14 -delete
```

The snapshots sit on the same VPS, so also pull them off it now and then (`scp <vps>:/opt/hk/backups/* <offline disk>`).

**3. Restore on a new server:** copy `keys/` back to `/opt/hk/clashy/keys` (mode 600, owner uid 1000) and `env/`
(files mode 600), deploy as in section 4, then restore the social database before the first start
(`docker run --rm -v clashy_social-data:/data -v /opt/hk/backups:/b alpine cp /b/social-<date>.db /data/social.db`)
and the other volumes the same way with `tar -xzf`. A new server has a new IP, and the relay URL in the released APK
and the web build is an IP-derived `sslip.io` name (`app/env/devnet.env`), so it also needs a new web deploy and APK.
The 2.2.0 (versionCode 3) and 2.3.0 (versionCode 4) APKs shipped on the sslip.io names; the `clashy.fun` routers are ready
(`deploy/compose.dns.yml`, section 1) and wait only for the DNS records, after which a move needs only a DNS change.
