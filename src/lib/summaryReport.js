import { orderTotalsByCurrency } from './orderAmounts'
import { isCreditOrder } from './subAccounts'
import { orderDay, isClosed, isFree, isStoryOrder } from './closedOrdersReport'
import { ymd, periodRange } from './reportPeriods'

/* The arithmetic behind the Summary report: four lines an admin reads at a
   glance, each with how many and what they were worth, per currency.

     Credit accounts   closed orders billed to a credit account — how many
     Cash accounts     closed orders billed to a cash account — how many
     Ads               Story orders — how many customers placed them
     Partners          delivery orders placed by a partner — how many
     Retails           our own goods sold, item by item — how many units

   Cash accounts and Credit accounts split every counted order between them, by
   the account it bills to (the order's own stamp — never the customer's flag),
   so those two lines together are the whole window.

   Four decisions are worth reading before trusting a figure here.

   ── 1. Closed orders only, dated by the order ───────────────────────────────
   The same gate and the same day as the Closed Orders report (closed_at →
   scheduled_date → created_at), so a month here and a month there cover the
   same orders. Free orders are left out of every line and counted, as there:
   a waived order earns nothing, and counting it at face value would inflate
   the line it sits in. Cancelled orders never arrive (useApp().orders is
   already the live split). Orders of a HIDDEN customer (fix176, a test account)
   are left out for everyone.

   ── 2. "Total" is the order's own total ──────────────────────────────────────
   orderTotalsByCurrency — the figure the order form and the Deliveries list
   show — so a line here can be tied back to orders a reader can open and add
   up. For a Story order that is the one figure that catches all of its money:
   the sale is recorded variously as ads, a "story" service line or an item.

   ── 3. The lines OVERLAP, so they are never added together ──────────────────
   A partner's order can be billed to a credit account, and most retail items
   are sold on orders that are in the Credit line too. Each line answers its own
   question; there is no grand total, because it would count the same money
   twice. (The pie is drawn from the Retails items for the same reason: they
   are the one breakdown here whose parts do not overlap.)

   ── 4. Retails are our catalogue goods, not services or adverts ─────────────
   order_items against a product that is neither a service nor an advert. Those
   two are sold on these very orders too, but they are not goods off a shelf —
   and an advert's money is already in the Ads line. Quantity is summed across
   currencies (twelve bottles are twelve bottles); money is not.

   Money is never converted between currencies; every figure is per currency. */

const round2 = n => Math.round((Number(n) || 0) * 100) / 100

/* The windows the page offers. "Today" is added to the four that were asked
   for: it is the end-of-shift question, and it costs nothing. */
export const PERIODS = [
  { key: 'today',     label: 'Today' },
  { key: 'week',      label: 'This week',     note: 'Monday to today.' },
  { key: 'month',     label: 'This month',    note: 'The 1st to today.' },
  { key: 'lastMonth', label: 'Last month',    note: 'The previous calendar month, complete.' },
  { key: 'months3',   label: 'Last 3 months', note: 'This month and the two before it, to today.' },
  { key: 'pickMonth', label: 'Month by month', note: 'One whole calendar month; step back and forth.' },
  { key: 'custom',    label: 'Between dates', note: 'Pick the two days yourself.' },
]
export const DEFAULT_PERIOD = 'month'

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December']

/** 'YYYY-MM' of a date, local. */
export const monthKey = (d = new Date()) => ymd(d).slice(0, 7)

/** Step a 'YYYY-MM' by n months. */
export function shiftMonth(key, n) {
  const [y, m] = String(key).split('-').map(Number)
  return monthKey(new Date(y, (m || 1) - 1 + n, 1))
}

/* A picked month is the WHOLE calendar month, the 1st to its last day — the
   current one included, so stepping through the year reads every month the
   same way. (No order is dated in the future, so the days still to come add
   nothing.) */
function monthWindowOf(key) {
  const [y, m] = String(key).split('-').map(Number)
  return { from: ymd(new Date(y, m - 1, 1)), to: ymd(new Date(y, m, 0)), label: `${MONTH_NAMES[m - 1]} ${y}` }
}

/* The window a period covers, as local YYYY-MM-DD bounds, both inclusive.
   The named windows are reportPeriods' own, so "last month" means the same
   thing here as on every other report. Between dates swaps a back-to-front
   pair, and falls back to this month while either day is still blank. */
export function summaryWindow(key, { customFrom = '', customTo = '', pickedMonth = '', today = new Date() } = {}) {
  const label = (PERIODS.find(p => p.key === key) || PERIODS.find(p => p.key === DEFAULT_PERIOD)).label
  if (key === 'today') { const t = ymd(today); return { key, label, from: t, to: t } }
  if (key === 'pickMonth') {
    const ok = /^\d{4}-\d{2}$/.test(pickedMonth) ? pickedMonth : monthKey(today)
    return { key, ...monthWindowOf(ok) }
  }
  if (key === 'custom') {
    if (customFrom && customTo) {
      const [from, to] = customFrom <= customTo ? [customFrom, customTo] : [customTo, customFrom]
      return { key, label, from, to }
    }
    const r = periodRange('month', today)
    return { key, label, from: r.from, to: r.to }
  }
  const r = periodRange(key, today)
  return { key: r.key, label, from: r.from, to: r.to }
}

/** A partner is a contact holding the partner role (contact_types), or an older
    row that only carries the single contact_type. */
export const isPartnerContact = c =>
  (Array.isArray(c?.contact_types) && c.contact_types.includes('partner'))
  || String(c?.contact_type ?? '').toLowerCase() === 'partner'

/** Retail = a catalogue product that is neither a service nor an advert. */
export const isRetailProduct = p => !!p && p.is_service !== true && p.is_advertisement !== true

const addMoney = (dst, src) => {
  for (const [c, v] of Object.entries(src || {})) {
    if (!v) continue
    dst[c] = round2((dst[c] || 0) + v)
  }
}

/* Columns, in the order they were asked for: LBP, then USD, then anything else
   the window happens to hold, so an EUR sale is shown rather than dropped. */
export function currencyColumns(lines) {
  const seen = new Set()
  for (const l of lines) for (const c of Object.keys(l.money || {})) if (l.money[c]) seen.add(c)
  const fixed = ['LBP', 'USD']
  return [...fixed, ...[...seen].filter(c => !fixed.includes(c)).sort()]
}

/**
 * @param orders     every live (non-cancelled) order the app holds
 * @param items      order_items rows: { order_id, product_id, quantity, line_total,
 *                   unit_price, currency, is_deleted, product: { code, name, is_service, is_advertisement } }
 * @param hiddenIds  Set of hidden contact ids (fix176)
 * @param from,to    local YYYY-MM-DD bounds, both inclusive
 */
export function buildSummaryReport({ orders = [], items = [], hiddenIds = new Set(), from, to }) {
  const credit   = { orders: 0, money: {} }
  const cash     = { orders: 0, money: {} }
  const ads      = { orders: 0, customers: new Set(), money: {} }
  const partners = { orders: 0, money: {} }
  let counted = 0, freeSkipped = 0, openSkipped = 0

  const inWindow = new Map()   // order id -> order, for the item pass below

  for (const o of orders) {
    const day = orderDay(o)
    if (!day || day < from || day > to) continue
    if (hiddenIds.has(o.customer_id)) continue
    if (!isClosed(o)) { openSkipped++; continue }
    if (isFree(o))    { freeSkipped++; continue }

    inWindow.set(o.id, o)
    counted++
    const money = orderTotalsByCurrency(o)

    if (isCreditOrder(o)) { credit.orders++; addMoney(credit.money, money) }
    else                  { cash.orders++;   addMoney(cash.money, money) }

    if (isStoryOrder(o)) {
      ads.orders++
      if (o.customer_id) ads.customers.add(o.customer_id)
      addMoney(ads.money, money)
    } else if (isPartnerContact(o.customer)) {
      // "Delivered orders" — an advert placed by a partner is in the Ads line.
      partners.orders++
      addMoney(partners.money, money)
    }
  }

  /* Retails, one row per product. Lines follow their ORDER through the gate
     above, so an item is in this report exactly when its order is. */
  const byProduct = new Map()
  for (const l of items) {
    if (l.is_deleted) continue
    if (!inWindow.has(l.order_id)) continue
    if (!l.product_id || !isRetailProduct(l.product)) continue
    const qty = Number(l.quantity) || 0
    const cur = l.currency || 'USD'
    const value = round2(l.line_total != null ? l.line_total : (Number(l.unit_price) || 0) * qty)
    let row = byProduct.get(l.product_id)
    if (!row) {
      row = { id: l.product_id, code: l.product.code || '', name: l.product.name || '—', qty: 0, money: {} }
      byProduct.set(l.product_id, row)
    }
    row.qty = round2(row.qty + qty)
    addMoney(row.money, { [cur]: value })
  }
  const retailItems = [...byProduct.values()]
    .filter(r => r.qty || Object.keys(r.money).length)
    .sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name))
  const retail = { qty: 0, money: {} }
  for (const r of retailItems) { retail.qty = round2(retail.qty + r.qty); addMoney(retail.money, r.money) }

  /* The table, top to bottom. `kind` lets the page and the PDF style the
     Retails header apart from the items under it, without either one having
     to know how the rows were built. */
  const lines = [
    { key: 'credit',   kind: 'line', label: 'Credit accounts', what: 'Orders billed to a credit account',
      qty: credit.orders, unit: credit.orders === 1 ? 'order' : 'orders', money: credit.money },
    { key: 'cash',     kind: 'line', label: 'Cash accounts', what: 'Orders billed to a cash account',
      qty: cash.orders, unit: cash.orders === 1 ? 'order' : 'orders', money: cash.money },
    { key: 'ads',      kind: 'line', label: 'Ads', what: 'Customers who placed ads (Story orders)',
      qty: ads.customers.size, unit: ads.customers.size === 1 ? 'customer' : 'customers', money: ads.money,
      sub: `${ads.orders.toLocaleString()} Story order${ads.orders === 1 ? '' : 's'}` },
    { key: 'partners', kind: 'line', label: 'Partners', what: 'Delivered orders placed by partners',
      qty: partners.orders, unit: partners.orders === 1 ? 'order' : 'orders', money: partners.money },
    { key: 'retail',   kind: 'group', label: 'Retails', what: 'Our goods sold, by item',
      qty: retail.qty, unit: 'units', money: retail.money,
      sub: `${retailItems.length.toLocaleString()} item${retailItems.length === 1 ? '' : 's'}` },
    ...retailItems.map(r => ({
      key: `item:${r.id}`, kind: 'item', label: r.name, what: r.code,
      qty: r.qty, unit: r.qty === 1 ? 'unit' : 'units', money: r.money,
    })),
  ]

  return { from, to, counted, freeSkipped, openSkipped, lines, retailItems, currencies: currencyColumns(lines) }
}

/* ── the pie: retail items by units sold ─────────────────────────────────────
   Units, not money: they add up across items whatever currency each was sold
   in, so ONE pie covers the whole shelf. Past the top five the rest fold into
   "Other" — a pie stops being readable beyond about six slices. Same palette
   as the Closed Orders report, drawn in the same order. */
export const SLICE_COLORS = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181']
export const OTHER_COLOR  = '#64748b'

export function retailSlices(retailItems, max = SLICE_COLORS.length) {
  const rows = (retailItems || []).filter(r => r.qty > 0)
  const total = rows.reduce((s, r) => s + r.qty, 0)
  const share = q => (total > 0 ? Math.round((q / total) * 100) : 0)
  const head = (rows.length <= max + 1 ? rows : rows.slice(0, max))
    .map((r, i) => ({ key: r.id, label: r.name, value: r.qty, share: share(r.qty), color: SLICE_COLORS[i % SLICE_COLORS.length] }))
  if (rows.length <= max + 1) return head
  const tail = rows.slice(max)
  const qty  = round2(tail.reduce((s, r) => s + r.qty, 0))
  return [...head, {
    key: '__other__', label: `Other (${tail.length} items)`, value: qty, share: share(qty), color: OTHER_COLOR,
    folded: tail.map(r => r.name),
  }]
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** '2026-08-14' → '14 Aug 2026'. */
export function dayText(s) {
  if (!s) return ''
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number)
  return `${d} ${MONTHS[(m || 1) - 1]} ${y}`
}

/** Quantity as a reader expects it: whole numbers plain, fractions (kg) to two places. */
export const qtyText = q => Number(q || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })
