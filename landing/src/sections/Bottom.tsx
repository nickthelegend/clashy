import { motion, useReducedMotion } from 'framer-motion'
import { ArenaWidget } from '../components/arena/ArenaWidget'
import { LeaderboardStrip } from '../components/LeaderboardStrip'
import { Wordmark } from '../components/Wordmark'
import { ClayLoop } from '../components/ClayLoop'
import { GAME_COUNT, LINE } from '../facts'

const rise = { initial: { opacity: 0, y: 24 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true, margin: '-80px' }, transition: { duration: 0.7, ease: [0.22, 1, 0.36, 1] } }

export function ArenaSection() {
  const reduce = useReducedMotion()
  const r = reduce ? {} : rise
  return (
    <section id="arena" className="arena-sec">
      <div className="wrap">
        <motion.div className="sec-head" {...r}>
          <h2>Or play right here.</h2>
        </motion.div>
        <motion.div {...r}>
          <ArenaWidget />
        </motion.div>
        <LeaderboardStrip />
      </div>
    </section>
  )
}

// The games as their own clay scenes on a slow rail; each opens the real game. Banner art is clay on black, so a card's
// tint shows through it (mix-blend lighten).
const PLAY = 'https://play.clashy.fun'
const MODES: { art: string; name: string; to: string; tint: string; tag?: string; video?: string }[] = [
  { art: 'royale', name: 'Royale', to: '/games/royale', tint: '#3a1230' },
  { art: 'diamond', name: 'Diamond Duel', to: '/games/diamond-duel', tint: '#10284a' },
  { art: 'double', name: 'Double or Nothing', to: '/games/double-or-nothing', tint: '#3a2a0c' },
  { art: 'line', name: 'Draw the Line', to: '/games/draw-line', tint: '#1a1c4a' },
  { art: 'war', name: 'Squad war', to: '/war', tint: '#2a1440', tag: 'Test money', video: 'clan-war-loop' },
  { art: 'cup', name: 'Weekly cup', to: '/cup', tint: '#3a2a0c' },
  { art: 'duel', name: 'Knockout', to: '/games/knockout', tint: '#1a1c4a' },
]

function ModeCard({ m, copy }: { m: (typeof MODES)[number]; copy?: boolean }) {
  return (
    <a className="mode" style={{ background: m.tint }} href={PLAY + m.to} aria-hidden={copy} tabIndex={copy ? -1 : undefined}>
      {m.video ? (
        <ClayLoop name={m.video} className="mode-vid" />
      ) : (
        <img src={`/art/banner-${m.art}.webp`} alt="" width="1600" height="900" loading="lazy" />
      )}
      <span className="mode-tx">
        <b>{m.name}</b>
        {m.tag ? <span>{m.tag}</span> : null}
      </span>
    </a>
  )
}

export function Games() {
  const reduce = useReducedMotion()
  return (
    <section className="games" id="modes">
      <div className="wrap games-in">
        <h2>{GAME_COUNT} games.</h2>
        <a className="btn btn-white" href={`${PLAY}/games`}>
          All games
        </a>
      </div>
      <div className={`modes${reduce ? ' still' : ''}`}>
        <div className="modes-track">
          {MODES.map((m) => <ModeCard key={m.art} m={m} />)}
          {reduce ? null : MODES.map((m) => <ModeCard key={`${m.art}-2`} m={m} copy />)}
        </div>
      </div>
    </section>
  )
}

export function Join() {
  const reduce = useReducedMotion()
  const r = reduce ? {} : rise
  return (
    <section className="join" id="join">
      <motion.h2 {...r}>Settle it.</motion.h2>
      <motion.div className="join-go" {...r}>
        <a className="btn btn-white" href={`${PLAY}/practice/clash`}>
          Play free
        </a>
        <a className="btn btn-line" href="/download">
          Get the app
        </a>
      </motion.div>
      <ClayLoop name="hero-duo-loop" className="join-art" />
    </section>
  )
}

// tab.markets' gridded dark footer with coloured shapes, as clay objects in grid cells
export function Footer({ base = '' }: { base?: string }) {
  const art: [number, number, string][] = [
    // only cells the brand, the link columns (6–11, rows 1–2) and the line (2–5, rows 3–4) leave empty
    [4, 1, 'tile-duel'],
    [12, 1, 'crown'],
    [5, 2, 'crest-bolt'],
    [1, 3, 'badge-streak'],
    [8, 3, 'coins-pile'],
    [11, 4, 'av-nova'],
  ]
  return (
    <footer className="foot">
      <div className="foot-grid">
        {art.map(([c, r, n]) => (
          <img key={n} className="foot-art" src={`/art/${n}.webp`} alt="" width="96" height="96" loading="lazy" style={{ gridColumn: c, gridRow: r }} />
        ))}
        <div className="foot-brand">
          <Wordmark size={46} />
        </div>
        <div className="foot-links">
          <div>
            <span className="label">Play</span>
            <a href="https://play.clashy.fun/practice/clash">Play free</a>
            <a href="/download">Android APK (beta)</a>
            <a href={base + '#arena'}>Arena (free)</a>
            <a href={base + '#how'}>How it works</a>
          </div>
          <div>
            <span className="label">Learn</span>
            <a href={base + '#features-rail'}>Features</a>
            <a href="/clashy-whitepaper.pdf" target="_blank" rel="noreferrer">
              White paper (PDF)
            </a>
            <a href="https://docs.magicblock.gg" target="_blank" rel="noreferrer">
              MagicBlock ↗
            </a>
          </div>
          <div>
            <span className="label">Grow with us</span>
            <a href="/sponsors">Run a squad season</a>
            <a href="/creators">Host a Clash Night</a>
            <a href="/press">Press kit</a>
          </div>
          <div>
            <span className="label">Legal</span>
            <a href="https://play.clashy.fun/legal/terms">Terms</a>
            <a href="https://play.clashy.fun/legal/privacy">Privacy</a>
            <a href="https://play.clashy.fun/legal/responsible">Responsible play</a>
          </div>
        </div>
        <div className="foot-q">
          <p>Clash 1v1. Squad up. {LINE}</p>
        </div>
      </div>
      <div className="wrap foot-fine">
        <span>© 2026 Clashy · clashy.fun · Public beta on practice money and devnet test USDC, 18+. No money modes are live.</span>
        <span>Leveraged trading is risky. Arena prices: Binance spot. Art generated with ChatGPT.</span>
      </div>
    </footer>
  )
}
