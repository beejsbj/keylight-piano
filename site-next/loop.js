export const motion = matchMedia('(prefers-reduced-motion: reduce)')

const observations = new Map()
const observer = new IntersectionObserver((entries) => {
  for (const entry of entries) observations.get(entry.target)?.(entry)
}, { threshold: [0, .4, 1] })

export function watch(element, callback) {
  observations.set(element, callback)
  observer.observe(element)
}

const jobs = new Set()
let frame = 0

function schedule() {
  if (!frame && !document.hidden && [...jobs].some((job) => job.visible && job.active)) {
    frame = requestAnimationFrame(tick)
  }
}

function tick(now) {
  frame = 0
  const ready = [...jobs].filter((job) => job.visible && job.active)
  // Two slots: the hero first, then the most visible bands.
  ready.sort((a, b) => b.priority - a.priority || b.ratio - a.ratio)
  const layers = ready.slice(0, 2)
  for (const job of ready) if (!layers.includes(job)) job.last = null
  for (const job of layers) {
    if (!job) continue
    const dt = job.last === null ? 0 : Math.min(50, now - job.last)
    job.last = now
    job.active = Boolean(job.draw(now, dt))
    if (!job.active) job.last = null
  }
  schedule()
}

export function animateBand(element, draw, onView, priority = 0) {
  const job = { draw, priority, ratio: 0, visible: false, active: false, last: null }
  jobs.add(job)
  watch(element, (entry) => {
    job.visible = entry.isIntersecting
    job.ratio = entry.intersectionRatio
    if (!job.visible) job.last = null
    onView?.(entry)
    schedule()
  })
  return {
    wake() {
      job.active = true
      schedule()
    },
    stop() {
      job.active = false
      job.last = null
    },
    get visible() { return job.visible && !document.hidden }
  }
}

document.addEventListener('visibilitychange', () => {
  for (const job of jobs) job.last = null
  if (document.hidden && frame) {
    cancelAnimationFrame(frame)
    frame = 0
  }
  schedule()
})
