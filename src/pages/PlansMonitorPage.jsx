import React, { useEffect, useMemo, useState } from 'react'
import { BarChart3, ChevronLeft, ChevronRight, FileDown, AlertTriangle, ChevronDown, ChevronUp, Receipt, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import usePlansData from '../components/plans/usePlansData'
import {
  buildMonitor, periodOf, shiftPeriod, todayYmd, fmtDay, fmtMoney, customerLabel, scheduleText,
  PLAN_KINDS, PLAN_STATE_LABEL, postCharge, setChargePaid, voidCharge,
} from '../lib/deliveryPlans'
import { buildPlansMonitorPdf, plansMonitorPdfName } from '../lib/plansMonitorPdf'

/* Plans monitor (fix178) — every plan customer for a week or a month: trips
   planned, done and left, what was charged, and what is paid or pending.
   Admin, super admin and Senior Call Center (user, 7 Dec 2026); the route
   refuses Call Center.

   Charges are posted here (or automatically when a plan's orders are made).
   A CASH charge is marked paid here when collected; a CREDIT charge sits on
   the customer's statement and is settled on Credit Accounts Settlements, so
   it is shown "on account", never paid or pending one by one. Every money
   figure is per currency. */

const KINDS = [['', 'All plans'], ...Object.entries(PLAN_KINDS)]
const MONEY = [
  ['', 'Any payment state'], ['pending', 'Cash pending'], ['paid', 'Cash paid'], ['account', 'On credit account'],
  ['unposted', 'Not charged yet'], ['overdue', 'Overdue'],
]
const METHODS = ['cash', 'card', 'bank_transfer', 'cheque', 'other']

function moneyCell(money, key) {
  const parts = Object.entries(money || {}).filter(([, m]) => m[key]).map(([c, m]) => fmtMoney(m[key], c))
  return parts.length ? parts.map(p => <div key={p}>{p}</div>) : <span className="text-slate-600">—</span>
}

export default function PlansMonitorPage() {
  const { currentUser } = useAuth()
  const userName = `${currentUser?.first_name ?? ''} ${currentUser?.last_name ?? ''}`.trim() || currentUser?.username || null
  const { plans, orders, charges, loading, error, missing, partial, reload } = usePlansData()
  const today = todayYmd()
  const [view, setView]     = useState(() => periodOf(today, 'month'))
  const [kind, setKind]     = useState('')
  const [moneyF, setMoneyF] = useState('')
  const [open, setOpen]     = useState(null)
  const [busy, setBusy]     = useState(false)
  const [msg, setMsg]       = useState('')
  const [payFor, setPayFor] = useState(null)       // { charge, method, reference }
  const [voidFor, setVoidFor] = useState(null)     // { charge, reason }
  const [company, setCompany] = useState(null)

  useEffect(() => {
    supabase.from('companies').select('name').limit(1).maybeSingle()
      .then(({ data }) => setCompany(data ?? null), () => {})
  }, [])

  const monitor = useMemo(() => buildMonitor({ plans, orders, charges, view, today }), [plans, orders, charges, view, today])
  const rows = useMemo(() => monitor.rows.filter(r => {
    if (kind && r.plan.kind !== kind) return false
    const m = Object.values(r.money)
    if (moneyF === 'pending'  && !m.some(x => x.cashPending > 0)) return false
    if (moneyF === 'paid'     && !m.some(x => x.cashPaid > 0)) return false
    if (moneyF === 'account'  && !m.some(x => x.onAccount > 0)) return false
    if (moneyF === 'unposted' && !r.flags.unposted) return false
    if (moneyF === 'overdue'  && !r.flags.overdue) return false
    return true
  }), [monitor, kind, moneyF])
  // Totals follow the rows shown, per currency.
  const totals = useMemo(() => {
    const t = {}
    for (const r of rows) for (const [c, m] of Object.entries(r.money)) {
      const x = (t[c] ||= { charged: 0, cashPaid: 0, cashPending: 0, onAccount: 0 })
      for (const k of Object.keys(x)) x[k] = Math.round((x[k] + m[k]) * 100) / 100
    }
    return t
  }, [rows])
  const postable = useMemo(() => rows.flatMap(r => r.periodCharges
    .filter(x => !x.charge && !x.problem && x.range.start <= today).map(x => ({ plan: r.plan, range: x.range }))), [rows, today])

  async function run(fn, done) {
    setBusy(true); setMsg('')
    const { error: e } = await fn()
    setBusy(false)
    if (e) setMsg(e.message); else { done?.(); reload() }
  }

  async function postAll() {
    setBusy(true); setMsg('')
    let ok = 0; const bad = []
    for (const { plan, range } of postable) {
      const { error: e } = await postCharge(plan, range, { user: currentUser, userName, companyId: plan.company_id })
      if (e && !/duplicate|uq_delivery_plan_charges_period/i.test(e.message)) bad.push(`${customerLabel(plan.customer)}: ${e.message}`)
      else if (!e) ok++
    }
    setBusy(false)
    setMsg(`${ok} charge${ok === 1 ? '' : 's'} posted.${bad.length ? ` Not posted — ${bad.join('; ')}` : ''}`)
    reload()
  }

  async function exportPdf() {
    const filterLabel = [kind && PLAN_KINDS[kind], moneyF && MONEY.find(m => m[0] === moneyF)?.[1]].filter(Boolean).join(' · ')
    const doc = await buildPlansMonitorPdf({ monitor: { view, rows, totals }, company, generatedBy: userName || '', filterLabel })
    doc.save(plansMonitorPdfName(view))
  }

  if (missing) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 p-6">
        <BarChart3 className="w-10 h-10 text-slate-600" />
        <p className="text-slate-300 font-medium">Delivery plans are not set up yet</p>
        <p className="text-slate-500 text-sm">Run supabase-fix178.sql in the Supabase SQL editor, then reopen this page.</p>
      </div>
    )
  }

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        <BarChart3 className="w-5 h-5 text-brand-400" />
        {['week', 'month'].map(p => (
          <button key={p} type="button" onClick={() => setView(periodOf(view.start, p))}
            className={`px-2.5 py-1 rounded-md text-xs border ${view.period === p ? 'bg-brand-500/20 border-brand-500/50 text-brand-300' : 'border-surface-border text-slate-400'}`}>
            {p === 'week' ? 'Week' : 'Month'}
          </button>
        ))}
        <button type="button" className="btn-ghost p-1.5 border border-surface-border" onClick={() => setView(v => shiftPeriod(v, -1))}><ChevronLeft className="w-3.5 h-3.5" /></button>
        <span className="text-xs text-slate-200 min-w-[150px] text-center">{view.label}</span>
        <button type="button" className="btn-ghost p-1.5 border border-surface-border" onClick={() => setView(v => shiftPeriod(v, 1))}><ChevronRight className="w-3.5 h-3.5" /></button>
        <button type="button" className="btn-ghost text-xs border border-surface-border" onClick={() => setView(periodOf(today, view.period))}>Today</button>
        <select className="input w-auto text-xs" value={kind} onChange={e => setKind(e.target.value)}>
          {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select className="input w-auto text-xs" value={moneyF} onChange={e => setMoneyF(e.target.value)}>
          {MONEY.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <div className="ml-auto flex gap-2">
          <button type="button" className="btn-ghost text-xs border border-surface-border disabled:opacity-50"
            disabled={busy || postable.length === 0} onClick={postAll}
            title="Post the charge of every plan period shown that has started and has none yet">
            <Receipt className="w-3.5 h-3.5 inline mr-1" />Post charges ({postable.length})
          </button>
          <button type="button" className="btn-primary text-xs disabled:opacity-50" disabled={loading} onClick={exportPdf}>
            <FileDown className="w-3.5 h-3.5 inline mr-1" />PDF
          </button>
        </div>
      </div>
      <p className="text-[11px] text-slate-500">
        {fmtDay(view.start)} – {fmtDay(view.end)}. A plan’s periods are its own: weekly plans show the weeks that start in this range.
        Cancelled and failed orders do not use a trip. Credit charges are settled with the customer’s statement on Credit Accounts Settlements.
      </p>

      {error && <p className="text-xs text-red-400">{error}</p>}
      {msg && <p className="text-xs text-slate-300">{msg}</p>}
      {partial && (
        <p className="text-xs text-amber-400 flex gap-1.5"><AlertTriangle className="w-3.5 h-3.5" />
          Not everything could be read — figures below may be short. Reload before relying on them.</p>
      )}

      {/* totals per currency */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {Object.keys(totals).length === 0 && <div className="card px-4 py-3 text-xs text-slate-500">No charges in this period.</div>}
        {Object.entries(totals).map(([c, t]) => (
          <div key={c} className="card px-4 py-3 text-xs space-y-1">
            <div className="text-slate-400 font-semibold">{c}</div>
            <div className="flex justify-between"><span className="text-slate-500">Charged</span><span className="text-slate-100">{fmtMoney(t.charged, c)}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">Cash paid</span><span className="text-emerald-300">{fmtMoney(t.cashPaid, c)}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">Cash pending</span><span className="text-amber-300">{fmtMoney(t.cashPending, c)}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">On credit accounts</span><span className="text-sky-300">{fmtMoney(t.onAccount, c)}</span></div>
          </div>
        ))}
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-slate-500 uppercase tracking-wider text-[10px] border-b border-surface-border">
              <th className="px-3 py-2">Customer / plan</th>
              <th className="px-3 py-2">Schedule</th>
              <th className="px-3 py-2 text-right">Planned</th>
              <th className="px-3 py-2 text-right">Done</th>
              <th className="px-3 py-2 text-right">Open</th>
              <th className="px-3 py-2 text-right">Left</th>
              <th className="px-3 py-2 text-right">Charged</th>
              <th className="px-3 py-2 text-right">Cash paid</th>
              <th className="px-3 py-2 text-right">Cash pending</th>
              <th className="px-3 py-2 text-right">On account</th>
              <th className="px-3 py-2">Flags</th>
              <th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-surface-border">
            {loading && <tr><td colSpan={12} className="px-3 py-6 text-center text-slate-500">Loading…</td></tr>}
            {!loading && rows.length === 0 && <tr><td colSpan={12} className="px-3 py-6 text-center text-slate-500">No plans in this period.</td></tr>}
            {rows.map(r => (
              <React.Fragment key={r.plan.id}>
                <tr className="hover:bg-surface-hover/40 cursor-pointer" onClick={() => setOpen(o => o === r.plan.id ? null : r.plan.id)}>
                  <td className="px-3 py-2">
                    <div className="text-slate-200">{customerLabel(r.plan.customer)}</div>
                    <div className="text-slate-500">{r.plan.name || PLAN_KINDS[r.plan.kind]} · {PLAN_STATE_LABEL[r.state]}</div>
                  </td>
                  <td className="px-3 py-2 text-slate-400">{scheduleText(r.plan)}</td>
                  <td className="px-3 py-2 text-right text-slate-200">{r.planned}</td>
                  <td className="px-3 py-2 text-right text-emerald-300">{r.done}</td>
                  <td className="px-3 py-2 text-right text-slate-300">{r.open}</td>
                  <td className="px-3 py-2 text-right">{r.left}{r.over > 0 && <div className="text-amber-400">+{r.over} over</div>}</td>
                  <td className="px-3 py-2 text-right text-slate-200 whitespace-nowrap">{moneyCell(r.money, 'charged')}</td>
                  <td className="px-3 py-2 text-right text-emerald-300 whitespace-nowrap">{moneyCell(r.money, 'cashPaid')}</td>
                  <td className="px-3 py-2 text-right text-amber-300 whitespace-nowrap">{moneyCell(r.money, 'cashPending')}</td>
                  <td className="px-3 py-2 text-right text-sky-300 whitespace-nowrap">{moneyCell(r.money, 'onAccount')}</td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      {r.flags.overdue && <span className="px-1.5 rounded bg-red-500/15 text-red-300">overdue</span>}
                      {r.flags.unposted && <span className="px-1.5 rounded bg-amber-500/15 text-amber-300">not charged</span>}
                      {r.flags.noPrice && <span className="px-1.5 rounded bg-amber-500/15 text-amber-300">no price</span>}
                      {r.flags.usedUp && <span className="px-1.5 rounded bg-sky-500/15 text-sky-300">used up</span>}
                      {r.flags.endingSoon && <span className="px-1.5 rounded bg-slate-500/20 text-slate-300">ends {r.plan.ends_on}</span>}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-slate-500">{open === r.plan.id ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}</td>
                </tr>
                {open === r.plan.id && (
                  <tr>
                    <td colSpan={12} className="px-5 py-3 bg-surface-hover/30">
                      <div className="space-y-1.5">
                        {r.periodCharges.map(({ range, charge, problem }) => (
                          <div key={range.start} className="flex items-center gap-3 text-xs">
                            <span className="text-slate-300 w-48">{range.label}</span>
                            {charge ? (
                              <>
                                <span className="text-slate-200 w-32">{fmtMoney(charge.amount, charge.currency)}</span>
                                <span className="text-slate-500 w-40">
                                  {charge.account_nature === 'Credit' ? 'On credit account'
                                    : charge.is_paid ? `Paid ${String(charge.paid_at).slice(0, 10)}${charge.paid_method ? ` · ${charge.paid_method}` : ''}`
                                    : 'Cash — pending'}
                                </span>
                                {charge.account_nature !== 'Credit' && (
                                  <button type="button" className="btn-ghost text-xs border border-surface-border disabled:opacity-50" disabled={busy}
                                    onClick={() => charge.is_paid
                                      ? run(() => setChargePaid(charge, false, { user: currentUser, userName }))
                                      : setPayFor({ charge, method: 'cash', reference: '' })}>
                                    {charge.is_paid ? 'Mark unpaid' : 'Mark paid'}
                                  </button>
                                )}
                                <button type="button" className="btn-ghost text-xs text-slate-500 hover:text-red-400 disabled:opacity-50" disabled={busy}
                                  onClick={() => setVoidFor({ charge, reason: '' })}>Void</button>
                              </>
                            ) : (
                              <>
                                <span className="text-slate-500 w-72">{problem || (range.start > today ? 'Not started yet' : 'Not charged yet')}</span>
                                {!problem && range.start <= today && (
                                  <button type="button" className="btn-ghost text-xs border border-surface-border disabled:opacity-50" disabled={busy}
                                    onClick={() => run(() => postCharge(r.plan, range, { user: currentUser, userName, companyId: r.plan.company_id }))}>
                                    Post charge
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        ))}
                        <p className="text-[11px] text-slate-500 pt-1">
                          Account {r.plan.account?.code || '—'} · trips counted from orders made from this plan; open orders count as used.
                        </p>
                      </div>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {payFor && (
        <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setPayFor(null)}>
          <div className="card w-full max-w-sm p-5 space-y-3" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-100">Record payment — {fmtMoney(payFor.charge.amount, payFor.charge.currency)}</h3>
              <button type="button" className="btn-ghost p-1 ml-auto" onClick={() => setPayFor(null)}><X className="w-4 h-4" /></button>
            </div>
            <div>
              <label className="label">Method</label>
              <select className="input" value={payFor.method} onChange={e => setPayFor(p => ({ ...p, method: e.target.value }))}>
                {METHODS.map(m => <option key={m} value={m}>{m.replace('_', ' ')}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Reference (optional)</label>
              <input className="input" value={payFor.reference} onChange={e => setPayFor(p => ({ ...p, reference: e.target.value }))} />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-ghost text-xs border border-surface-border" onClick={() => setPayFor(null)}>Cancel</button>
              <button type="button" className="btn-primary text-xs disabled:opacity-50" disabled={busy}
                onClick={() => run(() => setChargePaid(payFor.charge, true, { user: currentUser, userName, method: payFor.method, reference: payFor.reference }), () => setPayFor(null))}>
                Mark paid
              </button>
            </div>
          </div>
        </div>
      )}

      {voidFor && (
        <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setVoidFor(null)}>
          <div className="card w-full max-w-sm p-5 space-y-3" onClick={e => e.stopPropagation()}>
            <h3 className="text-sm font-semibold text-slate-100">Void this charge?</h3>
            <p className="text-xs text-slate-400">
              {fmtMoney(voidFor.charge.amount, voidFor.charge.currency)} for {fmtDay(voidFor.charge.period_start)}. A voided charge stays on record
              and leaves every total; the period can then be charged again.
            </p>
            <div>
              <label className="label">Reason</label>
              <input className="input" value={voidFor.reason} onChange={e => setVoidFor(v => ({ ...v, reason: e.target.value }))} />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-ghost text-xs border border-surface-border" onClick={() => setVoidFor(null)}>Cancel</button>
              <button type="button" className="btn-primary text-xs bg-red-600 hover:bg-red-500 disabled:opacity-50"
                disabled={busy || !voidFor.reason.trim()}
                onClick={() => run(() => voidCharge(voidFor.charge, voidFor.reason, userName), () => setVoidFor(null))}>
                Void
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
