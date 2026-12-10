# Deploy runbook: the hosted devnet beta

How Clashy's public devnet beta is hosted today (checked Dec 10, 2026), and the exact order to ship a new build: program,
backend, web app, landing, APK. Environment variables are named, never given values; secrets live only in gitignored
files on the machine that uses them. Mainnet is a separate, unrun procedure: [MAINNET.md](MAINNET.md).

**Current state:** **Devnet upgraded to the SBPF v3 build of `eeeb42b` at slot 531,310,138 (Dec 10; Dec 9 20:55 UTC, [upgrade tx](https://explorer.solana.com/tx/4PsEVAQcnmmQYrbY1cYTuXuEfWNQcLa6zZSeZ5wzsMveLNT6YUhGRVeJajk4Xk9k6iickXHGBsUfu1uLzXCU4Yu?cluster=devnet))** (the Dec 9 audit
fixes `0473f65` and the round-2 fixes); `init_guard` ran and the devnet rake is 0. The backend runs commit `2cede5a`'s
files: on Dec 10 every service file in the running images (65 `chain/scripts` files, the IDL, the social server's `src/`)
matched that commit byte for byte (`2cede5a` is `6ecf589` on the nickthelegend mirror; same tree). play.clashy.fun was
redeployed on the new IDL (section 2); deploys after Dec 10 name their commit (section 4 and 5).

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
| Watch (`bot/src/watch.ts`, service `watch`) | same VPS | the live compose file (below) | runs 9 checks every minute (crank price age, stuck rounds, play.clashy.fun, clashy.fun, relay `/info`, social `/health`, hedger `/status`, the crank and sponsor balances) and logs `all 9 ok` or what fails (it logged the Dec 2-7 stale crank feed and the Dec 9 relay and crank outages: [log](../chain/evidence/vps-watch-failures-dec10.log)). **Its Telegram alerts are off:** `.env.devnet` has no `CLASHY_TELEGRAM_TOKEN` and no ops chat (Nick step in [NICK.md](NICK.md)). The repo's `watchdog` service (`chain/scripts/watchdog.ts`) is not running on the VPS |
| Web app (Expo web) | Vercel project `clashy-play` → **play.clashy.fun** (alias `clashy-play.vercel.app`) | `bash scripts/deploy-web.sh devnet` from the Mac | open the site |
| Landing, `/download`, share cards (`/c/…`, `/ko/…`), `/api/*` | Vercel project `clashy` → **clashy.fun** / www | `cd landing && npm ci && vercel deploy --prod` | open the site |
| Android APK | a GitHub release; `clashy.fun/download` links to the URL in `landing/apk.json` | `bash scripts/build-android.sh devnet`, `gh release create`, then redeploy the landing (section 6) | `apksigner verify --print-certs` |

The VPS conventions (SSH, Traefik labels, `/opt/hk/<name>`) are in the hackathon hosting notes, not in this repo.

**The live compose file is not this repo's.** The VPS runs `/opt/hk/clashy/compose.vps.yml`, a Dec 7 copy with build
context `.` (checked Dec 10). It differs from [`deploy/compose.vps.yml`](../deploy/compose.vps.yml): it has no compose
healthchecks (the social image's own HEALTHCHECK is the only one), it runs the `real` router and ClashyBot's `watch`
instead of `watchdog`, and the crank doesn't publish its `/health` on the compose network. Both files set
`CLASHY_TRUST_PROXY=1` on the relay and the social server (the relay's was added on the VPS on Dec 10, and only the relay
was recreated). Moving the VPS to `deploy/compose.vps.yml` needs the Telegram settings first, or its watchdog only logs
"Setup required".
The VPS keys were generated **on the server** in `/opt/hk/clashy/keys` (sponsor, crank, test-USDC faucet) and never
leave it; nothing from the Mac's `chain/.keys/` goes to the server.

### Environment variables (names only)

- **Server, `/opt/hk/clashy/.env.devnet`** (mode 600): `CLASHY_SOCIAL_SECRET`, `CLASHY_INDEXER_SECRET`,
  `CLASHY_PRIVY_APP_ID`, `CLASHY_PRIVY_APP_SECRET`, `CLASHY_OPS_TOKEN`, `CLASHY_PHOENIX_RPC` (a mainnet RPC for the
  hedger's simulations) are set (Dec 10). **Missing:** `CLASHY_TELEGRAM_TOKEN` and `CLASHY_TG_OPS_CHAT`, so no alert
  reaches anyone. Optional: `CLASHY_SPONSOR_DAILY_SOL`, `CLASHY_SPONSOR_RESERVE_SOL`, `CLASHY_SPONSOR_ALERT_SOL`.
- **Server, in the compose file itself** (public settings): RPC, rollup, validator, treasury, USDC mint,
  `CLASHY_APP_ORIGIN`, `CLASHY_SIWS_DOMAIN`, and `CLASHY_TRUST_PROXY=1` on the relay and the social server (they sit
  behind Traefik, so the client address is the last `X-Forwarded-For` hop; without it every player shares Traefik's
  address and one per-IP quota).
- **Image build argument:** `GIT_SHA` (compose passes `CLASHY_GIT_SHA`): stamped into the chain and social images as
  `CLASHY_GIT_SHA` and the `org.opencontainers.image.revision` label; the social server's `/health` reports it as
  `commit`. The relay's `/health` doesn't report it yet (to do: `chain/scripts/sponsor.ts`); `docker inspect` shows it.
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
bash scripts/build-v3.sh                       # target/deploy-v3/clashy.so, e_flags 3; b6cc171: 1,706,256 bytes
solana program show FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS -u devnet   # Data Length: 1,706,256 since Dec 10 (was 1,805,240)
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

From the Mac, copy one **committed** tree's `chain/`, `server/`, `deploy/`, the committed IDL and the Dockerfiles to the
server (no keys, no `.env*`, no `node_modules`, no `target/`), and stamp the commit into the images:

```bash
# refuse uncommitted changes in anything the images are built from
[ -z "$(git status --porcelain -- chain server deploy app/src/chain/idl.json app/src/data/geo.ts app/api/geo-token.ts .dockerignore)" ] \
  || { echo "commit first: the deploy must be one commit"; exit 1; }
SHA=$(git rev-parse HEAD)
git archive HEAD chain server deploy app/src/chain/idl.json app/src/data/geo.ts app/api/geo-token.ts .dockerignore \
  | ssh <vps> 'tar -x -C /opt/hk/clashy'
ssh <vps> "cd /opt/hk/clashy && echo $SHA > REVISION"
ssh <vps>
cd /opt/hk/clashy
export CLASHY_GIT_SHA=$(cat REVISION)
docker compose -f compose.vps.yml build                 # the live file (section 1); one image at a time: 2 vCPU, ~2 GB free
docker compose -f compose.vps.yml up -d
docker compose -f compose.vps.yml ps
curl -fsS https://clashy-social.201-18-198-162.sslip.io/health   # "commit" = $SHA
```

The live `compose.vps.yml` must pass the build argument too (`args: { GIT_SHA: "${CLASHY_GIT_SHA:-}" }` on the relay's
and the social server's `build`, as in `deploy/compose.vps.yml`); without it the stamp is empty and `/health` says
`"commit": null`. The hash is the KristenAB one; the nickthelegend mirror has the same tree under another hash.

The compose file reads `.env.devnet` from `/opt/hk/clashy` (`env_file`), and mounts `./keys` read-only. The images
copy `app/src/chain/idl.json` as the program's IDL, so no `anchor build` output is needed on the server. Set
`CLASHY_TELEGRAM_TOKEN` and `CLASHY_TG_OPS_CHAT` in `.env.devnet`, or the watchdog only logs "Setup required".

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

## 6. Android APK (Mac)

```bash
bash scripts/build-android.sh devnet       # release-signed; prints the signer, sha256 and size
# bump app.json's android.versionCode first (2 today) so the release replaces the installed one
gh release create <tag> app/android/app/build/outputs/apk/release/app-release.apk#clashy-devnet.apk \
  -R <the repo named in landing/apk.json> --title "Clashy devnet <version>" --notes "<what changed>"
```

Then point `landing/apk.json` (`url`, `size`, `version`) at the new release asset and redeploy the landing (section 5).
`clashy.fun/download` reads only that file.

## 7. Checks after a deploy

```bash
curl -fsS https://clashy-relay.201-18-198-162.sslip.io/health                # 200; 503 means paused by the SOL budget
curl -fsS https://clashy-relay.201-18-198-162.sslip.io/info                  # names the sponsor; has the siws field
curl -fsS https://clashy-social.201-18-198-162.sslip.io/health              # names its commit
curl -fsS https://play.clashy.fun/version.json                               # the web app's commit
node scripts/hosted-health.mjs                                               # relay, sponsor >= 1 SOL, social, hedger; also every 6 h in live.yml
cd chain && npx tsx scripts/devnet-livecheck.ts                               # read-only; no FAIL; the sponsor row reads the hosted relay's /info
CLASHY_BASE=https://rpc.magicblock.app/devnet npx tsx ../scripts/devnet-post-upgrade.mts --check
solana balance 6bhtfRbU979jnRLy7TipuNbqaqi8FmUfKUveRu3A7X2M -u devnet         # the hosted sponsor: keep it above 1 SOL
```

Play one clash on play.clashy.fun and keep its explorer links in `chain/evidence/` with the date.

## 8. Rollback

- **Backend:** check out the previous commit's files on the server (`git archive <prev> …` as in section 4) and
  `docker compose -f deploy/compose.vps.yml up -d --build`.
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
| Server secrets | VPS `/opt/hk/clashy/.env.devnet` | A new `CLASHY_SOCIAL_SECRET` signs everyone out; the Privy secret can be re-issued in Privy's dashboard |
| Social data (profiles, follows, chat archive, the interest inbox, 18+ attestations) | Docker volume `clashy_social-data` (`social.db`, SQLite in WAL mode) | Gone for good |
| Hedge log, price history, ClashyBot state | volumes `clashy_phoenix-data`, `clashy_price-history`, `clashy_bot-data` | The hedger's record and the history charts restart empty |
| Program upgrade authority and admin (devnet) | Mac, `chain/.keys/devnet-deployer.json` | The devnet program can never be upgraded or reconfigured again |
| Mainnet keys (made Nov 30, unfunded) | Mac, `chain/.keys/mainnet-*.json` | Make new ones before funding (nothing is at stake yet) |
| Android release keystore and its properties file | Mac, `CLASHY_SIGNING_PROPERTIES` (default under `projects/clockin/.keys/`) | Installed APKs, and a dApp Store listing once there is one, can **never be updated**: a new key is a new app |

**1. An encrypted offline copy of the keys** (once, and again whenever a key changes). On the Mac, with
[age](https://github.com/FiloSottile/age) (`brew install age`) or `gpg --symmetric`:

```bash
# streams the VPS keys and env file straight into an encrypted archive; nothing is written in clear on the Mac
ssh <vps> 'tar -C /opt/hk/clashy -cz keys .env.devnet' | age -p > clashy-vps-keys-$(date +%F).tar.gz.age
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

**3. Restore on a new server:** copy `keys/` back to `/opt/hk/clashy/keys` (mode 600, owner uid 1000) and
`.env.devnet` (mode 600), deploy as in section 4, then restore the social database before the first start
(`docker run --rm -v clashy_social-data:/data -v /opt/hk/backups:/b alpine cp /b/social-<date>.db /data/social.db`)
and the other volumes the same way with `tar -xzf`. A new server has a new IP, and the relay URL in the released APK
and the web build is an IP-derived `sslip.io` name (`app/env/devnet.env`), so it also needs a new web deploy and APK.
Before the next APK (versionCode 3), point a real name (`relay.clashy.fun`) at the VPS and build with it, so a move
needs only a DNS change.
