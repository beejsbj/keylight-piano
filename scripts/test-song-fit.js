// The "Fits my keyboard" filter: the ranges of the built-in songs, what fits on how many keys, and how the filter is kept.
// node scripts/test-song-fit.js
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const root = path.join(__dirname, '..')
const load = (f) => import(pathToFileURL(path.join(root, f)).href)

;(async () => {
  const { rangeOf, fitsKeys, canMissSongs } = await load('renderer/song-fit.js')
  const { SONG_RANGES } = await load('renderer/song-ranges.js')
  const { measureRanges } = await load('tools/songs/ranges.mjs')
  const { MUTOPIA_SONGS } = await load('renderer/songs-mutopia.js')
  const D = await load('renderer/discover.js')
  const app = fs.readFileSync(path.join(root, 'renderer/app.js'), 'utf8')

  // the stored ranges are the ones in the files, and every song of the library has one
  assert.deepEqual(SONG_RANGES, measureRanges(), 'run: node tools/songs/ranges.mjs')
  const listed = [...app.slice(app.indexOf('const LIBRARY = ['), app.indexOf('...MUTOPIA_SONGS')).matchAll(/file: '([^']+)'/g)].map((m) => m[1])
  assert.ok(listed.length >= 19)
  for (const file of [...listed, ...MUTOPIA_SONGS.map((s) => s.file)]) assert.ok(SONG_RANGES[file], 'no range for ' + file)

  // what fits: the first key moves by octaves only
  assert.deepEqual(rangeOf([{ pitch: 60 }, { pitch: 48 }, { pitch: 71 }]), [48, 71]); assert.equal(rangeOf([]), null); assert.equal(rangeOf(null), null)
  assert.ok(fitsKeys([48, 71], 24, 48)); assert.ok(!fitsKeys([48, 72], 24, 48)); assert.ok(!fitsKeys([47, 70], 24, 48), '24 notes that start on a B')
  assert.ok(fitsKeys([60, 83], 24, 48), 'an octave up'); assert.ok(fitsKeys([24, 40], 24, 48), 'two octaves down')
  assert.ok(fitsKeys([59, 71], 24, 48))
  assert.ok(fitsKeys([53, 76], 24, 53), 'keys that start on an F'); assert.ok(!fitsKeys([53, 76], 24, 48))
  assert.ok(fitsKeys([36, 84], 49, 36)); assert.ok(!fitsKeys([36, 85], 49, 36)); assert.ok(!fitsKeys([2, 10], 24, 5), 'no keys below note 0')
  for (const bad of [[null, 24, 48], [[48, 60], 0, 48], [[48, 60], 24, NaN], [undefined, 24, 48]]) assert.equal(fitsKeys(...bad), false)
  // checked against trying every place the keys can be
  for (let low = 0; low < 128; low += 3) for (let high = low; high < 128; high += 5) for (const keys of [24, 25, 36, 49, 61]) for (const first of [36, 41, 48]) {
    let any = false
    for (let s = first % 12; s < 128; s += 12) if (low >= s && high < s + keys) any = true
    assert.equal(fitsKeys([low, high], keys, first), any, [low, high, keys, first].join())
  }
  // a keyboard the app can't move: only where its keys are now
  assert.ok(!fitsKeys([24, 40], 49, 48, true) && fitsKeys([24, 40], 49, 48)); assert.ok(fitsKeys([48, 96], 49, 48, true)); assert.ok(!fitsKeys([48, 97], 49, 48, true) && !fitsKeys([47, 60], 49, 48, true))
  // ...and the player agrees: every note of a song that fits is on the keys, and one that does not has notes that are not
  const { Player } = await load('renderer/player.js')
  for (const range of Object.values(SONG_RANGES)) for (const [keys, start] of [[49, 36], [49, 48], [61, 36]]) {
    const p = new Player({ getCtx: () => null })
    p.load({ title: 'x', tempo: 120, duration: 2, notes: range.map((pitch, i) => ({ pitch, start: i * 0.5, dur: 0.4, hand: 'right' })) })
    p.setWindowKeys(keys, start)
    assert.equal(p.handCounts().right === 2, fitsKeys(range, keys, start, true), [range, keys, start].join())
  }
  assert.ok(canMissSongs(24) && canMissSongs(76) && !canMissSongs(88) && !canMissSongs(0))
  // the easy songs were made for 24 keys, and the filter really filters
  const on = (keys, first) => Object.keys(SONG_RANGES).filter((f) => fitsKeys(SONG_RANGES[f], keys, first))
  assert.ok(listed.every((f) => on(24, 48).includes(f)), 'every easy song fits 24 keys')
  assert.ok(on(24, 48).length < on(49, 36).length && on(49, 36).length < on(61, 36).length && on(61, 36).length < MUTOPIA_SONGS.length + listed.length)

  // the filter
  const songs = [{ title: 'a', r: 1 }, { title: 'b', r: 0 }], fits = (s) => !!s.r
  const titles = (f, fn = fits) => D.applyFilter(songs, f, null, fn).map((s) => s.title).join('')
  assert.equal(titles({ fits: 'yes' }), 'a'); assert.equal(titles({ fits: '' }), 'ab'); assert.equal(titles({}), 'ab'); assert.equal(titles({ fits: true }), 'ab')
  assert.equal(titles({ fits: 'yes' }, null), '', 'nobody to ask: nothing is claimed to fit')
  assert.equal(D.filterCount({ fits: 'yes', level: 'Easy' }), 2)
  assert.deepEqual(D.storableFilter({ fits: 'yes' }), { level: '', composer: '', fits: 'yes' }); assert.ok(!('fits' in D.storableFilter({ fits: '' })))
  assert.equal(D.cleanFilter({ fits: 'yes' }, [], [], { fits: true }).fits, 'yes')
  for (const [f, have] of [[{ fits: 'yes' }, { fits: false }], [{ fits: 'yes' }, {}], [{ fits: 1 }, { fits: true }], [{ fits: 'no' }, { fits: true }]]) assert.ok(!D.cleanFilter(f, [], [], have).fits, 'dropped on a full piano or when damaged')

  // the app: your own songs by the notes your hands play, covers always, drawn again when the keyboard changes
  assert.match(app, /rangeOf\(applyPartRoles\(rec\)\.notes\)/)
  assert.match(app, /HAS_COVERS && item\.arranged/)
  assert.match(app, /keysStayAt\(\) \?\? kbWindowZero\(\), keysStayAt\(\) != null\)/)
  assert.match(app, /function applyKeyCount\(\) \{\n  const keys = kbKeys\(\)\n  refreshFits\(\)/); assert.match(app, /saveSettings\(\)\n  refreshFits\(\)/)
  console.log('test-song-fit: ok')
})().catch((e) => { console.error(e); process.exit(1) })
