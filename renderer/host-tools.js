// What the page needs from the device it runs on and the browser alone does not give: opening a link, copying text,
// reading the USB descriptors for "Support my device". On the desktop these are the browser and the preload bridge;
// on Android they go through the host bridge, which checks everything again (HostTools.java, LinkPolicy.java).
import { IS_ANDROID, IS_NATIVE_HOST } from './platform.js'
import { nativeRequest } from './android-midi.js'
import { isAllowedLink, cleanUsb } from './host-policy.js'

export async function copyText(text) {
  let browserFailed = false
  if (!IS_NATIVE_HOST) {
    try { await navigator.clipboard.writeText(text); return } catch (_e) { browserFailed = true }
  }
  if (IS_NATIVE_HOST) {
    try {
      if (await nativeRequest('clipboard', { text }) !== false) return
    } catch { /* the selectable text fallback also works if the bridge is unavailable */ }
    browserFailed = true
  }
  if (browserFailed) {
    const area = document.createElement('textarea')
    area.value = text; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0'
    // The rest of the document is inert while a modal is open.
    const host = document.activeElement?.closest?.('dialog[open]') || document.body
    const focused = document.activeElement
    host.append(area)
    try {
      area.select()
      if (!document.execCommand('copy')) throw new Error('copy refused')
    } finally {
      area.remove()
      focused?.focus?.({ preventScroll: true })
    }
  }
}

export function openExternal(url) {
  if (!isAllowedLink(url, { native: IS_NATIVE_HOST })) return false
  if (IS_NATIVE_HOST) { nativeRequest('openLink', { url }).catch(() => {}); return true }
  window.open(url, '_blank', 'noopener')
  return true
}

// The same, but it waits for the host's answer: did an app really take the address (the iPhone/iPad mail flow needs
// this, to say "no mail app opened"). Outside a native host the browser gives no answer, so the fire-and-forget path stands.
export async function openExternalAsync(url) {
  if (!IS_NATIVE_HOST) return openExternal(url)
  if (!isAllowedLink(url)) return false
  try { return (await nativeRequest('openLink', { url })) !== false } catch (_e) { return false }
}

export async function usbProbe() {
  if (window.keylightNative && window.keylightNative.deviceUsb) return window.keylightNative.deviceUsb()
  if (IS_ANDROID) { try { return cleanUsb(await nativeRequest('deviceUsb')) || { ok: false, devices: [], reason: 'not available', os: { platform: 'android', release: '', arch: '' }, redact: [] } } catch (_e) { return null } }
  return null
}
