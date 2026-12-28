// Licence check for the Mutopia songs: node scripts/test-song-licences.js
// Every registered piece needs a licence, a typesetter credit, a source page and its file;
// CC BY-SA pieces live only in renderer/songs/mutopia-sa/ (and nothing else does); each piece
// is in the LICENSES/mutopia-songs.md table; the notices page names the licences.
// The Keylight Originals are the files their script writes, are listed in LICENSES/original-songs.md, and nothing else is
// in renderer/songs/ without being in the library.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const root = path.join(__dirname, '..')
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8')
const KNOWN = /^(Public Domain|CC BY 3\.0|CC BY 4\.0|CC BY 2\.5|CC BY-SA (1\.0|2\.0|2\.5|3\.0|4\.0))$/

;(async () => {
  const { MUTOPIA_SONGS, mutopiaCredit } = await import(pathToFileURL(path.join(root, 'renderer/songs-mutopia.js')).href)
  const table = read('LICENSES/mutopia-songs.md')
  const notices = read('THIRD_PARTY_NOTICES.md')
  assert.ok(MUTOPIA_SONGS.length > 0, 'no Mutopia songs registered')
  const ids = new Set(), files = new Set()
  for (const s of MUTOPIA_SONGS) {
    const who = s.id || s.title
    for (const k of ['id', 'title', 'artist', 'composer', 'level', 'licence', 'typesetter', 'source', 'file', 'cover']) assert.ok(s[k], `${who}: missing ${k}`)
    assert.ok(KNOWN.test(s.licence), `${who}: unknown licence ${s.licence}`)
    assert.match(s.source, /^https:\/\/www\.mutopiaproject\.org\/cgibin\/piece-info\.cgi\?id=\d+$/, `${who}: source URL`)
    assert.equal(s.cover, `covers/${s.id}.png`, `${who}: cover convention`)
    assert.ok(!ids.has(s.id) && !files.has(s.file), `${who}: duplicate id or file`)
    ids.add(s.id); files.add(s.file)
    const file = path.join(root, 'renderer/songs', s.file)
    assert.ok(fs.existsSync(file), `${who}: file missing ${s.file}`)
    assert.equal(fs.readFileSync(file).subarray(0, 4).toString('latin1'), 'MThd', `${who}: not a MIDI file`)
    const sa = /^CC BY-SA/.test(s.licence)
    assert.equal(!!s.shareAlike, sa, `${who}: shareAlike flag must match the licence`)
    assert.equal(s.file.startsWith('mutopia-sa/'), sa, `${who}: ${sa ? 'CC BY-SA belongs in mutopia-sa/' : 'only CC BY-SA belongs in mutopia-sa/'}`)
    assert.ok(/^(mutopia|mutopia-sa)\/[\w.-]+\.mid$/.test(s.file), `${who}: file path`)
    const credit = mutopiaCredit(s)
    assert.ok(credit.includes(s.typesetter) && credit.includes(s.licence.replace('Public Domain', 'Public domain')), `${who}: credit line`)
    assert.ok(table.includes(s.source) && table.includes('`' + s.file + '`') && table.includes(s.licence) && table.includes(s.typesetter), `${who}: not in LICENSES/mutopia-songs.md`)
  }
  // no song file sits in the Mutopia folders without being registered
  for (const dir of ['mutopia', 'mutopia-sa']) {
    for (const f of fs.readdirSync(path.join(root, 'renderer/songs', dir))) assert.ok(files.has(dir + '/' + f), `unregistered file ${dir}/${f}`)
  }
  assert.ok(MUTOPIA_SONGS.some((s) => s.shareAlike) && /CC BY-SA/.test(notices) && notices.includes('LICENSES/mutopia-songs.md') && /CC BY 3\.0/.test(notices), 'THIRD_PARTY_NOTICES.md must cover the Mutopia licences')

  // ---- the pieces written for Keylight
  const { ORIGINALS, originalFiles, parseBar } = await import(pathToFileURL(path.join(root, 'tools/songs/originals.mjs')).href)
  const app = read('renderer/app.js'), record = read('LICENSES/original-songs.md')
  const library = app.slice(app.indexOf('const LIBRARY = ['), app.indexOf('...MUTOPIA_SONGS'))
  assert.ok(/Six of the built-in songs, the Keylight Originals/.test(notices) && ORIGINALS.length === 6, 'the desktop notices name the originals')
  assert.match(record, /GPL-3\.0-or-later/); assert.match(record, /AI model/)
  const licences = [
    ['LICENSES/ROLI-Blocks-ISC.txt', '0f79ea06abbc09fc1cb2a60e7a095c5431e6388b8b878cdfcfbe796d3d0f6798'],
    ['LICENSES/Music2MIDI-MIT.txt', '6acd24b76e04cdd3a961d34a4ab97d91702f0ee928e4179812fed5daf1a2c0df']
  ]
  const { createHash } = require('node:crypto')
  for (const [file, hash] of licences) {
    // Match the pinned upstream notices on either Windows or Unix checkouts.
    assert.equal(createHash('sha256').update(read(file).replace(/\r\n/g, '\n')).digest('hex'), hash, file)
    assert.ok(notices.includes(file), file + ' missing from third-party notices')
  }
  const { mountInfoDialogs } = await import(pathToFileURL(path.join(root, 'renderer/info-dialogs.js')).href)
  const priorDocument = globalThis.document
  try {
    for (const licencesBundled of [true, false]) {
      const nodes = { shortcutsDialog: {}, aboutDialog: {}, aboutMusic: {}, aboutVersion: {}, shortcutsAbout: {}, aboutShortcuts: {} }
      globalThis.document = { getElementById: id => nodes[id], addEventListener() {} }
      const songCount = fs.readdirSync(path.join(root, 'renderer/songs')).filter(f => f.endsWith('.xml')).length + MUTOPIA_SONGS.length
      mountInfoDialogs({ version: 'test', songCount, mutopiaCount: MUTOPIA_SONGS.length, licencesBundled })
      const music = nodes.aboutMusic.textContent
      assert.ok(music.includes(songCount) && music.includes(MUTOPIA_SONGS.length))
      assert.match(music, /Keylight Originals/)
      assert.match(music, /Mutopia Project/)
      assert.doesNotMatch(music, /easy songs are public domain/i)
      if (licencesBundled) {
        assert.match(music, /Licences and acknowledgements/)
        assert.doesNotMatch(music, /README|LICENSES\//)
      } else {
        for (const name of ['original-songs', 'mutopia-songs']) assert.ok(music.includes('LICENSES/' + name + '.md'))
      }
    }
  } finally {
    if (priorDocument === undefined) delete globalThis.document
    else globalThis.document = priorDocument
  }
  for (const s of originalFiles()) {
    assert.equal(read('renderer/songs/' + s.file), s.xml, `${s.title}: run node tools/songs/originals.mjs`)
    assert.ok(record.includes(s.title) && record.includes('`' + s.file + '`'), `${s.title}: not in LICENSES/original-songs.md`)
    assert.ok(library.includes(`file: '${s.file}', title: '${s.title}', artist: 'Keylight Originals'`), `${s.title}: not in the library`)
    const pitches = s.bars.flatMap((bar) => parseBar(bar, s.beats).flat()).flatMap((e) => e.pitches.map((p) => p.pitch))
    assert.ok(Math.min(...pitches) >= 48 && Math.max(...pitches) <= 71, `${s.title}: outside C3 to B4`)
    // the hands never cross or want the same key
    for (const bar of s.bars) {
      const [right, left] = parseBar(bar, s.beats)
      for (const r of right) for (const l of left) if (r.at < l.at + l.len && l.at < r.at + r.len) for (const p of r.pitches) for (const q of l.pitches) assert.ok(p.pitch > q.pitch, `${s.title}: hands meet in ${bar}`)
    }
  }
  for (const f of fs.readdirSync(path.join(root, 'renderer/songs')).filter((x) => x.endsWith('.xml'))) assert.ok(library.includes(`'${f}'`), `${f} is not in the library`)
  console.log(`song-licences OK: ${ORIGINALS.length} originals, ${MUTOPIA_SONGS.length} Mutopia songs (${MUTOPIA_SONGS.filter((s) => s.shareAlike).length} share-alike)`)
})().catch((e) => { console.error('song-licences FAIL:', e.message); process.exit(1) })
