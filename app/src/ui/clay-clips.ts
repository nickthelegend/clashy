// The clay clips: [what moves, the still under it]. Phones other than Android and the web play the video; Android has its own file.
export const CLIPS = {
  hero: [require('../../assets/video/hero-duo-loop.mp4'), require('../../assets/video/hero-duo-loop.webp')],
  ko: [require('../../assets/video/ko-moment.mp4'), require('../../assets/video/ko-moment.webp')],
  war: [require('../../assets/video/clan-war-loop.mp4'), require('../../assets/video/clan-war-loop.webp')],
  duel: [require('../../assets/video/tile-duel-loop.mp4'), require('../../assets/video/tile-duel-loop.webp')],
  royale: [require('../../assets/video/tile-royale-loop.mp4'), require('../../assets/video/tile-royale-loop.webp')],
  win: [require('../../assets/video/win-loop.mp4'), require('../../assets/video/win-loop.webp')],
  stash: [require('../../assets/video/stash-jar-loop.mp4'), require('../../assets/video/stash-jar-loop.webp')],
  limits: [require('../../assets/video/limit-shield-loop.mp4'), require('../../assets/video/limit-shield-loop.webp')],
  chat: [require('../../assets/video/chat-bubbles-loop.mp4'), require('../../assets/video/chat-bubbles-loop.webp')],
  spend: [require('../../assets/video/spend-card-loop.mp4'), require('../../assets/video/spend-card-loop.webp')],
  onInvest: [require('../../assets/video/onboard-invest-loop.mp4'), require('../../assets/video/onboard-invest-loop.webp')],
  onSquad: [require('../../assets/video/onboard-squad-loop.mp4'), require('../../assets/video/onboard-squad-loop.webp')],
  clanCity: [require('../../assets/video/clan-banner-loop.mp4'), require('../../assets/video/clan-banner-loop.webp')],
  cupBig: [require('../../assets/video/cup-big-loop.mp4'), require('../../assets/video/cup-big-loop.webp')],
  bell: [require('../../assets/video/inbox-bell-loop.mp4'), require('../../assets/video/inbox-bell-loop.webp')],
  journey: [require('../../assets/video/journey-hero-loop.mp4'), require('../../assets/video/journey-hero-loop.webp')],
} as const;
export type ClayName = keyof typeof CLIPS;
