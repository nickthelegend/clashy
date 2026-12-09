# Security policy

Clashy is a PvP trading game on Solana: an Anchor program, MagicBlock Ephemeral Rollups for live games, and a sponsor
relay that pays fees and rent so players only hold USDC. Player money sits in program vaults. We take reports about it
seriously and answer every one.

## Report a vulnerability

- **Where:** open a private advisory at
  [github.com/KristenAB/clashy/security/advisories/new](https://github.com/KristenAB/clashy/security/advisories/new).
  It's the only channel we watch for security reports. Please don't open a public issue, PR or post.
- **What to include:** what an attacker can do, the affected instruction, endpoint or file, and steps or a script that
  reproduces it (a local-stack test like the ones in `chain/tests/audit.test.ts` is ideal).
- **Language:** English.

The same contact is in the program's on-chain `security.txt` (`solana-security-txt`), readable with any explorer or
`query-security-txt`.

## What we commit to

| Step | Target |
|---|---|
| Acknowledge the report | 3 business days |
| First assessment (severity, affected deployments) | 7 days |
| Fix or mitigation for Critical / High | as fast as we can; we pause the affected path first if it can lose funds |
| Credit in the advisory and in `docs/AUDIT.md` | if you want it |

We'll keep you updated while we work on it, and agree a disclosure date with you (90 days at most unless we both agree
otherwise).

**Bounty:** we don't run a paid bug bounty yet and won't promise amounts we can't pay. When there is one it will be
published here with its terms.

## Scope

In scope:

- The Clashy program (`chain/programs/clashy`), on devnet and, once deployed, on mainnet.
- The sponsor relay, price crank, keeper, indexer and watchdog (`chain/scripts`).
- The social server (`server/`) and the deploy files (`docker-compose.yml`, `docker/`, `deploy/`).
- The app's wallet, sign-in and transaction-building code (`app/src/chain`).
- The ClashyBot Telegram bot (`bot/`).

Out of scope:

- Third-party services we build on: Solana, MagicBlock (rollups, VRF, oracle), Privy, Jupiter, Phoenix, Pacifica,
  Coinbase, Kraken and GeckoTerminal. Please report to them directly. Tell us too if it affects Clashy.
- Denial of service by volume against public RPCs or our VPS, spam, and social engineering of the team.
- Findings that need a compromised device, wallet or admin key, unless the program fails to limit what that key can do.
- Test tokens on devnet and the local stack (test USDC has no value). Do report a devnet bug that would hold on mainnet.

## Safe harbor

We won't take legal action against good-faith research that follows this policy:

- Test on the local stack (`chain/scripts/localnet.sh`) or devnet, not mainnet.
- Use only your own accounts and wallets.
- Don't access, change or keep other players' data or funds beyond what's needed to show the issue.
- Don't degrade the service for others.
- Give us reasonable time to fix before you disclose.

If you accidentally hit real funds or data, stop, tell us at once, and don't use or share what you got.

## Audits and verification

- **External audit:** none yet. The program has had internal reviews only. See
  [`docs/AUDIT.md`](docs/AUDIT.md) for every finding and its status, the test that shows each fix, and the risks we
  accept.
- **Verifiable build:** `chain/scripts/verify-build.sh` builds the program in the pinned `solana-verify` Docker image and
  compares its hash with a deployed program. After a mainnet deploy, the verification is also submitted to OtterSec's
  public registry (`solana-verify verify-from-repo ... --remote`).
- **Admin powers:** feed, market, validator, treasury and VRF changes go through an on-chain timelock (2 days, or 15 days
  to raise the rake) and can't reach a game that's already running. The admin role moves only in two steps. The
  mainnet plan puts the upgrade authority and the admin role in a Squads multisig ([`docs/MAINNET.md`](docs/MAINNET.md)).
