/* The in-app Training Manual: loading, role filtering and search.

   The manual itself is built from the manual's HTML by scripts/build-manual.cjs
   into public/manual/manual.<lang>.json — the same source as the printed PDF,
   so the page and the paper cannot disagree.

   WHO SEES WHAT. Each session is tagged with the roles it teaches (the chips
   under its title). A Senior Call Center or Call Center user is shown the
   sessions of their own rank and nothing else; an admin may look through any
   rank's eyes, which is how a trainer prepares. This is a filter on the screen
   only: the manual files are static and any signed-in user could fetch them,
   exactly like the PDF. It decides what is shown, not what can be read. */

export const LANGS = [
  { key: 'en', label: 'English' },
  { key: 'ar', label: 'العربية' },
]

export const ROLE_FILTERS = [
  { key: 'ad', label: 'Admin' },
  { key: 'sr', label: 'Senior Call Center' },
  { key: 'cc', label: 'Call Center' },
  { key: 'all', label: 'Every session' },
]

/** The manual's role tag for a signed-in user. */
export function manualRoleOf(role) {
  if (role === 'super_admin' || role === 'admin') return 'ad'
  if (role === 'senior_call_center') return 'sr'
  return 'cc'
}

/* Untagged sessions (the appendices) are for everyone. */
export const sessionFor = (s, roleKey) =>
  roleKey === 'all' || !s.roles?.length || s.roles.includes(roleKey)

/* One fetch per language for the life of the app; the files do not change
   while it runs. Relative to index.html, so it works on the web and in the
   desktop app alike. */
const cache = {}
export function loadManual(lang) {
  if (!cache[lang]) {
    cache[lang] = fetch(`manual/manual.${lang}.json`)
      .then(r => { if (!r.ok) throw new Error(`The manual could not be loaded (${r.status}).`); return r.json() })
      .catch(e => { delete cache[lang]; throw e })
  }
  return cache[lang]
}

/* ── search ───────────────────────────────────────────────────────────────────
   Text is folded before it is compared: lower case, Arabic diacritics dropped
   (the manual writes كلّ with a shadda; nobody types one), and the letter forms
   people use interchangeably — أ إ آ as ا, ى as ي, ة as ه — read as one. The
   fold keeps a map back to the original characters, so a match can be shown
   and highlighted in the text as it is actually written. */

const DIACRITICS = /[ً-ٰٟـ]/          // tashkeel, superscript alef, tatweel
const FOLD = { 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ى': 'ي', 'ة': 'ه' }

export function foldWithMap(text) {
  let norm = ''
  const map = []
  const s = String(text ?? '')
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (DIACRITICS.test(ch)) continue
    const f = (FOLD[ch] || ch).toLowerCase()
    for (let k = 0; k < f.length; k++) { norm += f[k]; map.push(i) }
  }
  return { norm, map }
}

export const fold = text => foldWithMap(text).norm

/** The words of a query, folded; every one must be found. */
export const queryTerms = q => fold(q).split(/\s+/).map(t => t.trim()).filter(t => t.length > 0)

/* Every [start, end) range in `text` (original positions) where a term occurs. */
export function matchRanges(text, terms) {
  if (!terms.length) return []
  const { norm, map } = foldWithMap(text)
  const out = []
  for (const t of terms) {
    let at = norm.indexOf(t)
    while (at !== -1) {
      out.push([map[at], map[at + t.length - 1] + 1])
      at = norm.indexOf(t, at + t.length)
    }
  }
  return out.sort((a, b) => a[0] - b[0])
}

/* A block matches when every term is somewhere in its text or its session's
   title — "credit close" finds the step about closing a credit order even
   though the two words are a sentence apart. */
export function searchManual(manual, sessions, query, max = 150) {
  const terms = queryTerms(query)
  if (!terms.length || !manual) return []
  const hits = []
  for (const s of sessions) {
    const head = fold(s.title)
    for (const b of s.blocks) {
      const body = fold(b.text)
      if (!terms.every(t => body.includes(t) || head.includes(t))) continue
      hits.push({ session: s, block: b, snippet: snippet(b.text, terms) })
      if (hits.length >= max) return hits
    }
  }
  return hits
}

/* About a sentence either side of the first match, split into plain and
   matched pieces so the page can mark them without building HTML. */
export function snippet(text, terms, radius = 70) {
  const s = String(text ?? '')
  const ranges = matchRanges(s, terms)
  if (!ranges.length) return [{ t: s.slice(0, radius * 2) + (s.length > radius * 2 ? '…' : ''), hit: false }]
  const start = Math.max(0, ranges[0][0] - radius)
  const end   = Math.min(s.length, ranges[0][1] + radius)
  const parts = []
  let at = start
  for (const [a, b] of ranges) {
    if (b <= start || a >= end) continue
    const from = Math.max(a, at)
    if (from > at) parts.push({ t: s.slice(at, from), hit: false })
    if (b > from) parts.push({ t: s.slice(from, Math.min(b, end)), hit: true })
    at = Math.min(b, end)
  }
  if (at < end) parts.push({ t: s.slice(at, end), hit: false })
  if (start > 0) parts.unshift({ t: '…', hit: false })
  if (end < s.length) parts.push({ t: '…', hit: false })
  return parts
}

/* Mark the terms inside a rendered block of the manual. Only text nodes are
   touched, so the markup around them — lists, tables, the numbered badges —
   is left exactly as it was. `unmarkAll` undoes it before the next search. */
export function markAll(root, terms) {
  if (!root || !terms.length) return 0
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: n => (n.parentElement?.closest('mark.manual-hit, script, style') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  })
  const nodes = []
  while (walker.nextNode()) nodes.push(walker.currentNode)
  let count = 0
  for (const n of nodes) {
    const ranges = matchRanges(n.nodeValue, terms)
    if (!ranges.length) continue
    // Merge overlaps so a mark is never nested inside another.
    const merged = []
    for (const r of ranges) {
      const last = merged[merged.length - 1]
      if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else merged.push([...r])
    }
    const frag = document.createDocumentFragment()
    let at = 0
    for (const [a, b] of merged) {
      if (a > at) frag.appendChild(document.createTextNode(n.nodeValue.slice(at, a)))
      const m = document.createElement('mark')
      m.className = 'manual-hit'
      m.textContent = n.nodeValue.slice(a, b)
      frag.appendChild(m)
      at = b
      count++
    }
    if (at < n.nodeValue.length) frag.appendChild(document.createTextNode(n.nodeValue.slice(at)))
    n.parentNode.replaceChild(frag, n)
  }
  return count
}

export function unmarkAll(root) {
  if (!root) return
  for (const m of root.querySelectorAll('mark.manual-hit')) {
    m.replaceWith(document.createTextNode(m.textContent))
  }
  root.normalize()
}

/** Short title — "Session 8 — Creating a delivery order" → "Creating a delivery order". */
export const shortTitle = t => String(t ?? '').replace(/^.*?—\s*/, '')
