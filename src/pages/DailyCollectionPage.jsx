import React, { useState, useEffect, useCallback, useMemo } from 'react'
import { Banknote, Search, FilterX, AlertCircle, Calendar, X, Shield, AlertTriangle, Landmark, Tag, Package } from 'lucide-react'
import { supabase, fetchAllRows } from '../lib/supabase'
import { orderTotalsByCurrency, orderCollectedByCurrency } from '../lib/orderAmounts'
import { useApp } from '../context/AppContext'
import { isCancelledOrder } from '../lib/orderStatus'
import { useAuth } from '../context/AuthContext'
import { useTableSort, SortTh } from '../components/ui/SortableTable'
import SearchMultiSelect from '../components/SearchMultiSelect'
import { OrderNumber, useOrderQuickView } from '../components/orders/OrderQuickView'
import DataLoadingOverlay from '../components/ui/DataLoadingOverlay'
import { todayStr, addDays } from '../lib/subscriptions'

/* Daily Collection — every recorded payment (payment_collections) with the order
   it belongs to. Shows the delivery date, order number, amount, driver, source,
   who collected it and the collection group (Driver / Call center). Free-text
   search matches any column, including the amount. Super-admin only. Clicking an
   order number opens a popup with the full order data. */

/* Cash or credit is a property of the ACCOUNT the money was billed to, not of
   the customer — the same person can hold one of each and put some work on
   either. Every payment carries the nature it inherited from its order
   (fix144), so this reads the stamp rather than inferring anything. */
const NATURES = [
  { key: '',       label: 'All accounts' },
  { key: 'Cash',   label: 'Cash' },
  { key: 'Credit', label: 'Credit' },
]

/* Stands in for a payment whose order names no type, or no source, so that
   "not set" can be ticked like any other value. Without it, Select all
   followed by unticking one type would quietly drop those rows too — the user
   asked to lose one thing and would lose a second. */
const NO_VALUE = '__none__'

const CURRENCIES = ['USD', 'LBP', 'EUR']

/* WHICH DAYS ARE LOADED. The page used to read every payment ever recorded,
   and every order behind them, before it showed a single row — the slowest
   page in the office for the one question asked most: what came in today.
   It now loads one window of days at a time, today first, and reads another
   only when someone asks for it. */
export const PERIODS = [
  { key: 'today',  label: 'Today' },
  { key: 'week',   label: 'This week' },
  { key: '2weeks', label: 'Last 2 weeks' },
  { key: 'month',  label: 'This month' },
  { key: 'range',  label: 'Between dates' },
]
export function periodWindow(key, today = todayStr()) {
  switch (key) {
    case 'today':  return { from: today, to: today }
    // Monday to today.
    case 'week':   return { from: addDays(today, -((new Date(`${today}T00:00:00`).getDay() + 6) % 7)), to: today }
    case '2weeks': return { from: addDays(today, -13), to: today }
    case 'month':  return { from: `${today.slice(0, 8)}01`, to: today }
    default:       return null
  }
}
const LOAD_STEPS = ['Finding the orders for these dates', 'Reading the payments', 'Reading the orders behind them', 'Building the list']
const PC_COLS = 'id, order_id, amount, currency, collected_at, collected_by_name, collection_group, collection_type, account_nature, main_account'
const chunked = (ids, n = 200) => {
  const out = []
  for (let i = 0; i < ids.length; i += n) out.push(ids.slice(i, i + n))
  return out
}

/* The payments whose row would carry a date inside [from, to]. A row's date is
   its order's delivery date — closed, else scheduled — and only for a payment
   with no order to be found, the day it was collected. So: the payments on the
   orders delivered in the window, plus those collected in it (which covers the
   orphans); the exact rule is applied once the orders are read. */
async function paymentsBetween(from, to, step) {
  const lo = `${from}T00:00:00Z`, hi = `${addDays(to, 1)}T00:00:00Z`
  step(0)
  const { data: os, error: e1 } = await fetchAllRows(() => supabase.from('delivery_orders').select('id')
    .or(`and(closed_at.gte."${lo}",closed_at.lt."${hi}"),and(closed_at.is.null,scheduled_date.gte.${from},scheduled_date.lte.${to})`))
  if (e1) throw new Error(e1.message)
  step(1)
  const [byOrder, byDay] = await Promise.all([
    Promise.all(chunked((os ?? []).map(o => o.id)).map(ids =>
      fetchAllRows(() => supabase.from('payment_collections').select(PC_COLS).in('order_id', ids)))),
    fetchAllRows(() => supabase.from('payment_collections').select(PC_COLS).gte('collected_at', lo).lt('collected_at', hi)),
  ])
  const all = new Map()
  for (const r of [...byOrder, byDay]) {
    if (r.error) throw new Error(r.error.message)
    for (const pc of r.data ?? []) all.set(pc.id, pc)
  }
  return [...all.values()].sort((a, b) => String(b.collected_at || '').localeCompare(String(a.collected_at || '')))
}
const round2 = n => Math.round((Number(n) || 0) * 100) / 100


function fmtMoney(value, currency) {
  const n = Number(value) || 0
  return `${currency} ${n.toLocaleString(undefined, {
    minimumFractionDigits: currency === 'LBP' ? 0 : 2,
    maximumFractionDigits: currency === 'LBP' ? 0 : 2,
  })}`
}
function fmtCurMap(map) {
  const parts = CURRENCIES.filter(c => round2(map[c]) !== 0).map(c => fmtMoney(map[c], c))
  return parts.length ? parts.join(' · ') : '—'
}
function personName(c) {
  if (!c) return '—'
  return (c.company_name?.trim()) || `${c.first_name ?? ''} ${c.last_name ?? ''}`.trim() || '—'
}
function driverName(d) {
  if (!d) return '—'
  return `${d.first_name ?? ''} ${d.last_name ?? ''}`.trim() || '—'
}

/* Fetch the orders behind a set of collections, keyed by id — PostgREST can't
   reliably embed payment_collections → delivery_orders, so we resolve them here
   in parallel chunks. */
async function fetchOrders(ids) {
  const map = new Map()
  const clean = [...new Set(ids.filter(Boolean))]
  const CHUNK = 200
  const slices = []
  for (let i = 0; i < clean.length; i += CHUNK) slices.push(clean.slice(i, i + CHUNK))
  // Amount fields are included so we can compare the order total (packages &
  // external retail only when their paid flag is false — orderTotalsByCurrency
  // handles that) against everything collected on the order. Every field that
  // function reads must be here: without `ads`, a Story order's total read as
  // 0 and every payment on one was flagged as collected over the total.
  const results = await Promise.all(slices.map(slice =>
    supabase.from('delivery_orders')
      .select(`
        id, order_number, order_source, order_type, status, closed_at, scheduled_date,
        currency, delivery_fee, discount_amount, discount_currency, vat_amount, is_free_order,
        driver:contacts!driver_id(first_name, last_name),
        order_items(line_total, currency, is_deleted),
        delivery_packages(package_price, paid, currency),
        order_services(service_fees, service_fees_currency),
        retail_goods_invoices(invoice_value, exclude_calculation, currency),
        ads(price, currency),
        payment_collections(amount, currency)
      `)
      .in('id', slice)))
  for (const { data } of results) for (const o of data ?? []) map.set(o.id, o)
  return map
}

/* An order needs attention when what was collected doesn't match the order total
   (in any currency). Total counts packages / external retail only when paid=false. */
function orderMismatch(o) {
  if (!o) return false
  const total     = orderTotalsByCurrency(o)
  const collected = orderCollectedByCurrency(o)
  const curs = new Set([...Object.keys(total), ...Object.keys(collected)])
  for (const c of curs) if (round2(total[c] || 0) !== round2(collected[c] || 0)) return true
  return false
}

/* What the warning actually says, in words and figures.

   "Payment ≠ order total" tells the reader there is a problem but not what to
   do about it. This names the gap per currency and which way it runs, because
   money still to collect and money collected twice are two different jobs. */
function mismatchNote(o) {
  if (!o) return ''
  const total     = orderTotalsByCurrency(o)
  const collected = orderCollectedByCurrency(o)
  const curs = [...new Set([...Object.keys(total), ...Object.keys(collected)])].sort()
  const lines = []
  for (const c of curs) {
    const t = round2(total[c] || 0)
    const p = round2(collected[c] || 0)
    if (t === p) continue
    const gap = round2(Math.abs(t - p))
    lines.push(`${c}: order ${fmtMoney(t, c)}, collected ${fmtMoney(p, c)} — `
      + (p < t ? `${fmtMoney(gap, c)} still to collect` : `${fmtMoney(gap, c)} collected over the total`))
  }
  if (lines.length === 0) return ''
  return 'What was collected does not match this order’s total.\n' + lines.join('\n')
    + '\n\nOpen the order number to see every line and payment on it.'
}

export default function DailyCollectionPage() {
  /* It reads its own orders for the days loaded, and the order popup reads its
     own too — so it no longer pulls the app's full order history on opening. */
  const { COMPANY_ID } = useApp()
  const { hasRole } = useAuth()
  /* The office sees this page: super admin, admin and call centre alike. It is
     the record of what was collected, and the people who collect it are the
     ones who need to check it — keeping it from them meant every question
     about a payment had to be passed upward.

     Drivers, customers and 2nd parties are not "the office": suppliers and
     partners never reach this shell at all, and a driver has their own
     settlement screen showing their own money rather than everybody's. */
  const canSee = hasRole('super_admin', 'admin', 'call_center')

  const [rows,    setRows]    = useState([])
  const [loading, setLoading] = useState(true)
  const [error,   setError]   = useState('')

  const [search,   setSearch]   = useState('')
  const [period,   setPeriod]   = useState('today')
  const [rangeFrom, setRangeFrom] = useState('')
  const [rangeTo,   setRangeTo]   = useState('')
  const [shown,    setShown]    = useState(null)      // { from, to } of the rows on screen
  const [step,     setStep]     = useState(-1)        // the loading popup's progress
  const [nature,   setNature]   = useState('')     // '' = all, else Cash | Credit
  // Both empty = all, the same meaning they carry on the Deliveries page.
  const [typeFilter,   setTypeFilter]   = useState([])
  const [sourceFilter, setSourceFilter] = useState([])


  const fetchCollections = useCallback(async ({ from, to }) => {
    if (!canSee) { setLoading(false); return }
    setLoading(true); setError('')
    let pcs, orderMap
    try {
      pcs = await paymentsBetween(from, to, setStep)
      setStep(2)
      orderMap = await fetchOrders(pcs.map(p => p.order_id))
    } catch (e) { setError(e.message); setRows([]); setLoading(false); setStep(-1); return }
    setStep(3)

    /* Payments on a cancelled order are dropped: the order never happened, so
       there was no collection to report and nothing to reconcile. Filtered on
       the resolved order rather than in the query above, so a payment whose
       order cannot be found at all still shows as an orphan — that is a
       different problem and worth seeing. */
    const joined = (pcs ?? []).filter(p => !isCancelledOrder(orderMap.get(p.order_id))).map(p => {
      const o = orderMap.get(p.order_id) || null
      const deliveryDate = (o?.closed_at || o?.scheduled_date || p.collected_at || '').slice(0, 10)
      const mismatch = orderMismatch(o)
      const mismatchWhy = mismatch ? mismatchNote(o) : ''
      return {
        id: p.id,
        orderId:      p.order_id,
        deliveryDate,
        orderNumber:  o?.order_number ?? '—',
        amount:       round2(p.amount),
        currency:     p.currency || 'USD',
        driver:       driverName(o?.driver),
        source:       o?.order_source ?? '—',
        orderType:    String(o?.order_type ?? '').trim(),
        sourceKey:    String(o?.order_source ?? '').trim(),
        collectedBy:  p.collected_by_name || '—',
        group:        p.collection_group || '—',
        /* The stamp the payment carries, falling back to its order's — every
           row has one today, and the fallback is there for anything written
           before the trigger that fills it. */
        nature:       p.account_nature || o?.account_nature || '',
        account:      p.main_account || o?.main_account || '',
        mismatch,
        mismatchWhy,
        orderTotal:     o ? fmtCurMap(orderTotalsByCurrency(o))   : '—',
        orderCollected: o ? fmtCurMap(orderCollectedByCurrency(o)): '—',
      }
    })
    // Only the rows whose own date falls in the window: a payment collected
    // today on an order delivered last week belongs to last week.
    setRows(joined.filter(r => r.deliveryDate >= from && r.deliveryDate <= to))
    setShown({ from, to }); setLoading(false); setStep(-1)
  }, [canSee])

  // Today, on opening; anything older only when asked for.
  useEffect(() => { fetchCollections(periodWindow('today')) }, [fetchCollections])

  function choosePeriod(key) {
    setPeriod(key)
    const w = periodWindow(key)
    if (w) fetchCollections(w)
  }
  const rangeReady = rangeFrom && rangeTo && rangeFrom <= rangeTo

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter(r => {
      if (nature && r.nature !== nature) return false
      if (typeFilter.length   && !typeFilter.includes(r.orderType || NO_VALUE))   return false
      if (sourceFilter.length && !sourceFilter.includes(r.sourceKey || NO_VALUE)) return false
      if (!q) return true
      const hay = [
        r.deliveryDate, r.orderNumber, r.amount, fmtMoney(r.amount, r.currency),
        r.driver, r.source, r.collectedBy, r.group, r.account, r.nature, r.orderType,
      ].map(v => String(v ?? '').toLowerCase()).join(' ')
      return hay.includes(q)
    })
  }, [rows, search, nature, typeFilter, sourceFilter])

  /* The values actually present in these collections, rather than every type
     the company has ever defined — a filter offering something that cannot
     match anything here is only noise. Sorted, with "not set" last. */
  const optionsFrom = (key) => {
    const seen = new Map()
    let blanks = false
    for (const r of rows) {
      const v = r[key]
      if (!v) { blanks = true; continue }
      if (!seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), { value: v, label: v })
    }
    const list = [...seen.values()].sort((a, b) => a.label.localeCompare(b.label))
    if (blanks) list.push({ value: NO_VALUE, label: '(Not set)' })
    return list
  }
  const typeOptions   = useMemo(() => optionsFrom('orderType'), [rows])
  const sourceOptions = useMemo(() => optionsFrom('sourceKey'), [rows])

  // Per-currency total of the filtered collections.
  const totals = useMemo(() => {
    const t = {}
    for (const r of filtered) t[r.currency] = round2((t[r.currency] || 0) + r.amount)
    return t
  }, [filtered])
  const totalCurs = CURRENCIES.filter(c => totals[c])
  const warnings  = filtered.filter(r => r.mismatch).length

  // A boolean, not the last length: `0 && <button>` prints a stray 0 on the page.
  const hasFilters = !!(search || nature || typeFilter.length || sourceFilter.length)
  function clearFilters() {
    setSearch(''); setNature('')
    setTypeFilter([]); setSourceFilter([])
  }

  /* ── access gate ─────────────────────────────────────────── */
  if (!canSee) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 p-6">
        <Shield className="w-10 h-10 text-slate-600" />
        <p className="text-slate-300 font-medium">Office users only</p>
        <p className="text-slate-500 text-sm">You don’t have permission to view the daily collection.</p>
      </div>
    )
  }

  /* What each column sorts BY — not always what it prints. The amount sorts by
     the figure rather than "USD 12.50", and the date by the day itself, so the
     order is the one a person means rather than the one the alphabet gives. */
  const sortValue = useCallback((r, key) => {
    switch (key) {
      case 'date':    return r.deliveryDate || ''
      case 'order':   return r.orderNumber === '—' ? '' : (r.orderNumber || '')
      case 'amount':  return Number(r.amount) || 0
      case 'driver':  return (r.driver || '').toLowerCase()
      case 'source':  return (r.source || '').toLowerCase()
      case 'by':      return (r.collectedBy || '').toLowerCase()
      case 'group':   return (r.group || '').toLowerCase()
      case 'account': return `${r.nature || 'zz'} ${r.account || ''}`.toLowerCase()
      // The flag is called `mismatch` on the row: a collection that does not
      // agree with the order's own total.
      case 'warning': return r.mismatch ? 1 : 0
      default:        return ''
    }
  }, [])
  const { open: openQuickView } = useOrderQuickView()
  const { sort, cycle, sortRows } = useTableSort(sortValue)
  const visible = sortRows(filtered)

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden p-6 gap-4">
      <DataLoadingOverlay
        open={loading && step >= 0}
        title="Loading collections"
        subtitle={period === 'today' ? 'Today’s payments…' : 'The payments for the dates you chose…'}
        steps={LOAD_STEPS.map((label, i) => ({ label, done: i < step }))}
      />

      {error && (
        <div className="flex items-start gap-2 text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0 mt-px" /><span>{error}</span>
        </div>
      )}

      {/* ── filters ────────────────────────────────────────── */}
      <div className="card p-3 flex items-end gap-3 flex-wrap">
        <div className="flex-1 min-w-[220px]">
          <label className="label">Search</label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input className="input py-1.5 text-xs pl-8" value={search} onChange={e => setSearch(e.target.value)}
              placeholder="Amount, order #, driver, source, collector, group…" />
          </div>
        </div>
        <div>
          <label className="label flex items-center gap-1"><Calendar className="w-3 h-3" /> Dates</label>
          <div className="flex items-center gap-1 flex-wrap" role="group" aria-label="Dates to load">
            {PERIODS.map(pd => (
              <button key={pd.key} type="button" onClick={() => choosePeriod(pd.key)} disabled={loading}
                aria-pressed={period === pd.key}
                className={`h-[30px] px-2.5 rounded-lg text-xs font-medium border transition-colors disabled:opacity-60 ${period === pd.key
                  ? 'bg-brand-500/15 border-brand-500/40 text-brand-300'
                  : 'bg-surface-hover border-surface-border text-slate-400 hover:text-slate-200'}`}>
                {pd.label}
              </button>
            ))}
            {period === 'range' && (
              <>
                <input type="date" aria-label="From" className="input py-1 text-xs w-[8.5rem]" value={rangeFrom} max={rangeTo || undefined}
                  onChange={e => setRangeFrom(e.target.value)} />
                <span className="text-slate-500 text-xs">to</span>
                <input type="date" aria-label="To" className="input py-1 text-xs w-[8.5rem]" value={rangeTo} min={rangeFrom || undefined}
                  onChange={e => setRangeTo(e.target.value)} />
                <button type="button" disabled={!rangeReady || loading}
                  onClick={() => fetchCollections({ from: rangeFrom, to: rangeTo })}
                  className="btn-primary h-[30px] px-3 text-xs disabled:opacity-40">Load</button>
              </>
            )}
          </div>
        </div>
        <div>
          <label className="label flex items-center gap-1"><Landmark className="w-3 h-3" /> Account</label>
          <div className="flex items-center gap-1">
            {NATURES.map(nt => {
              const on = nature === nt.key
              const tone = nt.key === 'Credit'
                ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                : nt.key === 'Cash'
                  ? 'bg-green-500/15 text-green-300 border-green-500/40'
                  : 'bg-brand-500/15 text-brand-300 border-brand-500/40'
              return (
                <button key={nt.key || 'all'} type="button" onClick={() => setNature(nt.key)}
                  className={`h-[34px] px-3 rounded-lg text-xs font-medium border transition-all ${
                    on ? tone : 'border-surface-border text-slate-500 hover:text-slate-100 hover:bg-surface-hover'}`}>
                  {nt.label}
                </button>
              )
            })}
          </div>
        </div>
        <SearchMultiSelect
          label="Order type" Icon={Tag} width="w-44"
          allLabel="All order types" searchPlaceholder="Search type…"
          options={typeOptions}
          value={typeFilter} onChange={setTypeFilter}
        />
        <SearchMultiSelect
          label="Order source" Icon={Package} width="w-40"
          allLabel="All sources" searchPlaceholder="Search source…"
          options={sourceOptions}
          value={sourceFilter} onChange={setSourceFilter}
        />
        {hasFilters && (
          <button type="button" onClick={clearFilters}
            className="h-[34px] px-3 rounded-lg text-xs font-medium border border-surface-border text-slate-400 hover:text-slate-200 inline-flex items-center gap-1.5">
            <FilterX className="w-3.5 h-3.5" /> Clear
          </button>
        )}
      </div>

      {/* ── totals ─────────────────────────────────────────── */}
      {totalCurs.length > 0 && (
        <div className="card p-4 flex items-center gap-6 flex-wrap">
          <span className="text-sm font-semibold text-slate-200">Total collected</span>
          {totalCurs.map(c => (
            <span key={c} className="tabular-nums text-base font-semibold text-green-300">{fmtMoney(totals[c], c)}</span>
          ))}
          <span className="text-xs text-slate-500 ml-auto">{filtered.length} collection{filtered.length === 1 ? '' : 's'}</span>
        </div>
      )}

      {/* ── table ──────────────────────────────────────────── */}
      {/* The table scrolls inside the card so its header can stay put: on a
          day with hundreds of collections the column you are reading is
          otherwise off the top of the screen by the time you reach the rows. */}
      <div className="card overflow-hidden flex-1 min-h-0 flex flex-col">
        <div className="overflow-auto flex-1 min-h-0">
        {/* h-full: a table's height is a minimum, so a short day still fills
            the card, and the spacer row below takes the slack — the footer
            sits on the card's bottom edge instead of floating under the rows. */}
        <table className="w-full h-full text-xs">
          <thead className="sticky top-0 z-10 bg-surface-card">
            <tr className="text-left text-[10px] uppercase tracking-wider text-slate-500">
              <SortTh label="Delivery date"    sortKey="date"    sort={sort} onSort={cycle} />
              <SortTh label="Order #"          sortKey="order"   sort={sort} onSort={cycle} />
              <SortTh label="Collected amount" sortKey="amount"  sort={sort} onSort={cycle} align="right" />
              <SortTh label="Driver"           sortKey="driver"  sort={sort} onSort={cycle} />
              <SortTh label="Order Source"     sortKey="source"  sort={sort} onSort={cycle} />
              <SortTh label="Collected by"     sortKey="by"      sort={sort} onSort={cycle} />
              <SortTh label="Collection group" sortKey="group"   sort={sort} onSort={cycle} />
              <SortTh label="Account"          sortKey="account" sort={sort} onSort={cycle} />
              <SortTh label="Warning"          sortKey="warning" sort={sort} onSort={cycle} align="center" />
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={9} className="px-3 py-6 text-center text-slate-500">Loading…</td></tr>
            ) : visible.length === 0 ? (
              <tr><td colSpan={9} className="px-3 py-6 text-center text-slate-600">No collections match these filters.</td></tr>
            ) : visible.map(r => (
              <tr key={r.id} className="border-t border-surface-border/40 hover:bg-surface-hover/30">
                <td className="px-3 py-2 text-slate-400 whitespace-nowrap">
                  {r.deliveryDate ? <span className="inline-flex items-center gap-1"><Calendar className="w-3 h-3 text-slate-600" />{r.deliveryDate}</span> : '—'}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {r.orderNumber === '—'
                    ? <span className="text-slate-600">—</span>
                    : <OrderNumber value={r.orderNumber} id={r.orderId} className="text-xs" />}
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-green-300 whitespace-nowrap">{fmtMoney(r.amount, r.currency)}</td>
                <td className="px-3 py-2 text-slate-300">{r.driver}</td>
                <td className="px-3 py-2 text-slate-400">{r.source}</td>
                <td className="px-3 py-2 text-slate-300">{r.collectedBy}</td>
                <td className="px-3 py-2">
                  {r.group === '—' ? <span className="text-slate-600">—</span> : (
                    <span className={`text-[11px] font-medium border rounded px-2 py-0.5 whitespace-nowrap ${
                      /driver/i.test(r.group) ? 'bg-green-500/10 text-green-300 border-green-500/30'
                                              : 'bg-sky-500/10 text-sky-300 border-sky-500/30'}`}>
                      {r.group}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {r.nature ? (
                    <span className={`text-[11px] font-medium border rounded px-2 py-0.5 ${
                      r.nature === 'Credit' ? 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                                            : 'bg-green-500/10 text-green-300 border-green-500/30'}`}>
                      {r.nature}
                    </span>
                  ) : <span className="text-slate-600">—</span>}
                  {r.account && <span className="font-mono text-[10px] text-slate-500 ml-1.5">{r.account}</span>}
                </td>
                <td className="px-3 py-2 text-center">
                  {r.mismatch ? (
                    /* Hovering explains the gap; clicking opens the order it is
                       about — the same quick view the order number opens, since
                       "what is wrong here?" is answered by the order itself.

                       The tooltip sits on the BUTTON, not on the icon: `title`
                       on an <svg> is not a tooltip — SVG needs a <title> child
                       — so hovering the icon alone said nothing at all. */
                    <button type="button"
                      onClick={() => r.orderId && openQuickView(r.orderId)}
                      disabled={!r.orderId}
                      title={`${r.mismatchWhy || 'What was collected does not match this order’s total.'}`
                        + (r.orderId ? `

Click to open the order.` : '')}
                      className="inline-flex items-center gap-1 text-red-400 hover:text-red-300 disabled:cursor-help disabled:hover:text-red-400">
                      <AlertTriangle className="w-4 h-4 animate-pulse" />
                      <span className="text-[10px] font-medium uppercase tracking-wide underline decoration-dotted underline-offset-2">check</span>
                    </button>
                  ) : (
                    <span className="text-slate-700">—</span>
                  )}
                </td>
              </tr>
            ))}
            <tr aria-hidden="true" className="h-full"><td colSpan={9} className="p-0" /></tr>
          </tbody>
          {/* Frozen to the bottom of the card: the totals, the count and the
              warnings stay in view however far the list is scrolled. */}
          <tfoot className="sticky bottom-0 z-10 bg-surface-card">
              <tr className="border-t border-surface-border bg-surface-hover/30 shadow-[0_-1px_0_0_rgba(51,65,85,0.6)]">
                <td colSpan={2} className="px-3 py-2">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg border flex items-center justify-center bg-green-600/20 border-green-600/30 flex-shrink-0">
                      <Banknote className="w-3.5 h-3.5 text-green-400" />
                    </div>
                    <span className="text-xs text-slate-400 whitespace-nowrap">
                      {filtered.length} collection{filtered.length === 1 ? '' : 's'}
                      {shown && <> · {shown.from === shown.to ? shown.from : `${shown.from} to ${shown.to}`}</>}
                    </span>
                    <span className="ml-auto text-[11px] uppercase tracking-wider text-slate-500 font-semibold">Total</span>
                  </div>
                </td>
                <td className="px-3 py-2 text-right">
                  {totalCurs.length ? totalCurs.map(c => (
                    <div key={c} className="tabular-nums font-semibold text-green-300 whitespace-nowrap">{fmtMoney(totals[c], c)}</div>
                  )) : <span className="text-slate-600">—</span>}
                </td>
                <td colSpan={5} />
                {/* The ninth column: without it the footer stopped short and left
                    a hole under Warning. */}
                <td className="px-3 py-2 text-center whitespace-nowrap">
                  {warnings
                    ? <span className="text-[11px] font-semibold text-red-400">{warnings} to check</span>
                    : <span className="text-[11px] text-slate-500">No warnings</span>}
                </td>
              </tr>
          </tfoot>
        </table>
        </div>
      </div>

    </div>
  )
}
