# Clip pipeline (growth item G8)

One command records a **real** 1v1 clash on Solana devnet from both players' phones and renders a 20 s vertical
(1080×1920, 30 fps) KO clip for X, TikTok and Reels. Nothing is staged: two fresh device test wallets play a 5 test
USDC crypto clash through the device-wallet web build, MagicBlock VRF rolls the coin, the calls are sealed in the TEE,
the rollup ticks it and the Magic Action settles it on Solana. Every number in the clip is read from the chain.

```bash
scripts/clips/clip.sh          # from projects/clashy; about 3 min for the clash, under 1 min to render
```

Needs `app/dist-devwallet` (the device-wallet web build, see docs/NICK.md), `chain/.devnet.env`, the test-USDC bank
key `chain/.keys/devnet-deployer.json`, Google Chrome and ffmpeg. It does not start a validator.

## What it does

1. `clip.sh` serves the web build on **:8099** and starts its own loopback relay on **:8796** in dev-open mode
   (`CLASHY_RELAY_DEV_OPEN=1`, which refuses mainnet and public binds). The web build has the default relay address
   (:8790) baked in; the recorder reroutes those requests to :8796, so other sessions' relays are never touched.
   `CLIP_WEB_PORT` / `CLIP_RELAY_PORT` change the ports. Everything it starts is stopped on exit.
2. `record.mts` funds two players with **6 test USDC** each from the bank (0 SOL; the sponsor pays every fee), plays
   the clash in two 390×844 @2x phone contexts (A opens it, B joins through the challenge link, A calls UP, B calls
   DOWN), and saves every frame Chrome paints on both phones with its paint time. It records the time of each step,
   where the result sits on each screen (for the zoom), then reads the duel back from Solana (`readback.mts`: the duel
   account, balances, treasury and the duel's own transactions including `SettleDuel`) and sends each player's
   leftover test USDC back to the bank, even when something failed.
3. `render.mjs` cuts the clip. `compositor.html` lays each frame out with Clashy's own fonts (Readex Pro, Inter from
   `landing/api/_fonts`), the clay mascot sprites (`app/assets/sprites`), the app's default pfps and icon; Playwright
   screenshots it frame by frame and ffmpeg encodes H.264 with a silent audio track. Each frame is a pure function of
   its time, `record.json` and the recorded frames, so a re-render shows the same picture (Chrome's raster can differ by
   a few bits: two renders of the Dec 10 run differ at 62 dB PSNR).

| Clip time | What | Source |
| --- | --- | --- |
| 0–1.5 s | Hook: both players, the coin, "60 seconds", the stake | record.json |
| 1.5–4.5 s | Both phones: join, coin roll, sealed calls | real screens, sped up (speed shown) |
| 4.5–13.5 s | Both phones: the live minute | real screens, sped up (speed shown) |
| 13.5–16 s | The winner's phone: 0.5× into the result, then held at real time, zoom measured on the result (≤ 1.35) | real screen |
| 16–18.2 s | Result card: winner, test USDC paid out, price move, calls, rake, settle tx | chain reads |
| 18.2–20 s | End card: mascot, Clashy, play.clashy.fun | brand assets |

"K.O." is only shown when the duel's `ko` flag is set on chain (a −100% position); otherwise the clip says the clash
was won at the bell. A tie renders as a dead heat with both stakes back.

## Output

`grokbot/marketing/clashy-clips/<date>-<duel>/` (not in the repo; `CLIP_OUT_ROOT` to change):
`clip.mp4`, `poster.jpg` (the result card), `meta.json` (every number, the cut, the zoom used, the duel's
transactions with explorer links), `caption.txt` (a draft post), `record.json`, `run.log` and `stills/` (8 check
frames). Raw frames (about 0.5 GB a run) go to `/Volumes/Extreme SSD/dev-cache/tmp/clashy-clips` (`CLIP_TMP`) and are
deleted after a good render; `KEEP_RAW=1` keeps them, and `node scripts/clips/render.mjs <runDir> <outDir>` re-renders.

## Rules it keeps

- Real devnet only; any failure stops with the reason (setup missing, a button not found, no settle transaction).
- Never edits what the app shows: phones are only sped up, slowed, held or scaled, and each speed is labelled.
- No music or sound effects (no licensed track in the repo); the audio track is silent.
- The bank holds a few dozen test USDC: each run borrows 12 and returns what is left (the loser's 1, the winner's 11).
