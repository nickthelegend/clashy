import { useEffect, useState } from 'react'

// The mainnet waitlist, Dropbox-style: watch the film, leave an email, get a place in line and an invite link.
// Every friend who joins with your link moves you up 25 places. Stored by Clashy's social server
// (server/src/db.ts, /v1/waitlist); emails are never shown back, only a masked one.
const DIRECT = (import.meta.env.VITE_CLASHY_SOCIAL as string | undefined) ?? 'https://clashy-social.201-18-198-162.sslip.io'
// Some networks can't route to that server (seen Dec 22): one probe a visit, and if it can't connect every call goes
// through this site's own /x/social, which Vercel forwards to it (vercel.json). A sign-up is never sent twice.
let way: Promise<string> | undefined
const api = () => (way ??= fetch(`${DIRECT}/health`, { signal: AbortSignal.timeout(2500) }).then(() => DIRECT, () => '/x/social'))
const call = async (path: string, init?: RequestInit) => fetch((await api()) + path, init)
const KEY = 'clashy:waitlist'
type Spot = { code: string; place: number; total: number; referrals: number; boostPerReferral: number; email: string; already?: boolean }

const readCode = () => { try { return localStorage.getItem(KEY) } catch { return null } }
const saveCode = (c: string) => { try { localStorage.setItem(KEY, c) } catch { /* private mode: the code is still shown */ } }

export function Waitlist() {
  const [email, setEmail] = useState('')
  const [spot, setSpot] = useState<Spot | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const ref = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('ref') : null

  useEffect(() => {
    const code = readCode()
    if (code) call(`/v1/waitlist/${code}`).then((r) => (r.ok ? r.json() : null)).then((x) => x && setSpot(x)).catch(() => {})
  }, [])

  async function join(e: React.FormEvent) {
    e.preventDefault()
    setErr(''); setBusy(true)
    try {
      const r = await call('/v1/waitlist', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, ref }) })
      const x = await r.json()
      if (!r.ok) throw new Error(x.error ?? `HTTP ${r.status}`)
      saveCode(x.code); setSpot(x)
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
          <h2>Real money next.<br />Get in line.</h2>
          {spot ? (
            <div className="spot" aria-live="polite">
              <div className="spot-place"><b>#{spot.place.toLocaleString()}</b><span>of {spot.total.toLocaleString()} · {spot.referrals} friend{spot.referrals === 1 ? '' : 's'} joined, +{spot.boostPerReferral} places each</span></div>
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
              <span className="sample">One email when it opens. No token, no presale.</span>
            </form>
          )}
        </div>
      </div>
    </section>
  )
}
