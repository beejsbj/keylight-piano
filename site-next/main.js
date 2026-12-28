// The hero piano lives in stage.js. Here the download buttons point straight at the newest release's files.
// Until this answers (or if it fails) the buttons open the releases page, which always shows the newest release.
;(async function downloads() {
  const base = 'https://github.com/scizerss/keylight-piano/releases/download/'
  try {
    const res = await fetch('https://api.github.com/repos/scizerss/keylight-piano/releases/latest', { signal: AbortSignal.timeout(6000) })
    if (!res.ok) return
    const rel = await res.json()
    if (!rel || rel.draft || rel.prerelease || !Array.isArray(rel.assets)) return
    const ok = rel.assets.filter((a) => a && typeof a.name === 'string' && a.name.startsWith('Keylight-') && typeof a.browser_download_url === 'string' &&
      a.browser_download_url.startsWith(base) && a.browser_download_url.endsWith('/' + a.name) && !/[?#\\\s]/.test(a.browser_download_url))
    const pick = (ends) => ends.map((e) => ok.find((a) => a.name.toLowerCase().endsWith(e))).find(Boolean)
    const files = { mac: pick(['.dmg', '-mac.zip']), win: pick(['-setup.exe', '-win-x64.zip']) }
    for (const link of document.querySelectorAll('[data-dl]')) { const f = files[link.dataset.dl]; if (f) link.href = f.browser_download_url }
    if (typeof rel.tag_name === 'string' && /^v?[0-9][0-9A-Za-z.-]{0,30}$/.test(rel.tag_name)) { const v = document.getElementById('dlVersion'); if (v) v.textContent = 'Version ' + rel.tag_name.replace(/^v/, '') + '. Mac: a disk image. Windows: an installer.' }
  } catch (_e) { /* offline or rate-limited: the buttons keep opening the releases page */ }
})()
