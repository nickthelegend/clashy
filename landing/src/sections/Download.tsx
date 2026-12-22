import { motion, useReducedMotion } from 'framer-motion'
import { APK_NOTE, APK_SIZE, APK_URL, APK_VERSION, QR } from 'virtual:apk'
import { StoreBadge } from '../components/StoreBadges'
import { TopNav } from './Top'
import { Footer } from './Bottom'

// /download: the Android APK (a devnet beta build from the GitHub release in apk.json), the web app, and the store
// plans. Every phone shows a real screen of the app: a practice clash and devnet results, never a mock-up.
const WEB = 'https://play.clashy.fun'

const SCREENS: [string, string][] = [
  ['games', 'The games, each on its own poster'],
  ['squad', 'A squad on devnet with its members and chest'],
  ['clash-live', 'A live practice clash on SOL'],
  ['clash-won', 'A settled devnet clash and its payout'],
  ['home', 'Home: pick a coin and call it'],
]

const STEPS: [string, string][] = [
  ['Download', `Tap it on your Android. ${APK_SIZE}.`],
  ['Say yes once', 'Android asks before it installs.'],
  ['Clash', 'Pick a name. Find a rival.'],
]

export function DownloadPage() {
  const reduce = useReducedMotion()
  const up = (d: number) => (reduce ? {} : { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { delay: d, duration: 0.6, ease: [0.22, 1, 0.36, 1] as const } })
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <TopNav base="/" />
      <main id="main" className="sp dl">
        <section className="dl-top wrap">
          <motion.h1 className="sp-h" {...up(0)}>
            Clash from your pocket.
          </motion.h1>
          <motion.div className="dl-get" {...up(0.1)}>
            <div className="dl-go">
              <a className="btn btn-primary dl-apk" href={APK_URL} download>
                Download APK
              </a>
              <a className="btn btn-line" href={WEB}>
                Play in your browser
              </a>
            </div>
            <div className="dl-qr">
              <svg viewBox={`-2 -2 ${QR.n + 4} ${QR.n + 4}`} shapeRendering="crispEdges" role="img" aria-label="QR code for the Clashy APK download">
                <rect x="-2" y="-2" width={QR.n + 4} height={QR.n + 4} fill="#fff" />
                <path d={QR.d} fill="#000" />
              </svg>
              <b>Scan it</b>
            </div>
          </motion.div>
          <motion.p className="sp-now" {...up(0.16)}>
            Android beta on devnet. Practice money and test USDC.
          </motion.p>
        </section>

        <div className="dl-phones">
          {SCREENS.map(([n, alt], i) => (
            <motion.figure
              key={n}
              className="dl-phone"
              {...(reduce ? {} : { initial: { opacity: 0, y: 90 }, animate: { opacity: 1, y: 0 }, transition: { delay: 0.15 + Math.abs(i - 2) * 0.09, duration: 0.9, ease: [0.22, 1, 0.36, 1] as const } })}
            >
              <img src={`/shots/${n}.webp`} alt={alt} width="780" height="1688" />
            </motion.figure>
          ))}
        </div>

        <section className="wrap sp-sec" aria-label="Install">
          <ol className="dl-steps">
            {STEPS.map(([t, b], i) => (
              <li key={t}>
                <i aria-hidden="true">{i + 1}</i>
                <h2>{t}</h2>
                <p>{b}</p>
              </li>
            ))}
          </ol>
          <div className="dl-foot">
            <div className="dl-stores">
              <div className="stores">
                <StoreBadge store="apple" />
                <StoreBadge store="google" />
                <StoreBadge store="solana" />
              </div>
            </div>
            <p className="dl-meta">
              {APK_VERSION}, arm64. {APK_NOTE}
            </p>
          </div>
        </section>
      </main>
      <Footer base="/" />
    </>
  )
}
