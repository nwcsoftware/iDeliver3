import React, { useEffect, useMemo, useRef, useState } from 'react'
import './christmasLights.css'

/* A string of Christmas lights along the left edge of the page and across its
   foot, from 1 December to 5 January — then gone by itself, back next year.

   It sits inside <main>, so it starts at the menu bar's right edge whether the
   bar is open or collapsed, and below every popup (those are fixed and higher).
   Clicks go straight through it: it is decoration, never a thing in the way.
   Not drawn on a phone-width screen, where there is no margin to hang it in,
   and still (no twinkle) for anyone whose device asks for reduced motion. */

export const isLightsSeason = (d = new Date()) =>
  d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 5)

const COLORS = ['#facc15', '#ef4444', '#22c55e', '#3b82f6', '#f97316', '#e879f9']
const SPACING = 42        // between bulbs, along the wire
const SPAN = 120          // between the wire's anchors

/* Points along a sagging wire: quadratic spans between anchors, each bowing
   `sag` px toward (nx, ny), sampled finely enough to measure. */
function garland(anchors, nx, ny, sag) {
  let d = `M ${anchors[0][0]} ${anchors[0][1]}`
  const pts = [{ x: anchors[0][0], y: anchors[0][1] }]
  for (let i = 1; i < anchors.length; i++) {
    const [x0, y0] = anchors[i - 1], [x1, y1] = anchors[i]
    const s = sag * (0.75 + 0.5 * ((i * 37) % 10) / 10)          // uneven, like a real string
    const cx = (x0 + x1) / 2 + nx * s, cy = (y0 + y1) / 2 + ny * s
    d += ` Q ${cx} ${cy} ${x1} ${y1}`
    for (let k = 1; k <= 24; k++) {
      const t = k / 24, u = 1 - t
      pts.push({ x: u * u * x0 + 2 * u * t * cx + t * t * x1, y: u * u * y0 + 2 * u * t * cy + t * t * y1 })
    }
  }
  return { d, pts }
}

/* Bulbs every SPACING px along the sampled wire, each hanging off it toward
   (hx, hy) — into the page, away from the edge it runs along. */
function bulbsAlong(pts, hx, hy, offset) {
  const out = []
  let next = SPACING / 2, run = 0
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i]
    const seg = Math.hypot(b.x - a.x, b.y - a.y)
    while (run + seg >= next) {
      const t = (next - run) / seg
      const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t
      let ang = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI + 90
      const r = ang * Math.PI / 180
      if (Math.cos(r) * hx + Math.sin(r) * hy < 0) ang += 180
      const k = offset + out.length
      out.push({
        x, y, ang: ang - 90, color: COLORS[k % COLORS.length],
        t: `${(2 + ((k * 53) % 17) / 10).toFixed(2)}s`,
        delay: `${(-((k * 29) % 23) / 10).toFixed(2)}s`,
      })
      next += SPACING
    }
    run += seg
  }
  return out
}

function useSeason() {
  const [on, setOn] = useState(() => isLightsSeason())
  // An office left open overnight on 5 January still loses them on the 6th.
  useEffect(() => {
    const id = setInterval(() => setOn(isLightsSeason()), 60 * 60 * 1000)
    return () => clearInterval(id)
  }, [])
  return on
}

export default function ChristmasLights() {
  const season = useSeason()
  const ref = useRef(null)
  const [size, setSize] = useState({ w: 0, h: 0 })

  useEffect(() => {
    if (!season || !ref.current) return
    const el = ref.current
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [season])

  const runs = useMemo(() => {
    const { w, h } = size
    if (w < 700 || h < 300) return []
    const x = 4, foot = h - 6
    const left = []
    for (let y = 6; y < foot; y += SPAN) left.push([x, y])
    left.push([x, foot])
    const bottom = []
    for (let bx = x; bx < w; bx += SPAN * 1.4) bottom.push([bx, foot])
    bottom.push([w, foot])
    const L = garland(left, 1, 0, 20)
    const B = garland(bottom, 0, -1, 16)
    const lb = bulbsAlong(L.pts, 1, 0, 0)
    return [{ d: L.d, bulbs: lb }, { d: B.d, bulbs: bulbsAlong(B.pts, 0, -1, lb.length) }]
  }, [size])

  if (!season) return null
  return (
    <div ref={ref} className="xmas-lights" aria-hidden="true">
      <svg width="100%" height="100%">
        <defs>
          <filter id="xmas-soft" x="-200%" y="-200%" width="500%" height="500%">
            <feGaussianBlur stdDeviation="4" />
          </filter>
        </defs>
        {runs.map((r, i) => (
          <g key={i}>
            <path d={r.d} className="xmas-wire" />
            {r.bulbs.map((b, j) => (
              <g key={j} transform={`translate(${b.x} ${b.y}) rotate(${b.ang})`}>
                <circle cx="0" cy="12" r="9" fill={b.color} filter="url(#xmas-soft)" className="xmas-glow"
                  style={{ '--t': b.t, '--d': b.delay }} />
                <rect x="-2.6" y="1" width="5.2" height="4.5" rx="1" fill="#1f2937" />
                <path d="M 0 5 C -5.5 8 -5 17 0 19 C 5 17 5.5 8 0 5 Z" fill={b.color} className="xmas-bulb"
                  style={{ '--t': b.t, '--d': b.delay }} />
                <ellipse cx="-1.6" cy="10" rx="1.1" ry="2.4" fill="#fff" opacity=".55" />
              </g>
            ))}
          </g>
        ))}
      </svg>
    </div>
  )
}
