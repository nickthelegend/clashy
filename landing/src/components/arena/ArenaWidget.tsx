import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MARKETS, useLivePrice, type Market, type Tick } from './useLivePrice'
import { Money } from '../Money'
import { recordResult } from './record'
import { Fighter, headOf, preloadPoses, type Pose } from '../Fighter'

// The Arena: a free Knockout Duel practice on real prices, played the way the app's quick match works
// (specs/clashy-onchain.md §1) and in the same ring: ONE coin is rolled for both of you, you call it higher or lower,
// and the best % in 60 s wins unless someone hits their knockout line first. In the app the roll is MagicBlock VRF;
// here it's a device-random "practice roll" and the practice rival takes the other side.
// No wallet, no money, nothing on-chain. Prices: live Binance spot trades.

type Side = 'long' | 'short'
type Phase = 'idle' | 'rolling' | 'pick' | 'live' | 'done'
type Pick = { side: Side; lev: number }
type Result = { winner: 'you' | 'rival' | 'draw'; how: 'ko' | 'bell' | 'void'; you: number; rival: number; at: number }

const LEVS = [250, 500, 1000]
const DURATION = 60_000

const koPrice = (entry: number, p: Pick) => (p.side === 'long' ? entry * (1 - 1 / p.lev) : entry * (1 + 1 / p.lev))
const pnl = (entry: number, price: number, p: Pick) => Math.max(-100, (p.side === 'long' ? 1 : -1) * (price / entry - 1) * p.lev * 100)
const fmtPct = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(Math.abs(v) < 10 ? 1 : 0)}%`
const decimals = (p: number) => (p >= 1000 ? 2 : p >= 10 ? 3 : 4)

export function ArenaWidget() {
  const [coin, setCoin] = useState<Market>(MARKETS[0])
  const [spin, setSpin] = useState(0)
  const feed = useLivePrice(coin)
  const [phase, setPhase] = useState<Phase>('idle')
  const [you, setYou] = useState<Pick>({ side: 'long', lev: 500 })
  const [rival, setRival] = useState<Pick>({ side: 'short', lev: 500 })
  const [entry, setEntry] = useState<{ price: number; t: number } | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const finished = useRef(false)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])

  useEffect(() => () => timers.current.forEach(clearTimeout), [])
  useEffect(() => { if (phase === 'rolling') preloadPoses() }, [phase])

  // matchmaking + the practice roll: cycle the coins, land on one at random
  const findDuel = () => {
    setResult(null)
    setEntry(null)
    setPhase('rolling')
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const final = MARKETS[Math.floor(Math.random() * MARKETS.length)]
    const steps = reduce ? 0 : 12
    for (let i = 0; i < steps; i++) timers.current.push(setTimeout(() => setSpin(i), 60 + i * i * 9))
    timers.current.push(
      setTimeout(
        () => {
          setCoin(final)
          setPhase('pick')
        },
        reduce ? 0 : 60 + steps * steps * 9 + 120,
      ),
    )
  }

  const start = (side: Side) => {
    if (feed.price == null || feed.state !== 'live') return
    setYou((p) => ({ ...p, side }))
    setRival({ side: side === 'long' ? 'short' : 'long', lev: LEVS[Math.floor(Math.random() * LEVS.length)] })
    setEntry({ price: feed.price, t: Date.now() })
    finished.current = false
    setPhase('live')
  }

  const finish = useCallback(
    (res: Result) => {
      if (finished.current) return
      finished.current = true
      setResult(res)
      setPhase('done')
      if (res.how !== 'void')
        recordResult({ t: Date.now(), market: coin.label, side: you.side, lev: you.lev, result: res.winner === 'you' ? 'win' : res.winner === 'rival' ? 'loss' : 'draw', how: res.how, pnl: res.you })
    },
    [coin.label, you],
  )

  useEffect(() => {
    if (phase !== 'live' || !entry || feed.price == null) return
    const t = Date.now()
    setNow(t)
    const elapsed = t - entry.t
    const yp = pnl(entry.price, feed.price, you)
    const rp = pnl(entry.price, feed.price, rival)
    if (feed.state !== 'live') finish({ winner: 'draw', how: 'void', you: yp, rival: rp, at: elapsed })
    else if (yp <= -100) finish({ winner: 'rival', how: 'ko', you: -100, rival: rp, at: elapsed })
    else if (rp <= -100) finish({ winner: 'you', how: 'ko', you: yp, rival: -100, at: elapsed })
    else if (elapsed >= DURATION) finish({ winner: yp > rp ? 'you' : rp > yp ? 'rival' : 'draw', how: 'bell', you: yp, rival: rp, at: DURATION })
  }, [feed.ticks, phase, entry, feed.price, feed.state, you, rival, finish])

  const yp = result ? result.you : entry && feed.price != null ? pnl(entry.price, feed.price, you) : 0
  const rp = result ? result.rival : entry && feed.price != null ? pnl(entry.price, feed.price, rival) : 0
  const left = entry ? Math.max(0, DURATION - ((result ? entry.t + result.at : now) - entry.t)) : DURATION
  const rolled = phase !== 'idle' && phase !== 'rolling'
  const playing = phase === 'live' || phase === 'done'
  const ahead = yp >= rp
  const beat = Math.floor((DURATION - left) / 1000) % 7
  const won = result?.winner === 'you'
  const bo: Pose = phase === 'done' ? (won ? 'bo-win' : 'bo-idle') : phase === 'live' ? (beat === 0 ? (you.side === 'long' ? 'bo-long' : 'bo-short') : ahead && beat === 4 ? 'bo-punch' : 'bo-idle') : 'bo-idle'
  const laser: Pose = phase === 'done' ? (won ? 'laser-ko' : 'laser-taunt') : phase === 'live' ? (ahead && beat === 4 ? 'laser-hit' : !ahead ? 'laser-taunt' : 'laser-idle') : phase === 'pick' ? 'laser-taunt' : 'laser-idle'
  const call = (p: Pick) => (p.side === 'long' ? '▲ Higher' : '▼ Lower')
  const dec = feed.price != null ? decimals(feed.price) : 2

  return (
    <div className={`ring ${phase}`}>
      <picture>
        <source media="(max-width: 760px)" srcSet="/art/arena-phone.webp" />
        <img className="ring-art" src="/art/arena-wide.webp" alt="" width="1536" height="534" loading="lazy" />
      </picture>
      {rolled ? <Sky ticks={feed.ticks} entry={playing ? entry : null} you={you} rival={rival} up={!playing || ahead} /> : null}

      <div className="ring-chips">
        <span>Practice</span>
        {rolled ? (
          <span className={`feed-${feed.state}`}>
            <i />
            {feed.state === 'live' ? 'Live from Binance' : feed.state === 'error' ? 'Feed down' : 'Connecting'}
          </span>
        ) : null}
      </div>

      <div className="ring-say" aria-live="polite">
        {!rolled ? (
          <div className="ring-coins">
            {MARKETS.map((m, i) => (
              <img key={m.id} className={phase === 'rolling' && spin % MARKETS.length === i ? 'on' : ''} src={`/coins/${m.id}.webp`} alt="" width="120" height="120" />
            ))}
          </div>
        ) : phase === 'live' ? (
          <b className="ring-clock num">{Math.ceil(left / 1000)}</b>
        ) : (
          <b className="ring-t">{phase === 'pick' ? `${coin.label} in 60 seconds?` : result ? outcome(result) : ''}</b>
        )}
        {rolled ? (
          <span className="ring-px num">
            <img src={`/coins/${coin.id}.webp`} alt="" width="26" height="26" />
            {feed.price != null ? <Money value={feed.price} decimals={dec} /> : '…'}
          </span>
        ) : null}
      </div>

      <div className="ring-f me" style={{ '--head': headOf(bo) } as React.CSSProperties}>
        <Fighter pose={bo} className="min-fig" />
        <span className="plate">You{playing ? <b>{call(you)}</b> : null}</span>
      </div>
      <div className="ring-f them" style={{ '--head': headOf(laser) } as React.CSSProperties}>
        <Fighter pose={laser} className="min-fig" />
        <span className="plate">Bot{playing ? <b>{call(rival)}</b> : null}</span>
      </div>

      <div className="ring-bar">
        {feed.error && rolled ? (
          <p className="ring-err" role="alert">
            {feed.error} No live price, no clash.
          </p>
        ) : null}
        {!rolled ? (
          <button className="btn btn-white" onClick={findDuel} disabled={phase === 'rolling'}>
            {phase === 'rolling' ? 'Rolling…' : 'Roll a coin'}
          </button>
        ) : phase === 'pick' ? (
          <>
            <div className="ring-calls">
              <button className="callbtn up" disabled={feed.state !== 'live'} onClick={() => start('long')}>
                <i aria-hidden="true" /> Higher
              </button>
              <button className="callbtn down" disabled={feed.state !== 'live'} onClick={() => start('short')}>
                <i aria-hidden="true" /> Lower
              </button>
            </div>
            <div className="ring-lev" role="radiogroup" aria-label="Leverage">
              {LEVS.map((l) => (
                <button key={l} role="radio" aria-checked={l === you.lev} onClick={() => setYou((p) => ({ ...p, lev: l }))}>
                  {l}x
                </button>
              ))}
              <span>KO at {(100 / you.lev).toFixed(1)}%</span>
            </div>
          </>
        ) : (
          <>
            <div className="ring-score num">
              <b className={tone(yp)}>{fmtPct(yp)}</b>
              <b className={tone(rp)}>{fmtPct(rp)}</b>
            </div>
            {phase === 'done' ? (
              <div className="ring-next">
                <button className="btn btn-white" onClick={findDuel}>
                  Go again
                </button>
                <a className="btn btn-line" href="https://play.clashy.fun">
                  Open the app
                </a>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}

const tone = (v: number) => (Math.abs(v) < 0.05 ? '' : v > 0 ? 'up' : 'down')

const outcome = (r: Result) =>
  r.how === 'void' ? 'Feed dropped. No result.' : r.winner === 'draw' ? 'Dead even.' : r.winner === 'you' ? (r.how === 'ko' ? 'Knockout!' : 'You win!') : r.how === 'ko' ? 'Knocked out.' : 'Bot wins.'

/** The live price behind the fighters, with both knockout lines once the round is on. */
function Sky({ ticks, entry, you, rival, up }: { ticks: Tick[]; entry: { price: number; t: number } | null; you: Pick; rival: Pick; up: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 700, h: 320 })
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width)
      const h = Math.round(e.contentRect.height)
      if (w > 0 && h > 0) setSize({ w, h })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    <div className="ring-sky" ref={box}>
      <ChartSvg ticks={ticks} entry={entry} you={you} rival={rival} up={up} W={size.w} H={size.h} />
    </div>
  )
}

const PAD = { l: 0, r: 18, t: 20, b: 6 }

function ChartSvg({ ticks, entry, you, rival, up, W, H }: { ticks: Tick[]; entry: { price: number; t: number } | null; you: Pick; rival: Pick; up: boolean; W: number; H: number }) {
  const view = useMemo(() => {
    if (!ticks.length) return null
    const end = ticks[ticks.length - 1].t
    const t1 = entry ? Math.max(end, entry.t + DURATION) : end
    const t0 = entry ? entry.t - 30_000 : end - 90_000
    const pts = ticks.filter((k) => k.t >= t0)
    if (!pts.length) return null
    let lo = Math.min(...pts.map((k) => k.p))
    let hi = Math.max(...pts.map((k) => k.p))
    const lines: { y: number; color: string; label: string; below: boolean }[] = []
    if (entry) {
      const ky = koPrice(entry.price, you)
      const kr = koPrice(entry.price, rival)
      lo = Math.min(lo, ky, kr)
      hi = Math.max(hi, ky, kr)
      lines.push(
        { y: ky, color: '#8592FF', label: 'Your KO', below: you.side === 'short' },
        { y: kr, color: '#F0468C', label: 'Bot’s KO', below: rival.side === 'short' },
        { y: entry.price, color: 'rgba(255,255,255,.4)', label: '', below: false },
      )
    }
    const padY = (hi - lo) * 0.1 || hi * 0.0002
    lo -= padY
    hi += padY
    const x = (t: number) => PAD.l + ((t - t0) / (t1 - t0)) * (W - PAD.l - PAD.r)
    const y = (p: number) => PAD.t + ((hi - p) / (hi - lo)) * (H - PAD.t - PAD.b)
    const d = pts.map((k, i) => `${i ? 'L' : 'M'}${x(k.t).toFixed(1)},${y(k.p).toFixed(1)}`).join(' ')
    return { d, x, y, lines, x0: x(pts[0].t), lastPt: pts[pts.length - 1] }
  }, [ticks, entry, you, rival, W, H])

  if (!view) return null
  const { d, x, y, lines, x0, lastPt } = view
  const color = !entry ? '#ab9ff2' : up ? '#30d158' : '#ff453a'
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label="Live price with both knockout lines">
      <path d={`${d} L${x(lastPt.t).toFixed(1)},${H} L${x0.toFixed(1)},${H} Z`} fill={color} opacity="0.1" />
      {lines.map((l) => (
        <g key={l.label}>
          <line x1={0} x2={W} y1={y(l.y)} y2={y(l.y)} stroke={l.color} strokeWidth={l.label ? 2 : 1.5} strokeDasharray={l.label ? '10 8' : '3 7'} />
          {l.label ? (
            <text x={W / 2} y={y(l.y) + (l.below ? 21 : -10)} textAnchor="middle" fill={l.color} fontSize="15" fontWeight="600" fontFamily="Readex Pro">
              {l.label}
            </text>
          ) : null}
        </g>
      ))}
      <path d={d} fill="none" stroke={color} strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(lastPt.t)} cy={y(lastPt.p)} r="8" fill={color} stroke="#000" strokeWidth="3" />
    </svg>
  )
}
