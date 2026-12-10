import { useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { TopNav } from './Top'
import { Footer } from './Bottom'
import { Wordmark } from '../components/Wordmark'
import { GAME_COUNT } from '../facts'

// /sponsors, /creators and /press: the growth surface. Every line here is a plan or a fact we can show today; no user
// counts, no revenue, no prize amounts we haven't signed. The interest form posts to Clashy's social server
// (server/src/index.ts, POST /v1/interest), the same server that keeps the mainnet waitlist.
const API = (import.meta.env.VITE_CLASHY_SOCIAL as string | undefined) ?? 'https://clashy-social.201-18-198-162.sslip.io'
const PLAY = 'https://play.clashy.fun'

type Kind = 'sponsor' | 'creator' | 'press'
type Card = [art: string, title: string, body: string]

function useUp() {
  const reduce = useReducedMotion()
  return (d: number) =>
    reduce ? {} : { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { delay: d, duration: 0.6, ease: [0.22, 1, 0.36, 1] as const } }
}

function Shell({ eyebrow, title, hi, sub, art, children }: { eyebrow: string; title: string; hi: string; sub: string; art: string; children: React.ReactNode }) {
  const up = useUp()
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <TopNav base="/" />
      <main id="main" className="pt">
        <section className="pt-hero">
          <div className="wrap pt-hero-in">
            <div>
              <motion.span className="dl-eyebrow" {...up(0.05)}>
                {eyebrow}
              </motion.span>
              <motion.h1 className="dl-h" {...up(0.12)}>
                {title} <span className="dl-h-hi">{hi}</span>
              </motion.h1>
              <motion.p className="dl-sub" {...up(0.2)}>
                {sub}
              </motion.p>
            </div>
            <motion.img className="pt-hero-art" src={art} alt="" width="360" height="360" {...up(0.25)} />
          </div>
        </section>
        {children}
      </main>
      <Footer base="/" />
    </>
  )
}

function Cards({ label, title, cards }: { label: string; title: string; cards: Card[] }) {
  return (
    <section className="wrap pt-sec" aria-label={title}>
      <div className="dl-sec-head">
        <span className="label">{label}</span>
        <h2>{title}</h2>
      </div>
      <div className="pt-cards">
        {cards.map(([art, t, b]) => (
          <article key={t} className="pt-card">
            <img src={art} alt="" width="88" height="88" loading="lazy" />
            <h3>{t}</h3>
            <p>{b}</p>
          </article>
        ))}
      </div>
    </section>
  )
}

function Interest({ kind, title, sub, fields }: { kind: Kind; title: string; sub: string; fields: { name: string; label: string; placeholder: string; required?: boolean; long?: boolean }[] }) {
  const [vals, setVals] = useState<Record<string, string>>({})
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle')
  const [err, setErr] = useState('')
  async function send(e: React.FormEvent) {
    e.preventDefault()
    setErr('')
    setState('busy')
    try {
      const r = await fetch(`${API}/v1/interest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind, ...vals }) })
      const x = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error((x as { error?: string }).error ?? `HTTP ${r.status}`)
      setState('done')
    } catch (e) {
      setState('idle')
      setErr((e as Error).message === 'Failed to fetch' ? 'Clashy’s server is unreachable right now. Try again in a minute.' : (e as Error).message)
    }
  }
  return (
    <section className="wrap pt-sec" id="talk" aria-labelledby={`pt-form-${kind}`}>
      <div className="pt-form-box">
        <div className="pt-form-copy">
          <span className="label">Talk to us</span>
          <h2 id={`pt-form-${kind}`}>{title}</h2>
          <p>{sub}</p>
        </div>
        {state === 'done' ? (
          <div className="pt-done" aria-live="polite">
            <img src="/art/sticker-gg.webp" alt="" width="96" height="96" />
            <b>Got it.</b>
            <span>A founder reads every one of these and replies on the contact you left.</span>
          </div>
        ) : (
          <form className="pt-form" onSubmit={send}>
            {fields.map((f) => (
              <label key={f.name}>
                <span>
                  {f.label}
                  {f.required ? '' : ' (optional)'}
                </span>
                {f.long ? (
                  <textarea rows={4} maxLength={1000} required={f.required} placeholder={f.placeholder} value={vals[f.name] ?? ''} onChange={(e) => setVals({ ...vals, [f.name]: e.target.value })} />
                ) : (
                  <input maxLength={200} required={f.required} placeholder={f.placeholder} value={vals[f.name] ?? ''} onChange={(e) => setVals({ ...vals, [f.name]: e.target.value })} />
                )}
              </label>
            ))}
            {err ? (
              <p className="pt-err" role="alert">
                {err}
              </p>
            ) : null}
            <button className="btn btn-primary" type="submit" disabled={state === 'busy'}>
              {state === 'busy' ? 'Sending…' : 'Send'}
            </button>
          </form>
        )}
      </div>
    </section>
  )
}

const CONTACT = { name: 'contact', label: 'Where we reach you', placeholder: 'X handle, Telegram or email', required: true }

export function SponsorsPage() {
  return (
    <Shell
      eyebrow="For token communities and venues"
      title="Run a squad season"
      hi="on Clashy."
      sub="A season is a squad-war league: your community forms squads, they clash rival squads on live prices for two to four weeks, and the top squads split a prize pool you fund. Entry is always free."
      art="/art/tile-war.webp"
    >
      <Cards
        label="How a season works"
        title="Your community, in one league"
        cards={[
          ['/art/crest-create.webp', 'Your squads, your banner', 'Members join your season from one link, form squads and wear your season banner on every clash and leaderboard.'],
          ['/art/clan-banner.webp', 'Squad wars on live prices', 'Squads pick a coin and a direction together, and the better return wins the round. Scores come from live oracle prices.'],
          ['/art/win-trophy.webp', 'Prizes you fund, paid on Solana', 'The top squads split your prize pool. Every payout is a Solana transaction anyone can check.'],
          ['/art/crown.webp', 'Free to enter, 18+', 'Nobody pays to play, which keeps a season a promotion, not a wager. Prizes are void where local rules forbid them.'],
        ]}
      />
      <section className="wrap pt-sec">
        <div className="pt-note">
          <b>Where we are today</b>
          <p>
            Clashy runs on Solana devnet. Season 0 is planned on practice money for January 2027, and we are booking its first sponsors now. Pricing is per
            season and set together; we won’t quote numbers we haven’t run yet.
          </p>
          <a className="btn btn-ghost" href={PLAY}>
            Try a clash first
          </a>
        </div>
      </section>
      <Interest
        kind="sponsor"
        title="Book a season"
        sub="Tell us about your community. We’ll come back with a season plan: dates, squads, prize split and rules."
        fields={[
          { name: 'org', label: 'Project or community', placeholder: 'Name and a link', required: true },
          CONTACT,
          { name: 'size', label: 'Community size', placeholder: 'e.g. 4k on Telegram' },
          { name: 'message', label: 'What you have in mind', placeholder: 'Timing, prize idea, anything else', long: true },
        ]}
      />
    </Shell>
  )
}

export function CreatorsPage() {
  return (
    <Shell
      eyebrow="For traders and streamers"
      title="Host a Clash Night."
      hi="Settle it live."
      sub="Clash your audience 1v1 or squad against squad on live prices, on stream or in your group chat. Every round is 60 seconds, every result is a clip."
      art="/art/ko-burst.webp"
    >
      <Cards
        label="What you get"
        title="Built for clips and rivalries"
        cards={[
          ['/art/tile-duel.webp', 'Your challenge link', 'One link with your handle shows your open clashes. When none is open, your audience warms up free against Clashy Bot, no sign-in.'],
          ['/art/sticker-ko.webp', 'KO cards', 'Every finished on-chain clash gets a share card that unfurls on X and Telegram with the coin, the calls and the result. Practice rounds share as a link.'],
          ['/art/crest-flame.webp', 'A squad for your community', 'Your audience joins your squad, chats in it and fights other creators’ squads in wars.'],
          ['/art/coins-pile.webp', 'Paid on results, never per post', 'When builder fees go live on mainnet, creators get a share of the fees their players generate. We never pay for posts.'],
        ]}
      />
      <section className="wrap pt-sec">
        <div className="pt-note">
          <b>Where we are today</b>
          <p>
            Clashy is a devnet beta, so Clash Nights run on practice money and test USDC. The fee share starts with mainnet builder fees, and its rate will be
            written into the program terms before anyone is asked to sign.
          </p>
          <a className="btn btn-ghost" href={`${PLAY}/practice/clash`}>
            Play a practice clash
          </a>
        </div>
      </section>
      <Interest
        kind="creator"
        title="Get on the Clash Night list"
        sub="We’re picking the first creators by hand. Tell us where you stream or post."
        fields={[
          { name: 'org', label: 'Your channel', placeholder: 'X, Kick, YouTube or Telegram link', required: true },
          CONTACT,
          { name: 'message', label: 'What you trade or play', placeholder: 'Coins, style, how often you go live', long: true },
        ]}
      />
    </Shell>
  )
}

const FACTS: [string, string][] = [
  ['What', `A PvP trading game: clash a rival 1v1 on one coin for 60 seconds, squad up for wars, or play ${GAME_COUNT} practice games on live prices.`],
  ['Chain', 'Solana, with MagicBlock Ephemeral Rollups for live scoring and sealed calls, and MagicBlock VRF for the coin roll.'],
  ['Status', 'Devnet beta with test USDC. Mainnet is not deployed yet. Nothing of cash value moves anywhere.'],
  ['Code', 'Open source under the MIT license.'],
  ['Try it', 'play.clashy.fun in any browser, or the Android APK at clashy.fun/download.'],
]

const KIT: [string, string, string][] = [
  ['/art/og.png', 'Share card', 'PNG · 1200×630'],
  ['/art/hero-duo.webp', 'Mascots', 'WebP'],
  ['/shots/clash-live.webp', 'App: live clash', 'WebP · phone'],
  ['/shots/clash-won.webp', 'App: result', 'WebP · phone'],
  ['/shots/squad-war.webp', 'App: squad war (devnet test war)', 'WebP · phone'],
  ['/art/tile-war.webp', 'Squad war art', 'WebP'],
  ['/clashy-whitepaper.pdf', 'White paper', 'PDF'],
]

export function PressPage() {
  const up = useUp()
  return (
    <Shell
      eyebrow="Press kit"
      title="Clashy,"
      hi="in one page."
      sub="Settle it in 60 seconds: Clashy is where you prove you read the market better than your friend, your squad or your favourite trader."
      art="/art/hero-duo.webp"
    >
      <section className="wrap pt-sec" aria-label="Fact sheet">
        <div className="dl-sec-head">
          <span className="label">Fact sheet</span>
          <h2>The short version</h2>
        </div>
        <dl className="pt-facts">
          {FACTS.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="wrap pt-sec" aria-label="Brand and screenshots">
        <div className="dl-sec-head">
          <span className="label">Assets</span>
          <h2>Logo, mascots and screens</h2>
        </div>
        <motion.div className="pt-logo" {...up(0.1)}>
          <Wordmark size={64} />
          <span>Use the wordmark on black. Don’t recolour, stretch or redraw it.</span>
        </motion.div>
        <div className="pt-kit">
          {KIT.map(([src, t, meta]) => (
            <a key={src} className="pt-kit-item" href={src} download>
              {src.endsWith('.pdf') ? <img src="/art/crest-star.webp" alt="" width="120" height="120" loading="lazy" /> : <img src={src} alt={t} loading="lazy" />}
              <b>{t}</b>
              <span>{meta}</span>
            </a>
          ))}
        </div>
      </section>
      <Interest
        kind="press"
        title="Press and partnerships"
        sub="Writing about Clashy or want a demo? Leave a contact and a founder will reply."
        fields={[{ name: 'org', label: 'Publication or company', placeholder: 'Name and a link', required: true }, CONTACT, { name: 'message', label: 'What you need', placeholder: 'Story angle, deadline, demo', long: true }]}
      />
    </Shell>
  )
}
