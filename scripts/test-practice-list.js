// The Practice tab as a list: one suggestion, two short groups of rows, every exercise and level, and the metronome under its row.
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const load = (f) => import(pathToFileURL(path.join(__dirname, '..', 'renderer', f)).href)

class El {
  constructor(tag) { this.tag = tag; this.kids = []; this.attrs = {}; this.on = {}; this.style = {}; this.text = ''; this.cls = new Set(); this.value = ''; this.checked = false }
  get classList() { const c = this.cls; return { toggle: (n, v) => (v ? c.add(n) : c.delete(n)), contains: (n) => c.has(n) } }
  set className(v) { this.cls = new Set(v.split(' ')) }
  get textContent() { return this.text + this.kids.map((k) => k.textContent).join('') }
  set textContent(v) { this.kids = []; this.text = String(v) }
  get dataset() { return Object.fromEntries(Object.entries(this.attrs).filter(([k]) => k.startsWith('data-')).map(([k, v]) => [k.slice(5), v])) }
  get hidden() { return 'hidden' in this.attrs } set hidden(v) { if (v) this.attrs.hidden = ''; else delete this.attrs.hidden }
  get options() { return this.kids } get children() { return this.kids } get firstChild() { return this.kids[0] }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'value') this.value = String(v); if (k === 'checked') this.checked = true } getAttribute(k) { return this.attrs[k] ?? null }
  addEventListener(k, f) { (this.on[k] ||= []).push(f) } fire(k) { for (const f of this.on[k] || []) f({ stopPropagation() {} }) }
  append(...k) { this.kids.push(...k.map((item) => typeof item === 'string' ? Object.assign(new El('#text'), { text: item }) : item)); if (this.tag === 'select' && !this.value) this.value = this.kids[0].value } replaceChildren(...k) { this.kids = k }
  all(f, out = []) { for (const k of this.kids) { if (f(k)) out.push(k); k.all(f, out) } return out }
  cl(name) { return this.all((e) => e.cls.has(name)) }
}
globalThis.document = { createElement: (t) => new El(t), createElementNS: (_n, t) => { const e = new El(t); return e } }

;(async () => {
  const { mountPractice, GROUPS } = await load('practice/practice-ui.js'), { ACTIVITIES, isExercise, recordResult, emptyStats } = await load('practice/registry.js')
  const rig = (stats = emptyStats(), activities) => {
    const root = new El('section'), log = { launched: [], clicks: 0, stats }
    const ui = mountPractice(root, { activities, getStats: () => log.stats, setStats: (s) => { log.stats = s }, launch: (a, level) => log.launched.push(a.id + ':' + level), now: () => 5,
      audio: { init() {}, now: () => 0, click() { log.clicks++ }, cancelClicks() {} }, createClock: ({ bpm }) => ({ bpm, onWindow: () => () => {}, start() {}, stop() {}, setBpm(n) { this.bpm = n } }), setTimer: () => 1, clearTimer() {}, tapNow: () => (log.t = (log.t || 0) + 500) })
    const row = (id) => root.all((e) => e.tag === 'li' && e.attrs['data-id'] === id)[0], part = (id, cls) => row(id).cl(cls)[0], sel = (id) => row(id).all((e) => e.tag === 'select')[0]
    return { root, log, ui, row, part, sel }
  }

  // ---- nothing is lost: the list made before this change (Christmas Day 2026 audit)
  const BEFORE = { playground: 0, ear: 5, rhythm: 5, sight: 5, echo: 5, toolbox: 0, games: 0, jam: 0, metronome: 0 }
  assert.deepEqual(Object.fromEntries(ACTIVITIES.map((a) => [a.id, a.levels])), BEFORE)
  assert.deepEqual(GROUPS.map((g) => g.name), ['Train', 'Play and make']); assert.deepEqual(GROUPS.flatMap((g) => g.ids).sort(), Object.keys(BEFORE).sort(), 'each activity is in one group')
  for (const a of ACTIVITIES) { assert.ok(a.line && a.line.length <= 32, a.id + ': one short line'); assert.ok(!/[\u2013\u2014\u00b7]/.test(a.line)) }
  {
    const r = rig()
    assert.deepEqual(r.root.all((e) => e.tag === 'li').map((e) => e.attrs['data-id']), GROUPS.flatMap((g) => g.ids), 'read in the order it is seen')
    assert.deepEqual(r.root.cl('pr-sec').map((e) => e.textContent), ['Train', 'Play and make'])
    for (const a of ACTIVITIES) {
      assert.equal(r.row(a.id).cl('pr-title')[0].textContent, a.title); assert.equal(r.part(a.id, 'pr-line').textContent, a.line)
      const s = r.sel(a.id)
      if (!isExercise(a)) { assert.equal(s, undefined); continue }
      assert.deepEqual(s.options.map((o) => o.value), ['1', '2', '3', '4', '5']); assert.equal(s.attrs['aria-label'], a.title + ' level')
      for (const l of s.options) { s.value = l.value; r.part(a.id, 'pr-go').fire('click'); assert.equal(r.log.launched.at(-1), a.id + ':' + l.value, 'every level can be started') }
      assert.equal(r.row(a.id).kids.length, 2, 'the row is a button, the level a control of its own')
    }
    for (const id of ['playground', 'jam', 'toolbox', 'games']) { r.part(id, 'pr-go').fire('click'); assert.equal(r.log.launched.at(-1), id + ':0') }
  }
  { // one suggestion: the exercise played least, at the level that is next for you
    const r = rig(); const cap = () => r.root.cl('pr-reco-cap')[0].textContent, title = () => r.root.cl('pr-reco-title')[0].textContent
    assert.equal(cap(), 'Next for you, about 5 minutes'); assert.equal(title(), 'Ear training, level 1'); assert.equal(r.root.cl('primary').filter((b) => b.cls.has('pr-reco-go')).length, 1)
    r.log.stats = recordResult(recordResult(recordResult(recordResult(emptyStats(), 'ear', 1, 0.95, 1), 'sight', 1, 0.5, 2), 'echo', 1, 0.7, 3), 'rhythm', 2, 0.93, 4); r.ui.refresh()
    assert.equal(title(), 'Ear training, level 2', 'the one not played for longest'); r.root.cl('pr-reco-go')[0].fire('click'); assert.equal(r.log.launched.at(-1), 'ear:2')
    // a row says how it went at the level beside it
    assert.equal(r.sel('ear').value, '2'); assert.equal(r.part('ear', 'pr-line').textContent, 'Name the sound'); assert.equal(r.sel('ear').options[1].textContent, 'Level 2 ★'); assert.equal(r.sel('ear').options[1].attrs['aria-label'], 'Level 2, suggested')
    r.sel('ear').value = '1'; r.sel('ear').fire('change'); assert.equal(r.part('ear', 'pr-line').textContent, 'Best 95%'); assert.equal(r.part('ear', 'pr-go').attrs['aria-label'], 'Ear training. Best 95%. Start level 1')
    assert.equal(r.part('echo', 'pr-line').textContent, 'Best 70%'); assert.equal(r.sel('rhythm').value, '3')
  }
  { // the metronome: closed until asked for, every control in it, and it keeps running when it is closed
    const r = rig(), go = r.part('metronome', 'pr-go'), panel = r.part('metronome', 'pr-metro'), line = () => r.part('metronome', 'pr-line').textContent
    assert.equal(panel.hidden, true); assert.equal(go.attrs['aria-expanded'], 'false'); assert.equal(go.attrs['aria-controls'], panel.attrs.id)
    go.fire('click'); assert.equal(panel.hidden, false); assert.equal(go.attrs['aria-expanded'], 'true'); assert.equal(r.log.launched.length, 0)
    const has = (f) => panel.all(f).length
    assert.equal(has((e) => e.attrs.id === 'prTempo'), 1); assert.equal(has((e) => e.cls.has('pr-step')), 2); assert.equal(has((e) => e.cls.has('pr-slider')), 1); assert.equal(has((e) => e.cls.has('pr-tap')), 1); assert.deepEqual(panel.cl('pr-seg').map((e) => e.textContent), ['2', '3', '4', '6']); assert.equal(has((e) => e.attrs.id === 'prAccent'), 1)
    panel.cl('pr-start')[0].fire('click'); assert.ok(r.ui.metronomeRunning()); assert.equal(line(), 'Running at 80'); assert.equal(r.log.stats.items.metronome.plays, 1)
    panel.cl('pr-step')[1].fire('click'); go.fire('click'); assert.equal(panel.hidden, true); assert.ok(r.ui.metronomeRunning()); assert.equal(line(), 'Running at 81')
    r.ui.stopMetronome(); assert.equal(line(), 'A steady click'); assert.equal(r.ui.openMetronome(), panel); assert.equal(panel.hidden, false, 'Home opens it')
  }
  { const extra = { id: 'new', title: 'New', line: 'Something new', kind: 'screen', levels: 0 }, r = rig(emptyStats(), [...ACTIVITIES, extra]); assert.equal(r.root.all((e) => e.tag === 'li').at(-1).attrs['data-id'], 'new', 'an activity in no group is still listed') }
  console.log('test-practice-list: ok')
})().catch((e) => { console.error(e); process.exit(1) })
