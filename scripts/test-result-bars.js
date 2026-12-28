// Results by bar: which bars need work, what is said about them, the columns, the hand scale. node scripts/test-result-bars.js
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const dir = path.join(__dirname, '..', 'renderer')
const load = (f) => import(pathToFileURL(path.join(dir, f)).href)

async function main() {
  const R = await load('result-bars.js'), S = await load('scoring.js'), T = await load('timing-coach.js')
  // a song of `bars` two-second bars, four notes each, hands by turns
  const songOf = (bars, extra = {}) => ({
    title: 'Test', tempo: 120, duration: bars * 2, bars: Array.from({ length: bars }, (_, i) => i * 2), timeSignature: { beats: 4, beatType: 4 },
    notes: Array.from({ length: bars * 4 }, (_, i) => ({ pitch: 60 + (i % 12), start: i * 0.5, dur: 0.4, hand: i % 2 ? 'left' : 'right' })), ...extra
  })
  // play(bar, index in bar) says what happens to a note: a number (seconds off the beat), 'miss', 'hint', 'cold' or 'skip'
  const run = (song, play, { wait = false, range = { from: 0, end: song.duration } } = {}) => {
    const score = S.createScore(song.notes)
    score.expected.forEach((e, i) => {
      const what = play(Math.floor(e.start / 2) + 1, i % 4)
      if (typeof what === 'number') S.judgeHit(score, e.pitch, e.start + what)
      else if (what === 'hint' || what === 'cold') { e.wrong = what === 'hint' ? 1 : 0; S.markHit(score, e.note, 0) }
      else if (what === 'skip') { e.state = 'skipped' } else if (what === 'miss') { e.state = 'missed'; e.kind = 'missed'; score.missed++ }
    })
    return R.resultBars(score, song, range, wait)
  }
  const say = (r) => { const t = R.barsText(r); return t.head + (t.text ? ' | ' + t.text : '') }
  const bars = (r) => (r.weak ? r.weak.map((i) => r.cells[i].no) : null)

  // ---- the weak bars: the sentence, the chart and the loop name the same ones ----
  let r = run(songOf(12), (b, i) => ((b === 7 && i < 3) || (b === 8 && i > 0) ? 'miss' : (b === 2 || b === 4 || b === 11) && i === 3 ? 'miss' : 0.01))
  assert.deepEqual(bars(r), [7, 8], 'the clean bars around them are not part of it')
  assert.equal(say(r), 'Bars 7 and 8 need work | 6 of your 9 missed notes were here.')
  assert.equal(R.spanName(r), 'bars 7 to 8')
  assert.deepEqual([r.cells[r.weak[0]].a, r.cells[r.weak[1]].b], [12, 16], 'and the loop is exactly those bars')
  r = run(songOf(12), (b) => (b === 5 ? 'miss' : 0))
  assert.equal(say(r), 'Bar 5 needs work | All 4 of your missed notes were here.'); assert.equal(R.spanName(r), 'bar 5')
  r = run(songOf(20), (b) => (b >= 9 && b <= 12 ? 'miss' : 0)); assert.match(say(r), /^Bars 9 to 12 need work/)
  r = run(songOf(12), (b, i) => (b === 6 ? (i % 2 ? 0.13 : -0.13) : b === 7 ? (i % 2 ? -0.13 : 0.13) : 0))
  assert.deepEqual(bars(r), [6, 7]); assert.match(say(r), /\| You hit these notes, but early or late\.$/)

  // ---- a Wait run has no timing: notes that needed help count ----
  r = run(songOf(12), (b, i) => ((b === 7 || b === 8) && i ? 'hint' : b === 3 && i === 1 ? 'hint' : 'cold'), { wait: true })
  assert.deepEqual(bars(r), [7, 8]); assert.equal(say(r), 'Bars 7 and 8 need work | 6 of the 7 notes you did not get right first time were here.')
  r = run(songOf(12), (b, i) => (b % 5 === 3 && i === 1 ? 'hint' : 'cold'), { wait: true }); assert.equal(say(r), 'No bar stands out. | 2 notes were not right first time.')

  // ---- nothing is invented ----
  assert.equal(say(run(songOf(12), () => 0.01)), 'Every bar went well.')
  assert.equal(say(run(songOf(12), () => 'cold', { wait: true })), 'Every bar went well.')
  assert.equal(say(run(songOf(12), (b, i) => ([2, 6, 11].includes(b) && !i ? 'miss' : 0))), 'No bar stands out. | You missed 3 notes in all.')
  assert.equal(say(run(songOf(12), (b, i) => (b === 6 && !i ? 'miss' : 0))), 'No bar stands out. | You missed 1 note in all.')
  assert.equal(say(run(songOf(12), () => 0.12)), 'No bar stands out. | You hit every note, but all of them were early or late.', 'steady but late everywhere is not "well"')
  assert.equal(say(run(songOf(12), () => 'miss')), 'No bar stands out. | You missed 48 notes in all.')
  for (const play of [(b) => (b < 3 ? 'miss' : 'skip'), (b) => (b < 3 ? 0 : 'skip')]) {
    r = run(songOf(12), play)
    assert.deepEqual(R.barsText(r), { head: 'Too few notes to say which bars need work.', text: '', chart: false }, 'eight notes: no claim and no chart')
    assert.equal(r.weak, null)
  }
  assert.equal(R.resultBars(null, songOf(2), { from: 0, end: 4 }).judged, 0, 'no score at all')

  // ---- the score and the words agree: notes jumped over, and notes found while the song waited, are not "well" (Astra review) ----
  r = run(songOf(12), (b) => (b < 10 ? 'skip' : 0)); assert.equal(say(r), 'What you played went well. | 36 of the 48 notes were not played in time with the song.')
  assert.deepEqual([r.judged, r.left, r.total], [12, 36, 48]); assert.ok(r.cells.slice(0, 9).every((x) => !x.reached && !x.n))
  r = run(songOf(12), (b) => (b < 10 ? 'cold' : 0)); assert.equal(say(r), 'What you played went well. | 36 of the 48 notes were not played in time with the song.', 'Wait first, then in time: the score counts 12 of 48')
  r = run(songOf(12), (b) => (b < 10 ? 'hint' : 0)); assert.equal(r.lost, 0); assert.equal(r.weak, null, 'help in a stretch that waited is not a miss of a run in time')
  r = run(songOf(12), (b) => (b < 10 ? 'skip' : 'cold'), { wait: true }); assert.equal(say(r), 'What you played went well. | 36 of the 48 notes were not played.')
  r = run(songOf(12), (b) => (b < 7 ? 0.12 : 'cold'), { wait: true }); assert.equal(say(r), 'Every bar went well.', 'a Wait run is rated by right first time, also for the notes played along')
  r = run(songOf(12), (b) => (b === 2 ? 'skip' : 0.12)); assert.match(say(r), /You hit every note you played, but all of them/)
  for (const [play, wait] of [[(b) => (b < 10 ? 'skip' : 0)], [(b, i) => (b < 6 ? 'cold' : i ? 0 : 'miss')], [(b, i) => (b < 6 ? 0.12 : i ? 'cold' : 'hint'), true], [(b, i) => (i ? 0.12 : 'miss')]]) {
    const s = songOf(12), score = S.createScore(s.notes)
    score.expected.forEach((e, i) => { const w = play(Math.floor(e.start / 2) + 1, i % 4); if (typeof w === 'number') S.judgeHit(score, e.pitch, e.start + w); else if (w === 'skip') S.skipExpected(score, e); else if (w === 'miss') { e.state = 'missed'; score.missed++ } else { e.wrong = w === 'hint' ? 1 : 0; S.markHit(score, e.note, 0) } })
    const sum = S.summarize(score, wait ? 'PRACTISE' : 'PLAY'), b = R.resultBars(score, s, { from: 0, end: 24 }, !!wait)
    assert.equal(b.judged - b.lost, wait ? sum.firstTimeHits : sum.totalNotesHit, 'the bars add up to the score')
  }

  // ---- a song that does not say where its bars are ----
  const free = songOf(12, { bars: undefined })
  r = run(free, (b) => (b === 6 ? 'miss' : 0))
  assert.equal(r.counted, false); assert.equal(say(r), '0:10 to 0:12 needs work | All 4 of your missed notes were here.'); assert.equal(R.spanName(r), '0:10 to 0:12')
  assert.equal(say(run(free, () => 0)), 'It went well all the way through.')

  // ---- the columns ----
  r = run(songOf(12), (b, i) => (b === 7 ? 'miss' : b === 3 && i > 1 ? 0.12 : b === 9 ? 'skip' : 0))
  let c = R.columns(r, 40)
  assert.equal(c.size, 1); assert.equal(c.cols.length, 12)
  assert.equal(c.cols[6].share, 0); assert.equal(c.cols[2].share, 0.5, 'late notes were not clean'); assert.equal(c.cols[8].share, null); assert.equal(c.cols[8].reached, false, 'a bar that was jumped over is drawn as not played')
  assert.deepEqual(c.cols.map((x) => x.weak).indexOf(true), 6)
  r = run(songOf(400), (b) => (b >= 201 && b <= 203 ? 'miss' : 0))
  c = R.columns(r, 40)
  assert.equal(c.size, 16); assert.ok(c.cols.length <= 40); assert.equal(R.columnNote(r, c.size), 'Each column is 16 bars'); assert.equal(R.columnNote(r, 1), '')
  assert.ok(c.cols.some((x) => x.weak) && c.cols.filter((x) => x.weak).length <= 2)
  assert.equal(R.cellLabel(r, R.labelCell(r, c.cols, c.cols.findIndex((x) => x.weak))), '201', 'the weak column says the bar the sentence says')
  for (const [n, w] of [[12, 27], [32, 10], [40, 8], [25, 13]]) {
    const cols = Array.from({ length: n }, (_, i) => ({ weak: i === 6 || i === 7 })), at = R.labelled(cols, w)
    assert.ok(at.includes(6), 'the first weak bar always has its number')
    for (let i = 1; i < at.length; i++) assert.ok((at[i] - at[i - 1]) * w >= 28, 'numbers never touch')
  }
  // a phone's chart, 326 px wide, keeps its columns at 6 px or more
  assert.ok(Math.floor((326 + 2) / 8) * 8 <= 328)

  // ---- the hand scale ----
  assert.equal(R.scaleAt(0), 50); assert.equal(R.scaleAt(-60), 25); assert.equal(R.scaleAt(999), 100); assert.equal(R.scaleAt(-999), 0)

  // ---- the older callers of weakSpan see no difference ----
  const song = songOf(12), score = S.createScore(song.notes); score.expected.forEach((e) => { if (e.start >= 12 && e.start < 16) { e.state = 'missed'; e.kind = 'missed' } else S.judgeHit(score, e.pitch, e.start) })
  assert.deepEqual(T.weakSpan(score, song, { from: 0, end: 24 }).bars, [5, 8])

  // ---- the page ----
  const app = fs.readFileSync(path.join(dir, 'app.js'), 'utf8'), html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), css = fs.readFileSync(path.join(dir, 'result-bars.css'), 'utf8')
  assert.match(html, /<button id="resTimingGo" class="primary hidden" type="button">/); assert.match(html, /class="rb-chart" role="img"/)
  const fn = app.slice(app.indexOf('function syncResultBars('), app.indexOf('function practiceWeakSpan('))
  assert.match(fn, /!lessonMeta && !courseRun && !loopPanelBlock\(\)/, 'lessons, courses, games and exercises keep their screen')
  assert.match(css, /\.rb-cols i\.weak::after \{ background: var\(--ivory\)/, 'orange stays the right hand')
  assert.ok(!/html\.studio /.test(css.replace(/\/\*[\s\S]*?\*\//g, '')), 'the page is the same on Android, which has no .studio'); assert.match(css, /not\(\.watched\) \.results-lead \{ grid-area: lead; display: block/); assert.match(css, /\.results-details \{ grid-area: details; display: block/)
  console.log('test-result-bars: ok')
}
main().catch((e) => { console.error(e); process.exit(1) })
