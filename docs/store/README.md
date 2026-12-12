# Store kit: gameplay screenshots and what's left before a dApp Store submission

The listing text, icon, banner and the first three screenshots (onboarding, sign-in, the no-wallet message, captured
from the release APK) are in [`app/store/`](../../app/store/) ([LISTING.md](../../app/store/LISTING.md)). This folder
adds the gameplay screenshots the Solana dApp Store needs (at least 4).

## Gameplay screenshots (Dec 9, 2026)

1080 × 2400 (the APK screenshots' size: a 360 × 800 phone viewport at 3×), JPEG. Captured from this repo's own web
build (`npx expo export -p web` of the Dec 9 app, served locally) in headless Chrome with playwright-core, on live
prices. They show **practice money**, the free mode that needs no wallet; every number on them is what the live feed
and the game answered at capture time. Nothing was edited.

| File | Screen |
|---|---|
| [`01-play-tab.jpg`](screenshots/01-play-tab.jpg) | The Play tab: 1v1 Clash, squad wars, Royale, perps clash, Weekly Cup |
| [`02-clash-pick.jpg`](screenshots/02-clash-pick.jpg) | A practice clash: the coin rolled for both players, its price chart, mode, stake and the call |
| [`03-clash-live.jpg`](screenshots/03-clash-live.jpg) | The same clash live: countdown, both players' P&L and the price line since the start |
| [`04-clash-result.jpg`](screenshots/04-clash-result.jpg) | Its result, with rematch, share and challenge-a-friend |
| [`05-game-live.jpg`](screenshots/05-game-live.jpg) | Meme Sprint (one of the 165 games) mid-round: four memecoins racing, your pick against Clashy Bot's |
| [`06-game-result.jpg`](screenshots/06-game-result.jpg) | Meme Sprint's result |
| [`07-games.jpg`](screenshots/07-games.jpg) | The games catalog |
| [`08-squad-war.jpg`](screenshots/08-squad-war.jpg) | Dec 10: the public squad-war page (`play.clashy.fun/war/<address>`, no sign-in) on a real settled devnet war, read from chain. It is one of Clashy's own e2e test wars on test USDC, and the page says so |
| [`09-squad-war-desktop.jpg`](screenshots/09-squad-war-desktop.jpg) | The same war page at 1440 × 900: both sides, stake and pot, and the two war trades rebuilt from their transactions |

Re-capture: build the web app (`cd app && npx expo export -p web --output-dir <dir>`), serve `<dir>` with an SPA
fallback on `127.0.0.1`, set `localStorage['clashy:onboarded'] = '1'`, and open `/arena`, `/practice/clash`,
`/games/meme-sprint` and `/games` at 360 × 800, device scale 3. Practice prices come from the hosted relay, which only
answers `play.clashy.fun`'s origin, so a local capture runs Chrome with web security off (capture only).

Screens 08-09 were shot the same way at `/war/FDDo1AUvtuChfxugw3bKiq6YHGT4ZT4NDCogG7NzSyUX` (the page needs no
sign-in, so they show exactly what any visitor sees).

**Still missing:** on-chain screens (a devnet clash with test USDC, a squad chest, a war seen by a member) from a phone
signed in with a wallet app. Those need the devnet upgrade and the hosted relay's SIWS build first ([DEPLOY-RUNBOOK.md](../DEPLOY-RUNBOOK.md)).

## Before submitting

| Item | Owner | Status |
|---|---|---|
| A lawyer's pass on the terms and privacy pages (`app/src/data/legal.ts` is a draft with a placeholder contact); the privacy page must cover Mobile Wallet Adapter sign-in, the waitlist email and the sponsor/creator/press interest form | Nick | not started |
| Static, crawlable privacy and terms URLs | landing | done: `www.clashy.fun/privacy`, `/terms` and `/responsible` are static pages (200, checked Dec 10), still marked draft |
| `/.well-known/assetlinks.json` with the release key's SHA-256 (`daff0f2c…9cb60226`), so wallets can verify the app | lead (landing) | done: served at `play.clashy.fun/.well-known/assetlinks.json` (checked Dec 10) |
| A real support inbox and security contact (and GitHub private vulnerability reporting turned on) | Nick | done: `hello@clashy.fun` (MX at Hostinger) on the legal pages; private vulnerability reporting is on for `KristenAB/clashy` (checked Dec 10) |
| The new release APK on a GitHub release, `landing/apk.json` pointed at it | lead | done: `<!-- n:apk-tag -->android-v2.3.0<!-- /n -->` (<!-- n:apk-version -->2.3.0<!-- /n -->, versionCode <!-- n:apk-version-code -->4<!-- /n -->), sha256 `<!-- n:apk-sha256 -->fa06e052<!-- /n -->…`; `clashy.fun/download` links it |
| An offline backup of the release keystore (losing it means the listing can never be updated) | Nick | not done: procedure in [DEPLOY-RUNBOOK.md](../DEPLOY-RUNBOOK.md) section 9 |
| Publisher account, the submission itself, the age gate and geofence decisions | Nick | not started |
| `app/store/LISTING.md` "Screenshots" section to point here, and its rake line ("minus a 3% fee") to match the devnet rake after the upgrade (0) | app | not started |
