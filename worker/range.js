// Workers static assets answer a Range request with 200 and the whole file, and Safari will
// not play or seek a <video> without 206 Partial Content. Only media files reach this
// Worker (run_worker_first in wrangler.jsonc: .mp4 and .m4a only); every other path is a plain asset.
import SIZES from './media-sizes.json'   // written by scripts/media-sizes.js (wrangler build step)

const MEDIA_CACHE = 'public, max-age=86400'
const PASS = ['If-None-Match', 'If-Modified-Since', 'Accept-Encoding']

export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec((header || '').trim())
  if (!m || (m[1] === '' && m[2] === '')) return null            // absent, malformed or multi-range: whole file
  let start, end
  if (m[1] === '') {                                              // bytes=-N: the last N bytes
    const n = Number(m[2])
    if (n === 0) return 'unsatisfiable'
    start = Math.max(0, size - n); end = size - 1
  } else {
    start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
    if (start >= size || start > end) return 'unsatisfiable'
  }
  return { start, end }
}

// If-Range needs a strong ETag match (RFC 9110 13.1.5); a date or weak tag means "send it all".
const ifRangeOk = (ifRange, etag) => !ifRange || (!!etag && !etag.startsWith('W/') && ifRange.trim() === etag)

// Copies bytes [start, end] of a body without buffering the file; stops reading once past end.
function sliceBody(body, start, end, ctx) {
  const { readable, writable } = new FixedLengthStream(end - start + 1)
  const pump = (async () => {
    const reader = body.getReader(), writer = writable.getWriter()
    let pos = 0
    try {
      while (pos <= end) {
        await writer.ready                                        // rejects once the client has gone: stop reading
        const { done, value } = await reader.read()
        if (done) break
        const from = pos
        pos += value.byteLength
        if (pos <= start) continue
        await writer.write(value.subarray(Math.max(0, start - from), Math.min(value.byteLength, end + 1 - from)))
      }
      await writer.close()
    } catch (e) {
      await writer.abort(e).catch(() => {})
    } finally {
      await reader.cancel().catch(() => {})
    }
  })()
  if (ctx && ctx.waitUntil) ctx.waitUntil(pump)
  return readable
}

export default {
  async fetch(request, env, ctx) {
    const method = request.method
    if (method !== 'GET' && method !== 'HEAD') return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } })
    const fwd = new Headers()
    for (const h of PASS) { const v = request.headers.get(h); if (v) fwd.set(h, v) }
    const asset = await env.ASSETS.fetch(new Request(request.url, { method, headers: fwd }))
    if (asset.status === 304) {
      const h304 = new Headers(asset.headers)
      h304.set('Cache-Control', MEDIA_CACHE)
      return new Response(null, { status: 304, headers: h304 })
    }
    if (asset.status !== 200) return asset                          // 404 and friends pass through untouched

    const headers = new Headers(asset.headers)
    headers.set('Cache-Control', MEDIA_CACHE)
    headers.set('X-Content-Type-Options', 'nosniff')
    const size = SIZES[new URL(request.url).pathname] || 0      // ASSETS sends no Content-Length; unknown size means no ranges
    const encoded = !!asset.headers.get('Content-Encoding')
    if (!encoded && size > 0) headers.set('Accept-Ranges', 'bytes')

    const range = method === 'GET' && !encoded && size > 0 && ifRangeOk(request.headers.get('If-Range'), asset.headers.get('ETag'))
      ? parseRange(request.headers.get('Range'), size) : null
    if (!range) {
      if (method === 'HEAD' && size > 0 && !encoded) headers.set('Content-Length', String(size))
      return new Response(asset.body, { status: 200, headers })
    }
    if (range === 'unsatisfiable') {
      if (asset.body) asset.body.cancel().catch(() => {})
      headers.set('Content-Range', `bytes */${size}`)
      headers.delete('Content-Length')
      return new Response(null, { status: 416, headers })
    }
    headers.set('Content-Range', `bytes ${range.start}-${range.end}/${size}`)
    headers.set('Content-Length', String(range.end - range.start + 1))
    return new Response(sliceBody(asset.body, range.start, range.end, ctx), { status: 206, headers })
  },
}
