import React, { useEffect, useMemo, useState } from 'react'
import { CalendarClock, X, Plus, Trash2, Lock } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useApp } from '../../context/AppContext'
import { useAuth } from '../../context/AuthContext'
import { isStrictAdmin } from '../../lib/roles'
import { accountNature } from '../../lib/subAccounts'
import { formatAccountNumber } from '../../lib/accountNumber'
import ContactCombobox from '../orders/ContactCombobox'
import {
  PLAN_KINDS, PLAN_PERIODS, WEEKDAYS, PLAN_CURRENCIES, todayYmd, fmtDay,
  savePlan, setPlanPrice, customerLabel,
} from '../../lib/deliveryPlans'

/* Create or edit a delivery plan (fix178).

   The plan holds its schedule and a TEMPLATE of the order it makes — address,
   items, time window, driver, instructions — so a plan delivery is a copy, not
   a re-typing. Item PRICES are not kept: each order is priced from the product
   list on the day it is made.

   The PRICE section is the administrators' (user, 7 Dec 2026). Others see the
   plan without it; the database refuses a price from anyone else in any case
   (admin_set_plan_price). */

const emptyTemplate = () => ({
  recipient_name: '', recipient_mobile: '', delivery_address: '', delivery_lat: '', delivery_lng: '',
  delivery_zone_id: '', driver_id: '', scheduled_time_from: '', scheduled_time_to: '',
  special_instructions: '', order_details_text: '', items: [],
})

function blankPlan(customerId) {
  return {
    customer_id: customerId || '', sub_account_id: '', name: '', kind: 'fixed', period: 'week',
    weekdays: [], month_days: [], chosen_dates: [], trips_per_period: '',
    starts_on: todayYmd(), ends_on: '', notes: '', template: emptyTemplate(),
  }
}

export default function PlanEditor({ plan = null, customerId = null, onClose, onSaved }) {
  const { drivers = [], zones = [], COMPANY_ID } = useApp()
  const { currentUser } = useAuth()
  const userName = `${currentUser?.first_name ?? ''} ${currentUser?.last_name ?? ''}`.trim() || currentUser?.username || null
  const canPrice = isStrictAdmin(currentUser?.role)

  const [form, setForm] = useState(() => plan
    ? { ...plan, sub_account_id: plan.sub_account_id || '', ends_on: plan.ends_on || '', trips_per_period: plan.trips_per_period ?? '',
        name: plan.name || '', notes: plan.notes || '', template: { ...emptyTemplate(), ...(plan.template || {}) } }
    : blankPlan(customerId))
  const [price, setPrice]       = useState(plan?.price ?? '')
  const [currency, setCurrency] = useState(plan?.currency || 'USD')
  const [customers, setCustomers] = useState([])
  const [accounts, setAccounts]   = useState([])
  const [addresses, setAddresses] = useState([])
  const [products, setProducts]   = useState([])
  const [newDate, setNewDate]     = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError]   = useState('')

  const set  = (patch) => setForm(f => ({ ...f, ...patch }))
  const setT = (patch) => setForm(f => ({ ...f, template: { ...f.template, ...patch } }))

  // Customers to choose from — only when the plan is not opened from a profile.
  useEffect(() => {
    if (customerId || plan) return
    supabase.from('contacts')
      .select('id, code, first_name, last_name, company_name, mobile, contact_type, contact_types, is_active, is_hidden')
      .neq('is_active', false).order('company_name').limit(5000)
      .then(({ data }) => setCustomers((data || []).filter(c => c.is_hidden !== true)))
  }, [customerId, plan])

  // The chosen customer's accounts and saved addresses, and the products.
  useEffect(() => {
    const cid = form.customer_id
    if (!cid) { setAccounts([]); setAddresses([]); return }
    supabase.from('sub_accounts').select('id, code, name, account_type, is_primary, is_active')
      .eq('contact_id', cid).order('is_primary', { ascending: false }).order('created_at')
      .then(({ data }) => setAccounts((data || []).filter(a => a.is_active !== false)))
    supabase.from('contact_addresses').select('*').eq('contact_id', cid).neq('is_active', false)
      .order('is_primary', { ascending: false })
      .then(({ data }) => setAddresses(data || []))
    // A new plan starts from the customer's own name, mobile and main address.
    if (!plan) {
      supabase.from('contacts').select('first_name, last_name, company_name, mobile').eq('id', cid).single()
        .then(({ data }) => {
          if (!data) return
          setForm(f => ({ ...f, template: {
            ...f.template,
            recipient_name: f.template.recipient_name || customerLabel(data),
            recipient_mobile: f.template.recipient_mobile || data.mobile || '',
          } }))
        })
    }
  }, [form.customer_id, plan])

  useEffect(() => {
    if (!plan && addresses.length && !form.template.delivery_address) pickAddress(addresses[0])
  }, [addresses]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    supabase.from('products').select('id, code, name, unit_price, currency, is_active, is_service')
      .eq('is_active', true).order('name').limit(5000)
      .then(({ data }) => setProducts(data || []))
  }, [])

  // The plan bills to the account picked, else the customer's main account —
  // the same default the order form and the database use.
  useEffect(() => {
    if (!form.sub_account_id && accounts.length) {
      const main = accounts.find(a => a.is_primary) || accounts[0]
      set({ sub_account_id: main.id })
    }
  }, [accounts]) // eslint-disable-line react-hooks/exhaustive-deps

  function pickAddress(a) {
    if (!a) return
    setT({
      delivery_address: [a.address_name, a.address_line, a.city].filter(Boolean).join(' — ') || a.reference || '',
      delivery_lat: a.latitude ?? '', delivery_lng: a.longitude ?? '',
    })
  }

  const toggleIn = (list, v) => (list || []).map(Number).includes(v)
    ? (list || []).map(Number).filter(x => x !== v) : [...(list || []).map(Number), v]

  const productsById = useMemo(() => new Map(products.map(p => [p.id, p])), [products])
  const account = accounts.find(a => a.id === form.sub_account_id)

  function check() {
    if (!form.customer_id) return 'Choose the customer.'
    // Cash or credit follows the account the plan bills to, so a plan with no
    // account has no answer to that (fix179 refuses it in the database too).
    if (!form.sub_account_id) return accounts.length ? 'Choose the account the plan bills to.'
      : 'This customer has no account number — give them one on their profile first.'
    if (form.kind === 'fixed' && form.period === 'week' && !(form.weekdays || []).length) return 'Tick at least one weekday.'
    if (form.kind === 'fixed' && form.period === 'month' && !(form.month_days || []).length) return 'Choose at least one day of the month.'
    if (form.kind === 'allowance' && !(Number(form.trips_per_period) > 0)) return 'Enter the number of trips per period.'
    if (!form.starts_on) return 'Enter the start date.'
    if (form.ends_on && form.ends_on < form.starts_on) return 'The end date is before the start date.'
    const t = form.template
    if (!t.recipient_name?.trim() || !t.recipient_mobile?.trim()) return 'The order template needs a recipient name and mobile.'
    if (!t.delivery_address?.trim()) return 'The order template needs a delivery address.'
    if (canPrice && price !== '' && !(Number(price) >= 0)) return 'The price must be a number, 0 or more.'
    return null
  }

  async function save() {
    const problem = check()
    if (problem) { setError(problem); return }
    setSaving(true); setError('')
    const items = (form.template.items || []).filter(i => i.product_id && Number(i.quantity) > 0)
      .map(i => ({ product_id: i.product_id, quantity: Number(i.quantity), name: productsById.get(i.product_id)?.name || i.name || '' }))
    const { data, error: e } = await savePlan({ ...form, template: { ...form.template, items } },
      { user: currentUser, userName, companyId: COMPANY_ID })
    if (e) { setSaving(false); setError(e.message); return }
    let saved = data
    // The price goes through its own door, admin only, and only when changed.
    const priceChanged = canPrice && (String(price ?? '') !== String(plan?.price ?? '') || (price !== '' && currency !== (plan?.currency || 'USD')))
    if (priceChanged) {
      const { data: priced, error: pe } = await setPlanPrice(currentUser?.user_id, data.id, price, currency)
      if (pe) { setSaving(false); setError(`The plan was saved, but its price was not: ${pe.message}`); onSaved?.(saved); return }
      saved = { ...saved, ...(priced || {}) }
    }
    setSaving(false)
    onSaved?.(saved)
  }

  const kindHelp = {
    fixed: 'The same days every week, or the same days every month. Orders are made from the schedule.',
    chosen: 'The dates the customer picks. Add each date; orders are made for those dates.',
    allowance: 'A number of trips per week or month, used as the customer calls. Over the allowance, an order is an ordinary order at the normal fee.',
  }

  return (
    <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div className="card w-full max-w-3xl max-h-[92vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-2 px-5 py-3 border-b border-surface-border sticky top-0 bg-surface-card z-10">
          <CalendarClock className="w-4 h-4 text-brand-400" />
          <h3 className="text-sm font-semibold text-slate-100">{plan ? 'Edit delivery plan' : 'New delivery plan'}</h3>
          <button type="button" onClick={onClose} className="btn-ghost p-1.5 ml-auto text-slate-500 hover:text-slate-200"><X className="w-4 h-4" /></button>
        </div>

        <div className="p-5 space-y-5">
          {/* ── who and which account ── */}
          <section className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="label">Customer</label>
              {customerId || plan
                ? <div className="input bg-transparent">{customerLabel(plan?.customer) !== '—' ? customerLabel(plan?.customer) : (form.template.recipient_name || 'This contact')}</div>
                : <ContactCombobox value={form.customer_id} options={customers} addLabel="customer"
                    onSelect={c => set({ customer_id: c.id, sub_account_id: '', template: emptyTemplate() })} />}
            </div>
            <div>
              <label className="label">Bills to account</label>
              <select className="input" value={form.sub_account_id} onChange={e => set({ sub_account_id: e.target.value })}>
                {!accounts.length && <option value="">— the customer has no account —</option>}
                {accounts.map(a => (
                  <option key={a.id} value={a.id}>
                    {formatAccountNumber(a.code)} · {accountNature(a)}{a.is_primary ? ' · main' : ''}{a.name ? ` · ${a.name}` : ''}
                  </option>
                ))}
              </select>
              {account && (
                <p className="text-[11px] text-slate-500 mt-1">
                  {accountNature(account) === 'Credit'
                    ? 'Credit: each period’s charge goes on the customer’s statement (Credit Accounts Settlements).'
                    : 'Cash: each period’s charge is collected and marked paid on the Plans monitor.'}
                </p>
              )}
            </div>
            <div>
              <label className="label">Plan name (optional)</label>
              <input className="input" value={form.name} onChange={e => set({ name: e.target.value })} placeholder="e.g. Weekly water" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label">Starts on</label>
                <input type="date" className="input" value={form.starts_on || ''} onChange={e => set({ starts_on: e.target.value })} />
              </div>
              <div>
                <label className="label">Ends on (optional)</label>
                <input type="date" className="input" value={form.ends_on || ''} onChange={e => set({ ends_on: e.target.value })} />
              </div>
            </div>
          </section>

          {/* ── the schedule ── */}
          <section className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {Object.entries(PLAN_KINDS).map(([k, label]) => (
                <button key={k} type="button" onClick={() => set({ kind: k })}
                  className={`px-3 py-1.5 rounded-md text-xs border ${form.kind === k
                    ? 'bg-brand-500/20 border-brand-500/50 text-brand-300' : 'border-surface-border text-slate-400 hover:text-slate-200'}`}>
                  {label}
                </button>
              ))}
              <span className="mx-2 w-px bg-surface-border" />
              {Object.entries(PLAN_PERIODS).map(([k, label]) => (
                <button key={k} type="button" onClick={() => set({ period: k })}
                  className={`px-3 py-1.5 rounded-md text-xs border ${form.period === k
                    ? 'bg-brand-500/20 border-brand-500/50 text-brand-300' : 'border-surface-border text-slate-400 hover:text-slate-200'}`}>
                  {label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-slate-500">{kindHelp[form.kind]} Weeks run Monday to Sunday; months from the 1st.</p>

            {form.kind === 'fixed' && form.period === 'week' && (
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAYS.map((d, i) => {
                  const on = (form.weekdays || []).map(Number).includes(i + 1)
                  return (
                    <button key={d} type="button" onClick={() => set({ weekdays: toggleIn(form.weekdays, i + 1) })}
                      className={`w-12 py-1.5 rounded-md text-xs border ${on ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300' : 'border-surface-border text-slate-400'}`}>
                      {d}
                    </button>
                  )
                })}
              </div>
            )}
            {form.kind === 'fixed' && form.period === 'month' && (
              <div>
                <div className="grid grid-cols-7 sm:grid-cols-11 gap-1">
                  {Array.from({ length: 31 }, (_, i) => i + 1).map(n => {
                    const on = (form.month_days || []).map(Number).includes(n)
                    return (
                      <button key={n} type="button" onClick={() => set({ month_days: toggleIn(form.month_days, n) })}
                        className={`py-1 rounded text-xs border ${on ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300' : 'border-surface-border text-slate-400'}`}>
                        {n}
                      </button>
                    )
                  })}
                </div>
                <p className="text-[11px] text-slate-500 mt-1">A day a month does not have (31 in April) falls on that month’s last day.</p>
              </div>
            )}
            {form.kind === 'chosen' && (
              <div className="space-y-2">
                <div className="flex gap-2 items-end">
                  <div>
                    <label className="label">Add a date</label>
                    <input type="date" className="input" value={newDate} onChange={e => setNewDate(e.target.value)} />
                  </div>
                  <button type="button" className="btn-ghost text-xs border border-surface-border"
                    disabled={!newDate}
                    onClick={() => { set({ chosen_dates: [...new Set([...(form.chosen_dates || []), newDate])].sort() }); setNewDate('') }}>
                    <Plus className="w-3.5 h-3.5 inline mr-1" />Add
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(form.chosen_dates || []).length === 0 && <span className="text-xs text-slate-500">No dates yet — they can be added later, month by month.</span>}
                  {(form.chosen_dates || []).map(d => (
                    <span key={d} className="inline-flex items-center gap-1 px-2 py-1 rounded bg-surface-hover text-xs text-slate-300">
                      {fmtDay(d)}
                      <button type="button" onClick={() => set({ chosen_dates: form.chosen_dates.filter(x => x !== d) })}
                        className="text-slate-500 hover:text-red-400"><X className="w-3 h-3" /></button>
                    </span>
                  ))}
                </div>
              </div>
            )}
            {form.kind === 'allowance' && (
              <div className="max-w-xs">
                <label className="label">Trips per {form.period === 'week' ? 'week' : 'month'}</label>
                <input type="number" min="1" className="input" value={form.trips_per_period}
                  onChange={e => set({ trips_per_period: e.target.value })} />
                <p className="text-[11px] text-slate-500 mt-1">Unused trips do not carry over to the next period.</p>
              </div>
            )}
          </section>

          {/* ── the order template ── */}
          <section className="space-y-3">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">The order each delivery makes</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="label">Recipient name</label>
                <input className="input" value={form.template.recipient_name} onChange={e => setT({ recipient_name: e.target.value })} />
              </div>
              <div>
                <label className="label">Recipient mobile</label>
                <input className="input" value={form.template.recipient_mobile} onChange={e => setT({ recipient_mobile: e.target.value })} />
              </div>
              <div className="md:col-span-2">
                <label className="label">Delivery address</label>
                {addresses.length > 0 && (
                  <select className="input mb-1.5" value="" onChange={e => pickAddress(addresses.find(a => a.id === e.target.value))}>
                    <option value="">Use a saved address…</option>
                    {addresses.map(a => (
                      <option key={a.id} value={a.id}>{[a.address_name, a.address_line, a.city].filter(Boolean).join(' — ')}{a.is_primary ? ' (main)' : ''}</option>
                    ))}
                  </select>
                )}
                <input className="input" value={form.template.delivery_address} onChange={e => setT({ delivery_address: e.target.value, delivery_lat: '', delivery_lng: '' })} />
              </div>
              <div>
                <label className="label">Zone</label>
                <select className="input" value={form.template.delivery_zone_id || ''} onChange={e => setT({ delivery_zone_id: e.target.value })}>
                  <option value="">—</option>
                  {zones.map(z => <option key={z.id} value={z.id}>{z.name}</option>)}
                </select>
              </div>
              <div>
                <label className="label">Usual driver (optional)</label>
                <select className="input" value={form.template.driver_id || ''} onChange={e => setT({ driver_id: e.target.value })}>
                  <option value="">— assign later —</option>
                  {drivers.filter(d => d.is_active !== false).map(d => (
                    <option key={d.id} value={d.id}>{`${d.first_name ?? ''} ${d.last_name ?? ''}`.trim()}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="label">From</label>
                  <input type="time" className="input" value={form.template.scheduled_time_from || ''} onChange={e => setT({ scheduled_time_from: e.target.value })} />
                </div>
                <div>
                  <label className="label">To</label>
                  <input type="time" className="input" value={form.template.scheduled_time_to || ''} onChange={e => setT({ scheduled_time_to: e.target.value })} />
                </div>
              </div>
              <div>
                <label className="label">Instructions</label>
                <input className="input" value={form.template.special_instructions || ''} onChange={e => setT({ special_instructions: e.target.value })} />
              </div>
            </div>

            <div>
              <div className="flex items-center gap-2 mb-1.5">
                <label className="label mb-0">Items</label>
                <span className="text-[11px] text-slate-500">priced from the product list on the day each order is made</span>
                <button type="button" className="btn-ghost text-xs border border-surface-border ml-auto"
                  onClick={() => setT({ items: [...(form.template.items || []), { product_id: '', quantity: 1 }] })}>
                  <Plus className="w-3.5 h-3.5 inline mr-1" />Add item
                </button>
              </div>
              {(form.template.items || []).length === 0 && <p className="text-xs text-slate-500">No items — the order carries the delivery only.</p>}
              <div className="space-y-1.5">
                {(form.template.items || []).map((it, i) => {
                  const p = productsById.get(it.product_id)
                  return (
                    <div key={i} className="flex gap-2 items-center">
                      <select className="input flex-1" value={it.product_id}
                        onChange={e => setT({ items: form.template.items.map((x, j) => j === i ? { ...x, product_id: e.target.value } : x) })}>
                        <option value="">Choose a product…</option>
                        {it.product_id && !p && <option value={it.product_id}>{it.name || 'Product no longer available'}</option>}
                        {products.map(pr => <option key={pr.id} value={pr.id}>{pr.code ? `${pr.code} · ` : ''}{pr.name}</option>)}
                      </select>
                      <input type="number" min="1" className="input w-20" value={it.quantity}
                        onChange={e => setT({ items: form.template.items.map((x, j) => j === i ? { ...x, quantity: e.target.value } : x) })} />
                      <span className="text-xs text-slate-500 w-28 text-right">{p ? `${p.currency || 'USD'} ${Number(p.unit_price || 0).toLocaleString()}` : ''}</span>
                      <button type="button" className="btn-ghost p-1.5 text-slate-400 hover:text-red-400"
                        onClick={() => setT({ items: form.template.items.filter((_, j) => j !== i) })}>
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          </section>

          {/* ── price: the administrators' ── */}
          <section className="space-y-2">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              Plan price {!canPrice && <Lock className="w-3 h-3" />}
            </h4>
            {canPrice ? (
              <div className="flex gap-2 items-end">
                <div>
                  <label className="label">Price per {form.period === 'week' ? 'week' : 'month'}</label>
                  <input type="number" min="0" step="0.01" className="input w-40" value={price ?? ''} onChange={e => setPrice(e.target.value)}
                    placeholder="not set" />
                </div>
                <div>
                  <label className="label">Currency</label>
                  <select className="input w-24" value={currency} onChange={e => setCurrency(e.target.value)}>
                    {PLAN_CURRENCIES.map(c => <option key={c}>{c}</option>)}
                  </select>
                </div>
                <p className="text-[11px] text-slate-500 pb-2">Covers the delivery of every plan trip. Leave empty until agreed — a plan with no price cannot be charged.</p>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                {plan?.price != null ? 'The price is set.' : 'No price yet.'} An administrator sets and changes a plan’s price.
              </p>
            )}
          </section>

          <div>
            <label className="label">Notes</label>
            <textarea rows={2} className="input resize-none" value={form.notes || ''} onChange={e => set({ notes: e.target.value })} />
          </div>

          {error && <p className="text-xs text-red-400">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost text-xs border border-surface-border" onClick={onClose}>Cancel</button>
            <button type="button" className="btn-primary text-xs disabled:opacity-50" disabled={saving} onClick={save}>
              {saving ? 'Saving…' : plan ? 'Save plan' : 'Create plan'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
