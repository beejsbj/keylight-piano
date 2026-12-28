#!/usr/bin/env node
// Wrangler build step: writes worker/media-sizes.json, the byte size of every file the range
// Worker serves. Workers' ASSETS responses carry no Content-Length, and a 206 needs the total.
const fs = require('fs'), path = require('path')
const root = path.join(__dirname, '..'), site = path.join(root, 'site-next'), sizes = {}
for (const dir of ['video', 'audio']) {
  const abs = path.join(site, dir)
  if (!fs.existsSync(abs)) continue
  for (const name of fs.readdirSync(abs).sort()) {
    const st = fs.statSync(path.join(abs, name))
    if (st.isFile()) sizes[new URL('/' + dir + '/' + name, 'https://x').pathname] = st.size   // keyed the way the Worker reads request.url
  }
}
fs.writeFileSync(path.join(root, 'worker', 'media-sizes.json'), JSON.stringify(sizes, null, 2) + '\n')
console.log('media-sizes: ' + Object.keys(sizes).length + ' files')
