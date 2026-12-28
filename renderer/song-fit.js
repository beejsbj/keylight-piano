// Does a whole song fit on a keyboard? For the "Fits my keyboard" filter in the library.

// The lowest and highest of some notes, or null for none.
export function rangeOf(notes) {
  let low = Infinity, high = -Infinity
  for (const n of notes || []) { if (n.pitch < low) low = n.pitch; if (n.pitch > high) high = n.pitch }
  return low <= high ? [low, high] : null
}

// Every note at once on `keys` keys. first: the note of the first key. A keyboard the app can move fits a song at any octave
// (by octaves only, so an 18-note song can still miss 24 keys). fixed: it can't, so the notes must be where the keys are now.
export function fitsKeys(range, keys, first, fixed = false) {
  if (!range || !(keys > 0) || !Number.isFinite(first)) return false
  const [low, high] = range
  if (fixed) return low >= first && high < first + keys
  const start = low - (((low - first) % 12) + 12) % 12       // the highest place that still reaches the lowest note
  return start >= 0 && high < start + keys
}

// A piano has every key a song can ask for, so there is nothing to filter.
export const canMissSongs = (keys) => keys > 0 && keys < 88
