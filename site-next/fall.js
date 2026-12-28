import { HAND_RGB } from './key-light-engine.js'

// depth > 1 narrows the lanes towards the top, like the TV renderer.
export function drawFall(canvas, rail, notes, time, hands = 'both', ahead = 1.8, depth = 1) {
  const { W, H, baseTop, kw, x0 } = rail.geometry
  if (!W || !H) return
  const dpr = Math.min(devicePixelRatio || 1, 2)
  const width = Math.round(W * dpr), height = Math.round(H * dpr)
  if (canvas.width !== width || canvas.height !== height) [canvas.width, canvas.height] = [width, height]
  const ctx = canvas.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, W, H)
  const top = H * (depth > 1 ? .23 : .18), span = baseTop - top, far = 1 / depth
  const scale = (t) => 1 / (1 + t * (depth - 1))
  const y = (t) => baseTop - span * (depth > 1 ? (1 - scale(t)) / (1 - far) : t)
  const x = (px, t) => W / 2 + (px - W / 2) * scale(t)
  const quad = (l, r, tb, tt) => {
    ctx.beginPath()
    ctx.moveTo(x(l, tb), y(tb)); ctx.lineTo(x(l, tt), y(tt)); ctx.lineTo(x(r, tt), y(tt)); ctx.lineTo(x(r, tb), y(tb))
  }
  const fade = (y0, y1, from, to) => {
    const g = ctx.createLinearGradient(0, y0, 0, y1)
    g.addColorStop(0, from)
    g.addColorStop(1, to)
    return g
  }
  if (depth > 1) {
    quad(x0, W - x0, 0, 1)
    ctx.fillStyle = fade(baseTop, top, 'rgba(242,239,232,.07)', 'transparent')
    ctx.fill()
    ctx.strokeStyle = fade(baseTop, top, 'rgba(242,239,232,.14)', 'transparent')
    ctx.lineWidth = 1
    ctx.beginPath()
    for (const key of rail.keys) if (key.kind === 'w') {
      ctx.moveTo(x(key.x, 0), baseTop)
      ctx.lineTo(x(key.x, 1), top)
    }
    ctx.stroke()
  }
  ctx.lineJoin = 'round'
  for (const note of notes) {
    const distance = note.at - time
    if (distance > ahead || note.at + note.length <= time) continue
    const key = rail.keys.find((key) => key.semi === note.pitch)
    if (!key) continue
    const tb = Math.max(0, distance) / ahead, tt = Math.min(1, (distance + note.length) / ahead)
    const rgb = HAND_RGB[note.hand], half = kw * (key.kind === 'b' ? .21 : .31)
    const dim = hands !== 'both' && hands !== note.hand
    if (distance <= 0 && !dim) {
      // A sounding note lights its lane and key.
      const black = key.kind === 'b', front = black ? baseTop : baseTop + (H - baseTop) * .6
      quad(key.mid - half * 1.6, key.mid + half * 1.6, 0, .7)
      ctx.fillStyle = fade(baseTop, y(.7), `rgba(${rgb},.32)`, `rgba(${rgb},0)`)
      ctx.fill()
      ctx.fillStyle = fade(front, H, `rgba(${rgb},${black ? .5 : 0})`, `rgba(${rgb},.62)`)
      ctx.fillRect(key.x + 2, front, key.w_px - 4, (H - baseTop) * (black ? .6 : .4) - 2)
      const glow = ctx.createRadialGradient(key.mid, baseTop, 0, key.mid, baseTop, kw * 1.3)
      for (const [at, color] of [[0, '255,243,224,.9'], [.22, rgb + ',.55'], [1, rgb + ',0']]) glow.addColorStop(at, `rgba(${color})`)
      ctx.fillStyle = glow
      ctx.fillRect(key.mid - kw * 1.3, baseTop - kw * 1.3, kw * 2.6, kw * 2.6)
    }
    quad(key.mid - half, key.mid + half, tb, tt)
    ctx.closePath()
    ctx.fillStyle = ctx.strokeStyle = fade(y(tt), y(tb), `rgba(${rgb},.55)`, `rgb(${rgb})`)
    ctx.globalAlpha = dim ? .05 : .2
    ctx.lineWidth = 9 * scale(tb)
    ctx.stroke()
    ctx.globalAlpha = dim ? .19 : 1
    ctx.lineWidth = 4 * scale(tb)
    ctx.stroke()
    ctx.fill()
    ctx.globalAlpha = 1
  }
}
