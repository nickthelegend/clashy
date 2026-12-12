import { motion, useReducedMotion } from 'framer-motion'
import { APK_NOTE, APK_SIZE, APK_URL, APK_VERSION, QR } from 'virtual:apk'
import { ClayLoop } from '../components/ClayLoop'
import { GAME_COUNT } from '../facts'
import { StoreBadge } from '../components/StoreBadges'
import { TopNav } from './Top'
import { Footer } from './Bottom'

// /download: the Android APK (a devnet beta build from the GitHub release in apk.json), the web app, and the store
// plans. The phones show real screens from the app (a live clash and its result, recorded on devnet).
const WEB = 'https://play.clashy.fun'

const STEPS: [string, string, string][] = [
  ['/art/phone-hand.webp', 'Download the APK', `Tap the button on your Android phone, or scan the code from your computer. ${APK_SIZE}.`],
  ['/art/crest-create.webp', 'Allow the install', 'Android asks once to allow installs from your browser. Say yes, then tap Install.'],
  ['/art/tile-duel.webp', 'Open and clash', 'Pick a name and a look, top up test USDC and find a rival.'],
]

const LOOPS: [string, string, string][] = [
  ['tile-duel-loop', '1v1 clashes', 'One coin, two sealed calls'],
  ['tile-royale-loop', 'Royales', 'Up to 16 players, last one standing'],
  ['clan-war-loop', 'Squad wars', 'Pool a chest, war rival squads'],
  ['tile-line-loop', 'Draw the Line', 'Sketch where the price goes'],
  ['tile-cup-loop', 'Weekly cup', 'The best calls of the week'],
  ['win-loop', 'Settled on Solana', 'Every result is on chain'],
]

export function DownloadPage() {
  const reduce = useReducedMotion()
  const up = (d: number) => (reduce ? {} : { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { delay: d, duration: 0.6, ease: [0.22, 1, 0.36, 1] as const } })
  const inView = (d: number) =>
    reduce ? {} : { initial: { opacity: 0, y: 18 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true, margin: '-40px' }, transition: { delay: d, duration: 0.5 } }
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <TopNav base="/" />
      <main id="main" className="dl">
        <section className="dl-hero">
          <div className="wrap dl-hero-in">
            <div className="dl-copy">
              <motion.span className="dl-eyebrow" {...up(0.05)}>
                <AndroidIcon size={16} />
                Android app · devnet beta
              </motion.span>
              <motion.h1 className="dl-h" {...up(0.12)}>
                Clash from <span className="dl-h-hi">your pocket.</span>
              </motion.h1>
              <motion.p className="dl-sub" {...up(0.2)}>
                Clash 1v1, squad up and play {GAME_COUNT} games on live prices. The whole Clashy app on your phone, running on Solana devnet.
              </motion.p>
              <motion.div className="dl-ctas" {...up(0.28)}>
                <a className="btn btn-primary dl-apk" href={APK_URL} download>
                  <span className="dl-apk-txt">
                    Download APK
                    <small>Android · {APK_SIZE}</small>
                  </span>
                  <span className="arrow" aria-hidden="true">
                    <DownloadIcon />
                  </span>
                </a>
                <a className="btn btn-ghost dl-web" href={WEB}>
                  <span className="play" aria-hidden="true">
                    <GlobeIcon />
                  </span>
                  Play in your browser
                </a>
              </motion.div>
              <motion.div className="dl-beta" role="note" aria-label="Devnet beta" {...up(0.36)}>
                <span className="dl-beta-tag">Devnet beta</span>
                <span>Practice money and test USDC only</span>
                <span className="dl-dot" aria-hidden="true" />
                <span>Android arm64</span>
              </motion.div>
              {APK_NOTE && (
                <motion.p className="dl-compat" role="note" {...up(0.4)}>
                  {APK_NOTE}
                </motion.p>
              )}
              <motion.div className="dl-qr" {...up(0.44)}>
                <svg className="dl-qr-code" viewBox={`-2 -2 ${QR.n + 4} ${QR.n + 4}`} shapeRendering="crispEdges" role="img" aria-label="QR code for the Clashy APK download">
                  <rect x="-2" y="-2" width={QR.n + 4} height={QR.n + 4} fill="#fff" />
                  <path d={QR.d} fill="#000" />
                </svg>
                <div>
                  <b>On your computer?</b>
                  <p>Scan with your Android phone&rsquo;s camera to get the APK.</p>
                  <span className="dl-qr-meta">
                    {APK_VERSION} · {APK_SIZE}
                  </span>
                </div>
              </motion.div>
            </div>

            <div className="dl-stage">
              <div className="dl-glow" aria-hidden="true" />
              <motion.figure
                className="dl-phone dl-phone-back"
                {...(reduce ? {} : { initial: { opacity: 0, x: 30, rotate: -2 }, animate: { opacity: 1, x: 0, rotate: -9 }, transition: { delay: 0.35, duration: 0.8, ease: [0.22, 1, 0.36, 1] } })}
              >
                <div className="dl-screen">
                  <img src="/shots/clash-won.webp" alt="Clashy result screen: a won clash on devnet, paid in test USDC" width="780" height="1688" />
                </div>
              </motion.figure>
              <motion.figure
                className="dl-phone dl-phone-front"
                {...(reduce ? {} : { initial: { opacity: 0, y: 40 }, animate: { opacity: 1, y: 0 }, transition: { delay: 0.2, duration: 0.8, ease: [0.22, 1, 0.36, 1] } })}
              >
                <div className="dl-screen">
                  <img src="/shots/clash-live.webp" alt="A live Clashy clash on Solana: 34 seconds left, you are up 0.060%" width="780" height="1688" />
                </div>
              </motion.figure>
              <img className="dl-float dl-float-btc" src="/coins/btc.webp" alt="" width="96" height="96" />
              <img className="dl-float dl-float-sol" src="/coins/sol.webp" alt="" width="96" height="96" />
              <img className="dl-coins" src="/art/coins-pile.webp" alt="" width="1200" height="750" />
            </div>
          </div>
        </section>

        <section className="dl-steps wrap" aria-labelledby="dl-steps-h">
          <div className="dl-sec-head">
            <span className="label">Install</span>
            <h2 id="dl-steps-h">Three steps to your first clash</h2>
          </div>
          <ol className="dl-step-list">
            {STEPS.map(([art, title, body], i) => (
              <motion.li key={title} className="dl-step" {...inView(0.08 * i)}>
                <span className="dl-step-n">{i + 1}</span>
                <img src={art} alt="" width="120" height="120" loading="lazy" />
                <h3>{title}</h3>
                <p>{body}</p>
              </motion.li>
            ))}
          </ol>
          <div className="dl-stores">
            <span className="dl-stores-label">Coming soon to</span>
            <div className="stores">
              <StoreBadge store="apple" />
              <StoreBadge store="google" />
              <StoreBadge store="solana" />
            </div>
          </div>
        </section>

        <section className="dl-inside wrap" aria-labelledby="dl-inside-h">
          <div className="dl-sec-head">
            <span className="label">In the app</span>
            <h2 id="dl-inside-h">Everything you can play</h2>
          </div>
          <div className="dl-loops">
            {LOOPS.map(([n, label, line], i) => (
              <motion.figure key={n} className="dl-tile" {...inView(0.05 * i)}>
                <div className="dl-tile-art">
                  <ClayLoop name={n} className="dl-tile-loop clay-vid" />
                </div>
                <figcaption>
                  <b>{label}</b>
                  <span>{line}</span>
                </figcaption>
              </motion.figure>
            ))}
          </div>
          <div className="dl-end">
            <a className="btn btn-primary dl-apk" href={APK_URL} download>
              <span className="dl-apk-txt">
                Download APK
                <small>Android · {APK_SIZE}</small>
              </span>
              <span className="arrow" aria-hidden="true">
                <DownloadIcon />
              </span>
            </a>
            <a className="btn btn-ghost dl-web" href={WEB}>
              <span className="play" aria-hidden="true">
                <GlobeIcon />
              </span>
              Play in your browser
            </a>
          </div>
        </section>
      </main>
      <Footer base="/" />
    </>
  )
}

function AndroidIcon({ size = 22 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d="M17.6 9.48l1.84-3.18c.16-.31.04-.69-.26-.85a.637.637 0 00-.83.22l-1.88 3.24a11.43 11.43 0 00-8.94 0L5.65 5.67a.643.643 0 00-.87-.2c-.28.18-.37.54-.22.83L6.4 9.48A10.78 10.78 0 001 18h22a10.78 10.78 0 00-5.4-8.52zM7 15.25a1.25 1.25 0 110-2.5 1.25 1.25 0 010 2.5zm10 0a1.25 1.25 0 110-2.5 1.25 1.25 0 010 2.5z" />
    </svg>
  )
}

function DownloadIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 4v11M7 10.5l5 5 5-5M5 20h14" />
    </svg>
  )
}

function GlobeIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.6 3.6 5.6 3.6 9s-1.1 6.4-3.6 9c-2.5-2.6-3.6-5.6-3.6-9S9.5 5.6 12 3z" />
    </svg>
  )
}
