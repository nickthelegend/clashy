// The clay clips: [what moves, the still under it]. Animated pictures on Android, made from the same videos by scripts/clay-anim.sh.
// A video here drew black for most of the time on some screens (Dec 23: Chats, 20 pictures of 24, on two different decoders), and a phone
// has few video decoders to share. A picture needs none.
import type { ClayName } from './clay-clips';
export type { ClayName };
export const CLIPS: Record<ClayName, readonly [number, number]> = {
  hero: [require('../../assets/clay-anim/hero-duo-loop.webp'), require('../../assets/video/hero-duo-loop.webp')],
  ko: [require('../../assets/clay-anim/ko-moment.webp'), require('../../assets/video/ko-moment.webp')],
  war: [require('../../assets/clay-anim/clan-war-loop.webp'), require('../../assets/video/clan-war-loop.webp')],
  duel: [require('../../assets/clay-anim/tile-duel-loop.webp'), require('../../assets/video/tile-duel-loop.webp')],
  royale: [require('../../assets/clay-anim/tile-royale-loop.webp'), require('../../assets/video/tile-royale-loop.webp')],
  win: [require('../../assets/clay-anim/win-loop.webp'), require('../../assets/video/win-loop.webp')],
  stash: [require('../../assets/clay-anim/stash-jar-loop.webp'), require('../../assets/video/stash-jar-loop.webp')],
  limits: [require('../../assets/clay-anim/limit-shield-loop.webp'), require('../../assets/video/limit-shield-loop.webp')],
  chat: [require('../../assets/clay-anim/chat-bubbles-loop.webp'), require('../../assets/video/chat-bubbles-loop.webp')],
  spend: [require('../../assets/clay-anim/spend-card-loop.webp'), require('../../assets/video/spend-card-loop.webp')],
  onInvest: [require('../../assets/clay-anim/onboard-invest-loop.webp'), require('../../assets/video/onboard-invest-loop.webp')],
  onSquad: [require('../../assets/clay-anim/onboard-squad-loop.webp'), require('../../assets/video/onboard-squad-loop.webp')],
  clanCity: [require('../../assets/clay-anim/clan-banner-loop.webp'), require('../../assets/video/clan-banner-loop.webp')],
  cupBig: [require('../../assets/clay-anim/cup-big-loop.webp'), require('../../assets/video/cup-big-loop.webp')],
  bell: [require('../../assets/clay-anim/inbox-bell-loop.webp'), require('../../assets/video/inbox-bell-loop.webp')],
  journey: [require('../../assets/clay-anim/journey-hero-loop.webp'), require('../../assets/video/journey-hero-loop.webp')],
};
