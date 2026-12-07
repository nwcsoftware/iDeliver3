import React, { useState } from 'react'
import { Plus, AlertTriangle } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { canManagePlans } from '../../lib/roles'
import usePlansData from './usePlansData'
import PlansTable from './PlansTable'
import PlanEditor from './PlanEditor'

/* The customer's own plans, on their profile: the schedule, trips used and
   left this period, and the same actions as the Plans page. */
export default function CustomerPlansPanel({ contactId }) {
  const { plans, orders, charges, loading, error, missing, partial, reload } = usePlansData({ customerId: contactId })
  const [adding, setAdding] = useState(false)
  const { currentUser } = useAuth()
  const manage = canManagePlans(currentUser?.role)

  if (missing) {
    return <p className="text-sm text-amber-400 py-6 text-center">Delivery plans need supabase-fix178.sql to be run first.</p>
  }
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <p className="text-xs text-slate-500">
          Plan deliveries carry no delivery fee — the plan price covers them. Weeks run Monday to Sunday.
        </p>
        {manage && (
          <button type="button" className="btn-primary text-xs ml-auto" onClick={() => setAdding(true)}>
            <Plus className="w-3.5 h-3.5 inline mr-1" />New plan
          </button>
        )}
      </div>
      {error && <p className="text-xs text-red-400">{error}</p>}
      {partial && (
        <p className="text-xs text-amber-400 flex gap-1.5"><AlertTriangle className="w-3.5 h-3.5" />
          Not everything could be read — the trip counts below may be short. Reopen the tab to try again.</p>
      )}
      {loading ? <p className="text-sm text-slate-500 py-6 text-center">Loading plans…</p>
        : <PlansTable plans={plans} orders={orders} charges={charges} showCustomer={false} onChanged={reload} />}
      {adding && (
        <PlanEditor customerId={contactId} onClose={() => setAdding(false)}
          onSaved={() => { setAdding(false); reload() }} />
      )}
    </div>
  )
}
