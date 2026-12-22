import { useEffect, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Wordmark } from '../components/Wordmark'
import { Money } from '../components/Money'
import { ClayLoop } from '../components/ClayLoop'
import { MARKETS, useLivePrice } from '../components/arena/useLivePrice'

const LINKS: [string, string][] = [
  ['How it works', '#how'],
  ['Features', '#features-rail'],
  ['Arena', '#arena'],
]

// base: '/' on other pages (like /download) so the section links lead back to the home page
export function TopNav({ base = '' }: { base?: string }) {
  return (
    <header className="topnav">
      <div className="wrap topnav-in">
        <a href={base ? '/' : '#top'} className="brand" aria-label="clashy home">
          <Wordmark size={26} />
        </a>
        <nav className="topnav-links" aria-label="Sections">
          {LINKS.map(([l, h]) => (
            <a key={l} href={base + h}>
              {l}
            </a>
          ))}
        </nav>
        <a className="btn btn-white btn-sm" href="https://play.clashy.fun/practice/clash">
          Play free
        </a>
      </div>
    </header>
  )
}

// tab.markets' floating pill nav: shows once the hero is scrolled past, and only while you scroll up, so it never sits
// on a heading you are reading
export function FloatNav() {
  const [show, setShow] = useState(false)
  useEffect(() => {
    let last = window.scrollY
    const on = () => {
      const y = window.scrollY
      if (y <= 640) setShow(false)
      else if (y < last - 4) setShow(true)
      else if (y > last + 4) setShow(false)
      last = y
    }
    on()
    window.addEventListener('scroll', on, { passive: true })
    return () => window.removeEventListener('scroll', on)
  }, [])
  return (
    <motion.nav
      className="floatnav"
      aria-label="Quick navigation"
      initial={false}
      animate={{ y: show ? 0 : -90, opacity: show ? 1 : 0 }}
      transition={{ type: 'spring', stiffness: 380, damping: 32 }}
    >
      <a href="#top" className="floatnav-brand" aria-label="Back to top">
        <Wordmark size={18} />
      </a>
      <span className="floatnav-sep" />
      {LINKS.map(([l, h]) => (
        <a key={l} href={h} className="floatnav-link">
          {l}
        </a>
      ))}
      <a href="https://play.clashy.fun/practice/clash" className="floatnav-cta">
        Play free
      </a>
    </motion.nav>
  )
}

/** A round you can start from the page: the live price is the question, the two calls open a free round on it. */
export const playCall = (call: 'up' | 'down') => `https://play.clashy.fun/practice/clash?coin=SOL&call=${call}`

export function Hero() {
  const sol = useLivePrice(MARKETS[0])
  const reduce = useReducedMotion()
  const rise = (delay: number) => (reduce ? {} : { initial: { opacity: 0, y: 18 }, animate: { opacity: 1, y: 0 }, transition: { delay, duration: 0.7, ease: [0.22, 1, 0.36, 1] as const } })
  return (
    <section className="hero" id="top">
      <div className="wrap hero-in">
        <motion.h1 className="hero-h" {...rise(0)}>
          Fight your friends,
          <br />
          not the house.
        </motion.h1>
        <motion.div className="call" {...rise(0.12)}>
          <div className="call-q">
            <img src="/coins/sol.webp" alt="" width="44" height="44" />
            <span>SOL in 60 seconds?</span>
            <b>{sol.price != null ? <Money value={sol.price} decimals={2} /> : <span className="num">&nbsp;</span>}</b>
          </div>
          <div className="call-btns">
            <a className="callbtn up" href={playCall('up')}>
              <i aria-hidden="true" /> Higher
            </a>
            <a className="callbtn down" href={playCall('down')}>
              <i aria-hidden="true" /> Lower
            </a>
          </div>
        </motion.div>
      </div>
      <motion.div className="hero-scene" {...(reduce ? {} : { initial: { opacity: 0, y: 40 }, animate: { opacity: 1, y: 0 }, transition: { delay: 0.2, duration: 1, ease: [0.22, 1, 0.36, 1] as const } })}>
        <ClayLoop name="clan-war-loop" className="hero-vid" />
      </motion.div>
    </section>
  )
}
