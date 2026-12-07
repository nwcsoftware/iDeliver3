import React, { useState } from 'react'
import { Pencil, PackagePlus, Pause, Play, Archive, ArchiveRestore } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { canSeePlanMoney, canManagePlans } from '../../lib/roles'
import { formatAccountNumber } from '../../lib/accountNumber'
import {
  PLAN_KINDS, PLAN_STATE_LABEL, planState, scheduleText, allowanceOf, customerLabel,
  setPlanPaused, setPlanArchived, fmtMoney, todayYmd,
} from '../../lib/deliveryPlans'
import PlanEditor from './PlanEditor'
import MakeOrdersModal from './MakeOrdersModal'

/* The plans list — one table for the Plans page and the customer's Plans tab,
   so "trips left" and a plan's state read the same on both. */

const STATE_TONE = {
  active: 'bg-emerald-500/15 text-emerald-300', paused: 'bg-amber-500/15 text-amber-300',
  not_started: 'bg-sky-500/15 text-sky-300', ended: 'bg-slate-500/20 text-slate-400', archived: 'bg-slate-500/20 text-slate-500',
}

export default function PlansTable({ plans, orders, charges, showCustomer = true, onChanged }) {
  const { currentUser } = useAuth()
  const userName = `${currentUser?.first_name ?? ''} ${currentUser?.last_name ?? ''}`.trim() || currentUser?.username || null
  const seeMoney = canSeePlanMoney(currentUser?.role)
  const manage   = canManagePlans(currentUser?.role)     // create / edit / archive: administrators (7 Dec 2026)
  const [editing, setEditing] = useState(null)
  const [making, setMaking]   = useState(null)
  const [error, setError]     = useState('')
  const today = todayYmd()

  async function act(fn) {
    setError('')
    const { error: e } = await fn()
    if (e) setError(e.message); else onChanged?.()
  }

  if (!plans.length) return <p className="text-sm text-slate-500 px-1 py-6 text-center">No delivery plans.</p>

  return (
    <>
      {error && <p className="text-xs text-red-400 mb-2">{error}</p>}
      <div className="card overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-slate-500 uppercase tracking-wider text-[10px] border-b border-surface-border">
              {showCustomer && <th className="px-3 py-2">Customer</th>}
              <th className="px-3 py-2">Plan</th>
              <th className="px-3 py-2">Schedule</th>
              <th className="px-3 py-2">This period</th>
              <th className="px-3 py-2">Account</th>
              {seeMoney && <th className="px-3 py-2 text-right">Price</th>}
              <th className="px-3 py-2">State</th>
              <th className="px-3 py-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-surface-border">
            {plans.map(p => {
              const state = planState(p, today)
              const a = allowanceOf(p, orders, today)
              return (
                <tr key={p.id} className={state === 'archived' ? 'opacity-60' : ''}>
                  {showCustomer && <td className="px-3 py-2 text-slate-200">{customerLabel(p.customer)}</td>}
                  <td className="px-3 py-2">
                    <div className="text-slate-200">{p.name || PLAN_KINDS[p.kind]}</div>
                    {p.name && <div className="text-slate-500">{PLAN_KINDS[p.kind]}</div>}
                  </td>
                  <td className="px-3 py-2 text-slate-300">
                    {scheduleText(p)}
                    <div className="text-slate-500">from {p.starts_on}{p.ends_on ? ` to ${p.ends_on}` : ''}</div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="text-slate-200">{a.used} of {a.planned} trips</div>
                    <div className={a.left === 0 && a.planned > 0 ? 'text-amber-400' : 'text-slate-500'}>
                      {a.left} left · {a.range.label}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-slate-400 font-mono">
                    {p.account ? `${formatAccountNumber(p.account.code)}` : '—'}
                    {p.account && <div className="font-sans text-slate-500">{String(p.account.account_type).toLowerCase() === 'credit' ? 'Credit' : 'Cash'}</div>}
                  </td>
                  {seeMoney && (
                    <td className="px-3 py-2 text-right text-slate-200 whitespace-nowrap">
                      {p.price == null ? <span className="text-amber-400">not set</span>
                        : <>{fmtMoney(p.price, p.currency)}<div className="text-slate-500">a {p.period}</div></>}
                    </td>
                  )}
                  <td className="px-3 py-2">
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${STATE_TONE[state]}`}>{PLAN_STATE_LABEL[state]}</span>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-1">
                      {state === 'active' && (
                        <button type="button" title="Make orders" onClick={() => setMaking(p)}
                          className="btn-ghost p-1.5 text-slate-400 hover:text-emerald-300"><PackagePlus className="w-3.5 h-3.5" /></button>
                      )}
                      {manage && (
                        <button type="button" title="Edit" onClick={() => setEditing(p)}
                          className="btn-ghost p-1.5 text-slate-400 hover:text-slate-100"><Pencil className="w-3.5 h-3.5" /></button>
                      )}
                      {p.is_active !== false && (
                        <button type="button" title={p.is_paused ? 'Resume' : 'Pause'}
                          onClick={() => act(() => setPlanPaused(p, !p.is_paused, userName))}
                          className="btn-ghost p-1.5 text-slate-400 hover:text-amber-300">
                          {p.is_paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                        </button>
                      )}
                      {manage && (
                      <button type="button" title={p.is_active === false ? 'Restore' : 'Archive (end the plan)'}
                        onClick={() => act(() => setPlanArchived(p, p.is_active !== false))}
                        className="btn-ghost p-1.5 text-slate-400 hover:text-slate-100">
                        {p.is_active === false ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                      </button>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {editing && (
        <PlanEditor plan={editing} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); onChanged?.() }} />
      )}
      {making && (
        <MakeOrdersModal plan={making} orders={orders} charges={charges}
          onClose={() => { setMaking(null); onChanged?.() }}
          onDone={() => { setMaking(null); onChanged?.() }} />
      )}
    </>
  )
}
