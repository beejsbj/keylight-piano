const assert = require('node:assert/strict')
const test = require('node:test')
const { isAllowedExternalUrl } = require('../renderer/external-links.cjs')
const composer = import('../renderer/bug-report.js')
const policies = import('../renderer/host-policy.js')

test('a bug draft is addressed to support and encoded exactly once', async () => {
  const { prepareReport } = await composer
  const { isAllowedLink } = await policies
  for (const platform of ['iPhone', 'iPad', 'iOS', 'Mac', 'Windows', 'Android', 'Website']) {
    const note = 'I can’t hear 🎹 & + = ? # ; أبواب\nBcc: other@example.org'
    const report = prepareReport(note.replace('\n', '\r\n'), { platform, version: '1.4.0 (14)' })
    const mail = new URL(report.url)
    assert.equal(mail.protocol, 'mailto:')
    assert.equal(mail.pathname, 'support@keylightpiano.app')
    assert.deepEqual([...mail.searchParams.keys()], ['subject', 'body'])
    assert.equal(mail.searchParams.get('body'), note + '\n\nPlatform: ' + platform + '\nKeylight: 1.4.0 (14)')
    assert.equal(isAllowedExternalUrl(report.url), true)
    assert.equal(isAllowedLink(report.url), true)
    assert.equal(isAllowedLink(report.url, { native: false }), true)
  }
  for (const path of ['community', 'report']) {
    const url = 'https://keylightpiano.app/' + path
    for (const allowed of [isAllowedLink, isAllowedExternalUrl]) {
      assert.equal(allowed(url), true)
      assert.equal(allowed(url + '?notes=leak'), false)
      assert.equal(allowed(url + '#fragment'), false)
      assert.equal(allowed('https://discord.gg/example'), false)
    }
  }
})

test('there is no hidden personal data in the draft or its optional diagnostics', async () => {
  const { prepareReport } = await composer
  const personal = {
    inputs: ['Private'], outputs: -1, sampleRate: '48000', keyboards: 4.5,
    version: '1.4.0\nPrivate', platform: 'Private', serial: 12345,
    path: '/Users/Private', detail: 'my song', name: "Jane Doe’s iPad"
  }
  assert.equal(prepareReport('Hi', personal).body, 'Hi')
  const bad = prepareReport('Hi', { ...personal, details: personal })
  assert.doesNotMatch(bad.body, /Jane|Private|iPad|12345|song|48000|4\.5/)
  assert.equal(bad.context.match(/unknown/g).length, 4)
  const report = prepareReport('Hi', { details: { inputs: 3, outputs: 2, sampleRate: 44100, keyboards: 1 } })
  assert.equal(report.body, 'Hi\n\nMIDI inputs: 3\nMIDI outputs: 2\nSelected keyboards: 1\nAudio sample rate: 44100 Hz')
})

test('reject invisible-only text and preserve every character in the copy fallback', async () => {
  const { prepareReport } = await composer
  for (const value of [undefined, null, '', '  \t\n', '\x00\u200b\u200e\u2029', '\u2060']) assert.equal(prepareReport(value), null)
  for (const note of ['Full 100%', '%0d%0abcc:someone', 'Hi\u2028there', 'Unpaired \ud800', '🐣'.repeat(260), 'Text\tTab', 'Hello'.repeat(800)]) {
    const draft = prepareReport(note)
    assert.equal(draft.url, null)
    assert.equal(draft.body, note)
  }
  const max = 1800 - prepareReport('A').url.length + 1
  assert.equal(prepareReport('a'.repeat(max)).url.length, 1800)
  assert.equal(prepareReport('a'.repeat(max + 1)).url, null)
})

function form() {
  const nodes = {}
  for (const id of ['Message', 'Status', 'Email', 'Details', 'Include', 'Manual', 'Full', 'Paste', 'Save', 'Copy']) {
    nodes['#bug' + id] = {
      checked: false, value: '', textContent: '', hidden: false,
      addEventListener(name, fn) { this[name] = fn }, scrollIntoView() {},
      setAttribute(k, v) { this[k] = v }, removeAttribute(k) { delete this[k] },
      focus() { this.focused = true }, select() { this.selected = true }
    }
  }
  return { root: { querySelector: id => nodes[id] }, get: id => nodes['#bug' + id] }
}

test('copy and share never send. Recover refused clipboard, missing email and stale actions', async () => {
  const { mountBugReport } = await composer
  const { root, get } = form()
  const opened = [], saved = [], copied = []
  let resolveCopy
  let next = () => false
  let detailsRead = 0
  const { reset } = mountBugReport(root, {
    platform: 'iPhone', getDetails: () => { detailsRead++; return { sampleRate: 48000 } },
    open: url => { opened.push(url); return false },
    copy: text => { copied.push(text); return next() },
    save: async (blob, name) => saved.push([name, await blob.text()]), share: true
  })
  const edit = note => { get('Message').value = note; get('Message').input() }
  const click = id => get(id).onclick()
  assert.equal(detailsRead, 0)
  for (const action of ['Email', 'Copy', 'Save']) await click(action)
  assert.ok(get('Message').focused)
  assert.deepEqual([opened.length, saved.length, copied.length], [0, 0, 0])
  edit('100%')
  await click('Email')
  assert.equal(opened.length, 0)
  assert.equal(get('Full').value, '100%\n\nPlatform: iPhone')
  assert.ok(get('Full').selected)
  await click('Email')
  assert.equal(opened.length, 1)
  assert.doesNotMatch(opened[0], /100/)
  assert.match(get('Status').textContent, /No email/)
  edit('new draft')
  get('Include').checked = true
  get('Include').change()
  assert.equal(detailsRead, 1)
  await click('Save')
  assert.equal(saved[0][0], 'keylight-bug-report.txt')
  assert.match(saved[0][1], /48000 Hz/)
  reset()
  assert.equal(get('Include').checked, false)
  assert.equal(get('Details').textContent, 'Platform: iPhone')
  assert.equal(get('Full').value, '')
  next = () => new Promise(resolve => { resolveCopy = resolve })
  const pending = click('Copy')
  edit('edited draft')
  resolveCopy(true)
  await pending
  assert.equal(get('Status').textContent, '')
  await click('Email')
  assert.equal(new URL(opened[1]).searchParams.get('body'), 'edited draft\n\nPlatform: iPhone')
  assert.match(get('Status').textContent, /No email/)
  edit('volume 99%')
  next = () => true
  await click('Email')
  assert.equal(opened.length, 2)
  assert.equal(get('Email').textContent, 'Open email to paste')
  await click('Email')
  assert.equal(opened.length, 3)
})
