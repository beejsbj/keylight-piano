// Which part of an added song each hand plays (renderer/song-parts.js), and everything the choice touches: the player, the
// results' storage keys, saving and backups. node scripts/test-song-parts.js
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const root = path.join(__dirname, '..', 'renderer')
const load = (f) => import(pathToFileURL(path.join(root, f)).href)

;(async () => {
  const P = await load('song-parts.js')
  const { Player } = await load('player.js')
  const { importedRecord } = await load('importer.js')
  const { removedSongKeys } = await load('practice-bests.js')
  const { NoteDraft } = await load('editor-model.js')
  const B = await load('backup-format.js')

  // a small band: melody, piano in both hands, bass, strings; one part that plays nothing
  const n = (part, pitch, start, hand = 'right') => ({ part, pitch, start, dur: 0.5, vel: 90, hand })
  const parts = ['Melody', 'Piano', '', 'Strings', 'Empty'].map((name, index) => ({ index, name, channel: index, program: [73, 0, 33, 48, 0][index], noteCount: 2, low: 0, high: 127, hand: 'right' }))
  const song = (extra = {}) => ({
    id: 'band', title: 'Band', duration: 4, tempo: 120, source: 'score', parts,
    notes: [n(0, 72, 0), n(1, 64, 0), n(1, 48, 0, 'left'), n(2, 36, 0, 'left'), n(3, 67, 1), n(3, 55, 1), n(0, 74, 1), n(2, 38, 1, 'left')], ...extra
  })

  // ---- the parts of a song
  const list = P.songParts(song())
  assert.deepEqual(list.map((p) => [p.name, p.instrument, p.count, p.low, p.high, p.role]), [
    ['Melody', 'Flute or pipe', 2, 72, 74, 'right'], ['Piano', 'Piano', 2, 48, 64, 'both'], ['', 'Bass', 2, 36, 38, 'left'], ['Strings', 'Ensemble or choir', 2, 55, 67, 'right'], ['Empty', 'Piano', 0, 127, 0, 'right']])
  assert.deepEqual(P.songParts(song({ parts: parts.slice(0, 1) })), [], 'one part: nothing to choose')
  assert.deepEqual(P.songParts(song({ parts: null })), [])
  assert.deepEqual(P.songParts(song({ notes: song().notes.map(({ part, ...x }) => x) })), [], 'an early import that did not keep its parts')
  assert.deepEqual(P.songParts(song({ notes: [n(0, 60, 0), n(0, 62, 1)] })), [], 'only one part has notes')
  assert.deepEqual(P.songParts(null), [])

  // ---- what may be stored
  const roles = ['right', 'app', 'left', 'off', 'right']
  assert.deepEqual(P.cleanPartRoles(roles, song()), roles)
  assert.equal(P.cleanPartRoles(['right', 'both', 'left', 'right', 'off'], song()), null, 'the file\'s own choice is no choice (an empty part does not count)')
  assert.equal(P.cleanPartRoles(['app', 'off', 'app', 'off', 'right'], song()), null, 'a hand needs something to play')
  for (const bad of [null, 'right', ['right'], ['right', 'app', 'left', 'off', 'drums'], [...roles, 'off']]) assert.equal(P.cleanPartRoles(bad, song()), null)

  // ---- applying it
  const plain = song(), as = P.applyPartRoles(plain)
  assert.equal(as.notes, plain.notes, 'no choice: the very notes that were stored'); assert.equal(as.appNotes, null)
  const stored = song({ partRoles: roles }), before = JSON.stringify(stored)
  const now = P.applyPartRoles(stored)
  assert.deepEqual(now.notes.map((x) => [x.part, x.pitch, x.hand]), [[0, 72, 'right'], [2, 36, 'left'], [0, 74, 'right'], [2, 38, 'left']])
  assert.deepEqual(now.appNotes.map((x) => [x.part, x.pitch]), [[1, 64], [1, 48]])
  assert.equal(JSON.stringify(stored), before, 'the stored song is left as it was')
  assert.ok(now.notes.every((x) => x.finger >= 1 && x.finger <= 5), 'finger numbers for the new hands')
  const split = P.applyPartRoles(song({ partRoles: ['off', 'both', 'off', 'both', 'right'] })).notes
  assert.deepEqual(split.map((x) => [x.pitch, x.hand]), [[64, 'right'], [48, 'left'], [67, 'right'], [55, 'left']], 'both: the file\'s hands, or split at middle C')
  assert.deepEqual(P.applyPartRoles(song({ partRoles: ['left', 'off', 'right', 'off', 'right'] })).notes.map((x) => x.hand), ['left', 'right', 'left', 'right'], 'hands can be swapped')
  // printed finger numbers stay with a hand that plays what it did
  const printed = song({ partRoles: ['app', 'right', 'left', 'off', 'right'] }); printed.notes.forEach((x) => { x.finger = 2 })
  const kept = P.applyPartRoles({ ...song({ partRoles: ['app', 'off', 'left', 'right', 'right'] }), notes: [n(2, 36, 0, 'left'), n(0, 72, 0), n(3, 60, 0)].map((x) => ({ ...x, finger: 4 })) })
  assert.equal(kept.notes.find((x) => x.hand === 'left').finger, 4)
  // a note added in the editor has no part: it stays with its hand
  const added = P.applyPartRoles(song({ partRoles: roles, notes: [...song().notes, { pitch: 50, start: 2, dur: 0.5, vel: 90, hand: 'left' }] }))
  assert.equal(added.notes.at(-1).hand, 'left'); assert.equal(added.notes.length, 5)

  // ---- the player: the app's parts are heard, never asked for
  const play = (rec) => { const { notes, appNotes } = P.applyPartRoles(rec); const p = new Player({ getCtx: () => null }); p.windowKeys = 88; p.load({ ...rec, notes, appNotes }, 21); return p }
  const p = play(stored)
  assert.deepEqual(p.playableNotes().map((x) => x.part), [0, 2, 0, 2])
  assert.deepEqual(p.accompanimentNotes().map((x) => x.pitch), [64, 48])
  assert.equal(p.accompanimentNotes(), p.accompanimentNotes(), 'the same list until something changes')
  assert.equal(p.score.expected.length, 4, 'and never judged')
  p.setHandFilter('left')
  assert.deepEqual(p.accompanimentNotes().map((x) => x.pitch), [72, 64, 48, 74], 'the other hand and the app\'s parts, in order')
  assert.deepEqual(p.everyNote().map((x) => x.pitch).sort(), [36, 38, 48, 64, 72, 74], 'Watch plays all but what is off')
  assert.deepEqual(play(song()).accompanimentNotes(), [])
  assert.equal(play(song()).everyNote().length, 8)

  // ---- results of one choice are kept apart, and those from before stay where they are
  assert.equal(P.partsSuffix(null), '')
  const suffix = P.partsSuffix(roles)
  assert.match(suffix, /^\.parts-v1\.[0-9a-f]{8}$/)
  const all = new Set()
  for (const a of P.PART_ROLES) for (const b of P.PART_ROLES) for (const c of P.PART_ROLES) for (const d of P.PART_ROLES) all.add(P.partsSuffix([a, b, c, d]))
  assert.equal(all.size, 625, 'no two choices share a key')
  const f = 'imported:band', keys = ['lumi.best.' + f, 'lumi.best.' + f + suffix, 'lumi.bestctx.' + f + suffix, 'lumi.guided.session.' + f + suffix, 'lumi.best.imported:band2' + suffix, 'lumi.guided.session.imported:band2' + suffix]
  assert.deepEqual(removedSongKeys(keys, f), keys.slice(0, 4), 'removing the song removes them, and only them')

  // ---- saving, editing, backing up
  assert.deepEqual(importedRecord(stored).partRoles, roles)
  assert.equal(importedRecord(song()).partRoles, null)
  assert.equal(importedRecord(song({ partRoles: ['x'] })).partRoles, null)
  const draft = new NoteDraft({ ...importedRecord(stored), importedId: 'band' })
  draft.remove(draft.notes[0].key)
  assert.deepEqual(importedRecord(draft.build().song).partRoles, roles, 'editing notes keeps the choice')
  const only = new NoteDraft({ ...importedRecord(song({ partRoles: ['right', 'app', 'off', 'off', 'right'] })), importedId: 'band' })
  for (const note of only.notes.filter((x) => x.part === 0)) only.remove(note.key)
  assert.equal(importedRecord(only.build().song).partRoles, null, 'unless no hand has anything left to play')
  const memory = (o = {}) => { const m = new Map(Object.entries(o)); return { get length() { return m.size }, key: (i) => [...m.keys()][i], getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) } }
  const key = 'lumi.best.' + f + suffix
  const made = await B.createBackup({ songs: [importedRecord(stored)], storage: memory({ [key]: '4' }) })
  const back = await B.readBackup(made.blob || made)
  assert.deepEqual(back.songs[0].partRoles, roles)
  assert.equal(back.storage[key], '4')

  // ---- two parts on one key
  const { RollModel } = await load('roll-model.js')
  const unison = song({ partRoles: ['right', 'app', 'off', 'off', 'right'], notes: [n(0, 72, 0), n(1, 72, 0), n(1, 72, 0.2), n(1, 60, 1), n(0, 76, 2)] })
  const roll = new RollModel({ ...importedRecord(unison), importedId: 'band' })
  roll.addNote(50, 3, 0.5, 'left')
  assert.deepEqual(roll.notes.filter((x) => x.pitch === 72).map((x) => x.part), [0, 1, 1], 'an edit elsewhere never takes a note from another part')
  assert.equal(roll.notes.find((x) => x.part === 1 && x.start === 0).dur, 0.2, 'inside a part overlaps are still cut')
  const single = new RollModel({ importedId: 'x', tempo: 120, duration: 4, notes: [n(0, 60, 0), n(0, 64, 1)] })
  single.addNote(60, 0, 0.5, 'right')
  assert.equal(single.notes.filter((x) => x.pitch === 60).length, 1, 'a song of one part keeps the old rule, also for a note without a part')
  const both = P.applyPartRoles({ ...unison, partRoles: ['right', 'left', 'off', 'off', 'right'] })
  assert.deepEqual(both.notes.map((x) => [x.pitch, x.start]), [[72, 0], [72, 0.2], [60, 1], [76, 2]], 'one key cannot be pressed twice at once')
  assert.deepEqual(both.appNotes.map((x) => x.part), [1], 'the app plays the double')

  {
    // the same moment is a distance, not a slot on a clock
    const near = (a, b) => P.applyPartRoles({ ...unison, partRoles: ['right', 'left', 'off', 'off', 'right'], notes: [n(0, 60, a), n(1, 60, b), n(0, 76, 2)] }).notes.length
    assert.equal(near(0.009, 0.011), 2); assert.equal(near(0.011, 0.029), 2); assert.equal(near(0.011, 0.033), 3); assert.equal(near(0.02, 0), 2, 'whichever part is first')
  }

  // ---- hands set in the editor count
  const edit = (roles, change) => {
    const before = importedRecord(song({ partRoles: roles }))
    const d = new NoteDraft({ ...P.forEditing(before), importedId: 'band' })
    change(d)
    const out = importedRecord(P.afterEditing(d.build().song, before))
    assert.ok(out.notes.every((x) => !('fileHand' in x)), 'the helper field is never stored')
    return { out, seen: d.notes, hands: P.applyPartRoles(out).notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch).map((x) => [x.pitch, x.hand]) }
  }
  const pick = (d, pitch) => d.notes.find((x) => x.pitch === pitch).key
  {
    const r = edit(['left', 'app', 'off', 'off', 'right'], (d) => {
      for (const note of [...d.notes]) if (note.part !== 0) d.remove(note.key)
    })
    assert.equal(r.out.partRoles, null)
    assert.deepEqual(r.hands.map(([, hand]) => hand), ['left', 'left'], 'a single remaining part keeps the chosen hand')
  }
  {
    const r = edit(['left', 'app', 'left', 'off', 'right'], (d) => { assert.equal(d.notes.find((x) => x.pitch === 72).hand, 'left', 'the editor shows the hand that plays it'); d.set(pick(d, 36), 'pitch', '40') })
    assert.deepEqual(r.out.partRoles, ['left', 'app', 'left', 'off', 'right'], 'another edit leaves the choice alone')
    assert.deepEqual(r.out.notes.filter((x) => x.part === 0).map((x) => x.hand), ['right', 'right'], 'and the hands the file had, so it can still be changed back')
  }
  {
    const r = edit(['left', 'app', 'left', 'off', 'right'], (d) => d.set(pick(d, 72), 'hand', 'right'))
    assert.deepEqual(r.hands, [[36, 'left'], [72, 'right'], [38, 'left'], [74, 'left']], 'one note to the other hand, the rest as they were on screen')
    assert.equal(r.out.partRoles[0], 'both'); assert.equal(r.out.partRoles[1], 'app')
  }
  {
    const r = edit(['right', 'app', 'left', 'off', 'right'], (d) => d.set(pick(d, 64), 'hand', 'left'))
    assert.deepEqual(r.hands, [[36, 'left'], [64, 'left'], [72, 'right'], [38, 'left'], [74, 'right']], 'a note taken from a part the app plays')
    assert.deepEqual(r.out.partRoles, ['right', 'app', 'left', 'off', 'right'])
    const all = edit(['right', 'app', 'left', 'off', 'right'], (d) => { d.set(pick(d, 64), 'hand', 'left'); d.set(pick(d, 48), 'hand', 'right') })
    assert.equal(P.applyPartRoles(all.out).appNotes, null); assert.equal(all.out.partRoles[1], 'both', 'the whole part: the hands play it now')
    assert.equal(P.songParts(all.out).length, 5, 'and it still is a part')
  }
  {
    const r = edit(['off', 'off', 'off', 'both', 'right'], (d) => d.set(pick(d, 55), 'pitch', '62'))
    assert.deepEqual(r.hands, [[62, 'left'], [67, 'right']], 'moved over the split: it keeps the hand it had on screen')
  }
  const untouched = importedRecord(song())
  assert.equal(P.forEditing(untouched), untouched, 'no choice: nothing changes')

  // an edit saved over a song that changed meanwhile keeps both, or says so
  {
    const { mergeEdited } = await load('editor-model.js')
    const opened = importedRecord(stored), d = new NoteDraft({ ...P.forEditing(opened), importedId: 'band' })
    d.set(pick(d, 72), 'hand', 'left')
    const edited = P.afterEditing(d.build().song, opened), lyrics = { synced: [{ time: 0, text: 'la' }] }
    const out = importedRecord(mergeEdited(edited, opened, { ...opened, lyrics, lyricsFromFile: true, title: 'New name' }))
    assert.deepEqual(out.lyrics, lyrics); assert.equal(out.title, 'New name'); assert.equal(out.partRoles[0], 'both', 'and the edit')
    assert.deepEqual(P.applyPartRoles(out).notes.find((x) => x.pitch === 72).hand, 'left')
    assert.throws(() => mergeEdited(edited, opened, { ...opened, notes: opened.notes.slice(1) }), /changed somewhere else/)
    assert.throws(() => mergeEdited(edited, opened, { ...opened, partRoles: null }), /changed somewhere else/)
    const blob = () => new Blob(['x'], { type: 'audio/mp4' }), withAudio = { ...opened, audio: blob() }
    assert.equal(mergeEdited({ ...withAudio, audio: null }, withAudio, { ...withAudio, audio: blob() }).audio, null, 'a recording the edit detached')
  }

  // ---- Wait mode: a key the app's part has at that moment is not wrong
  {
    const w = play(stored), said = []
    w.onJudgement = (r) => said.push(r.kind)
    w.setMode('PRACTISE'); w.waiting = true; w._waitGroup = { time: 0, notes: w.playableNotes().filter((x) => x.start === 0) }; w.needPitches = new Set([72, 36])
    w.noteOn(64); assert.ok(!said.includes('wrong'), 'the piano part, which the app plays')
    w.noteOn(65); assert.ok(said.includes('wrong'))
    w._waitGroup.time = 1; w.noteOn(67); assert.equal(said.at(-1), 'wrong', 'a part that is off is not in the song')
  }

  // ---- bookmarks belong to a choice
  const K = await load('bookmarks.js')
  const as2 = (roles) => { const rec = song({ partRoles: roles }); return { ...rec, ...P.applyPartRoles(rec), partRoles: P.cleanPartRoles(rec.partRoles, rec) } }
  const rightOnly = as2(['right', 'off', 'off', 'off', 'right']), leftOnly = as2(['left', 'off', 'off', 'off', 'right'])
  const mark = K.makeBookmark('Tune', { from: 0, to: null, loop: { a: null, b: null, on: false }, hand: 'right', rate: 1, mode: 'PLAY' }, rightOnly)
  assert.equal(K.usable(mark, rightOnly), true); assert.equal(K.usable(mark, leftOnly), false, 'same number of notes, another choice')
  assert.equal(K.songSig(song()), '8:400', 'the file\'s own parts keep the bookmarks they have')
  assert.equal(K.usable({ ...mark, sig: K.songSig(leftOnly) }, leftOnly), false, 'nor for a hand with nothing to play')

  // ---- Keep both: the copy brings its choice and the results made with it
  {
    const mine = importedRecord(song()), ctx = 'lumi.bestctx.' + f + suffix, guided = 'lumi.guided.progress.' + f + suffix
    const entry = JSON.stringify({ 'both.song.all.timed.full': { acc: 91, stars: 4, rate: 1, keys: 88, at: 5 } })
    const other = 'lumi.best.imported:band2' + suffix, earlier = 'lumi.best.' + f + P.partsSuffix(['left', 'app', 'left', 'off', 'right'])
    const file = await B.createBackup({ songs: [importedRecord(stored)], storage: memory({ [key]: '4', [ctx]: entry, [guided]: '{}', [other]: '2', [earlier]: '5', ['lumi.best.' + f]: '3' }) })
    const local = memory({ ['lumi.best.' + f]: '1', [key]: '1' }), db = new Map([['band', mine]])
    await B.restoreBackup(file.blob || file, { storage: local, now: 1800000000000, choose: () => B.RESTORE_KEEP_BOTH, listSongs: () => [...db.values()], saveSongs: async (list) => { for (const x of list) db.set(x.id, importedRecord(x)) } })
    const copy = [...db.values()].find((x) => x.id !== 'band')
    assert.deepEqual(copy.partRoles, roles)
    const at = (k) => local.getItem(k.replace(f, copy.file))
    assert.equal(at(earlier), '5', 'also the results of a choice it had before'); assert.equal(local.getItem(earlier), null)
    assert.equal(at(key), '4'); assert.equal(at(ctx), entry); assert.equal(at(guided), '{}')
    assert.equal(local.getItem(key), '1', 'this device\'s own result under that choice stays its own'); assert.equal(local.getItem(ctx), null)
    assert.equal(local.getItem('lumi.best.' + f), '3', 'results for the file\'s own parts merge as they always did')
    assert.equal(local.getItem(other), '2', 'a song with a longer id is left alone')
  }

  // ---- the app uses it
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8')
  assert.match(app, /applyPartRoles\(rec\)/)
  assert.equal((app.match(/partsSuffix\(/g) || []).length, 2, 'the best score is written and read under the same key')
  console.log('test-song-parts: ok')
})().catch((e) => { console.error(e); process.exit(1) })
