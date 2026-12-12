import { useEffect, useState } from 'react'

// The mainnet waitlist, Dropbox-style: watch the film, leave an email, get a place in line and an invite link.
// Every friend who joins with your link moves you up 25 places. Stored by Clashy's social server
// (server/src/db.ts, /v1/waitlist); emails are never shown back, only a masked one.
const API = (import.meta.env.VITE_CLASHY_SOCIAL as string | undefined) ?? 'https://clashy-social.201-18-198-162.sslip.io'
const KEY = 'clashy:waitlist'
type Spot = { code: string; place: number; total: number; referrals: number; boostPerReferral: number; email: string; already?: boolean }

const readCode = () => { try { return localStorage.getItem(KEY) } catch { return null } }
const saveCode = (c: string) => { try { localStorage.setItem(KEY, c) } catch { /* private mode: the code is still shown */ } }

export function Waitlist() {
  const [email, setEmail] = useState('')
  const [spot, setSpot] = useState<Spot | null>(null)
  const [total, setTotal] = useState<number | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const ref = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('ref') : null

  useEffect(() => {
    fetch(`${API}/v1/waitlist/stats`).then((r) => r.json()).then((x) => setTotal(x.total ?? null)).catch(() => {})
    const code = readCode()
    if (code) fetch(`${API}/v1/waitlist/${code}`).then((r) => (r.ok ? r.json() : null)).then((x) => x && setSpot(x)).catch(() => {})
  }, [])

  async function join(e: React.FormEvent) {
    e.preventDefault()
    setErr(''); setBusy(true)
    try {
      const r = await fetch(`${API}/v1/waitlist`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, ref }) })
      const x = await r.json()
      if (!r.ok) throw new Error(x.error ?? `HTTP ${r.status}`)
      saveCode(x.code); setSpot(x); setTotal(x.total)
    } catch (e) {
      setErr((e as Error).message === 'Failed to fetch' ? 'The waitlist is unreachable right now. Try again in a minute.' : (e as Error).message)
    } finally { setBusy(false) }
  }

  const link = spot ? `https://clashy.fun/?ref=${spot.code}` : ''
  const shareText = 'I just joined the Clashy mainnet waitlist: PvP trading on Solana. Settle it in 60 seconds ⚔️'
  return (
    <section className="waitlist" id="waitlist">
      <div className="wrap waitlist-in">
        <div className="waitlist-film">
          <video controls preload="metadata" playsInline poster="/video/clashy-film-poster.jpg" aria-label="Clashy in three minutes: a live PvP clash on Solana devnet">
            <source src="/video/clashy-film.mp4" type="video/mp4" />
          </video>
        </div>
        <div className="waitlist-side">
          <span className="kicker">Mainnet waitlist</span>
          <h2>Get in before mainnet.</h2>
          <p>Clashy runs on Solana devnet today. Mainnet brings real perps orders from your own wallet and sponsored squad seasons, and it opens in waves, in waitlist order. Every friend who joins with your link moves you up {spot?.boostPerReferral ?? 25} places.</p>
          {spot ? (
            <div className="spot" aria-live="polite">
              <div className="spot-place"><b>#{spot.place.toLocaleString()}</b><span>of {spot.total.toLocaleString()} · {spot.referrals} friend{spot.referrals === 1 ? '' : 's'} joined</span></div>
              <span className="spot-email">{spot.already ? 'Already on the list as ' : 'You are on the list as '}{spot.email}</span>
              <div className="spot-link">
                <input readOnly value={link} aria-label="Your invite link" onFocus={(e) => e.currentTarget.select()} />
                <button type="button" className="btn btn-ghost" onClick={() => { navigator.clipboard?.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800) }).catch(() => {}) }}>{copied ? 'Copied' : 'Copy'}</button>
              </div>
              <div className="spot-share">
                <a className="btn btn-primary" href={`https://x.com/intent/post?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(link)}`} target="_blank" rel="noreferrer">Share on X</a>
                <a className="btn btn-ghost" href={`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(shareText)}`} target="_blank" rel="noreferrer">Share on Telegram</a>
              </div>
            </div>
          ) : (
            <form className="waitlist-form" onSubmit={join}>
              <label htmlFor="wl-email" className="sr">Email</label>
              <input id="wl-email" type="email" required autoComplete="email" placeholder="you@email.com" value={email} onChange={(e) => setEmail(e.target.value)} />
              <button className="btn btn-primary" disabled={busy}>{busy ? 'Joining…' : 'Join the waitlist'}</button>
              {ref ? <span className="sample">Invited by a friend: you both move up.</span> : null}
              {err ? <span className="waitlist-err" role="alert">{err}</span> : null}
              <span className="sample">We email you once when your wave opens. No spam, no token, no presale.{total ? ` ${total.toLocaleString()} on the list.` : ''}</span>
            </form>
          )}
        </div>
      </div>
    </section>
  )
}
