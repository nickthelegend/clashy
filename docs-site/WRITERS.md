# Brief for writers of docs.clashy.fun

You write MDX pages for the Clashy docs site (Astro Starlight 0.43, MDX). The repo root is
`/Volumes/Extreme SSD/Projects/grokbot/projects/clashy`. Pages live in `docs-site/src/content/docs/<section>/<page>.mdx`.
Write ONLY the files of your own section(s); other writers are working on other folders at the same time.

## Sources (read before writing; facts come only from here)
- `README.md`, `TESTING.md`, `docs/*.md` (SYSTEM-DESIGN, MAGICBLOCK, VENUES, GAME-TRADES, GAME-DESIGN, GAME-KIT, GAMES,
  MINI-GAMES, FEATURES, DEVNET, MAINNET, DEPLOY-RUNBOOK, AUDIT, CLAIMS-AUDIT, LAUNCH-PLAN, REAL-TRADES, TEST_PLAN)
- code: `chain/programs/clashy/src/` (the Anchor program), `chain/scripts/` (crank.ts, sponsor.ts, phoenix-hedger.ts,
  phoenix/venue.ts, phoenix/hedge.ts, venues/route.ts, venues/jupiter.ts, venues/pacifica.ts, indexer.ts, mainnet-*.sh),
  `chain/tests/`, `server/src/` (social server), `bot/` (ClashyBot + watchdog), `app/src/` (Expo app), `landing/api/`
  (share cards), `chain/markets.json`, `chain/venues.json`, `docs/proof/*.json`
- the IDL: `chain/target/idl/clashy.json` (program `FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS`)
- business: `../../research/clashy-incubator/BUSINESS-MODEL.md`, `docs/whitepaper/clashy-whitepaper.html`

## Truth rules (non-negotiable)
- Never invent a number, address, endpoint, feature or result. If the repo doesn't say it, don't write it. When a doc
  and the code disagree, the code wins; say "planned" for anything not built.
- Status today (Nov 30, 2026): live public beta on **Solana devnet** with test USDC and MagicBlock's devnet TEE
  rollup at play.clashy.fun. **Not on mainnet**; mainnet launches when outside funding covers the deploy (~10.4 SOL)
  and house capital. Venue orders are **simulated on mainnet** (nothing sent) except the Phoenix rehearsal on a local
  mainnet fork. No users or revenue yet. **No token.** Code not independently audited yet.
- Planned (not built): players' own venue orders by default, Pacifica/Jupiter builder fees, referral payouts, one
  rollup session per play session, sponsored seasons, real-money duels.
- Never write secrets, private keys, RPC URLs with keys, or the host `api.xorr.finance` (say "a mainnet RPC"). No
  personal emails.
- Link proof files with their repo path in backticks, e.g. `chain/evidence/venues-e2e-hosted-nov29.log`, and link
  to GitHub as `https://github.com/nickthelegend/clashy/blob/main/<path>` where a link helps.

## Style
- Plain English, short sentences, active voice. Explain the *why* and the *how* of the tech, for a developer who
  knows Solana basics. Define jargon on first use (ephemeral rollup, delegation, PDA, TEE, VRF, crank, builder code).
- Each page: frontmatter, a 1–2 sentence intro, then sections with `##`. 300–900 words is typical; a deep tech page
  can be longer. No filler, no marketing tone, no "In this page we will".
- Use Mermaid for flows and architecture (fenced ```mermaid blocks: flowchart, sequenceDiagram, stateDiagram-v2).
  Keep diagrams small (≤ 12 nodes), labels short. At least one diagram per tech page where a flow exists.
- Use Starlight components where they help (import at the top of the MDX):
  `import { Aside, Card, CardGrid, LinkCard, Steps, Tabs, TabItem, Badge, FileTree } from '@astrojs/starlight/components';`
  `<Aside type="note|tip|caution|danger">`, `<Steps>` around an ordered list, `<Tabs>` for code in two languages.
- Code samples: real, minimal, from the repo or the IDL (TypeScript with `@solana/kit` or `@coral-xyz/anchor`).
- Tables for lists of addresses, routes, statuses.
- Cross-link pages with root-relative links: `/architecture/overview/`, `/magicblock/vrf/`, `/reference/errors/` etc.
  Existing generated reference pages: `/reference/instructions/`, `/reference/accounts/`, `/reference/errors/`.
- MDX gotchas: escape `{` `}` and `<` in prose (use `&lt;` or backticks); no HTML comments (use `{/* */}`).

## Frontmatter
```
---
title: Short title
description: One sentence for search and llms.txt.
sidebar:
  order: 1
---
```

## Don't
- Don't run `npm run dev`, `astro build`, installs, or any long process (the lead builds the site; the Mac is low on RAM).
- Don't edit `astro.config.mjs`, styles, components, other sections, or anything outside your folders.
- Don't commit. When done, reply with the list of files you wrote and any fact you could not verify.
