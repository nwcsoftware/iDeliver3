import React, { useMemo, useState } from 'react'
import { CalendarClock, Plus, AlertTriangle, PackagePlus, BarChart3 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { canSeePlanMoney, canManagePlans } from '../lib/roles'
import SearchField from '../components/ui/SearchField'
import usePlansData from '../components/plans/usePlansData'
import PlansTable from '../components/plans/PlansTable'
import PlanEditor from '../components/plans/PlanEditor'
import MakeOrdersModal from '../components/plans/MakeOrdersModal'
import {
  dueOn, todayYmd, fmtDay, customerLabel, planState, scheduleText, PLAN_KINDS,
} from '../lib/deliveryPlans'

/* Delivery plans (fix178) — every customer plan, and the plan deliveries due
   today that nobody has made into an order yet, so none is forgotten. */

const FILTERS = [
  { key: 'live', label: 'Active & paused' },
  { key: 'all', label: 'All' },
  { key: 'archived', label: 'Ended & archived' },
]

export default function DeliveryPlansPage() {
  const { currentUser } = useAuth()
  const { plans, orders, charges, loading, error, missing, partial, reload } = usePlansData()
  const [adding, setAdding]   = useState(false)
  const [making, setMaking]   = useState(null)
  const [search, setSearch]   = useState('')
  const [filter, setFilter]   = useState('live')
  const today = todayYmd()

  const visible = useMemo(() => plans.filter(p => p.customer?.is_hidden !== true), [plans])
  const due = useMemo(() => dueOn(visible, orders, today), [visible, orders, today])
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return visible.filter(p => {
      const s = planState(p, today)
      if (filter === 'live' && !['active', 'paused', 'not_started'].includes(s)) return false
      if (filter === 'archived' && !['ended', 'archived'].includes(s)) return false
      if (!q) return true
      return [customerLabel(p.customer), p.customer?.mobile, p.name, p.account?.code, PLAN_KINDS[p.kind]]
        .some(v => String(v ?? '').toLowerCase().includes(q))
    }).sort((a, b) => customerLabel(a.customer).localeCompare(customerLabel(b.customer)))
  }, [visible, search, filter, today])

  if (missing) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 p-6">
        <CalendarClock className="w-10 h-10 text-slate-600" />
        <p className="text-slate-300 font-medium">Delivery plans are not set up yet</p>
        <p className="text-slate-500 text-sm">Run supabase-fix178.sql in the Supabase SQL editor, then reopen this page.</p>
      </div>
    )
  }

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-4">
      <div className="flex items-center gap-3 flex-wrap">
        <CalendarClock className="w-5 h-5 text-brand-400" />
        <div className="relative flex-1 max-w-sm">
          <SearchField value={search} onChange={e => setSearch(e.target.value)} placeholder="Search customer, plan or account…" className="input pl-9" />
        </div>
        <div className="flex gap-1">
          {FILTERS.map(f => (
            <button key={f.key} type="button" onClick={() => setFilter(f.key)}
              className={`px-2.5 py-1 rounded-md text-xs border ${filter === f.key
                ? 'bg-brand-500/20 border-brand-500/50 text-brand-300' : 'border-surface-border text-slate-400'}`}>
              {f.label}
            </button>
          ))}
        </div>
        {canSeePlanMoney(currentUser?.role) && (
          <Link to="/plans-monitor" className="btn-ghost text-xs border border-surface-border">
            <BarChart3 className="w-3.5 h-3.5 inline mr-1" />Plans monitor
          </Link>
        )}
        {canManagePlans(currentUser?.role) && (
          <button type="button" className="btn-primary text-xs" onClick={() => setAdding(true)}>
            <Plus className="w-3.5 h-3.5 inline mr-1" />New plan
          </button>
        )}
      </div>

      {error && <p className="text-xs text-red-400">{error}</p>}
      {partial && (
        <p className="text-xs text-amber-400 flex gap-1.5"><AlertTriangle className="w-3.5 h-3.5" />
          Not everything could be read — trip counts and the due list may be short. Reload the page.</p>
      )}

      {/* ── due today ── */}
      <div className="card p-4 space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
          Due today — {fmtDay(today)} <span className="text-slate-500 normal-case font-normal">· scheduled plan deliveries with no order yet</span>
        </h3>
        {loading ? <p className="text-xs text-slate-500">Loading…</p>
          : due.length === 0 ? <p className="text-xs text-slate-500">Nothing outstanding today.</p>
          : (
            <div className="divide-y divide-surface-border">
              {due.map(p => (
                <div key={p.id} className="flex items-center gap-3 py-2 text-xs">
                  <span className="text-slate-200 w-56 truncate">{customerLabel(p.customer)}</span>
                  <span className="text-slate-400 flex-1 truncate">{p.name ? `${p.name} · ` : ''}{scheduleText(p)} · {p.template?.delivery_address || 'no address'}</span>
                  <button type="button" className="btn-primary text-xs" onClick={() => setMaking(p)}>
                    <PackagePlus className="w-3.5 h-3.5 inline mr-1" />Make order
                  </button>
                </div>
              ))}
            </div>
          )}
      </div>

      {loading ? <p className="text-sm text-slate-500 text-center py-8">Loading plans…</p>
        : <PlansTable plans={shown} orders={orders} charges={charges} onChanged={reload} />}

      {adding && <PlanEditor onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload() }} />}
      {making && (
        <MakeOrdersModal plan={making} orders={orders} charges={charges}
          onClose={() => { setMaking(null); reload() }} onDone={() => { setMaking(null); reload() }} />
      )}
    </div>
  )
}
