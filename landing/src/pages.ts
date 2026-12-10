// Each landing page's own title and description: the build writes dist/<page>/index.html with them in <title> and the
// share tags (vite.config.ts), so a shared /sponsors link no longer looks like the home page; App.tsx sets the same
// title in the browser.
export const PAGES: Record<string, { title: string; desc: string }> = {
  '/sponsors': {
    title: 'Run a squad season on Clashy · for token communities and venues',
    desc: 'A squad-war league for your community: squads clash rival squads on live prices for two to four weeks and the top squads split a prize pool you fund. Entry is always free.',
  },
  '/creators': {
    title: 'Host a Clash Night on Clashy · for traders and streamers',
    desc: 'Clash your audience 1v1 or squad against squad on live prices, on stream or in your group chat. Every round is 60 seconds; when no clash is open, your audience warms up free against Clashy Bot.',
  },
  '/press': {
    title: 'Clashy press kit · fact sheet, logos and screens',
    desc: 'Settle it in 60 seconds: the Clashy fact sheet, logos, screens and contacts. Public beta on practice money and Solana devnet test USDC; mainnet is not deployed yet.',
  },
  '/download': {
    title: 'Download Clashy for Android · devnet beta APK',
    desc: 'The release-signed Clashy Android APK: clash 1v1, squad up and play the games on live prices, on Solana devnet with test USDC (no cash value).',
  },
}
