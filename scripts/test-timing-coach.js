// Your timing in the results (timing-coach.js): what is stored per note, the line it becomes, and the bars it picks. Pure logic, plain Node.
import assert from 'node:assert/strict'
import { carryOver, createScore, judgeHit, markHit, resetExpected, summarize, tickMisses } from '../renderer/scoring.js'
import { Player } from '../renderer/player.js'
import { coachRate, timingOf, timingText, weakSpan, TIMING_MIN } from '../renderer/timing-coach.js'

// eight bars of four beats at 120, left hand on beats 1 and 3
const song = { tempo: 120, timeSignature: { beats: 4, beatType: 4 }, duration: 16, bars: Array.from({ length: 8 }, (_, i) => i * 2) }
const notes = Array.from({ length: 32 }, (_, i) => ({ pitch: 60 + (i % 5), start: i * 0.5, dur: 0.4, hand: i % 2 ? 'right' : 'left' }))
const range = { from: 0, end: 16 }
// play every note `off(note, i)` real ms from its place (null: not played) at a speed
function run(off, rate = 1, list = notes) {
  const score = createScore(list)
  list.forEach((n, i) => { const ms = off(n, i); tickMisses(score, n.start - 0.01); if (ms != null) assert(judgeHit(score, n.pitch, n.start + (ms / 1000) * rate, rate), 'played ' + i) })
  tickMisses(score)
  return score
}
const line = (off, rate) => timingText(timingOf(run(off, rate)))
const wobble = (i, by) => (i % 4 < 2 ? by : -by)

// what is stored
{
  const slow = run(() => 100, 0.5)
  assert(slow.expected.every((e) => Math.abs(e.ms - 100) < 1e-6), 'real time, not song time')
  assert.equal(slow.good, 32, 'the windows still count in song time: 100 ms at half speed is 50 ms of the song')
  const kept = carryOver(slow, notes.slice(0, 20))
  assert(kept.expected.every((e) => Math.abs(e.ms - 100) < 1e-6), 'kept when the hand or the octave changes')
  resetExpected(kept, kept.expected[0])
  assert(!('ms' in kept.expected[0]), 'gone when a loop plays the note again')
  assert.deepEqual(summarize(run(() => 0)), summarize(run(() => 0, 0.5)), 'the summary is what it was')
  const waited = createScore(notes); for (const n of notes) markHit(waited, n, 0.2)
  assert.equal(timingOf(waited), null, 'notes found while the song waited have no timing')
}
// the line
assert.equal(timingOf(run((n, i) => (i < TIMING_MIN - 1 ? 0 : null))), null, 'too few notes: nothing is said')
assert.equal(timingText(null), '')
assert.match(line((n, i) => wobble(i, 10)), /even and on the beat/)
assert.match(line((n, i) => -45 + wobble(i, 40)), /^You play about 45 ms early\.$/)
assert.match(line((n, i) => 60 + wobble(i, 35)), /^You play about 60 ms late\.$/, 'late but not even: not blamed on the sound')
assert.match(line(() => 60), /^You play about 60 ms late\. It is very even, so it may be sound delay/)
assert.doesNotMatch(line(() => -60), /delay/, 'sound delay never makes you early')
assert.doesNotMatch(line(() => 25), /delay/, 'a small gap is not blamed on the sound')
assert.match(line((n, i) => wobble(i, 35)), /^You are close to the beat overall, but some notes are off by about 35 ms\.$/)
{ // a second group of notes far out: the number is theirs, not the limit it was judged by (from the review)
  const said = line((n, i) => (i % 24 < 13 ? 4 : 121)), ms = +said.match(/off by about (\d+) ms/)?.[1]
  assert(ms >= 110 && ms <= 125, said)
}
assert.match(line((n, i) => wobble(i, 60)), /^Some notes come early and others late, often by about 60 ms\.$/)
assert.match(line((n) => (n.hand === 'left' ? -70 : -20)), /^Your left hand plays about 70 ms early\. Your other hand is closer to the beat\.$/)
assert.match(line((n) => (n.hand === 'left' ? 5 : 60)), /^Your right hand plays about 60 ms late\./)
assert.match(line((n) => (n.hand === 'left' ? -40 : 45)), /left hand plays about 40 ms early and your right hand about 45 ms late/, 'hands that cancel out are not called on the beat')
assert.match(line(() => 100, 0.5), /about 100 ms late/, 'a slow run reads in real time')
// two habits at once are not one habit, and praise needs notes to stand on (both cases from the review)
const two = (i) => (i % 24 < 13 ? 65 : -112)
assert.match(line((n, i) => two(i * 5)), /^Some notes come early and others late, often by about \d+ ms\.$/)
assert.doesNotMatch(line((n, i) => two(i * 5)), /even|delay/)
assert.equal(line((n, i) => (i < 12 ? 0 : null)), '', 'most notes missed: no word about timing')
assert.match(line((n, i) => (i % 3 ? 0 : null)), /^On the notes you hit, your timing is mostly even and on the beat\.$/)
assert.doesNotMatch(line((n, i) => (i % 10 === 0 ? -140 : 0)), /about 0/)
assert.doesNotMatch(line((n, i) => (i % 3 === 0 ? 120 : 0)), /even and on the beat/, 'a third of the notes far out is not even playing')
// one hand only: the other is not mentioned
assert.doesNotMatch(timingText(timingOf(run(() => -50, 1, notes.filter((n) => n.hand === 'right')))), /hand/)

// the bars
const bars = (score, s = song, r = range) => weakSpan(score, s, r)
assert.equal(bars(run(() => 5)), null, 'nothing stands out')
assert.equal(bars(run(() => 100)), null, 'a steady delay is not a weak bar')
{
  const w = bars(run((n, i) => (i >= 16 && i < 28 ? (i % 2 ? 120 : -120) : 0)))
  assert.deepEqual([w.a, w.b, w.bars], [6, 14, [4, 7]], 'bars 5 to 7 with the bar before as a run-up')
  assert.equal(w.missed, 0)
  assert.equal(bars(run((n, i) => (i >= 8 && i < 24 ? null : 0))).missed, 1, 'notes that were not found, told apart from notes off the beat')
  assert.deepEqual(bars(run((n, i) => (i >= 8 && i < 24 ? null : 0))).bars, [3, 6], 'missed bars count, and a span starts on any bar')
  assert.equal(bars(run((n, i) => (i === 9 ? null : 0))), null, 'one slip is not a weak stretch')
}
// what is counted is what the loop plays: a note a hair before its bar line is in, and a player given the loop asks for all of them
{
  const early = notes.map((n) => (n.start === 4 ? { ...n, start: 3.99 } : n))
  const score = run((n, i) => (i >= 8 && i < 14 ? 120 * (i % 2 ? 1 : -1) : 0), 1, early), w = bars(score)
  assert(score.expected.filter((e) => Math.abs(e.ms) > 100).every((e) => e.start >= w.a - 1e-4 && e.start < w.b - 1e-4), JSON.stringify(w))
}
{
  // ten notes, all late by the same: no habit to measure from, so no "weak" bars; and a song too short to loop
  assert.equal(bars(run((n, i) => (i < 10 ? 60 : null), 1, notes.slice(0, 10))), null)
  const tiny = notes.slice(0, 16).map((n, i) => ({ ...n, start: i * 0.02 }))
  assert.equal(weakSpan(run((n, i) => (i % 2 ? 100 : -100), 1, tiny), { tempo: 120, duration: 0.35 }, { from: 0, end: 0.35 }), null)
}
{
  // the longest song an editor allows is still quick to look through
  const many = Array.from({ length: 100000 }, (_, i) => ({ pitch: 60, start: i * 0.144, dur: 0.1, hand: 'right' })), big = createScore(many)
  big.expected.forEach((e, i) => { e.state = 'hit'; e.kind = 'good'; e.ms = i % 2 ? 60 : -60 })
  const t0 = performance.now(); weakSpan(big, { tempo: 120, duration: 14400 }, { from: 0, end: 14400 }); timingOf(big)
  assert(performance.now() - t0 < 1000, 'took ' + Math.round(performance.now() - t0) + ' ms')
}
// the first pass of a loop starts at the loop, count-in and all, not at the bar line the song's tempo suggests
{
  const clock = { currentTime: 0 }, p = new Player({ getCtx: () => clock })
  p.windowKeys = 88; p.load({ notes, tempo: 100, duration: 16, timeSignature: { beats: 4, beatType: 4 } }, 21)
  p.setMode('PLAY'); p.setCountIn(4); p.seek(6); p.setLoop(6, 14, true); p.play()
  assert.equal(p._anchorPos, 6); assert(p._countInUntil > 0, 'and it still counts in')
  p.pause(); p.seek(13); p.play(); assert(p._anchorPos >= 6 && p._anchorPos < 13, 'a resume inside the loop still steps back to its bar')
  p.pause(); p.setLoop(6, 14, false); p.seek(6); p.play(); assert(p._anchorPos < 6, 'without a loop: back to the bar line, as before')
}
// a pickup is bar 0, as the sheet counts it
assert.deepEqual(bars(run((n, i) => (i < 16 ? null : 0)), { ...song, bars: undefined, sheetBars: song.bars, sheetBeats: notes.map((n) => n.start), sheetFirst: 0 }).bars, [0, 3])
// no counted bars: seconds, and no bar numbers
{
  const w = bars(run((n, i) => (i >= 16 ? null : 0)), { tempo: 120, duration: 16 })
  assert.equal(w.bars, null); assert.deepEqual([w.a, w.b], [8, 16])
}
// only the part that was played, and never outside it
{
  const w = bars(run((n, i) => (i >= 12 ? null : 0)), song, { from: 5, end: 11 })
  assert(w.a >= 5 && w.b <= 11 + 1e-9, JSON.stringify(w))
}
// a song shorter than four bars is one span
assert.deepEqual(bars(run((n, i) => (i % 3 ? 0 : null), 1, notes.slice(0, 24).map((n) => ({ ...n, start: n.start / 3 }))), { ...song, duration: 4, bars: [0, 2] }, { from: 0, end: 4 }).bars, [1, 2])
// notes left out by a jump say nothing
{ const s = run(() => 0); for (const e of s.expected.slice(8)) { e.state = 'skipped'; delete e.ms } assert.equal(bars(s), null) }

// the speed
assert.deepEqual([1.5, 1, 0.9, 0.75, 0.5, 0.4].map((r) => coachRate(r)), [1.2, 0.8, 0.7, 0.6, 0.5, 0.4])
assert.equal(coachRate(0.4, true), 0.5, 'a recording is silent below half speed')
console.log('timing coach ok')
