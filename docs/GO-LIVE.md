# Go live for Perps & PM: what to run when Nick says go

Nothing here has run. Each step needs Nick's own yes: it publishes code or changes his live demo. Run the commands from
the repository root.

## 1. Push the code (the submission's GitHub link)

```bash
git log --oneline origin/main..main | wc -l
```

```bash
git push origin main
```

`origin` is github.com/nickthelegend/clashy. A plain fast-forward push: no force.

## 2. Redeploy play.clashy.fun (the live demo)

Check the build first; this builds and stages but doesn't deploy:

```bash
DRY_RUN=1 bash app/scripts/deploy-play.sh
```

Then deploy:

```bash
bash app/scripts/deploy-play.sh
```

This builds the devnet web app with Privy sign-in from `app/env/devnet.env` and deploys it to the Vercel project
`clashy-play` (play.clashy.fun). The hosted build has been live since Nov 30. This one adds:
- the perp legs;
- the simpler screens;
- NFT profile pictures;
- the desktop layout.

## 3. Update the hosted backend (VPS, 201.18.198.162)

Two services on the VPS run code from before Dec 3:
- **The venue router (Phoenix hedger):** game trades route to perps only since `258ca51`.
- **The social server:** NFT profile pictures need `server/` from `a7eb81d` and `CLASHY_RPC=https://rpc.magicblock.app/devnet` in its environment (see `deploy/testnet.env.example`).

The VPS layout has not been re-checked since Nov 30. Check `/opt/hk/clashy` (docker compose) before updating, then
rebuild those two services there. This step changes a live server; it is not needed for the submission itself,
because the film and the proofs don't depend on it.

## 4. Submit (Nick)

Paste from [HACKATHON_SUBMISSION_FORM-perps-pm.md](../HACKATHON_SUBMISSION_FORM-perps-pm.md) before **Tue Dec 8,
4:00 pm ET (21:00 UTC)**. The pitch video is `docs/media/clashy-perps-pm.mp4` (2:19). Upload it to Drive and paste
the link.
