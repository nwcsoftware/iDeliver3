import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from 'recharts'
import { AlertTriangle, ChevronLeft, ChevronRight, ClipboardList, FileDown, Info, PieChart as PieIcon } from 'lucide-react'
import { useApp } from '../context/AppContext'
import { useAuth } from '../context/AuthContext'
import { supabase, fetchAllRows } from '../lib/supabase'
import { fmtAmount } from '../lib/orderAmounts'
import {
  PERIODS, DEFAULT_PERIOD, summaryWindow, buildSummaryReport, retailSlices, dayText, qtyText,
  monthKey, shiftMonth,
} from '../lib/summaryReport'
import { buildSummaryPdf, summaryPdfName } from '../lib/summaryReportPdf'
import DataLoadingOverlay from '../components/ui/DataLoadingOverlay'

/* Summary report — four lines an admin reads at a glance:
   credit-account orders, ads, partners' orders, and our retail goods by item.
   Each with how many, and what they were worth in each currency.

   The lines overlap, so the page never adds them up. What each one counts —
   and why the pie is drawn from the retail items rather than from the four
   lines — is in lib/summaryReport; read the header there before trusting a
   number. The PDF is built from the same model the screen shows, never from a
   second calculation. */

const SURFACE = '#1e293b'

function SliceTooltip({ active, payload }) {
  if (!active || !payload?.length) return null
  const d = payload[0].payload
  return (
    <div className="rounded-lg border border-surface-border bg-surface-card/95 px-3 py-2 text-xs shadow-xl">
      <p className="text-slate-200">{d.label}</p>
      <p className="tabular-nums text-slate-400">{qtyText(d.value)} units · {d.share}%</p>
      {d.folded && <p className="mt-1 max-w-[220px] text-[10px] text-slate-500">{d.folded.join(', ')}</p>}
    </div>
  )
}

export default function SummaryReportPage() {
  const { orders, ordersError, ordersFullyLoaded, loadFullOrderHistory, COMPANY_ID } = useApp()
  const { currentUser } = useAuth()

  // Every window can reach past the startup window, so pull the whole history once.
  useEffect(() => { loadFullOrderHistory?.() }, [loadFullOrderHistory])

  const [periodKey,  setPeriodKey]  = useState(DEFAULT_PERIOD)
  const [customFrom, setCustomFrom] = useState('')
  const [customTo,   setCustomTo]   = useState('')
  const [pickedMonth, setPickedMonth] = useState(() => monthKey())

  /* Item lines with their product: the shared order list carries items without
     a product name or quantity, so the Retails rows need their own read. Each
     line is then tied to an order from the shared list, which is what keeps
     the four rows agreeing on which orders count. */
  const [items,      setItems]      = useState([])
  const [hiddenIds,  setHiddenIds]  = useState(() => new Set())
  const [extraReady, setExtraReady] = useState(false)
  const [extraError, setExtraError] = useState('')

  const loadExtras = useCallback(async () => {
    setExtraReady(false); setExtraError('')
    const [it, hid] = await Promise.all([
      fetchAllRows(() => supabase.from('order_items')
        .select('id, order_id, product_id, quantity, unit_price, line_total, currency, is_deleted, '
          + 'product:products(code, name, is_service, is_advertisement)')
        .not('product_id', 'is', null)
        .order('id')),
      // Hidden test accounts (fix176) are out of every total, for everyone.
      fetchAllRows(() => {
        let q = supabase.from('contacts').select('id').eq('is_hidden', true)
        if (COMPANY_ID) q = q.eq('company_id', COMPANY_ID)
        return q
      }),
    ])
    if (it.error) setExtraError(it.error.message || 'Could not read the retail items.')
    setItems(Array.isArray(it.data) ? it.data : [])
    // A database without fix176 has no is_hidden column; nothing is hidden there.
    setHiddenIds(new Set((hid.data ?? []).map(r => r.id)))
    setExtraReady(true)
  }, [COMPANY_ID])
  useEffect(() => { loadExtras() }, [loadExtras])

  /* The company letterhead for the PDF. Allowed to fail — a missing companies
     row costs the document a name, not the document. */
  const [company, setCompany] = useState(null)
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const { data } = await supabase.from('companies').select('name').limit(1).maybeSingle()
        if (alive) setCompany(data ?? null)
      } catch { /* the header falls back to the product name */ }
    })()
    return () => { alive = false }
  }, [])

  const period = useMemo(
    () => summaryWindow(periodKey, { customFrom, customTo, pickedMonth }),
    [periodKey, customFrom, customTo, pickedMonth])

  const model = useMemo(
    () => buildSummaryReport({ orders, items, hiddenIds, from: period.from, to: period.to }),
    [orders, items, hiddenIds, period.from, period.to])

  const slices     = useMemo(() => retailSlices(model.retailItems), [model.retailItems])
  const curs       = model.currencies
  const customOpen = periodKey === 'custom'
  /* Month by month never runs past the current month: a month with nothing
     dated in it yet would read as a dead one. */
  const thisMonth  = monthKey()
  const atLatest   = pickedMonth >= thisMonth
  const customDone = !customOpen || (customFrom && customTo)

  const [pdfBusy,  setPdfBusy]  = useState(false)
  const [pdfError, setPdfError] = useState('')
  async function downloadPDF() {
    setPdfBusy(true); setPdfError('')
    try {
      const doc = await buildSummaryPdf({
        model, period, slices, company,
        generatedBy: `${currentUser?.first_name ?? ''} ${currentUser?.last_name ?? ''}`.trim()
          || currentUser?.username || '',
      })
      doc.save(summaryPdfName(model))
    } catch (e) {
      setPdfError(e?.message || 'Could not build the PDF.')
    } finally {
      setPdfBusy(false)
    }
  }

  /* Hold the page until the FULL history is in: a "last 3 months" figure drawn
     from the few days loaded at sign-in is not a slow answer but a wrong one. */
  const busy = (!ordersFullyLoaded && !ordersError) || !extraReady
  const money = (m, c) => (m?.[c] ? fmtAmount(m[c], c) : '—')

  return (
    <div className="flex-1 space-y-5 overflow-y-auto p-6">
      <DataLoadingOverlay
        open={busy}
        title="Building the summary report"
        subtitle="Reading every order the window can reach…"
        steps={[
          { label: 'Loading the order history', done: ordersFullyLoaded },
          { label: 'Loading the retail items', done: extraReady },
        ]}
      />

      {((ordersError && !ordersFullyLoaded) || extraError) && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3">
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-400" />
          <p className="text-xs text-amber-200/90">
            Not everything could be loaded — the figures below are incomplete.
            <span className="ml-1 text-amber-200/60">{extraError || ordersError}</span>
          </p>
        </div>
      )}

      {/* ── the window ───────────────────────────────────────────────────── */}
      <div className="card space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          {PERIODS.map(p => (
            <button key={p.key} type="button" onClick={() => setPeriodKey(p.key)} title={p.note}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                periodKey === p.key ? 'bg-brand-600 text-white' : 'text-slate-400 hover:bg-surface-hover hover:text-slate-100'
              }`}>
              {p.label}
            </button>
          ))}
          {periodKey === 'pickMonth' && (
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => setPickedMonth(m => shiftMonth(m, -1))}
                className="btn-ghost p-1.5 text-slate-400" title="Previous month">
                <ChevronLeft className="h-4 w-4" />
              </button>
              <input type="month" className="input w-auto py-1 text-xs" value={pickedMonth} max={thisMonth}
                onChange={e => e.target.value && setPickedMonth(e.target.value > thisMonth ? thisMonth : e.target.value)} />
              <button type="button" onClick={() => setPickedMonth(m => shiftMonth(m, 1))} disabled={atLatest}
                className="btn-ghost p-1.5 text-slate-400 disabled:opacity-30" title="Next month">
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
          {customOpen && (
            <div className="flex items-center gap-1.5">
              <input type="date" className="input w-auto py-1 text-xs" value={customFrom}
                onChange={e => setCustomFrom(e.target.value)} />
              <span className="text-xs text-slate-600">to</span>
              <input type="date" className="input w-auto py-1 text-xs" value={customTo}
                onChange={e => setCustomTo(e.target.value)} />
            </div>
          )}
          <button type="button" onClick={downloadPDF} disabled={busy || pdfBusy || !customDone}
            className="btn-primary ml-auto text-xs disabled:opacity-40">
            <FileDown className="h-4 w-4" /> {pdfBusy ? 'Building…' : 'Export PDF'}
          </button>
        </div>
        <p className="border-t border-surface-border pt-3 text-xs text-slate-500">
          <span className="text-slate-300">{dayText(model.from)} – {dayText(model.to)}</span>
          {customOpen && !customDone && <span className="ml-2 text-amber-300/80">pick both days — showing this month meanwhile</span>}
          <span className="mx-2 text-slate-600">·</span>closed orders only
          <span className="mx-2 text-slate-600">·</span>{model.counted.toLocaleString()} counted
          {model.freeSkipped > 0 && (
            <span title="A free order is waived, so it earns nothing. It is left out rather than counted at face value.">
              <span className="mx-2 text-slate-600">·</span>{model.freeSkipped.toLocaleString()} free left out
            </span>
          )}
          {model.openSkipped > 0 && (
            <span title="Still open, so still able to change. They are counted the day they close.">
              <span className="mx-2 text-slate-600">·</span>{model.openSkipped.toLocaleString()} still open
            </span>
          )}
        </p>
        {pdfError && <p className="text-xs text-red-400">{pdfError}</p>}
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        {/* ── the table ─────────────────────────────────────────────────── */}
        <div className="card overflow-hidden xl:col-span-2">
          <div className="flex items-center gap-2 border-b border-surface-border px-5 py-4">
            <ClipboardList className="h-4 w-4 text-brand-300" />
            <h2 className="text-sm font-semibold text-slate-200">Summary</h2>
            <span className="ml-auto text-[11px] text-slate-500">{period.label}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b border-surface-border text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-2.5 text-left font-semibold">Description</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Quantity</th>
                  {curs.map(c => <th key={c} className="px-4 py-2.5 text-right font-semibold">Total {c}</th>)}
                </tr>
              </thead>
              <tbody>
                {model.lines.map(l => {
                  const item = l.kind === 'item'
                  return (
                    <tr key={l.key}
                      className={`border-b border-surface-border/60 last:border-0 ${l.kind === 'group' ? 'bg-surface-hover/40' : ''}`}>
                      <td className={`py-2.5 ${item ? 'pl-9 pr-4' : 'px-4'}`}>
                        <p className={item ? 'text-slate-300' : 'font-semibold text-slate-100'}>{l.label}</p>
                        {l.what && <p className="text-[11px] text-slate-500">{l.what}</p>}
                      </td>
                      <td className="px-3 py-2.5">
                        <p className={`tabular-nums ${item ? 'text-slate-300' : 'font-semibold text-slate-100'}`}>
                          {qtyText(l.qty)} <span className="text-xs font-normal text-slate-500">{l.unit}</span>
                        </p>
                        {l.sub && <p className="text-[11px] text-slate-500">{l.sub}</p>}
                      </td>
                      {curs.map(c => (
                        <td key={c} className={`px-4 py-2.5 text-right tabular-nums ${
                          l.money[c] ? (item ? 'text-slate-300' : 'font-semibold text-slate-100') : 'text-slate-600'}`}>
                          {money(l.money, c)}
                        </td>
                      ))}
                    </tr>
                  )
                })}
                {model.retailItems.length === 0 && (
                  <tr><td colSpan={2 + curs.length} className="py-3 pl-9 text-xs text-slate-500">No retail items sold in this window.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {/* Said on the page, not hidden in a tooltip: the first thing a reader
              does with four totals is add them up. */}
          <div className="flex items-start gap-2 border-t border-surface-border px-5 py-3">
            <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-sky-400" />
            <p className="text-[11px] text-slate-500">
              The lines overlap — a partner&rsquo;s order may be billed to a credit account, and most retail items sit on
              credit orders — so they are not added together. Totals are the orders&rsquo; own totals, one column per
              currency, never converted. Dated by the day the order closed.
            </p>
          </div>
        </div>

        {/* ── the pie ───────────────────────────────────────────────────── */}
        <div className="card p-5">
          <h2 className="text-sm font-semibold text-slate-200">Retail items sold</h2>
          <p className="mt-0.5 text-xs text-slate-500">Share of units — they add up across items whatever currency each sold in.</p>
          {slices.length === 0 ? (
            <div className="flex h-[260px] flex-col items-center justify-center gap-2 text-center">
              <PieIcon className="h-7 w-7 text-slate-600" />
              <p className="text-xs text-slate-500">No retail items sold in this window.</p>
            </div>
          ) : (
            <>
              <ResponsiveContainer width="100%" height={220}>
                <PieChart>
                  <Pie data={slices} dataKey="value" nameKey="label" cx="50%" cy="50%"
                    innerRadius={50} outerRadius={90} paddingAngle={2}
                    stroke={SURFACE} strokeWidth={2} isAnimationActive={false}>
                    {slices.map(s => <Cell key={s.key} fill={s.color} />)}
                  </Pie>
                  <Tooltip content={<SliceTooltip />} />
                </PieChart>
              </ResponsiveContainer>
              <dl className="mt-3 space-y-1.5">
                {slices.map(s => (
                  <div key={s.key} className="flex items-center gap-2 text-xs">
                    <span className="h-2.5 w-2.5 flex-shrink-0 rounded-[3px]" style={{ background: s.color }} />
                    <dt className="min-w-0 flex-1 truncate text-slate-400" title={s.folded ? s.folded.join(', ') : s.label}>{s.label}</dt>
                    <dd className="tabular-nums text-slate-200">{qtyText(s.value)}</dd>
                    <dd className="w-9 text-right tabular-nums text-slate-500">{s.share}%</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
