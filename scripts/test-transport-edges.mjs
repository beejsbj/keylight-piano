// Exercise the real transport across a frame boundary. Only time and the sound output are controlled.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Player } from '../renderer/player.js'
import { SongScheduler, metronomeBeats } from '../renderer/scheduler.js'
import { createScore, judgeHit, summarize } from '../renderer/scoring.js'
import { contextOf } from '../renderer/practice-bests.js'
import { timingOf } from '../renderer/timing-coach.js'
import { beatGrid, barSpans } from '../renderer/practice-tools.js'
import { resultBars, ENOUGH } from '../renderer/result-bars.js'
import { missedIn } from '../renderer/loop-bars.js'
import { partsSuffix } from '../renderer/song-parts.js'
import { encodeSong, encodeState } from '../renderer/tv-link.js'
import { applyTVMessage, createTVModel, frameClock } from '../renderer/tv-sync.js'

const app = readFileSync(new URL('../renderer/app.js', import.meta.url), 'utf8')
function slice(from, to) {
  const start = app.indexOf(from), end = app.indexOf(to, start + 1)
  assert.ok(start >= 0 && end > start, from)
  return app.slice(start, end)
}

function transport(starts, overrides = {}) {
  const ctx = { currentTime: 10 }
  const p = new Player({ getCtx: () => ctx })
  p.load({ tempo: 120, duration: 6, notes: starts.map((start) => ({ pitch: 60, hand: 'right', start, dur: 0.2, vel: 90 })), ...overrides })
  const notes = [], clicks = []
  const scheduler = new SongScheduler({ note: (...args) => notes.push(args), click: (...args) => clicks.push(args), cancel() {} })
  return { p, ctx, tick(t) { ctx.currentTime = 10 + t; p.tick() }, notes, clicks, scheduler, pump() { scheduler.pump(p, { ctx, accompany: true }) } }
}

test('a late first audio pump plays the attack once after play, seek, a loop and a Wait chord', () => {
  for (const delay of [0, 0.003, 0.016, 0.025]) {
    const { p, ctx, tick, notes, pump, scheduler } = transport([0, 2, 4])
    p.setMode('WATCH')
    p.play()
    ctx.currentTime += delay
    pump(); pump()
    assert.equal(notes.length, 1, 'play +' + delay)
    p.setLoop(2, 4, true)
    p.seek(2)
    ctx.currentTime += delay
    pump(); pump()
    assert.equal(notes.length, 2, 'seek +' + delay)
    tick(2.1)
    ctx.currentTime += delay
    pump(); pump()
    assert.equal(notes.length, 3, 'wrap +' + delay)
    assert.equal(p.loopIteration, 1)
    ctx.currentTime += 0.004
    scheduler.reset()
    pump()
    p.epoch++    // an audio source changed while the transport kept running
    pump()
    assert.equal(notes.length, 3, 'an invalidated queue does not replay the attack')
  }
  const { p, ctx, tick, notes, pump } = transport([0, 0, 1])
  p.song.notes[1].hand = 'left'
  p.setHandFilter('right')
  p.setMode('PRACTISE')
  p.play()
  tick(0); pump()
  assert.equal(notes.length, 0)
  p.noteOn(60)
  ctx.currentTime += 0.016
  pump(); pump()
  assert.equal(notes.length, 1, 'other hand sounds when Wait resumes')
})

test('no burst of stale notes after a long audio stall or a rate change', () => {
  const { p, ctx, pump, notes } = transport([0, 0.01, 0.15, 0.42])
  p.setMode('WATCH'); p.play(); ctx.currentTime += 0.35
  pump()
  assert.equal(notes.length, 1)
  assert.equal(notes[0][2], 10.42)
  const stage = transport([0])
  stage.p.setMode('WATCH'); stage.p.play(); stage.pump()
  stage.ctx.currentTime += 0.004
  stage.p.setRate(0.75); stage.pump()
  assert.equal(stage.notes.length, 1)
})

test('after Results, seeking makes a fresh attempt at the chosen bar, with or without count-in', () => {
  for (const count of [0, 4]) for (const loop of [false, true]) {
    const { p, tick } = transport([0, 2, 3])
    p.play(); p.noteOn(60); tick(6.1)
    assert.equal(p.finished, true)
    p.setCountIn(count)
    if (loop) p.setLoop(2, 4, true)
    p.seek(2)
    assert.equal(p.finished, false)
    assert.equal(p.score.hits, 1, 'earlier results stay visible while scrubbing')
    p.play()
    assert.equal(p.score.hits, 0)
    assert.equal(summarize(p.score).skipped, 1)
    assert.equal(p.currentPosition(), 2)
  }
})

test('the last repeated key in a loop cannot be stolen by the same pitch beyond B', () => {
  const { p, tick } = transport([0.91, 1])
  p.setLoop(0, 1, true); p.play(); tick(0.99)
  p.noteOn(60)
  assert.deepEqual(p.score.expected.map(e => e.state), ['hit', 'pending'])
  assert.equal(p.noteOn(60).kind, 'free')
  p.setLoop(null, null, false)
  assert.equal(p.noteOn(60).kind, 'perfect', 'B is playable again after Loop off')
  const s = createScore([...p.song.notes].reverse())
  judgeHit(s, 60, 0.99, 1, 1)
  assert.deepEqual(s.expected.map(e => e.state), ['pending', 'hit'], 'unordered fallback')
})

test('replaying a judged note cannot inflate streaks or set a whole-song best', () => {
  const { p, tick } = transport([1, 2])
  p.play(); tick(1); p.noteOn(60); tick(2); p.noteOn(60)
  p.seek(2)
  assert.equal(p.score.longestStreak, 1)
  p.noteOn(60); tick(6.1)
  const r = summarize(p.score, 'PLAY')
  assert.equal(r.longestStreak, 2)
  assert.equal(contextOf(p, p.song, r).main, false)
  p.restart(false)
  assert.equal(contextOf(p, p.song, summarize(p.score)).main, true)
  p.play(); tick(7.1); p.noteOn(60); p.pause(); p.setCountIn(4); p.play()
  assert.equal(contextOf(p, p.song, summarize(p.score)).main, true, 'automatic count-in is not a manual retry')
})

test('a speed chosen while waiting counts when playing resumes, even after returning to full speed', () => {
  const { p, tick } = transport([0, 1, 2], { duration: 3 })
  p.setMode('PRACTISE')
  assert.ok(p.startArmed())
  p.setRate(0.5)
  p.noteOn(60)
  tick(2)
  assert.ok(p.waiting)
  p.setRate(1)
  p.noteOn(60)
  tick(3)
  p.noteOn(60)
  tick(4)
  assert.ok(p.finished)
  const best = contextOf(p, p.song, summarize(p.score, p.mode))
  assert.equal(best.rate, 0.5)
  assert.equal(best.speed, 'slow')
  assert.equal(best.main, false)
  p.restart(false)
  assert.ok(p.startArmed())
  p.setRate(0.5); p.setRate(1); p.noteOn(60)
  assert.equal(p.minRate, 1, 'a speed changed back before resuming was never used')
})

test('Watch stops before the next section, including during audio lookahead', () => {
  const { p, tick, notes, pump } = transport([0.95, 0.99999, 1, 1.0001])
  p.setMode('WATCH')
  p.setSection(0, 1)
  p.play()
  tick(0.9); pump(); pump()
  assert.deepEqual(notes.map(n => n[2]), [10.95])
  const tail = transport([1], { duration: 1 })
  tail.p.setMode('WATCH')
  tail.p.play()
  tail.tick(0.9); tail.pump()
  assert.equal(tail.notes.length, 1, 'preserve the final attack at the song end')
})

test('a changed hand cannot carry an impossible streak into the next score', () => {
  const { p, tick } = transport([1, 2])
  p.song.notes[1].hand = 'left'
  p.load(p.song)
  p.play(); tick(1); p.noteOn(60); tick(2); p.noteOn(60)
  p.setHandFilter('left')
  assert.equal(p.score.hits, 1)
  assert.equal(p.score.longestStreak, 1)
  assert.equal(p.score.streak, 1)
})

test('a game checks the slowest rate used, even after switching back to full speed', () => {
  const { p, tick } = transport([1])
  p.play(); p.setRate(0.5); tick(2); p.noteOn(60); p.setRate(1); tick(8)
  const game = Function('player','summary','gameMeta','gameBest','starsShown','store','renderGames',
    '{' + slice('    // a level is passed at its own speed', '  if (courseRun) {') + 'return summary.game')
  const r = game(p, summarize(p.score, 'PLAY'), { rate: 1, threshold: 0.8 }, () => 0, n => n, { set() {} }, () => {})
  assert.equal(r.passed, false)
  assert.equal(r.slow, true)
})

test('metronome and count-in resume follow the same pickup and varying beats as the score', () => {
  const { p } = transport([0.5, 2.495], { sheetBars: [0, 0.5, 2.5, 4.5], sheetBeats: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5.2, 5.75], sheetFirst: 0 })
  const grid = beatGrid(p.song)
  p.setCountIn(4); p.seek(3.2); p.play()
  assert.equal(p.position, grid.bars[2])
  const clicks = metronomeBeats(p.song)
  assert.deepEqual(clicks.map(x => x.t), grid.beats)
  assert.deepEqual(clicks.filter(x => x.accent).map(x => x.t), grid.bars.slice(1))
})

test('TV predicts the final loop wrap on either side of a rounded millisecond', () => {
  for (const duration of [6, 6.0004, 6.0006]) {
    const { p, tick } = transport([5], { duration })
    p.setLoop(5, p.end, true); p.seek(5); p.play(); tick(0.95)
    const m = createTVModel(), clock = { wallMs: 1000, perfMs: 100 }
    applyTVMessage(m, encodeSong(p, { id: 'song', keyCount: 24 }), clock)
    applyTVMessage(m, encodeState(p.snapshot(), { noteLabels: 'off', rev: p.rev, end: p.end, delayMs: 160, wallMs: clock.wallMs }), clock)
    const { target, iteration } = frameClock(m.state, clock.wallMs)
    assert.equal(iteration, 1)
    assert.ok(Math.abs(target - (5 + 6.11 - duration)) < 1e-6)
  }
})

test('missed bar markers are specific to the hand, mode, parts and section', () => {
  const { p, tick } = transport([1, 3], { file: 'example', bars: [0, 2, 4] })
  p.song.notes[1].hand = 'left'
  p.setHandFilter('right'); p.play(); tick(6)
  const range = { from: 0, end: p.end }, spans = barSpans(beatGrid(p.song), range)
  const data = Function('player','song','resultBars','ENOUGH','missedIn','partsSuffix', 'let lastBars=null;' +
    slice('function missedBars(', 'function syncRetryButton(') + ';return {save:r=>lastBars={key:runKey(),r},read:missedBars}')(p, p.song, resultBars, ENOUGH, missedIn, partsSuffix)
  data.save(resultBars(p.score, p.song, range))
  p.restart(false)
  assert.deepEqual(data.read(spans), [1, 0, 0])
  p.setHandFilter('left')
  assert.ok(!data.read(spans)?.some(Boolean))
  p.setHandFilter('right'); p.setMode('PRACTISE')
  assert.ok(!data.read(spans)?.some(Boolean))
  p.setMode('PLAY'); p.song.partRoles = ['right', 'app']
  assert.ok(!data.read(spans)?.some(Boolean))
  p.song.partRoles = null; p.setSection(0, 2)
  assert.ok(!data.read(spans)?.some(Boolean))
})

test('skipping most notes cannot prompt a general timing diagnosis', () => {
  const { p, tick } = transport(Array.from({ length: 48 }, (_, i) => i), { duration: 48 })
  p.seek(36); p.play()
  for (let i = 0; i < 12; i++) { tick(i + 0.05); p.noteOn(60) }
  tick(12.1)
  assert.equal(summarize(p.score).skipped, 36)
  assert.equal(timingOf(p.score), null)
})

test('early Wait hits move the actual recording stop without restarting the audio', () => {
  const { p, ctx, tick } = transport([1, 1, 3])
  p.song.notes[1].pitch = 62
  p.load(p.song)
  p.setMode('PRACTISE'); p.play()
  const timers = new Map(), seeks = [], starts = []
  const el = { paused: true, pause() { this.paused = true }, play() { this.paused = false; starts.push(ctx.currentTime); return Promise.resolve() },
    set currentTime(value) { seeks.push(value) }, get currentTime() { return p.renderPosition() } }
  const audio = readFileSync(new URL('../renderer/audio.js', import.meta.url), 'utf8')
  const media = audio.slice(audio.indexOf('let rec = null'), audio.indexOf('// Forget attached audio')).replaceAll('export ', '')
  const sync = Function('ctx', 'el', 'player', 'setTimeout', 'clearTimeout',
    media + '\nrec = { el }; let recordingEpoch = -1, recordingUntil = null;\n' +
    slice('function syncRecording()', '  if (!hasBacking() || player.epoch === backingEpoch)') + '} return syncRecording')(
      ctx, el, p, (fn, delay) => { timers.set(fn, ctx.currentTime + delay / 1000); return fn }, id => timers.delete(id))
  const stops = () => [...timers.values()].map(t => Math.round(t * 1000) / 1000)
  sync()
  assert.deepEqual(stops(), [11])
  tick(0.94); p.noteOn(60); sync()
  assert.deepEqual(stops(), [11], 'one key of the chord is still due')
  tick(0.96); p.noteOn(62); sync(); sync()
  assert.deepEqual(stops(), [13], 'the old stop timer was replaced')
  assert.deepEqual(starts, [10])
  assert.deepEqual(seeks, [0], 'no audible jump')
  tick(2.95); p.noteOn(60); sync()
  assert.deepEqual(stops(), [16], 'the last note leaves only the song end')
  p.pause(); sync()
  assert.equal(el.paused, true)
  assert.equal(timers.size, 0)
})
