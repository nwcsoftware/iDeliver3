/* Builds the in-app Training Manual from the manual's own HTML.

     electron scripts/build-manual.cjs

   Reads   docs/manual-src/en.html            (the English manual)
           docs/manual-src/ar/ar-*.html       (the Arabic manual, in parts)
   Writes  public/manual/manual.en.json
           public/manual/manual.ar.json

   ONE SOURCE FOR THE PAGE AND THE PDF. The printed manual and the Manual page
   are both made from these files, so they cannot drift apart: change the HTML,
   then rebuild the PDF and run this. The screenshots the HTML points at
   ("shots9/c01-menu-crop.jpg") are kept in public/manual/img/ under a flat name
   ("shots9-c01-menu-crop.jpg"); add a new one there when a page gains one.

   Run under Electron rather than Node because it needs a real HTML parser: the
   manual is laid out with nested columns, tables and boxes, and reading it with
   the browser's own DOM is the only way that does not guess.

   What it keeps: every session (and the two appendices), each cut into blocks —
   a numbered step, a box, a table — with the block's HTML for display and its
   plain text for search. The cover, the introduction and the contents are left
   out: the page draws its own contents from the sessions. */

const { app, BrowserWindow } = require('electron')
const fs   = require('fs')
const os   = require('os')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const SRC  = path.join(ROOT, 'docs', 'manual-src')
const OUT  = path.join(ROOT, 'public', 'manual')

/* Runs inside the page. Kept as a plain function so it reads as the DOM code it
   is; it is stringified and evaluated there. */
function extract(sizes) {
  const text = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '')
  const ROLE_KEYS = ['ad', 'sr', 'cc', 'su']

  const sessionOf = (run) => {
    let m = run.match(/(?:Session|الجلسة)\s*(\d+)/)
    if (m) return { id: `s${m[1]}`, no: Number(m[1]), appendix: null }
    m = run.match(/(?:Appendix|الملحق)\s*([AB])/)
    if (m) return { id: `app-${m[1].toLowerCase()}`, no: null, appendix: m[1] }
    return null
  }
  const partOf = run => (run.match(/(?:Part|الجزء)\s*([A-H])\b/) || [])[1] || null

  /* Screenshots live flat in public/manual/img, and are addressed relative to
     the app's index.html so the same path works on the web and in Electron. */
  const fixImages = (el) => {
    el.querySelectorAll('img').forEach(i => {
      const src = i.getAttribute('src') || ''
      if (src.startsWith('assets/')) { i.remove(); return }
      const flat = src.replace(/\//g, '-')
      i.setAttribute('src', `manual/img/${flat}`)
      /* The picture's own size, so the page reserves its space before it has
         loaded: without it a jump to step 9 lands, then every screenshot above
         it arrives and pushes step 9 off the screen. */
      const dim = sizes[flat]
      if (dim) { i.setAttribute('width', dim[0]); i.setAttribute('height', dim[1]) }
      i.setAttribute('loading', 'lazy')
    })
    return el
  }

  const out = { parts: {}, sessions: [] }
  const byId = {}

  for (const page of document.querySelectorAll('section.page')) {
    const run = text(page.querySelector('.run span:last-child'))
    const sid = sessionOf(run)
    if (!sid) continue                       // cover, introduction, contents

    let s = byId[sid.id]
    if (!s) {
      s = byId[sid.id] = {
        id: sid.id, no: sid.no, appendix: sid.appendix, part: partOf(run),
        kicker: '', title: '', sub: '', roles: [], viewOnly: [], roleNote: '', intro: '', blocks: [],
      }
      out.sessions.push(s)
    }

    for (const el of [...page.children]) {
      if (el.matches('.run, .foot')) continue
      fixImages(el)

      if (el.matches('.kicker')) { s.kicker = text(el); continue }
      if (el.matches('h1'))      { s.title  = text(el); continue }
      if (el.matches('p.sub'))   { s.sub    = el.innerHTML.trim(); continue }

      /* The row of role chips under a session's title: who the session is for. */
      if (el.matches('p') && el.querySelector('.chip') && !s.blocks.length && !s.roles.length) {
        for (const c of el.querySelectorAll('.chip')) {
          const k = ROLE_KEYS.find(x => c.classList.contains(x))
          if (!k) continue
          if (!s.roles.includes(k)) s.roles.push(k)
          if (/view/i.test(c.textContent)) s.viewOnly.push(k)
        }
        const note = [...el.children].find(c => !c.classList.contains('chip'))
        s.roleNote = note ? note.innerHTML.trim() : ''
        continue
      }

      if (el.matches('.step')) {
        const h  = el.querySelector('h3')
        const no = h && h.querySelector('.no')
        const step = no ? text(no) : ''
        if (no) no.remove()
        const titleHtml = h ? h.innerHTML.trim() : ''
        const title     = text(h)
        if (h) h.remove()
        s.blocks.push({ kind: 'step', step, title, titleHtml, html: el.innerHTML.trim(), text: `${title} ${text(el)}` })
        continue
      }
      if (el.matches('.box')) {
        const h = el.querySelector('h4')
        const title = text(h)
        if (h) h.remove()
        const tone = ['info', 'ok', 'warn'].find(x => el.classList.contains(x)) || 'info'
        s.blocks.push({ kind: 'box', tone, title, titleHtml: title, html: el.innerHTML.trim(), text: `${title} ${text(el)}` })
        continue
      }
      if (el.matches('table')) {
        s.blocks.push({ kind: 'table', title: '', titleHtml: '', html: el.outerHTML, text: text(el) })
        continue
      }
      // Anything else — a caption, a closing note — belongs to the block above it.
      const last = s.blocks[s.blocks.length - 1]
      if (last) { last.html += el.outerHTML; last.text += ` ${text(el)}` }
      else s.intro += el.outerHTML
    }
  }

  for (const s of out.sessions) {
    s.blocks.forEach((b, i) => { b.id = `${s.id}-${i + 1}` })
    const m = s.kicker.match(/(?:Part|الجزء)\s*([A-H])\s*·\s*(.+)/)
    if (m) out.parts[m[1]] = m[2].trim()
  }
  return out
}

/* Width and height of a JPEG, read from its frame header. */
function jpegSize(buf) {
  let i = 2
  while (i < buf.length) {
    if (buf[i] !== 0xFF) { i++; continue }
    const marker = buf[i + 1]
    const len = buf.readUInt16BE(i + 2)
    if (marker >= 0xC0 && marker <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(marker)) {
      return [buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5)]
    }
    i += 2 + len
  }
  return null
}

function imageSizes() {
  const dir = path.join(OUT, 'img')
  const out = {}
  for (const f of fs.readdirSync(dir)) {
    if (!/\.jpe?g$/i.test(f)) continue
    const d = jpegSize(fs.readFileSync(path.join(dir, f)))
    if (d) out[f] = d
  }
  return out
}

function sourceFor(lang) {
  if (lang === 'en') return path.join(SRC, 'en.html')
  // The Arabic manual is kept in parts; read them as one document.
  const dir   = path.join(SRC, 'ar')
  const parts = fs.readdirSync(dir).filter(f => /^ar-\d+\.html$/.test(f)).sort()
  const body  = parts.map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n')
  const tmp   = path.join(os.tmpdir(), 'ideliver-manual-ar.html')
  fs.writeFileSync(tmp, `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><body>${body}</body></html>`)
  return tmp
}

app.whenReady().then(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  // Images are not needed to read the structure; do not wait on them.
  const win = new BrowserWindow({ show: false, webPreferences: { images: false } })
  const sizes = imageSizes()
  for (const lang of ['en', 'ar']) {
    await win.loadFile(sourceFor(lang))
    const data = await win.webContents.executeJavaScript(`(${extract.toString()})(${JSON.stringify(sizes)})`)
    data.lang = lang
    data.dir  = lang === 'ar' ? 'rtl' : 'ltr'
    data.builtAt = new Date().toISOString().slice(0, 10)
    const file = path.join(OUT, `manual.${lang}.json`)
    fs.writeFileSync(file, JSON.stringify(data))
    const blocks = data.sessions.reduce((n, s) => n + s.blocks.length, 0)
    console.log(`${lang}: ${data.sessions.length} sessions, ${blocks} blocks, ${Math.round(fs.statSync(file).size / 1024)} KB`)
  }
  app.quit()
})
