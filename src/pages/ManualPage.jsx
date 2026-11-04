import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { BookOpen, ChevronLeft, ChevronRight, Languages, Link2, Search, X } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { isStrictAdmin } from '../lib/roles'
import {
  LANGS, ROLE_FILTERS, manualRoleOf, sessionFor, loadManual, searchManual, queryTerms,
  markAll, unmarkAll, shortTitle,
} from '../lib/manual'
import './manual.css'

/* Training Manual — the administrator's training manual, inside the app, with
   search and filters.

   Built from the same HTML as the printed manual (scripts/build-manual.cjs), so
   what is read here is what is printed. Each session is cut into blocks — a
   numbered step, a box, a table — and every block has its own address
   (#/manual?s=s15&b=s15-4), so a trainer can send a colleague the exact step.

   Who sees which sessions is decided in lib/manual. A Senior Call Center or Call
   Center user sees their own rank's sessions; an admin can switch to any rank's
   view. That is a filter on the screen, not a restriction — said there. */

const LANG_KEY = 'ideliver:manual:lang'
const readLang = () => { try { return localStorage.getItem(LANG_KEY) === 'ar' ? 'ar' : 'en' } catch { return 'en' } }

const PART_WORD = { en: 'Part', ar: 'الجزء' }
const APPX_WORD = { en: 'Appendices', ar: 'الملاحق' }

export default function ManualPage() {
  const { currentUser } = useAuth()
  const admin    = isStrictAdmin(currentUser?.role)
  const ownRole  = manualRoleOf(currentUser?.role)
  const [params, setParams] = useSearchParams()

  const [lang, setLangState] = useState(readLang)
  const setLang = (l) => { setLangState(l); try { localStorage.setItem(LANG_KEY, l) } catch { /* per-device nicety */ } }

  const [manual, setManual] = useState(null)
  const [error,  setError]  = useState('')
  useEffect(() => {
    let alive = true
    setError('')
    loadManual(lang).then(m => { if (alive) setManual(m) }).catch(e => { if (alive) setError(e.message) })
    return () => { alive = false }
  }, [lang])

  // Only an admin may look through another rank's eyes.
  const [roleView, setRoleView] = useState(ownRole)
  const roleKey = admin ? roleView : ownRole
  const [part,  setPart]  = useState('all')
  const [query, setQuery] = useState('')

  const sessions = useMemo(() => (manual?.sessions ?? [])
    .filter(s => sessionFor(s, roleKey))
    .filter(s => part === 'all' || (part === 'appx' ? !s.part : s.part === part)), [manual, roleKey, part])

  const hits  = useMemo(() => searchManual(manual, sessions, query), [manual, sessions, query])
  const terms = useMemo(() => queryTerms(query), [query])

  /* The session on screen comes from the address, so the back button and a
     shared link both work; it falls back to the first session the filters
     allow, so a filter never leaves the pane showing something it hides. */
  const wanted  = params.get('s')
  const target  = params.get('b')
  const current = sessions.find(s => s.id === wanted) || sessions[0] || null
  const index   = current ? sessions.indexOf(current) : -1

  const open = useCallback((sid, bid = null) => {
    const next = { s: sid }
    if (bid) next.b = bid
    setParams(next, { replace: false })
  }, [setParams])

  /* ── the reading pane: scroll to the asked-for block, mark the search terms ── */
  const paneRef = useRef(null)
  const docRef  = useRef(null)

  useLayoutEffect(() => {
    const root = docRef.current
    if (!root) return
    unmarkAll(root)
    markAll(root, terms)
  }, [current?.id, lang, terms])

  useEffect(() => {
    const pane = paneRef.current
    if (!pane || !current) return
    if (target) {
      const el = document.getElementById(target)
      if (el) {
        el.scrollIntoView({ block: 'start' })
        el.classList.remove('m-target'); void el.offsetWidth; el.classList.add('m-target')
        return
      }
    }
    pane.scrollTop = 0
  }, [current?.id, target, lang])

  /* ── a screenshot opens full size ─────────────────────────────────────── */
  const [zoom, setZoom] = useState(null)
  const onDocClick = (e) => {
    const img = e.target.closest?.('img.shot')
    if (img) setZoom({ src: img.getAttribute('src'), alt: img.getAttribute('alt') || '' })
  }
  useEffect(() => {
    if (!zoom) return
    const k = (e) => { if (e.key === 'Escape') setZoom(null) }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [zoom])

  const [copied, setCopied] = useState('')
  const copyLink = async (b) => {
    const url = `${window.location.origin}${window.location.pathname}#/manual?s=${current.id}&b=${b.id}`
    try { await navigator.clipboard.writeText(url); setCopied(b.id); setTimeout(() => setCopied(''), 1600) } catch { /* clipboard refused */ }
  }

  const dir = manual?.dir || (lang === 'ar' ? 'rtl' : 'ltr')
  const partLabel = (k) => `${PART_WORD[lang]} ${k} · ${manual?.parts?.[k] ?? ''}`

  // The contents, grouped by part, in the manual's own order.
  const groups = useMemo(() => {
    const out = []
    for (const s of sessions) {
      const key = s.part || 'appx'
      let g = out.find(x => x.key === key)
      if (!g) { g = { key, label: s.part ? partLabel(s.part) : APPX_WORD[lang], sessions: [] }; out.push(g) }
      g.sessions.push(s)
    }
    return out
  }, [sessions, lang, manual]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex flex-1 overflow-hidden">
      {/* ── left: search, filters, contents or results ───────────────────── */}
      <aside className="flex w-80 flex-shrink-0 flex-col border-r border-surface-border">
        <div className="space-y-3 border-b border-surface-border p-4">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-brand-300" />
            <h1 className="text-sm font-semibold text-slate-100">Training Manual</h1>
            <div className="ml-auto flex items-center gap-0.5 rounded-lg bg-surface-hover/50 p-0.5" title="Language">
              <Languages className="mx-1 h-3.5 w-3.5 text-slate-500" />
              {LANGS.map(l => (
                <button key={l.key} type="button" onClick={() => setLang(l.key)}
                  className={`rounded-md px-2 py-0.5 text-xs ${lang === l.key ? 'bg-brand-600 text-white' : 'text-slate-400 hover:text-slate-200'}`}>
                  {l.label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              className="input w-full py-1.5 pl-8 pr-7 text-sm"
              placeholder={lang === 'ar' ? 'ابحث في الدليل…' : 'Search the manual…'}
              dir="auto"
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
            {query && (
              <button type="button" onClick={() => setQuery('')} title="Clear"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex gap-2">
            {admin ? (
              <select className="input flex-1 py-1 text-xs" value={roleView} onChange={e => setRoleView(e.target.value)}
                title="See the manual as each rank is taught it">
                {ROLE_FILTERS.map(r => <option key={r.key} value={r.key}>{r.key === 'all' ? r.label : `As ${r.label}`}</option>)}
              </select>
            ) : null}
            <select className="input flex-1 py-1 text-xs" value={part} onChange={e => setPart(e.target.value)}>
              <option value="all">{lang === 'ar' ? 'كلّ الأجزاء' : 'All parts'}</option>
              {Object.keys(manual?.parts ?? {}).map(k => <option key={k} value={k}>{partLabel(k)}</option>)}
              <option value="appx">{APPX_WORD[lang]}</option>
            </select>
          </div>
          {!admin && (
            <p className="text-[11px] text-slate-500">
              Showing the sessions for your role ({ROLE_FILTERS.find(r => r.key === ownRole)?.label}).
            </p>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-2" dir={dir}>
          {error && <p className="p-3 text-xs text-red-400">{error}</p>}
          {!manual && !error && <p className="p-3 text-xs text-slate-500">Loading the manual…</p>}

          {manual && query.trim() && (
            <>
              <p className="px-2 pb-2 pt-1 text-[11px] text-slate-500" dir="ltr">
                {hits.length === 0 ? 'Nothing found' : `${hits.length}${hits.length >= 150 ? '+' : ''} result${hits.length === 1 ? '' : 's'}`}
                {part !== 'all' || (admin && roleView !== 'all') ? ' — within the filters above' : ''}
              </p>
              {hits.map(h => (
                <button key={h.block.id} type="button" onClick={() => open(h.session.id, h.block.id)}
                  className={`mb-1 block w-full rounded-lg px-3 py-2 text-start transition-colors hover:bg-surface-hover ${
                    target === h.block.id ? 'bg-surface-hover' : ''}`}>
                  <p className="truncate text-[11px] text-slate-500">{h.session.title}</p>
                  <p className="text-xs font-medium text-slate-200">
                    {h.block.step ? `${h.block.step}. ` : ''}{h.block.title || (lang === 'ar' ? 'جدول' : 'Table')}
                  </p>
                  <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-slate-400">
                    {h.snippet.map((p, i) => p.hit
                      ? <mark key={i} className="rounded-sm bg-yellow-300/80 px-0.5 text-slate-900">{p.t}</mark>
                      : <span key={i}>{p.t}</span>)}
                  </p>
                </button>
              ))}
            </>
          )}

          {manual && !query.trim() && groups.map(g => (
            <div key={g.key} className="mb-3">
              <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">{g.label}</p>
              {g.sessions.map(s => (
                <button key={s.id} type="button" onClick={() => open(s.id)}
                  className={`block w-full rounded-lg px-3 py-1.5 text-start text-xs transition-colors ${
                    current?.id === s.id ? 'bg-brand-600/20 text-brand-200' : 'text-slate-300 hover:bg-surface-hover'}`}>
                  <span className="me-1.5 tabular-nums text-slate-500">{s.no ?? s.appendix}</span>
                  {shortTitle(s.title)}
                </button>
              ))}
            </div>
          ))}
          {manual && !query.trim() && sessions.length === 0 && (
            <p className="p-3 text-xs text-slate-500">No session matches these filters.</p>
          )}
        </div>
      </aside>

      {/* ── right: the session, on a white sheet ─────────────────────────── */}
      <section ref={paneRef} className="flex-1 overflow-y-auto bg-surface p-6">
        {current ? (
          <article ref={docRef} dir={dir} onClick={onDocClick}
            className="manual-doc mx-auto max-w-4xl rounded-xl px-10 py-8 shadow-xl">
            {current.kicker && <div className="kicker">{current.kicker}</div>}
            <h1>{current.title}</h1>
            {current.sub && <p className="sub" dangerouslySetInnerHTML={{ __html: current.sub }} />}
            {(current.roles?.length > 0 || current.roleNote) && (
              <p style={{ margin: '0 0 18px' }}>
                {current.roles.map(r => (
                  <span key={r} className={`chip ${r}`}>
                    {ROLE_FILTERS.find(x => x.key === r)?.label}{current.viewOnly?.includes(r) ? ' · view' : ''}
                  </span>
                ))}
                {current.roleNote && <span style={{ fontSize: 12, color: 'var(--muted)', marginInlineStart: 6 }}
                  dangerouslySetInnerHTML={{ __html: current.roleNote }} />}
              </p>
            )}
            {current.intro && <div dangerouslySetInnerHTML={{ __html: current.intro }} />}

            {current.blocks.map(b => (
              <div key={b.id} id={b.id} className={`m-block ${b.kind === 'step' ? 'm-step' : ''}`}>
                <button type="button" className="m-link rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  onClick={(e) => { e.stopPropagation(); copyLink(b) }} title="Copy a link to this step">
                  {copied === b.id ? <span className="text-[11px] text-emerald-600">Copied</span> : <Link2 className="h-3.5 w-3.5" />}
                </button>
                {b.kind === 'step' && (
                  <>
                    <h3><span className="no">{b.step}</span><span dangerouslySetInnerHTML={{ __html: b.titleHtml }} /></h3>
                    <div dangerouslySetInnerHTML={{ __html: b.html }} />
                  </>
                )}
                {b.kind === 'box' && (
                  <div className={`box ${b.tone}`}>
                    {b.title && <h4>{b.title}</h4>}
                    <div dangerouslySetInnerHTML={{ __html: b.html }} />
                  </div>
                )}
                {b.kind === 'table' && <div dangerouslySetInnerHTML={{ __html: b.html }} />}
              </div>
            ))}

            {/* Previous / next, within what the filters allow. */}
            <div className="mt-8 flex items-center justify-between gap-3 border-t pt-4" style={{ borderColor: 'var(--line)' }} dir="ltr">
              {index > 0 ? (
                <button type="button" onClick={() => open(sessions[index - 1].id)}
                  className="flex min-w-0 items-center gap-1.5 text-sm text-indigo-600 hover:underline">
                  <ChevronLeft className="h-4 w-4 flex-shrink-0" />
                  <span className="truncate" dir={dir}>{sessions[index - 1].title}</span>
                </button>
              ) : <span />}
              {index >= 0 && index < sessions.length - 1 ? (
                <button type="button" onClick={() => open(sessions[index + 1].id)}
                  className="flex min-w-0 items-center gap-1.5 text-sm text-indigo-600 hover:underline">
                  <span className="truncate" dir={dir}>{sessions[index + 1].title}</span>
                  <ChevronRight className="h-4 w-4 flex-shrink-0" />
                </button>
              ) : <span />}
            </div>
            <p className="mt-4 text-center text-[11px]" style={{ color: 'var(--muted)' }} dir="ltr">
              The data in the screenshots is dummy data, for demonstration only.
            </p>
          </article>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <BookOpen className="h-8 w-8 text-slate-600" />
            <p className="text-sm text-slate-400">{manual ? 'No session matches these filters.' : (error || 'Loading the manual…')}</p>
          </div>
        )}
      </section>

      {zoom && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6" onClick={() => setZoom(null)}>
          <img src={zoom.src} alt={zoom.alt} className="max-h-full max-w-full rounded-lg shadow-2xl" />
          <button type="button" className="absolute right-4 top-4 rounded-full bg-black/50 p-2 text-white" title="Close (Esc)">
            <X className="h-5 w-5" />
          </button>
        </div>
      )}
    </div>
  )
}
