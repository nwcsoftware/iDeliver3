import { useCallback, useEffect, useState } from 'react'
import { useApp } from '../../context/AppContext'
import { loadPlans, loadPlanOrders, loadCharges, isMissingTable } from '../../lib/deliveryPlans'

/* Plans, the orders made from them and their charges — read together, in full,
   for one customer or for everyone. `missing` is true until fix178 is run, so
   a page can say so rather than show an empty list as if there were no plans.
   `partial` means a read stopped early: trip counts would be short, and the
   page must say so rather than show them as complete. */
export default function usePlansData({ customerId = null } = {}) {
  const { COMPANY_ID } = useApp()
  const [state, setState] = useState({ plans: [], orders: [], charges: [], loading: true, error: '', missing: false, partial: false })

  const reload = useCallback(async () => {
    setState(s => ({ ...s, loading: true }))
    const p = await loadPlans({ customerId, companyId: COMPANY_ID })
    if (p.error) {
      setState({ plans: [], orders: [], charges: [], loading: false, missing: isMissingTable(p.error), error: p.error.message, partial: false })
      return
    }
    const plans = p.data || []
    const ids = customerId ? plans.map(x => x.id) : null
    const [o, c] = await Promise.all([loadPlanOrders({ planIds: ids }), loadCharges({ planIds: ids })])
    const err = o.error || c.error
    setState({
      plans, orders: o.data || [], charges: c.data || [], loading: false,
      missing: isMissingTable(err), error: err?.message || '',
      partial: !!(p.partial || o.partial || c.partial),
    })
  }, [customerId, COMPANY_ID])

  useEffect(() => { reload() }, [reload])
  return { ...state, reload }
}
