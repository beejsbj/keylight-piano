// Only rewrite the packaged app's manifest. The test build has its own app
// name, storage directory and single-instance lock, even on first launch.
const fs = require('node:fs')

function airwaveManifest(original) {
  const title = 'Keylight Airwave Test'
  return { ...original, productName: title,
    keylightBuild: { title, profile: 'keylight-airwave-test-v2', port: 47839, airwave: true } }
}

if (require.main === module) {
  const file = fs.realpathSync(process.argv[2])
  if (!file.endsWith('/Contents/Resources/app/package.json')) throw Error('Expected the staged app manifest')
  const original = JSON.parse(fs.readFileSync(file, 'utf8'))
  fs.writeFileSync(file, JSON.stringify(airwaveManifest(original), null, 2) + '\n')
}

module.exports = { airwaveManifest }
