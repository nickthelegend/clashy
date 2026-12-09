# Deploy runbook: the hosted devnet beta

How Clashy's public devnet beta is hosted today (Dec 9, 2026), and the exact order to ship a new build: program,
backend, web app, landing, APK. Environment variables are named, never given values; secrets live only in gitignored
files on the machine that uses them. Mainnet is a separate, unrun procedure: [MAINNET.md](MAINNET.md).

**Current state:** **Devnet upgraded to the SBPF v3 build of `eeeb42b` at slot 531,310,138 (Dec 10; Dec 9 20:55 UTC, [upgrade tx](https://explorer.solana.com/tx/4PsEVAQcnmmQYrbY1cYTuXuEfWNQcLa6zZSeZ5wzsMveLNT6YUhGRVeJajk4Xk9k6iickXHGBsUfu1uLzXCU4Yu?cluster=devnet))** (the Dec 9 audit
fixes `0473f65` and the round-2 fixes); `init_guard` ran and the devnet rake is 0. The backend and play.clashy.fun were redeployed
from the same commit, on the new IDL (section 2).

## 1. Where everything runs

| Piece | Host | How it's deployed | Health |
|---|---|---|---|
| Program `FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS` | Solana devnet, upgrade authority = the deployer key `6XdpT4…nYbe` (on Nick's Mac, `chain/.keys/`) | `chain/scripts/build-v3.sh` (SBPF v3) + `solana program deploy` with the Agave 4.5 CLI from the Mac (section 3) | `solana program show <id> -u devnet` |
| Rollup | MagicBlock's devnet TEE, `https://devnet-tee.magicblock.app`, validator `MTEWGuqx…` | MagicBlock's | `cd chain && npx tsx scripts/devnet-livecheck.ts` |
| Sponsor relay (`chain/scripts/sponsor.ts`) | VPS `201.18.198.162`, `/opt/hk/clashy`, behind Coolify's Traefik | `docker compose -f deploy/compose.vps.yml up -d --build` (section 4) | `https://clashy-relay.201-18-198-162.sslip.io/health` (the Nov 29 build has only `/info`) |
| Price crank and keeper (`chain/scripts/crank.ts`) | same VPS, no public port | same compose file | the watchdog reads `http://crank:8789/health` |
| Indexer (`chain/scripts/indexer.ts`) | same VPS, no public port | same compose file | `http://indexer:8793/health` |
| Social server (`server/`) | same VPS | same compose file | `https://clashy-social.201-18-198-162.sslip.io/health` |
| Phoenix hedger (`chain/scripts/phoenix-hedger.ts`, simulate mode) | same VPS | same compose file | `https://clashy-phoenix.201-18-198-162.sslip.io/status` |
| Watchdog (`chain/scripts/watchdog.ts`) | same VPS | same compose file; alerts the ClashyBot ops chat | its log: `docker compose -f deploy/compose.vps.yml logs watchdog` |
| Web app (Expo web) | Vercel project `clashy-play` → **play.clashy.fun** (alias `clashy-play.vercel.app`) | `bash scripts/deploy-web.sh devnet` from the Mac | open the site |
| Landing, `/download`, share cards (`/c/…`, `/ko/…`), `/api/*` | Vercel project `clashy` → **clashy.fun** / www | `cd landing && npm ci && vercel deploy --prod` | open the site |
| Android APK | a GitHub release; `clashy.fun/download` links to the URL in `landing/apk.json` | `bash scripts/build-android.sh devnet`, `gh release create`, then redeploy the landing (section 6) | `apksigner verify --print-certs` |

The VPS conventions (SSH, Traefik labels, `/opt/hk/<name>`) are in the hackathon hosting notes, not in this repo.
The VPS keys were generated **on the server** in `/opt/hk/clashy/keys` (sponsor, crank, test-USDC faucet) and never
leave it; nothing from the Mac's `chain/.keys/` goes to the server.

### Environment variables (names only)

- **Server, `/opt/hk/clashy/.env.devnet`** (mode 600): `CLASHY_SOCIAL_SECRET`, `CLASHY_INDEXER_SECRET`,
  `CLASHY_PRIVY_APP_ID`, `CLASHY_PRIVY_APP_SECRET`, `CLASHY_TELEGRAM_TOKEN`, `CLASHY_TG_OPS_CHAT`; optional
  `CLASHY_PHOENIX_RPC` (a mainnet RPC for the hedger's simulations), `CLASHY_SPONSOR_DAILY_SOL`,
  `CLASHY_SPONSOR_RESERVE_SOL`, `CLASHY_SPONSOR_ALERT_SOL`. Public settings (RPC, rollup, validator, treasury, USDC mint,
  `CLASHY_APP_ORIGIN`, `CLASHY_SIWS_DOMAIN`) are written in `deploy/compose.vps.yml` itself.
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
solana program show FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS -u devnet   # Data Length: 1,805,240 today
export PATH="/Volumes/Extreme SSD/dev-cache/agave-4.5.0-rc.1/solana-release/bin:$PATH"   # Solana CLI 4.5.0-rc.1
solana program deploy target/deploy-v3/clashy.so --program-id FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS \
  --upgrade-authority .keys/devnet-deployer.json --keypair .keys/devnet-deployer.json -u devnet
```

**No extend.** The v3 build is smaller than devnet's program data, and devnet's SIMD-0433 makes `Upgrade` resize the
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

From the Mac, copy the commit's `chain/`, `server/`, `deploy/`, the committed IDL and the Dockerfiles to the server
(no keys, no `.env*`, no `node_modules`, no `target/`):

```bash
git archive HEAD chain server deploy app/src/chain/idl.json .dockerignore | ssh <vps> 'tar -x -C /opt/hk/clashy'
ssh <vps>
cd /opt/hk/clashy
docker compose -f deploy/compose.vps.yml build          # one image at a time: 2 vCPU, ~2 GB free
docker compose -f deploy/compose.vps.yml up -d
docker compose -f deploy/compose.vps.yml ps             # relay, crank, indexer: healthy
```

The compose file reads `.env.devnet` from `/opt/hk/clashy` (`env_file`), and mounts `./keys` read-only. The images
copy `app/src/chain/idl.json` as the program's IDL, so no `anchor build` output is needed on the server. Set
`CLASHY_TELEGRAM_TOKEN` and `CLASHY_TG_OPS_CHAT` in `.env.devnet`, or the watchdog only logs "Setup required".

Because the watchdog runs on the same VPS, also register one **external** uptime check (any free pinger) on the relay's
`/health` and the social server's `/health`: a dead VPS or Docker daemon can't alert about itself.

## 5. Web app and landing (Mac, Vercel)

```bash
bash scripts/deploy-web.sh devnet          # Expo web export with app/env/devnet.env -> Vercel clashy-play -> play.clashy.fun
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
curl -fsS https://clashy-social.201-18-198-162.sslip.io/health
cd chain && npx tsx scripts/devnet-livecheck.ts                               # read-only; no FAIL
CLASHY_BASE=https://rpc.magicblock.app/devnet npx tsx ../scripts/devnet-post-upgrade.mts --check
solana balance 6bhtfRbU979jnRLy7TipuNbqaqi8FmUfKUveRu3A7X2M -u devnet         # the hosted sponsor: keep it above 1 SOL
```

Play one clash on play.clashy.fun and keep its explorer links in `chain/evidence/` with the date.

## 8. Rollback

- **Backend:** check out the previous commit's files on the server (`git archive <prev> …` as in section 4) and
  `docker compose -f deploy/compose.vps.yml up -d --build`.
- **Web and landing:** `vercel rollback` (or promote the previous deployment in the Vercel dashboard).
- **Program:** an upgrade can't be undone, only replaced: deploy the previous commit's build the same way. Accounts
  created by the new build (the guard, vote locks) stay.
