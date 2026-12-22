import { useEffect, useRef, useState } from 'react'
import { motion, useReducedMotion, useScroll, useTransform } from 'framer-motion'

// tab.markets' #features-rail: the heading stays pinned on the left while a rail of coloured
// feature cards slides in from the right as you scroll down. On phones it becomes a swipeable row.

type Card = { title: string; sample?: boolean; bg: string; ink: string; ui: React.ReactNode }

const RANKS = ['Rookie', 'Brawler', 'Scrapper', 'Contender', 'Striker', 'Challenger', 'Veteran', 'Champion', 'Elite', 'Legend']

const CARDS: Card[] = [
  {
    title: 'Your squad vs theirs.',
    sample: true,
    bg: '#F0468C',
    ink: '#fff',
    ui: (
      <div className="ui-clan">
        <img className="ui-castle" src="/art/clan-banner.webp" alt="" width="1600" height="1000" />
        <div className="ui-tug">
          <img src="/art/crest-moon.webp" alt="" width="48" height="48" />
          <div className="tug">
            <i style={{ width: '58%' }} />
          </div>
          <img src="/art/crest-bolt.webp" alt="" width="48" height="48" />
        </div>
        <div className="ui-tugn">
          <span>+14%</span>
          <span>+9%</span>
        </div>
      </div>
    ),
  },
  {
    title: 'Keep the streak alive.',
    sample: true,
    bg: '#FFC94A',
    ink: '#1a1405',
    ui: (
      <div className="ui-streak">
        <div className="ui-streak-top">
          <img src="/art/badge-streak.webp" alt="" width="240" height="240" />
          <b>4</b>
          <span>in a row</span>
        </div>
        <div className="ui-wl">
          {['W', 'W', 'L', 'W', 'W', 'W', 'W', '?'].map((x, i) => (
            <span key={i} className={x === 'W' ? 'w' : x === 'L' ? 'l' : 'q'}>
              {x}
            </span>
          ))}
        </div>
      </div>
    ),
  },
  {
    title: 'Climb ten tiers.',
    bg: '#C9C2FF',
    ink: '#16123a',
    ui: (
      <div className="ui-ranks">
        <img className="ui-legend" src="/art/rank-10.webp" alt="" width="240" height="240" />
        {RANKS.map((r, i) => (
          <div key={r} className={`ui-rank${i === 9 ? ' top' : ''}`}>
            <img src={`/art/rank-${i + 1}.webp`} alt="" width="64" height="64" />
            <span>{r}</span>
          </div>
        ))}
      </div>
    ),
  },
  {
    title: 'Talk trash. Settle it.',
    sample: true,
    bg: '#FFF3DF',
    ink: '#1b1a24',
    ui: (
      <div className="ui-chat">
        <div className="msg">
          <img src="/art/av-cat.webp" alt="" width="30" height="30" />
          <p>
            <b>jyu</b> who's fading this pump
          </p>
        </div>
        <div className="msg">
          <img src="/art/av-shark.webp" alt="" width="30" height="30" />
          <p>
            <b>rexx</b> me. 60 seconds, let the coin roll
          </p>
        </div>
        <div className="ui-stickers">
          {['ko', 'gg', 'lfg', 'rekt'].map((s) => (
            <img key={s} src={`/art/sticker-${s}.webp`} alt="" width="64" height="64" />
          ))}
        </div>
      </div>
    ),
  },
  {
    title: 'Top the board.',
    sample: true,
    bg: '#16161a',
    ink: '#f5f5f7',
    ui: (
      <div className="ui-podium">
        {[
          ['dragon', 2, 'medal-2', 70],
          ['nova', 1, 'medal-1', 100],
          ['tiger', 3, 'medal-3', 50],
        ].map(([a, p, m, h]) => (
          <div key={p as number} className="ui-pod">
            <img className="ui-pod-av" src={`/art/av-${a}.webp`} alt="" width="64" height="64" />
            <img className="ui-pod-m" src={`/art/${m}.webp`} alt="" width="40" height="40" />
            <i style={{ height: h as number }} />
          </div>
        ))}
      </div>
    ),
  },
]

function CardView({ c }: { c: Card }) {
  return (
    <article className="rcard" style={{ background: c.bg, color: c.ink }}>
      <h3>{c.title}</h3>
      {c.sample ? <span className="rcard-s">Sample</span> : null}
      <div className="rcard-ui">{c.ui}</div>
    </article>
  )
}

export function Rail() {
  const ref = useRef<HTMLDivElement>(null)
  const rail = useRef<HTMLDivElement>(null)
  const reduce = useReducedMotion()
  const [dist, setDist] = useState(0)
  const [wide, setWide] = useState(true)
  useEffect(() => {
    const measure = () => {
      setWide(window.innerWidth > 900)
      if (rail.current) setDist(Math.max(0, rail.current.scrollWidth - (window.innerWidth - rail.current.getBoundingClientRect().left) + 48))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end end'] })
  const x = useTransform(scrollYProgress, [0.05, 0.95], [0, -dist])
  const headFade = useTransform(scrollYProgress, [0.12, 0.32], [1, 0])
  const pinned = wide && !reduce

  return (
    <section id="features-rail" className={`rail${pinned ? ' pinned' : ''}`} ref={ref} style={pinned ? { height: `calc(100vh + ${dist}px)` } : undefined}>
      <div className="rail-sticky">
        <motion.div className="rail-head" style={pinned ? { opacity: headFade } : undefined}>
          <h2>
            Bring
            <br />
            your
            <br />
            squad.
          </h2>
        </motion.div>
        <motion.div className="rail-row" ref={rail} style={pinned ? { x } : undefined}>
          {CARDS.map((c) => (
            <CardView key={c.title} c={c} />
          ))}
        </motion.div>
      </div>
    </section>
  )
}
