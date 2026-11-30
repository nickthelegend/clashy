# Clashy docs (docs.clashy.fun)

Astro Starlight site with MDX pages that explain how Clashy works: the game, the Solana program, MagicBlock (rollups,
TEE picks, VRF, cranks, Magic Actions), venue routing (Phoenix, Flight builder codes, Jupiter, Pacifica), the hosted
services, the business model and the trust story.

```bash
npm install
npm run gen      # regenerate Reference (instructions, accounts, errors) from chain/target/idl/clashy.json
npm run dev      # local preview
npm run build    # static site in dist/
node scripts/check-links.mjs   # every internal link resolves (after a build)
```

## For AI agents
- `/llms.txt`: the index, with every page's Markdown URL; `/llms-full.txt` and `/llms-small.txt`: all docs in one file
- any page as plain Markdown: append `.md` (for example `/architecture/overview.md`)
- the program IDL: `/idl/clashy.json`

## Writing pages
Pages live in `src/content/docs/<section>/<page>.mdx`. Read [WRITERS.md](WRITERS.md) first: facts only from the
repo, honest status, Mermaid for flows, no secrets. Deployed to Vercel (project `clashy-docs`).

MIT · Copyright (c) 2026 Nivesh Gajengi
