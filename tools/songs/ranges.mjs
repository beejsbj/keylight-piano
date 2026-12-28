// Writes renderer/song-ranges.js: the lowest and highest note of every built-in song, for the "Fits my keyboard" filter.
//   node tools/songs/ranges.mjs        (run it after adding or changing a song; scripts/test-song-fit.js checks it is current)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseMidi } from '../../renderer/smf.js'
import { rangeOf } from '../../renderer/song-fit.js'
import { MUTOPIA_SONGS } from '../../renderer/songs-mutopia.js'

const songs = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'renderer', 'songs')
const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

export function measureRanges() {
  const out = {}
  for (const file of fs.readdirSync(songs).filter((f) => f.endsWith('.xml')).sort()) {
    const xml = fs.readFileSync(path.join(songs, file), 'utf8')
    if (/<transpose>/.test(xml)) throw new Error(file + ': transposing parts are not read here')
    const notes = [...xml.matchAll(/<pitch>\s*<step>([A-G])<\/step>\s*(?:<alter>(-?\d+)<\/alter>\s*)?<octave>(\d)<\/octave>/g)]
      .map(([, step, alter, octave]) => ({ pitch: 12 * (Number(octave) + 1) + STEP[step] + Number(alter || 0) }))
    if (notes.length !== xml.split('<pitch>').length - 1) throw new Error(file + ': a pitch could not be read')
    out[file] = rangeOf(notes)
  }
  for (const s of MUTOPIA_SONGS) {
    const bytes = fs.readFileSync(path.join(songs, s.file))
    out[s.file] = rangeOf(parseMidi(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)).notes)
  }
  for (const [file, r] of Object.entries(out)) if (!r) throw new Error('no notes in ' + file)
  return out
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const all = Object.entries(measureRanges()).map(([file, [low, high]]) => `'${file}': [${low}, ${high}]`), lines = []
  for (let i = 0; i < all.length; i += 3) lines.push('  ' + all.slice(i, i + 3).join(', '))
  fs.writeFileSync(path.join(songs, '..', 'song-ranges.js'), `// Lowest and highest note (MIDI numbers) of each built-in song, for the "Fits my keyboard" filter (song-fit.js).
// Written by tools/songs/ranges.mjs: do not edit by hand.
export const SONG_RANGES = {
${lines.join(',\n')}
}
`)
  console.log(`ranges: ${all.length} songs`)
}
