import { useEffect, useState } from 'react'
import { useReducedMotion } from 'framer-motion'

// Clashy's clay fighters, the same frame strips the app plays (app/assets/sprites, cut by app/scripts/make-sprites.py).
// Every animation of a character shares one scale and one feet line, so changing pose never makes it jump.
// Numbers are from app/assets/sprites/sprites.json: frames, frame size, frames a second, how it repeats, head height.
const POSES = {
  'bo-idle': [6, 480, 8, 'pingpong', 0.865],
  'bo-long': [6, 528, 12, 'once', 0.985],
  'bo-short': [6, 480, 12, 'once', 0.835],
  'bo-punch': [6, 576, 12, 'once', 0.827],
  'bo-win': [6, 544, 10, 'loop', 1.052],
  'laser-idle': [6, 480, 8, 'pingpong', 0.842],
  'laser-taunt': [6, 480, 8, 'pingpong', 0.84],
  'laser-hit': [6, 512, 12, 'once', 0.823],
  'laser-ko': [6, 560, 10, 'once', 0.981],
} as const
export type Pose = keyof typeof POSES
const BASE = 480
export const headOf = (p: Pose) => POSES[p][4]
export const preloadPoses = () => (Object.keys(POSES) as Pose[]).forEach((p) => { new Image().src = `/sprites/${p}.webp` })

/** `size` is a CSS length: the box a standing fighter fills, feet on its bottom edge. */
export function Fighter({ pose, className }: { pose: Pose; className?: string }) {
  const [frames, px, fps, mode] = POSES[pose]
  const reduce = useReducedMotion()
  const [k, setK] = useState(0)
  useEffect(() => {
    setK(0)
    if (reduce) return
    const h = setInterval(() => setK((x) => (mode === 'once' && x >= frames - 1 ? x : x + 1)), 1000 / fps)
    return () => clearInterval(h)
  }, [pose, reduce, frames, fps, mode])
  const span = 2 * frames - 2
  const frame = reduce ? (mode === 'once' ? frames - 1 : 0) : mode === 'once' ? Math.min(k, frames - 1) : mode === 'loop' ? k % frames : k % span < frames ? k % span : span - (k % span)
  const scale = px / BASE
  return (
    <div className={className} aria-hidden="true">
      <div
        style={{
          position: 'absolute',
          left: '50%',
          bottom: 0,
          width: `${scale * 100}%`,
          aspectRatio: '1',
          translate: '-50% 0',
          backgroundImage: `url(/sprites/${pose}.webp)`,
          backgroundSize: `${frames * 100}% 100%`,
          backgroundPosition: `${(frame / (frames - 1)) * 100}% 0`,
        }}
      />
    </div>
  )
}
