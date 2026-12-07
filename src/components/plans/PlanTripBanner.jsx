import React from 'react'
import { CalendarClock, AlertTriangle } from 'lucide-react'
import { allowanceOf, planState, todayYmd, PLAN_KINDS } from '../../lib/deliveryPlans'

/* The order form's trip counter (fix178).

   A customer on a trip ALLOWANCE sees how many trips are used and left in the
   period of the order's date, and may book this order as one of them — the
   plan then covers the delivery fee. With the allowance used up the order is
   an ordinary order at the ordinary fee (user, 7 Dec 2026): the banner says so
   and offers no plan trip. An order already made from a plan says which plan
   covers it.

   Counts come from allowanceOf(), the same function as the Plans page and the
   monitor; cancelled and failed orders never use a trip. */
export default function PlanTripBanner({ plans = [], orders = [], planId = '', day, onUse }) {
  const d = String(day || todayYmd()).slice(0, 10)
  const linked = planId ? plans.find(p => p.id === planId) : null
  const offers = plans.filter(p => p.kind === 'allowance' && planState(p, d) === 'active' && p.id !== planId)
  if (!planId && offers.length === 0) return null

  const counter = (p) => {
    const a = allowanceOf(p, orders, d)
    return { a, text: `${a.used} of ${a.planned} trips used · ${a.left} left (${a.range.label})` }
  }

  return (
    <div className="space-y-2 mb-3">
      {planId && (
        <div className="flex items-center gap-2 text-xs rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2">
          <CalendarClock className="w-3.5 h-3.5 text-emerald-300 flex-shrink-0" />
          <span className="text-emerald-200">
            Plan delivery{linked ? ` — ${linked.name || PLAN_KINDS[linked.kind]}` : ''}: the plan covers the delivery fee.
            {linked?.kind === 'allowance' && <span className="text-emerald-300/80"> {counter(linked).text}</span>}
          </span>
          <button type="button" className="btn-ghost text-xs ml-auto text-slate-400 hover:text-slate-100"
            onClick={() => onUse('')} title="Make this an ordinary order with its own delivery fee">
            Not a plan trip
          </button>
        </div>
      )}
      {!planId && offers.map(p => {
        const { a, text } = counter(p)
        return a.left > 0 ? (
          <div key={p.id} className="flex items-center gap-2 text-xs rounded-md border border-brand-500/30 bg-brand-500/10 px-3 py-2">
            <CalendarClock className="w-3.5 h-3.5 text-brand-300 flex-shrink-0" />
            <span className="text-slate-200">Trip plan{p.name ? ` “${p.name}”` : ''}: {text}</span>
            <button type="button" className="btn-primary text-xs ml-auto" onClick={() => onUse(p.id)}>
              Use a plan trip (no delivery fee)
            </button>
          </div>
        ) : (
          <div key={p.id} className="flex items-center gap-2 text-xs rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-300 flex-shrink-0" />
            <span className="text-amber-200">
              Trip plan{p.name ? ` “${p.name}”` : ''}: all {a.planned} trips of {a.range.label} are used.
              This order is an ordinary order at the normal delivery fee.
            </span>
          </div>
        )
      })}
    </div>
  )
}
