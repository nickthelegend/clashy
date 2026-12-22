import './pages.css'
import { useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { TopNav } from './Top'
import { Footer } from './Bottom'
import { Wordmark } from '../components/Wordmark'
import { GAME_COUNT } from '../facts'
import { call } from '../social'

// /sponsors, /creators and /press: the growth surface. Every line here is a plan or a fact we can show today; no user
// counts, no revenue, no prize amounts we haven't signed. The interest form posts to Clashy's social server
// (server/src/index.ts, POST /v1/interest), the same server that keeps the mainnet waitlist.
const PLAY = 'https://play.clashy.fun'

type Kind = 'sponsor' | 'creator' | 'press'
type Field = { name: string; label: string; placeholder: string; required?: boolean; long?: boolean }

function useUp() {
  const reduce = useReducedMotion()
  return (d: number) =>
    reduce ? {} : { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { delay: d, duration: 0.6, ease: [0.22, 1, 0.36, 1] as const } }
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <TopNav base="/" />
      <main id="main" className="sp">
        {children}
      </main>
      <Footer base="/" />
    </>
  )
}

/** Big art, a name and one short line: what you get. */
function Gets({ items }: { items: [art: string, title: string, line: string, tint: string][] }) {
  return (
    <section className="wrap sp-sec" aria-label="What you get">
      <div className="gets">
        {items.map(([art, t, b, tint]) => (
          <article key={t} className="get" style={{ background: tint }}>
            <img src={art} alt="" width="200" height="200" loading="lazy" />
            <h2>{t}</h2>
            <p>{b}</p>
          </article>
        ))}
      </div>
    </section>
  )
}

function Interest({ kind, title, fields, prefix = '' }: { kind: Kind; title: string; fields: Field[]; prefix?: string }) {
  const [vals, setVals] = useState<Record<string, string>>({})
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle')
  const [err, setErr] = useState('')
  async function send(e: React.FormEvent) {
    e.preventDefault()
    setErr('')
    setState('busy')
    const message = [prefix, vals.message].filter(Boolean).join('. ')
    try {
      const r = await call('/v1/interest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind, ...vals, ...(message ? { message } : {}) }) })
      const x = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error((x as { error?: string }).error ?? `HTTP ${r.status}`)
      setState('done')
    } catch (e) {
      setState('idle')
      setErr((e as Error).message === 'Failed to fetch' ? 'We can’t reach our server. Try again in a minute.' : (e as Error).message)
    }
  }
  const props = (f: Field) => ({
    required: f.required,
    placeholder: f.placeholder,
    value: vals[f.name] ?? '',
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setVals({ ...vals, [f.name]: e.target.value }),
  })
  return (
    <section className="wrap sp-sec sp-talk" id="talk" aria-labelledby={`pt-form-${kind}`}>
      <h2 id={`pt-form-${kind}`}>{title}</h2>
      {state === 'done' ? (
        <div className="sp-done" aria-live="polite">
          <img src="/art/sticker-gg.webp" alt="" width="180" height="180" />
          <b>Got it. A founder will reply.</b>
        </div>
      ) : (
        <form className="sp-form" onSubmit={send}>
          {prefix ? <p className="sp-plan">{prefix}</p> : null}
          {fields.map((f) => (
            <label key={f.name}>
              <span>
                {f.label}
                {f.required ? '' : ' (optional)'}
              </span>
              {f.long ? <textarea rows={3} maxLength={900} {...props(f)} /> : <input maxLength={200} {...props(f)} />}
            </label>
          ))}
          {err ? (
            <p className="sp-err" role="alert">
              {err}
            </p>
          ) : null}
          <button className="btn btn-primary" type="submit" disabled={state === 'busy'}>
            {state === 'busy' ? 'Sending…' : 'Send'}
          </button>
        </form>
      )}
    </section>
  )
}

const CONTACT: Field = { name: 'contact', label: 'Where we reach you', placeholder: 'X, Telegram or email', required: true }

// ---- /sponsors: the season is the control. Pick its length and size, and the squads line up.
const CRESTS = ['wolf', 'skull', 'bolt', 'rocket', 'moon', 'flame', 'crown', 'star']
const WEEKS = [2, 3, 4]
const SQUADS = [8, 16, 24]

function Pick({ name, items, value, onChange }: { name: string; items: number[]; value: number; onChange: (n: number) => void }) {
  return (
    <div className="dial" role="radiogroup" aria-label={name}>
      {items.map((n) => (
        <button key={n} type="button" role="radio" aria-checked={n === value} onClick={() => onChange(n)}>
          {n}
        </button>
      ))}
      <span aria-hidden="true">{name}</span>
    </div>
  )
}

export function SponsorsPage() {
  const [weeks, setWeeks] = useState(3)
  const [squads, setSquads] = useState(16)
  const up = useUp()
  const reduce = useReducedMotion()
  return (
    <Shell>
      <section className="wrap season">
        <motion.h1 className="sp-h" {...up(0)}>
          Run a squad season.
        </motion.h1>
        <div className="season-wall" aria-hidden="true">
          {Array.from({ length: 24 }, (_, i) => (
            <motion.img
              key={i}
              src={`/art/crest-${CRESTS[(i * 3 + Math.floor(i / 8)) % 8]}.webp`}
              alt=""
              width="160"
              height="160"
              initial={false}
              animate={{ opacity: i < squads ? 1 : 0.12, scale: i < squads ? 1 : 0.72 }}
              transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 26, delay: (i % 8) * 0.018 }}
            />
          ))}
        </div>
        <motion.div className="season-bar" {...up(0.12)}>
          <Pick name="weeks" items={WEEKS} value={weeks} onChange={setWeeks} />
          <Pick name="squads" items={SQUADS} value={squads} onChange={setSquads} />
          <a className="btn btn-primary" href="#talk">
            Book it
          </a>
        </motion.div>
        <p className="sp-now">Season 0 is planned for January 2027, on practice money.</p>
      </section>
      <Gets
        items={[
          ['/art/tile-war.webp', 'Your squads', 'One link. They join and fight.', '#2a1440'],
          ['/art/win-trophy.webp', 'Your prize pool', 'Paid on Solana, for anyone to check.', '#3a2a0c'],
          ['/art/crown.webp', 'Free to enter', '18+. Void where local rules forbid it.', '#10284a'],
        ]}
      />
      <Interest
        kind="sponsor"
        title="Book a season."
        prefix={`${weeks} weeks, ${squads} squads`}
        fields={[
          { name: 'org', label: 'Project or community', placeholder: 'Name and a link', required: true },
          CONTACT,
          { name: 'size', label: 'Community size', placeholder: '4k on Telegram' },
          { name: 'message', label: 'Anything else', placeholder: 'Dates, prize idea', long: true },
        ]}
      />
    </Shell>
  )
}

// ---- /creators: your own challenge link, made on the page. It is the real /c/<handle> link the app opens.
export function CreatorsPage() {
  const [handle, setHandle] = useState('')
  const [copied, setCopied] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const up = useUp()
  const link = `${PLAY}/c/${handle || 'yourname'}`
  async function copy() {
    if (!handle) return input.current?.focus()
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      /* no clipboard: the link is on screen to copy by hand */
    }
  }
  return (
    <Shell>
      <section className="wrap night">
        <motion.img className="night-ko" src="/art/ko-burst.webp" alt="" width="320" height="320" {...up(0)} />
        <motion.h1 className="sp-h" {...up(0.06)}>
          Fight your followers.
        </motion.h1>
        <motion.div className="mylink" {...up(0.14)}>
          <label>
            <span className="mylink-pre">play.clashy.fun/c/</span>
            <span className="sr">Your Clashy name</span>
            <input
              ref={input}
              value={handle}
              maxLength={16}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="yourname"
              onChange={(e) => setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
            />
          </label>
          <button className="btn btn-primary" type="button" onClick={copy}>
            {copied ? 'Copied' : 'Copy'}
          </button>
        </motion.div>
        <motion.p className="sp-now" {...up(0.2)}>
          Your real challenge link. Drop it on stream.
        </motion.p>
      </section>
      <Gets
        items={[
          ['/art/sticker-ko.webp', 'KO cards', 'Every settled clash makes a share card.', '#3a1230'],
          ['/art/crest-flame.webp', 'Your own squad', 'War against other creators.', '#1a1c4a'],
          ['/art/coins-pile.webp', 'A cut of fees', 'Starts on mainnet. Never per post.', '#3a2a0c'],
        ]}
      />
      <Interest
        kind="creator"
        title="Host a Clash Night."
        fields={[
          { name: 'org', label: 'Your channel', placeholder: 'X, Kick, YouTube or Telegram link', required: true },
          CONTACT,
          { name: 'message', label: 'What you trade or play', placeholder: 'Coins, style, how often you go live', long: true },
        ]}
      />
    </Shell>
  )
}

// ---- /press: the kit itself, then the facts.
const FACTS: [string, string][] = [
  ['What', `A PvP trading game on live prices. One coin, one rival, 60 seconds. Squads, wars and ${GAME_COUNT} practice games.`],
  ['Chain', 'Solana. MagicBlock’s rollup seals calls and scores clashes. MagicBlock VRF rolls the coin.'],
  ['Status', 'Devnet beta with test USDC. Mainnet is not deployed yet. Nothing of cash value moves.'],
  ['Code', 'Open source, MIT license.'],
  ['Try it', 'play.clashy.fun in any browser. Android APK: clashy.fun/download.'],
]

const KIT: [src: string, title: string, size: 'bo' | 'laser' | 'n' | 't'][] = [
  ['/art/bo.webp', 'Bo', 'bo'],
  ['/art/laser.webp', 'Laser', 'laser'],
  ['/shots/clash-live.webp', 'Live clash', 't'],
  ['/shots/clash-won.webp', 'Result', 't'],
  ['/shots/squad.webp', 'Squad', 't'],
  ['/art/og.png', 'Share card', 'n'],
  ['/art/tile-war.webp', 'War art', 'n'],
  ['/clashy-whitepaper.pdf', 'White paper', 'n'],
]

export function PressPage() {
  const up = useUp()
  return (
    <Shell>
      <section className="wrap kit-top">
        <motion.h1 {...up(0)}>
          <span className="sr">Clashy press kit</span>
          <Wordmark size={200} />
        </motion.h1>
        <motion.p className="sp-now" {...up(0.08)}>
          Keep it on black. Don’t recolour it.
        </motion.p>
      </section>
      <section className="wrap" aria-label="Logos, art and screens">
        <div className="kit">
          {KIT.map(([src, t, k]) => (
            <a key={src} className={`kit-${k}`} href={src} download>
              <img src={src.endsWith('.pdf') ? '/art/crest-star.webp' : src} alt="" loading="lazy" />
              <b>{t}</b>
            </a>
          ))}
        </div>
      </section>
      <section className="wrap sp-sec" aria-label="Facts">
        <dl className="facts">
          {FACTS.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </section>
      <Interest
        kind="press"
        title="Writing about us?"
        fields={[{ name: 'org', label: 'Publication or company', placeholder: 'Name and a link', required: true }, CONTACT, { name: 'message', label: 'What you need', placeholder: 'Story angle, deadline, demo', long: true }]}
      />
    </Shell>
  )
}
