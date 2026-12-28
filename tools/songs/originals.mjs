// The Keylight Originals: six short modern pieces written for this app, as data. Writes renderer/songs/original-*.xml.
//   node tools/songs/originals.mjs     then: node tools/songs/durations.mjs, node tools/songs/ranges.mjs, node tools/covers/prints.js
// Who wrote them and under which licence: LICENSES/original-songs.md.
//
// Each bar is "right hand | left hand". A note is PITCH:LENGTH with the length in sixteenths (4 = a quarter note), a chord is
// [C3 G3]:8 and a rest is r:4. Everything stays between C3 and B4, so every piece fits a 24-key keyboard.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repeat = (bars, from, to) => bars.slice(from - 1, to)       // bars counted from 1, `to` included

// ---- Paper Boat Morning: a pop ballad, half notes in the left hand
const boat = [
  'G4:6 E4:2 E4:4 D4:4 | C3:8 G3:8', 'E4:4 G4:8 B4:4 | E3:8 B3:8', 'A4:6 G4:2 F4:4 C4:4 | F3:8 A3:8', 'D4:12 r:4 | G3:8 D3:8',
  'C4:4 E4:4 A4:6 G4:2 | A3:8 E3:8', 'G4:8 E4:4 D4:4 | E3:8 B3:8', 'F4:4 A4:4 G4:4 F4:4 | F3:8 A3:8', 'G4:12 r:4 | G3:8 D3:8',
  'A4:4 A4:2 B4:2 A4:4 E4:4 | A3:8 E3:8', 'F4:8 A4:4 F4:4 | F3:8 A3:8', 'G4:4 G4:2 A4:2 G4:4 E4:4 | C3:8 G3:8', 'D4:8 r:4 D4:4 | G3:8 D3:8',
  'E4:4 A4:4 B4:4 A4:4 | A3:8 E3:8', 'A4:6 G4:2 F4:8 | F3:8 A3:8', 'G4:4 F4:4 E4:4 D4:4 | G3:8 B3:8', 'D4:8 G4:8 | G3:8 D3:8'
]
boat.push(...repeat(boat, 1, 6), 'F4:4 A4:4 G4:4 D4:4 | F3:8 G3:8', 'C4:16 | [C3 G3]:16')

// ---- Last Bus, Light Rain: lo-fi, held seventh chords under short phrases that start after the beat
const bus = [
  'r:4 E4:2 G4:2 A4:4 E4:4 | [F3 A3]:16', 'G4:6 D4:2 D4:8 | [E3 G3]:16', 'r:4 D4:2 F4:2 A4:4 F4:4 | [D3 F3]:16', 'E4:6 B4:2 G4:8 | [C3 G3]:16',
  'r:4 E4:2 G4:2 A4:2 B4:2 A4:4 | [F3 A3]:16', 'G4:6 E4:2 D4:8 | [E3 G3]:16', 'F4:4 E4:4 D4:4 C4:4 | [D3 A3]:16', 'D4:12 r:4 | [G3 B3]:16',
  'C4:4 E4:4 A4:6 G4:2 | [E3 A3]:16', 'G4:4 E4:4 B4:8 | [E3 G3]:16', 'A4:6 G4:2 E4:4 C4:4 | [F3 A3]:16', 'G4:12 r:4 | [C3 G3]:16',
  'C4:4 E4:4 A4:6 B4:2 | [E3 A3]:16', 'B4:4 G4:4 E4:8 | [E3 G3]:16', 'F4:4 A4:4 G4:4 F4:4 | [D3 A3]:16', 'E4:12 r:4 | [E3 G#3]:16'
]
bus.push(...repeat(bus, 1, 7), 'C4:16 | [C3 G3]:16')

// ---- Lantern Waltz: bass note, then two soft chords
const lantern = [
  'D4:4 G4:4 B4:4 | D3:4 [G3 B3]:4 [G3 B3]:4', 'A4:8 G4:4 | D3:4 [G3 B3]:4 [G3 B3]:4', 'E4:4 G4:4 A4:4 | C3:4 [E3 G3]:4 [E3 G3]:4', 'F#4:12 | D3:4 [F#3 A3]:4 [F#3 A3]:4',
  'G4:4 B4:4 A4:4 | E3:4 [G3 B3]:4 [G3 B3]:4', 'G4:8 E4:4 | C3:4 [E3 G3]:4 [E3 G3]:4', 'A4:4 F#4:4 E4:4 | D3:4 [F#3 A3]:4 [F#3 A3]:4', 'D4:8 r:4 | D3:4 [G3 B3]:4 [G3 B3]:4'
]
lantern.push(...repeat(lantern, 1, 6), 'D4:4 E4:4 F#4:4 | D3:4 [F#3 A3]:4 [F#3 A3]:4', 'G4:8 r:4 | D3:4 [G3 B3]:4 [G3 B3]:4',
  'B4:8 A4:4 | E3:4 [G3 B3]:4 [G3 B3]:4', 'A4:4 G4:4 E4:4 | C3:4 [E3 A3]:4 [E3 A3]:4', 'G4:8 E4:4 | C3:4 [E3 G3]:4 [E3 G3]:4', 'D4:12 | D3:4 [G3 B3]:4 [G3 B3]:4',
  'B4:4 A4:4 G4:4 | E3:4 [G3 B3]:4 [G3 B3]:4', 'A4:4 E4:4 C4:4 | C3:4 [E3 A3]:4 [E3 A3]:4', 'D4:4 F#4:4 A4:4 | D3:4 [F#3 A3]:4 [F#3 A3]:4', 'A4:8 r:4 | D3:4 [F#3 A3]:4 r:4',
  ...repeat(lantern, 1, 6), 'A4:4 F#4:4 D4:4 | D3:4 [F#3 A3]:4 [F#3 A3]:4', 'G4:12 | [G3 B3]:12')

// ---- Arcade at Dusk: synth-pop, steady eighths in the left hand
const eighths = (low, high) => `${low}:2 ${high}:2 `.repeat(4).trim()
const arcade = [
  'A4:4 F4:2 G4:2 A4:4 D4:4 | ' + eighths('D3', 'A3'), 'Bb4:6 A4:2 G4:4 F4:4 | ' + eighths('F3', 'Bb3'), 'A4:4 G4:2 F4:2 C4:8 | ' + eighths('F3', 'A3'), 'E4:4 F4:4 G4:8 | ' + eighths('C3', 'G3'),
  'A4:4 F4:2 G4:2 A4:2 A4:2 D4:4 | ' + eighths('D3', 'A3'), 'Bb4:6 A4:2 F4:4 D4:4 | ' + eighths('F3', 'Bb3'), 'C4:4 F4:4 A4:4 G4:4 | ' + eighths('F3', 'A3'), 'G4:12 r:4 | ' + eighths('C3', 'G3'),
  'G4:2 G4:2 r:2 Bb4:2 A4:4 G4:4 | ' + eighths('D3', 'G3'), 'A4:4 F4:4 D4:8 | ' + eighths('D3', 'A3'), 'F4:2 F4:2 r:2 A4:2 G4:4 F4:4 | ' + eighths('F3', 'Bb3'), 'G4:4 E4:4 C4:8 | ' + eighths('C3', 'G3'),
  'G4:2 G4:2 r:2 Bb4:2 A4:4 G4:4 | ' + eighths('D3', 'G3'), 'F4:4 A4:4 D4:8 | ' + eighths('D3', 'A3'), 'D4:4 F4:4 G4:4 A4:4 | ' + eighths('F3', 'Bb3'), 'G4:12 r:4 | ' + eighths('C3', 'G3')
]
arcade.push(...repeat(arcade, 1, 6), 'C4:4 F4:4 E4:4 G4:4 | ' + eighths('C3', 'G3'), 'F4:16 | [F3 A3]:16')

// ---- Snow on the Platform: film style, rolling chords under long notes
const roll = (a, b, c) => `${a}:2 ${b}:2 ${c}:2 ${b}:2 `.repeat(2).trim()
const AM = roll('C3', 'E3', 'A3'), F = roll('C3', 'F3', 'A3'), C = roll('C3', 'E3', 'G3'), G = roll('D3', 'G3', 'B3'), DM = roll('D3', 'F3', 'A3'), E = roll('E3', 'G#3', 'B3')
const snow = [
  'E4:12 D4:2 C4:2 | ' + AM, 'F4:12 E4:4 | ' + F, 'G4:12 F4:2 E4:2 | ' + C, 'D4:16 | ' + G,
  'A4:12 G4:2 E4:2 | ' + AM, 'A4:8 F4:8 | ' + F, 'F4:6 E4:2 D4:4 F4:4 | ' + DM, 'E4:16 | ' + E,
  'A4:8 B4:4 A4:4 | ' + F, 'B4:12 G4:4 | ' + G, 'A4:6 B4:2 A4:4 E4:4 | ' + AM, 'G4:16 | ' + C,
  'A4:8 G4:4 F4:4 | ' + F, 'F4:8 E4:4 D4:4 | ' + DM, 'E4:8 G#4:8 | ' + E, 'B4:12 r:4 | ' + E
]
snow.push(...repeat(snow, 1, 6), 'D4:8 E4:8 | ' + G, 'A4:16 | C3:2 E3:2 A3:12')

// ---- Kettle Blues: two times round a twelve-bar blues
const C7 = '[C3 G3]:4 [C3 A3]:4 [E3 Bb3]:4 [C3 A3]:4', F7 = '[F3 A3]:4 [F3 A3]:4 [Eb3 A3]:4 [Eb3 A3]:4', G7 = '[G3 B3]:4 [G3 B3]:4 [F3 B3]:4 [F3 B3]:4'
const kettle = [
  'r:2 G4:2 A4:2 G4:2 E4:4 C4:4 | ' + C7, 'r:2 A4:2 G4:2 F4:2 Eb4:4 C4:4 | ' + F7, 'r:2 G4:2 A4:2 G4:2 Bb4:4 G4:4 | ' + C7, 'E4:4 C4:4 r:8 | ' + C7,
  'A4:4 A4:2 G4:2 F4:4 Eb4:4 | ' + F7, 'C4:4 Eb4:4 F4:8 | ' + F7, 'G4:2 E4:2 r:2 G4:2 A4:4 G4:4 | ' + C7, 'E4:12 r:4 | ' + C7,
  'D4:4 G4:4 B4:4 A4:2 G4:2 | ' + G7, 'A4:4 G4:2 F4:2 Eb4:4 C4:4 | ' + F7, 'E4:2 G4:2 r:2 E4:2 D4:4 C4:4 | ' + C7, 'D4:4 F4:4 G4:8 | ' + G7,
  'C4:2 Eb4:2 E4:2 G4:2 A4:4 G4:4 | ' + C7, 'C4:2 Eb4:2 F4:2 A4:2 G4:4 F4:4 | ' + F7, 'C4:2 Eb4:2 E4:2 G4:2 Bb4:4 A4:4 | ' + C7, 'G4:12 r:4 | ' + C7
]
kettle.push(...repeat(kettle, 5, 6), 'G4:2 E4:2 r:2 G4:2 Bb4:4 A4:4 | ' + C7, 'G4:8 E4:8 | ' + C7, ...repeat(kettle, 9, 10), 'E4:4 Eb4:2 D4:2 C4:4 G4:4 | ' + C7, 'C4:16 | [C3 G3]:16')

export const ORIGINALS = [
  { file: 'original-paper-boat-morning.xml', title: 'Paper Boat Morning', style: 'pop ballad', key: 0, mode: 'major', beats: 4, tempo: 76, bars: boat },
  { file: 'original-last-bus-light-rain.xml', title: 'Last Bus, Light Rain', style: 'lo-fi', key: 0, mode: 'major', beats: 4, tempo: 72, bars: bus },
  { file: 'original-lantern-waltz.xml', title: 'Lantern Waltz', style: 'waltz', key: 1, mode: 'major', beats: 3, tempo: 126, bars: lantern },
  { file: 'original-arcade-at-dusk.xml', title: 'Arcade at Dusk', style: 'synth-pop', key: -1, mode: 'minor', beats: 4, tempo: 108, bars: arcade },
  { file: 'original-snow-on-the-platform.xml', title: 'Snow on the Platform', style: 'film music', key: 0, mode: 'minor', beats: 4, tempo: 84, bars: snow },
  { file: 'original-kettle-blues.xml', title: 'Kettle Blues', style: 'blues', key: 0, mode: 'major', beats: 4, tempo: 104, bars: kettle }
]

const TYPES = { 1: ['16th'], 2: ['eighth'], 3: ['eighth', 1], 4: ['quarter'], 6: ['quarter', 1], 8: ['half'], 12: ['half', 1], 16: ['whole'] }
const SEMI = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
export function parseBar(text, beats) {
  return text.split(' | ').map((hand) => {
    const events = []
    let at = 0
    for (const [, chord, note, len] of hand.matchAll(/(?:\[([^\]]+)\]|([A-Gr][#b]?\d?)):(\d+)/g)) {
      const pitches = (chord ? chord.split(' ') : note === 'r' ? [] : [note]).map((name) => {
        const [, step, sign, octave] = /^([A-G])([#b]?)(\d)$/.exec(name), alter = sign === '#' ? 1 : sign === 'b' ? -1 : 0
        return { step, alter, octave: Number(octave), pitch: 12 * (Number(octave) + 1) + SEMI[step] + alter }
      })
      if (!TYPES[len]) throw new Error('no single note value for ' + len + ' in: ' + text)
      events.push({ at, len: Number(len), pitches })
      at += Number(len)
    }
    if (at !== beats * 4) throw new Error('a bar of ' + at + ' sixteenths: ' + text)
    return events
  })
}

function xml(song) {
  const note = (e, staff) => {
    const [type, dot] = TYPES[e.len], tail = `<duration>${e.len}</duration><voice>${staff}</voice><type>${type}</type>${dot ? '<dot/>' : ''}<staff>${staff}</staff>`
    if (!e.pitches.length) return `   <note><rest/>${tail}</note>`
    return e.pitches.map((p, i) => `   <note>${i ? '<chord/>' : ''}<pitch><step>${p.step}</step>${p.alter ? `<alter>${p.alter}</alter>` : ''}<octave>${p.octave}</octave></pitch>${tail}</note>`).join('\n')
  }
  const measures = song.bars.map((text, i) => {
    const [right, left] = parseBar(text, song.beats)
    const first = i ? '' : `   <attributes><divisions>4</divisions><key><fifths>${song.key}</fifths><mode>${song.mode}</mode></key><time><beats>${song.beats}</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>
   <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${song.tempo}</per-minute></metronome></direction-type><staff>1</staff><sound tempo="${song.tempo}"/></direction>
`
    return `  <measure number="${i + 1}">\n${first}${right.map((e) => note(e, 1)).join('\n')}\n   <backup><duration>${song.beats * 4}</duration></backup>\n${left.map((e) => note(e, 2)).join('\n')}\n  </measure>`
  })
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<!--
  ${song.title} (${song.style}). An original piece written for Keylight, not an arrangement: see LICENSES/original-songs.md.
  ${song.beats}/4, quarter = ${song.tempo}, ${song.bars.length} bars. Every note is in C3-B4. Written by tools/songs/originals.mjs: do not edit by hand.
-->
<score-partwise version="3.1">
 <work><work-title>${song.title}</work-title></work>
 <identification><creator type="composer">Keylight Originals</creator><rights>GPL-3.0-or-later, like the rest of Keylight</rights></identification>
 <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
 <part id="P1">
${measures.join('\n')}
 </part>
</score-partwise>
`
}
export const originalFiles = () => ORIGINALS.map((song) => ({ ...song, xml: xml(song) }))

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'renderer', 'songs')
  for (const song of originalFiles()) fs.writeFileSync(path.join(dir, song.file), song.xml)
  console.log(`originals: ${ORIGINALS.length} songs`)
}
