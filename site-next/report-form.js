import { mountBugReport } from './report.js'

const panel = document.getElementById('webReport')
// Keep the plain email link usable with JS disabled or missing clipboard support.
mountBugReport(panel, {
  open: (url) => { location.href = url },
  copy: (text) => navigator.clipboard.writeText(text),
  save: (blob, name) => {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = name
    link.hidden = true
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(link.href), 60000)
  }
})
panel.hidden = false
