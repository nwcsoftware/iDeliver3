import React, { useEffect, useMemo, useState } from 'react'
import { PackagePlus, X, AlertTriangle, CheckCircle2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useApp } from '../../context/AppContext'
import { useAuth } from '../../context/AuthContext'
import {
  todayYmd, periodOf, shiftPeriod, fmtDay, scheduleWithOrders, allowanceOf, templateProblem,
  templateItems, makePlanOrders, chargeFor, chargeProblem, postCharge, customerLabel, PLAN_KINDS,
} from '../../lib/deliveryPlans'

/* Make a plan's orders — after a preview of exactly what will be created.

   Scheduled plans (fixed / chosen) list the dates of the period chosen, each
   with the order already made for it, if any; only dates with no order can be
   ticked, and the database refuses a second order for a date in any case.
   A trip-allowance plan makes one order for the day given, while trips remain.
   Over the allowance it makes none: that trip is an ordinary order at the
   ordinary fee (user, 7 Dec 2026), taken from the Orders page.

   The period's charge is posted with the orders when the plan has a price and
   none is posted yet — the charge follows the plan being used. */

export default function MakeOrdersModal({ plan, orders = [], charges = [], onClose, onDone }) {
  const { COMPANY_ID, refreshOrders } = useApp()
  const { currentUser } = useAuth()
  const userName = `${currentUser?.first_name ?? ''} ${currentUser?.last_name ?? ''}`.trim() || currentUser?.username || null
  const today = todayYmd()
  const scheduled = plan.kind !== 'allowance'

  const [range, setRange] = useState(() => {
    const cur = periodOf(today, plan.period)
    // Late in the period with nothing left to make, the next one is what is wanted.
    return cur
  })
  const [tripDay, setTripDay] = useState(today)
  const [picked, setPicked]   = useState(new Set())
  const [products, setProducts] = useState(null)
  const [busy, setBusy]       = useState(false)
  const [result, setResult]   = useState(null)

  useEffect(() => {
    supabase.from('products').select('id, name, unit_price, currency, is_active').limit(5000)
      .then(({ data }) => setProducts(data || []))
  }, [])
  const productsById = useMemo(() => new Map((products || []).map(p => [p.id, p])), [products])
  const items = useMemo(() => templateItems(plan, productsById), [plan, productsById])
  const problem = templateProblem(plan)

  const rows = useMemo(() => scheduled ? scheduleWithOrders(plan, orders, range.start, range.end) : [], [plan, orders, range, scheduled])
  // Tick every open date from today on; past dates are offered, not assumed.
  useEffect(() => {
    setPicked(new Set(rows.filter(r => !r.order && r.date >= today).map(r => r.date)))
  }, [rows, today])

  const allowance = !scheduled ? allowanceOf(plan, orders, tripDay || today) : null
  const ranges = [
    periodOf(today, 'week'), shiftPeriod(periodOf(today, 'week'), 1),
    periodOf(today, 'month'), shiftPeriod(periodOf(today, 'month'), 1),
  ]
  const rangeName = (r) => r.period === 'week'
    ? (r.start === ranges[0].start ? 'This week' : 'Next week')
    : (r.start === ranges[2].start ? 'This month' : 'Next month')

  async function go() {
    const dates = scheduled ? [...picked].sort() : [tripDay]
    if (!dates.length) return
    setBusy(true)
    const ctx = { productsById, user: currentUser, userName, companyId: COMPANY_ID }
    const res = await makePlanOrders(plan, dates, ctx, { scheduled })
    // Post the charge of every period an order was made in.
    const posted = [], notPosted = []
    const periods = new Map(res.made.map(m => { const p = periodOf(m.date, plan.period); return [p.start, p] }))
    for (const p of periods.values()) {
      if (chargeFor(charges, plan, p)) continue
      const why = chargeProblem(plan, p)
      if (why) { notPosted.push({ p, why }); continue }
      const { error } = await postCharge(plan, p, ctx)
      if (error && !/uq_delivery_plan_charges_period|duplicate/i.test(error.message)) notPosted.push({ p, why: error.message })
      else if (!error) posted.push(p)
    }
    if (res.made.length) refreshOrders?.(res.made.map(m => m.id))
    setBusy(false)
    setResult({ ...res, posted, notPosted })
  }

  return (
    <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div className="card w-full max-w-xl max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-2 px-5 py-3 border-b border-surface-border">
          <PackagePlus className="w-4 h-4 text-brand-400" />
          <h3 className="text-sm font-semibold text-slate-100">
            Make orders — {customerLabel(plan.customer)}{plan.name ? ` · ${plan.name}` : ''}
          </h3>
          <button type="button" onClick={onClose} className="btn-ghost p-1.5 ml-auto text-slate-500 hover:text-slate-200"><X className="w-4 h-4" /></button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-xs text-slate-400">
            {PLAN_KINDS[plan.kind]} · each order is a copy of the plan’s template with <b>no delivery fee</b> — the plan covers it.
          </p>

          {problem && <p className="text-xs text-red-400">{problem} Edit the plan first.</p>}
          {items.missing.length > 0 && (
            <p className="text-xs text-amber-400 flex gap-1.5"><AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
              Not on the order — no longer an active product: {items.missing.join(', ')}.</p>
          )}
          {products && (
            <p className="text-xs text-slate-500">
              Items: {items.lines.length ? items.lines.map(l => `${l.quantity} × ${l.name}`).join(', ') : 'none (delivery only)'}
            </p>
          )}

          {result ? (
            <div className="space-y-2 text-xs">
              {result.made.length > 0 && (
                <p className="text-emerald-400 flex gap-1.5"><CheckCircle2 className="w-3.5 h-3.5" />
                  {result.made.length} order{result.made.length === 1 ? '' : 's'} made: {result.made.map(m => `#${m.order_number} (${fmtDay(m.date)})`).join(', ')}.</p>
              )}
              {result.failed.map(f => <p key={f.date} className="text-red-400">{fmtDay(f.date)}: {f.reason}</p>)}
              {result.posted.map(p => <p key={p.start} className="text-slate-300">Charge posted for {p.label}.</p>)}
              {result.notPosted.map(({ p, why }) => <p key={p.start} className="text-amber-400">No charge for {p.label}: {why}</p>)}
              <div className="flex justify-end pt-2">
                <button type="button" className="btn-primary text-xs" onClick={() => onDone?.(result)}>Done</button>
              </div>
            </div>
          ) : scheduled ? (
            <>
              <div className="flex flex-wrap gap-1.5">
                {ranges.map(r => (
                  <button key={r.period + r.start} type="button" onClick={() => setRange(r)}
                    className={`px-3 py-1 rounded-md text-xs border ${range.start === r.start && range.period === r.period
                      ? 'bg-brand-500/20 border-brand-500/50 text-brand-300' : 'border-surface-border text-slate-400'}`}>
                    {rangeName(r)}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-slate-500">{fmtDay(range.start)} – {fmtDay(range.end)}</p>
              {rows.length === 0 && <p className="text-xs text-slate-500">No scheduled date in this period.</p>}
              <div className="divide-y divide-surface-border border border-surface-border rounded-md">
                {rows.map(r => (
                  <label key={r.date} className={`flex items-center gap-3 px-3 py-2 text-xs ${r.order ? 'opacity-60' : 'cursor-pointer'}`}>
                    <input type="checkbox" disabled={!!r.order} checked={picked.has(r.date)}
                      onChange={() => setPicked(s => { const n = new Set(s); n.has(r.date) ? n.delete(r.date) : n.add(r.date); return n })} />
                    <span className="text-slate-200 w-32">{fmtDay(r.date)}</span>
                    <span className="text-slate-500">
                      {r.order ? `Order #${r.order.order_number} already made${/cancel|fail/i.test(r.order.status || '') ? ` (${r.order.status})` : ''}`
                        : r.date < today ? 'In the past — tick to make it anyway' : 'Will be made'}
                    </span>
                  </label>
                ))}
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" className="btn-ghost text-xs border border-surface-border" onClick={onClose}>Cancel</button>
                <button type="button" className="btn-primary text-xs disabled:opacity-50"
                  disabled={busy || !!problem || !products || picked.size === 0} onClick={go}>
                  {busy ? 'Making…' : `Make ${picked.size} order${picked.size === 1 ? '' : 's'}`}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-end gap-3">
                <div>
                  <label className="label">Delivery date</label>
                  <input type="date" className="input" value={tripDay} onChange={e => setTripDay(e.target.value)} />
                </div>
                <p className="text-xs pb-2 text-slate-300">
                  {allowance.range.label}: <b>{allowance.used}</b> of {allowance.planned} trips used · <b>{allowance.left}</b> left
                </p>
              </div>
              {allowance.left <= 0 && (
                <p className="text-xs text-amber-400 flex gap-1.5"><AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
                  The allowance for {allowance.range.label} is used up. Another trip is an ordinary order at the normal
                  delivery fee — take it from the Orders page.</p>
              )}
              <div className="flex justify-end gap-2">
                <button type="button" className="btn-ghost text-xs border border-surface-border" onClick={onClose}>Cancel</button>
                <button type="button" className="btn-primary text-xs disabled:opacity-50"
                  disabled={busy || !!problem || !products || !tripDay || allowance.left <= 0} onClick={go}>
                  {busy ? 'Making…' : 'Make the order (uses 1 trip)'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
