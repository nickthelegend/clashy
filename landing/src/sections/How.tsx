import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useMotionValueEvent, useReducedMotion, useScroll } from 'framer-motion'
import { Fighter, headOf, preloadPoses, type Pose } from '../components/Fighter'
import { MARKETS, useLivePrice, type Tick } from '../components/arena/useLivePrice'
import './how.css'

// How a clash works, as the clash itself: scroll through one minute in the clay arena. The line is SOL's real last
// minute (Binance spot), replayed; your fighter's call is the way that minute really went, so the ending is never made up.
// With no price data there is no line and no price chip, only the fight.

const START = 0.24, CLOCK = 0.42, BELL = 0.84
const PLAY = 'https://play.clashy.fun/practice/clash'

type Minute = { p: number[]; up: boolean }
const lastMinute = (ticks: Tick[]): Minute | null => {
  if (ticks.length < 20) return null
  const end = ticks[ticks.length - 1].t
  const p = ticks.filter((t) => t.t >= end - 60_000).map((t) => t.p)
  return p.length < 12 ? null : { p, up: p[p.length - 1] >= p[0] }
}

export function How() {
  const track = useRef<HTMLDivElement>(null)
  const sky = useRef<HTMLDivElement>(null)
  const clock = useRef<HTMLSpanElement>(null)
  const reduce = useReducedMotion()
  const { ticks } = useLivePrice(MARKETS[0])
  const { scrollYProgress } = useScroll({ target: track, offset: ['start start', 'end end'] })
  const [step, setStep] = useState(0)
  const [hit, setHit] = useState(false)
  const [minute, setMinute] = useState<Minute | null>(null)
  useEffect(() => { if (!reduce) preloadPoses() }, [reduce])

  // the minute is taken once, when the calls are made, and kept to the end; scrolling back up to the start takes a new one
  const ready = ticks.length >= 20
  useEffect(() => {
    if (step === 0) setMinute(null)
    else setMinute((m) => m ?? lastMinute(ticks))
  }, [step, ready]) // eslint-disable-line react-hooks/exhaustive-deps

  const shape = useMemo(() => {
    if (!minute) return null
    // SOL moves in one-cent steps: a five-sample average rounds the stairs off, the first and last price stay exact
    const n = minute.p.length
    const p = minute.p.map((v, i) => (i < 2 || i > n - 3 ? v : (minute.p[i - 2] + minute.p[i - 1] + v + minute.p[i + 1] + minute.p[i + 2]) / 5))
    const lo = Math.min(...p), hi = Math.max(...p), span = hi - lo || hi * 1e-4
    const y = p.map((v) => 8 + (1 - (v - lo) / span) * 84)
    const x = (i: number) => (i / (y.length - 1)) * 100
    return { y, d: y.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(2)},${v.toFixed(2)}`).join('') }
  }, [minute])

  const paint = (v: number) => {
    const t = Math.min(1, Math.max(0, (v - CLOCK) / (BELL - CLOCK)))
    if (clock.current) clock.current.textContent = `0:${String(Math.round(60 * (1 - t))).padStart(2, '0')}`
    if (sky.current && shape) {
      const at = t * (shape.y.length - 1), i = Math.floor(at)
      const y = shape.y[i] + ((shape.y[i + 1] ?? shape.y[i]) - shape.y[i]) * (at - i)
      sky.current.style.setProperty('--t', String(t))
      sky.current.style.setProperty('--y', `${y}%`)
    }
  }
  useMotionValueEvent(scrollYProgress, 'change', (v) => {
    setStep(v < START ? 0 : v < CLOCK ? 1 : v < BELL ? 2 : 3)
    setHit((v > 0.51 && v < 0.58) || (v > 0.69 && v < 0.76))
    paint(v)
  })
  useEffect(() => { paint(reduce ? 1 : scrollYProgress.get()) }) // eslint-disable-line react-hooks/exhaustive-deps

  const at = reduce ? 3 : step
  const up = minute?.up ?? true
  const you: Pose = at === 1 ? (up ? 'bo-long' : 'bo-short') : at === 2 && hit ? 'bo-punch' : at === 3 ? 'bo-win' : 'bo-idle'
  const them: Pose = at === 1 ? 'laser-taunt' : at === 2 && hit ? 'laser-hit' : at === 3 ? 'laser-ko' : 'laser-idle'
  const title = ['Pick a rival.', 'Call it.', null, 'Best call wins.'][at]
  const called = at >= 1

  return (
    <section id="how" className="how">
      <h2 className="sr">Pick a rival. Call it. One live minute. Best call wins.</h2>
      <div className={`min-track${reduce ? ' still' : ''}`} ref={track}>
        <div className="min-sticky">
          <div className="min-say" aria-hidden="true">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.div key={at} initial={{ opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -40 }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}>
                {title ? <p className="min-t">{title}</p> : <span className="min-clock num" ref={clock}>0:60</span>}
              </motion.div>
            </AnimatePresence>
          </div>
          {shape && at >= 2 ? (
            <div className={`min-sky ${up ? 'up' : 'down'}`} ref={sky}>
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                <path d={`${shape.d}L100,100L0,100Z`} className="fill" />
                <path d={`M0,${shape.y[0]}L100,${shape.y[0]}`} className="from" />
                <path d={shape.d} className="line" />
              </svg>
              <i />
            </div>
          ) : null}
          <picture>
            <source media="(max-width: 760px)" srcSet="/art/arena-phone.webp" />
            <img className="min-art" src="/art/arena-wide.webp" alt="" width="1536" height="534" loading="lazy" />
          </picture>
          <div className="min-f me" style={{ '--head': headOf(you) } as React.CSSProperties}>
            <Fighter pose={you} className="min-fig" />
            <span className="plate">You{called ? <b>{up ? '▲ Higher' : '▼ Lower'}</b> : null}</span>
          </div>
          <div className="min-f them" style={{ '--head': headOf(them) } as React.CSSProperties}>
            <Fighter pose={them} className="min-fig" />
            <span className="plate">Rival{called ? <b>{up ? '▼ Lower' : '▲ Higher'}</b> : null}</span>
          </div>
          {shape && at === 2 ? <span className="min-src">SOL’s last minute, replayed</span> : null}
          {at === 3 ? <a className="btn btn-white min-play" href={PLAY}>Play free</a> : null}
        </div>
      </div>
    </section>
  )
}
