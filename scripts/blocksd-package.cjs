// Modify only the diagnostic ZIP's staged manifest. The ordinary app's
// product name, user data directory and single-instance lock stay untouched.
const fs = require('node:fs')

function diagnosticManifest(original) {
  const title = 'Keylight Lights Diagnostic'
  return { ...original, productName: title,
    keylightBuild: { title, profile: 'keylight-lights-diagnostic', port: 47840, diagnostic: true } }
}

if (require.main === module) {
  const file = fs.realpathSync(process.argv[2])
  if (!file.endsWith('/Contents/Resources/app/package.json')) throw Error('Expected the staged app manifest')
  const original = JSON.parse(fs.readFileSync(file, 'utf8'))
  fs.writeFileSync(file, JSON.stringify(diagnosticManifest(original), null, 2) + '\n')
}

module.exports = { diagnosticManifest }
