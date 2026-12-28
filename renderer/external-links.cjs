const destinations = new Set([
  'https://keylightpiano.app/community', 'https://keylightpiano.app/report',
  'https://ko-fi.com/scizers',
  'https://ko-fi.com/scizers/',
  'https://github.com/scizerss/keylight-piano',
  'https://github.com/scizerss/keylight-piano/issues',
  'https://github.com/scizerss/keylight-piano/releases',
  'https://github.com/scizerss/keylight-piano/releases/latest',
  'https://github.com/demixme/GRAB',
  'https://www.partykeys.com/discount/MMDMAGDY?ref=m7md333magdy'
])

// A new GitHub issue with a pre-filled title and body. The check reads the raw string, not a parsed
// URL (parsing would tidy away a user name, port, backslash, capital letters or a trailing dot): the
// text must start with the exact address, then carry exactly the keys title and body, each once, once-encoded.
const ISSUE_NEW = 'https://github.com/scizerss/keylight-piano/issues/new'
const ENCODED = /^(?:[A-Za-z0-9\-._~!*'()]|%[0-9A-F]{2})+$/
const SUPPORT_MAIL = 'mailto:support@keylightpiano.app'
// Percent-encoded bytes a mail header or body must not carry: a control byte in a header is header injection (a
// newline in a body is fine), and the Unicode line separators break lines in many mail apps.
const CONTROL = /%(?:0[0-9A-F]|1[0-9A-F]|7F)/i
const BODY_CONTROL = /%(?:0[0-9B-F]|1[0-9A-F]|7F)/i
const BREAK = /%C2%85|%E2%80%A8|%E2%80%A9/i
const decodes = (v) => { try { decodeURIComponent(v); return true } catch (_e) { return false } }

// The support email the report forms write: the one address, then exactly the keys subject and body, each
// once and once-encoded. Both must percent-decode cleanly as UTF-8, and neither may carry an encoded control byte
// (the body keeps %0A) or a Unicode line separator: from a mailto those only ever mean header injection.
function isSupportMail(value) {
  if (value.length > 2000 || !value.startsWith(SUPPORT_MAIL + '?')) return false
  const pairs = value.slice(SUPPORT_MAIL.length + 1).split('&')
  if (pairs.length !== 2) return false
  const keys = []
  for (const pair of pairs) {
    const at = pair.indexOf('=')
    if (at < 1) return false
    const key = pair.slice(0, at), val = pair.slice(at + 1)
    if (!['subject', 'body'].includes(key) || !ENCODED.test(val) || /%25/.test(val)) return false
    if (!decodes(val) || (key === 'subject' ? CONTROL : BODY_CONTROL).test(val) || BREAK.test(val)) return false
    keys.push(key)
  }
  if (new Set(keys).size !== 2) return false
  try {
    const u = new URL(value)
    return u.protocol === 'mailto:' && u.pathname === 'support@keylightpiano.app' && !u.hash
  } catch (_e) { return false }
}

function isIssueUrl(value) {
  if (value.length > 2000 || !value.startsWith(ISSUE_NEW + '?')) return false
  const query = value.slice(ISSUE_NEW.length + 1)
  const pairs = query.split('&')
  if (pairs.length !== 2) return false
  const keys = []
  for (const pair of pairs) {
    const at = pair.indexOf('=')
    if (at < 1) return false
    const key = pair.slice(0, at), val = pair.slice(at + 1)
    if (!['title', 'body'].includes(key) || !ENCODED.test(val) || /%25/.test(val)) return false
    keys.push(key)
  }
  if (new Set(keys).size !== 2) return false
  try { const u = new URL(value); return u.origin === 'https://github.com' && u.pathname === '/scizerss/keylight-piano/issues/new' && !u.username && !u.password && !u.port && !u.hash } catch (_e) { return false }
}

function isAllowedExternalUrl(value) {
  if (typeof value !== 'string') return false
  return destinations.has(value) || isIssueUrl(value) || isSupportMail(value)
}

function bindExternalNavigation(contents, { isOwn, open }) {
  const openAllowed = (url) => { if (isAllowedExternalUrl(url)) open(url) }
  contents.setWindowOpenHandler(({ url }) => {
    openAllowed(url)
    return { action: 'deny' }
  })
  contents.on('will-navigate', (event, url) => {
    if (isOwn(url)) return
    event.preventDefault()
    openAllowed(url)
  })
}

module.exports = { isAllowedExternalUrl, bindExternalNavigation }
