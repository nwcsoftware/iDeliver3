import { supabase, fetchAllRows } from './supabase'

/* Customer delivery plans (fix178) — the ONE calculation behind the Plans page,
   the customer's Plans tab, the order form's trip counter and the Plans monitor
   with its PDF. Where two screens show "trips left", they read it from here.

   THE RULES (user, 7 Dec 2026)
     fixed      the same weekdays every week, or the same days every month
     chosen     dates the customer picked
     allowance  N trips per week or per month, used as the customer calls
   Periods are CALENDAR: Monday–Sunday weeks, 1st–last months — the weeks every
   report in the app already uses. The plan's price covers DELIVERY, so an order
   made from a plan carries no delivery fee (the database enforces it too);
   its goods are charged as on any order. Cancelled and failed orders never use
   a trip. Unused trips do not carry over: each period starts full. */

export const PLAN_KINDS = {
  fixed:     'Fixed schedule',
  chosen:    'Chosen dates',
  allowance: 'Trip allowance',
}
export const PLAN_PERIODS = { week: 'Weekly', month: 'Monthly' }
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']   // index + 1 = stored value
export const PLAN_CURRENCIES = ['USD', 'LBP', 'EUR']

/* ── dates, as 'YYYY-MM-DD' strings ─────────────────────────────────────────
   Plain strings compare in date order and carry no time zone, so a plan date
   never shifts by a day when the clock crosses midnight UTC. Arithmetic goes
   through UTC for the same reason. */
const pad = (n) => String(n).padStart(2, '0')
export const todayYmd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const toUtc  = (ymd) => { const [y, m, d] = String(ymd).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d) }
const fromUtc = (t) => { const d = new Date(t); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` }
export const addDays = (ymd, n) => fromUtc(toUtc(ymd) + n * 86400000)
/** 1 = Monday … 7 = Sunday. */
export const isoWeekday = (ymd) => ((new Date(toUtc(ymd)).getUTCDay() + 6) % 7) + 1
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate()   // m is 1-based

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December']
export const fmtDay = (ymd) => {
  if (!ymd) return '—'
  const [y, m, d] = String(ymd).slice(0, 10).split('-').map(Number)
  return `${WEEKDAYS[isoWeekday(ymd) - 1]} ${d} ${MONTHS[m - 1].slice(0, 3)} ${y}`
}

/** The calendar period holding `ymd`: { period, start, end, label }. */
export function periodOf(ymd, period) {
  if (period === 'week') {
    const start = addDays(ymd, 1 - isoWeekday(ymd))
    const end = addDays(start, 6)
    return { period, start, end, label: `Week of ${fmtDay(start)}` }
  }
  const [y, m] = String(ymd).slice(0, 10).split('-').map(Number)
  const start = `${y}-${pad(m)}-01`
  const end = `${y}-${pad(m)}-${pad(daysInMonth(y, m))}`
  return { period: 'month', start, end, label: `${MONTHS[m - 1]} ${y}` }
}
/** The period `n` steps before (negative) or after (positive) this one. */
export function shiftPeriod(p, n) {
  if (p.period === 'week') return periodOf(addDays(p.start, 7 * n), 'week')
  const [y, m] = p.start.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1 + n, 1))
  return periodOf(fromUtc(t), 'month')
}

/* ── the plan's state ─────────────────────────────────────────────────────── */

/** 'archived' | 'ended' | 'not_started' | 'paused' | 'active', on `day`. */
export function planState(plan, day = todayYmd()) {
  if (!plan) return 'archived'
  if (plan.is_active === false) return 'archived'
  if (plan.ends_on && plan.ends_on < day) return 'ended'
  if (plan.starts_on && plan.starts_on > day) return 'not_started'
  if (plan.is_paused) return 'paused'
  return 'active'
}
export const PLAN_STATE_LABEL = {
  active: 'Active', paused: 'Paused', not_started: 'Not started', ended: 'Ended', archived: 'Archived',
}

/** Does the plan run on any day of [start, end]? (Pausing is a separate question.) */
export function runsDuring(plan, start, end) {
  if (!plan || plan.is_active === false) return false
  if (plan.starts_on && plan.starts_on > end) return false
  if (plan.ends_on && plan.ends_on < start) return false
  return true
}

/** The scheduled dates of a fixed or chosen plan within [start, end], clipped
    to the plan's own start and end. A trip allowance has none — its trips are
    taken as the customer calls. */
export function plannedDates(plan, start, end) {
  if (!plan || plan.kind === 'allowance') return []
  const lo = plan.starts_on && plan.starts_on > start ? plan.starts_on : start
  const hi = plan.ends_on && plan.ends_on < end ? plan.ends_on : end
  if (lo > hi) return []
  if (plan.kind === 'chosen') {
    return [...new Set((plan.chosen_dates || []).map(d => String(d).slice(0, 10)))]
      .filter(d => d >= lo && d <= hi).sort()
  }
  const out = []
  if (plan.period === 'week') {
    const days = new Set((plan.weekdays || []).map(Number))
    for (let d = lo; d <= hi; d = addDays(d, 1)) if (days.has(isoWeekday(d))) out.push(d)
    return out
  }
  // Monthly: a day the month does not have (31 in April) falls on its last day,
  // so "the 31st" means "the end of every month" rather than skipping some.
  const wanted = (plan.month_days || []).map(Number).filter(n => n >= 1 && n <= 31)
  for (let p = periodOf(lo, 'month'); p.start <= hi; p = shiftPeriod(p, 1)) {
    const [y, m] = p.start.split('-').map(Number)
    const last = daysInMonth(y, m)
    for (const n of new Set(wanted.map(n => Math.min(n, last)))) {
      const d = `${y}-${pad(m)}-${pad(n)}`
      if (d >= lo && d <= hi) out.push(d)
    }
  }
  return out.sort()
}

/** A plan's trips for the period: the allowance, or its scheduled dates. */
export function tripsPlanned(plan, range) {
  if (!runsDuring(plan, range.start, range.end)) return 0
  if (plan.kind === 'allowance') return Number(plan.trips_per_period) || 0
  return plannedDates(plan, range.start, range.end).length
}

/* ── the orders made from a plan ─────────────────────────────────────────── */

const NOT_A_TRIP = new Set(['cancelled', 'failed', 'deleted'])
const statusOf = (o) => String(o?.status ?? '').trim().toLowerCase()
/** Cancelled and failed orders never use a trip (user, 7 Dec 2026). */
export const usesTrip = (o) => !!o && !NOT_A_TRIP.has(statusOf(o))
/** The day a plan order counts on: the plan date it fulfils, else its schedule. */
export const tripDay = (o) => String(o?.plan_date || o?.scheduled_date || o?.created_at || '').slice(0, 10)

/** One plan's orders in [start, end]: trips used, delivered, still open, and
    the ones that did not count (cancelled / failed). */
export function tripsOf(plan, orders, range) {
  const mine = (orders || []).filter(o => o.delivery_plan_id === plan.id)
  const inRange = mine.filter(o => { const d = tripDay(o); return d >= range.start && d <= range.end })
  const counted = inRange.filter(usesTrip)
  return {
    orders: inRange,
    used: counted.length,
    done: counted.filter(o => o.isclosed === true).length,
    open: counted.filter(o => o.isclosed !== true).length,
    notCounted: inRange.length - counted.length,
  }
}

/** Trips used / left this period for a plan — the order form's counter and the
    customer tab both read this. `left` is never negative; `over` says by how
    many the plan has gone past (only possible on scheduled plans with extra
    orders, since allowance orders over the limit are ordinary orders). */
export function allowanceOf(plan, orders, day = todayYmd()) {
  const range = periodOf(day, plan.period)
  const planned = tripsPlanned(plan, range)
  const t = tripsOf(plan, orders, range)
  return { range, planned, used: t.used, left: Math.max(0, planned - t.used), over: Math.max(0, t.used - planned) }
}

/** Scheduled deliveries on `day` with no order made yet, for the "Due today"
    list. An order that exists for the date — even a cancelled one — means the
    date was dealt with, so it is not offered again. */
export function dueOn(plans, orders, day = todayYmd()) {
  const made = new Set((orders || []).filter(o => o.delivery_plan_id && o.plan_date)
    .map(o => `${o.delivery_plan_id}|${String(o.plan_date).slice(0, 10)}`))
  const out = []
  for (const p of plans || []) {
    if (planState(p, day) !== 'active' || p.kind === 'allowance') continue
    if (plannedDates(p, day, day).length && !made.has(`${p.id}|${day}`)) out.push(p)
  }
  return out
}

/** The plan's dates in [start, end] and, for each, the order already made for
    it (if any) — the preview before "Make orders". */
export function scheduleWithOrders(plan, orders, start, end) {
  const byDate = new Map((orders || []).filter(o => o.delivery_plan_id === plan.id && o.plan_date)
    .map(o => [String(o.plan_date).slice(0, 10), o]))
  return plannedDates(plan, start, end).map(date => ({ date, order: byDate.get(date) || null }))
}

/* ── the order a plan makes ──────────────────────────────────────────────── */

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100

/** The template's item lines, priced from the CURRENT product list — a plan
    made in January must not keep charging January's prices in June. A product
    since switched off or deleted is reported, not silently dropped. */
export function templateItems(plan, productsById) {
  const lines = [], missing = []
  for (const it of (plan?.template?.items || [])) {
    const q = Number(it.quantity) || 0
    if (!it.product_id || q <= 0) continue
    const p = productsById.get(it.product_id)
    if (!p || p.is_active === false) { missing.push(it.name || it.product_id); continue }
    lines.push({
      product_id: p.id, name: p.name, quantity: q,
      unit_price: Number(p.unit_price) || 0, currency: p.currency || 'USD',
      line_total: round2(q * (Number(p.unit_price) || 0)),
    })
  }
  return { lines, missing }
}

/** The delivery_orders row and its order_items for one plan delivery. Mirrors
    a new order saved from the order form (scheduled, awaiting pickup, unpaid,
    confirmed, taken by the call centre) with no delivery fee. */
export function buildPlanOrder(plan, date, { productsById, user, userName, companyId, scheduled = true }) {
  const t = plan.template || {}
  const { lines, missing } = templateItems(plan, productsById)
  const currency = t.currency || plan.currency || lines[0]?.currency || 'USD'
  const totals = {}
  for (const l of lines) totals[l.currency] = round2((totals[l.currency] || 0) + l.line_total)
  const order = {
    customer_id:          plan.customer_id,
    sub_account_id:       plan.sub_account_id || null,      // the database stamps the number and its nature
    recipient_name:       (t.recipient_name || '').trim(),
    recipient_mobile:     (t.recipient_mobile || '').trim(),
    recipient_whatsapp:   t.recipient_whatsapp?.trim() || null,
    pickup_address:       t.pickup_address?.trim() || null,
    delivery_address:     (t.delivery_address || '').trim(),
    delivery_lat:         t.delivery_lat === '' || t.delivery_lat == null ? null : Number(t.delivery_lat),
    delivery_lng:         t.delivery_lng === '' || t.delivery_lng == null ? null : Number(t.delivery_lng),
    delivery_zone_id:     t.delivery_zone_id || null,
    driver_id:            t.driver_id || null,
    status:               'pending',
    delivery_status:      'Awaiting Pickup',
    payment_status:       'unpaid',
    collection_from_customer: 'Money is due',
    delivery_fee:         0,
    currency,
    items_total:          round2(lines.filter(l => l.currency === currency).reduce((s, l) => s + l.line_total, 0)),
    discount_amount:      0,
    discount_currency:    currency,
    vat_amount:           0,
    total_amount:         Math.max(0, totals[currency] || 0),
    order_type:           t.order_type || null,
    order_details_text:   t.order_details_text?.trim() || null,
    special_instructions: t.special_instructions?.trim() || null,
    scheduled_date:       date,
    scheduled_time_from:  t.scheduled_time_from || null,
    scheduled_time_to:    t.scheduled_time_to || null,
    order_confirmed:      true,
    order_source:         'Call center',
    created_by:           userName || user?.username || null,
    created_by_id:        user?.user_id || null,
    delivery_plan_id:     plan.id,
    // A scheduled delivery names its date (one order per date); an allowance
    // trip does not, so a customer may take two trips on one day.
    plan_date:            scheduled ? date : null,
    ...(companyId || plan.company_id ? { company_id: companyId || plan.company_id } : {}),
  }
  const items = lines.map(l => ({
    item_type: 'product', product_id: l.product_id, quantity: l.quantity,
    unit_price: l.unit_price, currency: l.currency, discount: 0, line_total: l.line_total,
  }))
  return { order, items, missing }
}

/** Why a plan cannot make an order yet, or null. Checked before anything is
    written, so a half-filled template never produces a half-filled order. */
export function templateProblem(plan) {
  const t = plan?.template || {}
  if (!t.recipient_name?.trim())   return 'The plan has no recipient name.'
  if (!t.recipient_mobile?.trim()) return 'The plan has no recipient mobile.'
  if (!t.delivery_address?.trim()) return 'The plan has no delivery address.'
  return null
}

/* ── reading and writing ─────────────────────────────────────────────────── */

const PLAN_SELECT = '*, customer:contacts!customer_id(id, code, first_name, last_name, company_name, mobile, is_active, is_hidden), '
  + 'account:sub_accounts!sub_account_id(id, code, name, account_type, is_primary)'

/** True when fix178 has not been run — the pages say so instead of failing. */
export const isMissingTable = (error) =>
  !!error && /delivery_plan|PGRST205|does not exist|schema cache/i.test(`${error.code || ''} ${error.message || ''}`)

export async function loadPlans({ customerId = null, companyId = null } = {}) {
  const build = () => {
    let q = supabase.from('delivery_plans').select(PLAN_SELECT).order('created_at', { ascending: false })
    if (customerId) q = q.eq('customer_id', customerId)
    if (companyId) q = q.eq('company_id', companyId)
    return q
  }
  return fetchAllRows(build)
}

const PLAN_ORDER_SELECT = 'id, order_number, delivery_plan_id, plan_date, scheduled_date, created_at, status, isclosed, delivery_status, driver_id'

/** Every order made from these plans (or from all plans). Read in full: a
    truncated read would under-count trips and offer a date twice. */
export async function loadPlanOrders({ planIds = null } = {}) {
  const build = () => {
    let q = supabase.from('delivery_orders').select(PLAN_ORDER_SELECT)
      .not('delivery_plan_id', 'is', null).order('id')
    if (planIds) q = q.in('delivery_plan_id', planIds.length ? planIds : ['00000000-0000-0000-0000-000000000000'])
    return q
  }
  return fetchAllRows(build)
}

export async function loadCharges({ customerId = null, planIds = null } = {}) {
  const build = () => {
    let q = supabase.from('delivery_plan_charges').select('*').order('period_start', { ascending: true }).order('id')
    if (customerId) q = q.eq('customer_id', customerId)
    if (planIds) q = q.in('plan_id', planIds.length ? planIds : ['00000000-0000-0000-0000-000000000000'])
    return q
  }
  return fetchAllRows(build)
}

/** Save the plan's schedule and template. The price is NOT written here — the
    database drops it from any ordinary write; see setPlanPrice. */
export async function savePlan(plan, { user, userName, companyId }) {
  const row = {
    customer_id:      plan.customer_id,
    sub_account_id:   plan.sub_account_id || null,
    name:             plan.name?.trim() || null,
    kind:             plan.kind,
    period:           plan.period,
    weekdays:         plan.kind === 'fixed' && plan.period === 'week' ? (plan.weekdays || []).map(Number).sort() : [],
    month_days:       plan.kind === 'fixed' && plan.period === 'month' ? (plan.month_days || []).map(Number).sort((a, b) => a - b) : [],
    chosen_dates:     plan.kind === 'chosen' ? [...new Set(plan.chosen_dates || [])].sort() : [],
    trips_per_period: plan.kind === 'allowance' ? Number(plan.trips_per_period) || null : null,
    starts_on:        plan.starts_on || todayYmd(),
    ends_on:          plan.ends_on || null,
    template:         plan.template || {},
    notes:            plan.notes?.trim() || null,
    updated_by:       user?.user_id || null,
  }
  if (plan.id) {
    const { data, error } = await supabase.from('delivery_plans').update(row).eq('id', plan.id).select(PLAN_SELECT).single()
    return { data, error }
  }
  const { data, error } = await supabase.from('delivery_plans').insert([{
    ...row,
    created_by: user?.user_id || null,
    created_by_name: userName || user?.username || null,
    ...(companyId ? { company_id: companyId } : {}),
  }]).select(PLAN_SELECT).single()
  return { data, error }
}

/** Admin and super admin only — refused by the database for anyone else. */
export async function setPlanPrice(actorId, planId, price, currency) {
  const p = price === '' || price == null ? null : Number(price)
  return supabase.rpc('admin_set_plan_price', {
    p_actor_id: actorId, p_plan_id: planId, p_price: p, p_currency: p == null ? null : currency,
  })
}

export async function setPlanPaused(plan, paused, userName) {
  return supabase.from('delivery_plans').update({
    is_paused: paused, paused_at: paused ? new Date().toISOString() : null, paused_by_name: paused ? (userName || null) : null,
  }).eq('id', plan.id)
}
export async function setPlanArchived(plan, archived) {
  return supabase.from('delivery_plans').update({ is_active: !archived }).eq('id', plan.id)
}

/** Make the orders for these dates. One at a time, so one refused date (an
    order made for it a moment ago by someone else — the unique index answers
    that) does not lose the rest. Returns what was made and what was not. */
export async function makePlanOrders(plan, dates, ctx, { scheduled = true } = {}) {
  const made = [], failed = []
  const problem = templateProblem(plan)
  if (problem) return { made, failed: dates.map(date => ({ date, reason: problem })) }
  for (const date of dates) {
    const { order, items } = buildPlanOrder(plan, date, { ...ctx, scheduled })
    const { data, error } = await supabase.from('delivery_orders').insert([order]).select('id, order_number').single()
    if (error) {
      failed.push({ date, reason: /uq_delivery_orders_plan_date|duplicate/i.test(error.message)
        ? 'An order already exists for this date.' : error.message })
      continue
    }
    if (items.length) {
      const { error: ie } = await supabase.from('order_items').insert(items.map(r => ({ ...r, order_id: data.id })))
      if (ie) { failed.push({ date, reason: `Order #${data.order_number} was made but its items were not: ${ie.message}` }); continue }
    }
    made.push({ date, id: data.id, order_number: data.order_number })
  }
  return { made, failed }
}

/* ── charges ─────────────────────────────────────────────────────────────── */

/** Is there a live charge for this plan and period? */
export const chargeFor = (charges, plan, range) =>
  (charges || []).find(c => c.plan_id === plan.id && !c.is_void && String(c.period_start).slice(0, 10) === range.start) || null

/** Why this period cannot be charged, or null. Paused for the period, not yet
    started or already ended — and NULL price is not a free plan. */
export function chargeProblem(plan, range) {
  if (plan.price == null) return 'No price set — an administrator sets it.'
  if (!runsDuring(plan, range.start, range.end)) return 'The plan does not run in this period.'
  if (plan.is_paused) return 'The plan is paused.'
  return null
}

/** Post this period's charge. The database copies the amount, currency and
    account from the plan; only the period is sent. */
export async function postCharge(plan, range, { user, userName, companyId }) {
  return supabase.from('delivery_plan_charges').insert([{
    plan_id: plan.id, period: plan.period, period_start: range.start, period_end: range.end,
    // amount/currency are overwritten by the database from the plan; sent only
    // because the columns are NOT NULL before the trigger runs.
    amount: Number(plan.price) || 0, currency: plan.currency || 'USD',
    created_by: user?.user_id || null, created_by_name: userName || user?.username || null,
    ...(companyId || plan.company_id ? { company_id: companyId || plan.company_id } : {}),
  }]).select('*').single()
}

export async function setChargePaid(charge, paid, { user, userName, method = 'cash', reference = '' }) {
  return supabase.from('delivery_plan_charges').update(paid ? {
    is_paid: true, paid_at: new Date().toISOString(), paid_method: method || 'cash',
    paid_reference: reference?.trim() || null, paid_by: user?.user_id || null, paid_by_name: userName || null,
  } : {
    is_paid: false, paid_at: null, paid_method: null, paid_reference: null, paid_by: null, paid_by_name: null,
  }).eq('id', charge.id)
}

export async function voidCharge(charge, reason, userName) {
  return supabase.from('delivery_plan_charges').update({
    is_void: true, void_reason: reason?.trim() || null, voided_at: new Date().toISOString(), voided_by_name: userName || null,
  }).eq('id', charge.id)
}

/* ── the monitor ─────────────────────────────────────────────────────────── */

const customerLabel = (c) => (c ? (c.company_name || `${c.first_name ?? ''} ${c.last_name ?? ''}`.trim()) : '') || '—'
export { customerLabel }

/** One row per plan for the period chosen, and totals PER CURRENCY — never
    summed across currencies. A plan's period is its own: a weekly plan shown in
    a month view reports the weeks starting in that month.

    Money states:
      cash charge   paid / pending, recorded on the monitor
      credit charge on account — settled on Credit Accounts Settlements with
                    the rest of the customer's statement, so it is shown as
                    charged, not as paid or pending one by one
      no charge     not posted yet (or cannot be: no price, paused) */
export function buildMonitor({ plans, orders, charges, view, today = todayYmd() }) {
  const rows = []
  const totals = {}   // currency → { charged, cashPaid, cashPending, onAccount }
  const tot = (cur) => (totals[cur] ||= { charged: 0, cashPaid: 0, cashPending: 0, onAccount: 0 })
  for (const plan of plans || []) {
    if (plan.customer?.is_hidden === true) continue
    if (!runsDuring(plan, view.start, view.end)) continue
    // The plan's own periods that START inside the view — or, for a monthly
    // plan seen in a week view, the month that holds the whole week.
    const periods = []
    for (let p = periodOf(view.start, plan.period); p.start <= view.end; p = shiftPeriod(p, 1)) {
      if (p.start >= view.start || (p.start <= view.start && p.end >= view.end)) periods.push(p)
    }
    let planned = 0, used = 0, done = 0, open = 0
    const periodCharges = []
    for (const p of periods) {
      planned += tripsPlanned(plan, p)
      const t = tripsOf(plan, orders, p)
      used += t.used; done += t.done; open += t.open
      const c = chargeFor(charges, plan, p)
      periodCharges.push({ range: p, charge: c, problem: c ? null : chargeProblem(plan, p) })
    }
    const money = {}
    for (const { charge: c } of periodCharges) {
      if (!c) continue
      const m = (money[c.currency] ||= { charged: 0, cashPaid: 0, cashPending: 0, onAccount: 0 })
      const amt = round2(c.amount)
      m.charged += amt; tot(c.currency).charged += amt
      if (c.account_nature === 'Credit') { m.onAccount += amt; tot(c.currency).onAccount += amt }
      else if (c.is_paid) { m.cashPaid += amt; tot(c.currency).cashPaid += amt }
      else { m.cashPending += amt; tot(c.currency).cashPending += amt }
    }
    const state = planState(plan, today)
    const unposted = periodCharges.filter(x => !x.charge && x.range.start <= today)
    const lastPeriodEnd = periods.length ? periods[periods.length - 1].end : view.end
    rows.push({
      plan, state, periods, periodCharges, money,
      planned, used, done, open,
      left: Math.max(0, planned - used),
      over: Math.max(0, used - planned),
      flags: {
        overdue:   Object.values(money).some(m => m.cashPending > 0) && periodCharges.some(x => x.charge && !x.charge.is_paid && x.charge.account_nature !== 'Credit' && x.range.end < today),
        usedUp:    plan.kind === 'allowance' && planned > 0 && used >= planned,
        endingSoon: !!plan.ends_on && plan.ends_on >= today && plan.ends_on <= addDays(today, 14),
        unposted:  unposted.length > 0 && plan.price != null && !plan.is_paused,
        noPrice:   plan.price == null,
      },
      lastPeriodEnd,
    })
  }
  for (const m of Object.values(totals)) for (const k of Object.keys(m)) m[k] = round2(m[k])
  rows.sort((a, b) => customerLabel(a.plan.customer).localeCompare(customerLabel(b.plan.customer)))
  return { view, rows, totals }
}

/** A plan's schedule in words: "Mon, Thu every week", "1st and 15th monthly",
    "8 trips a month", "6 chosen dates". */
export function scheduleText(plan) {
  if (!plan) return ''
  if (plan.kind === 'allowance') return `${plan.trips_per_period || '?'} trips a ${plan.period === 'week' ? 'week' : 'month'}`
  if (plan.kind === 'chosen') {
    const n = (plan.chosen_dates || []).length
    return `${n} chosen date${n === 1 ? '' : 's'}`
  }
  if (plan.period === 'week') {
    const d = (plan.weekdays || []).map(Number).sort().map(n => WEEKDAYS[n - 1])
    return d.length ? `${d.join(', ')} every week` : 'No days set'
  }
  const ord = (n) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`
  const d = (plan.month_days || []).map(Number).sort((a, b) => a - b).map(ord)
  return d.length ? `${d.join(', ')} of every month` : 'No days set'
}

export function fmtMoney(value, currency) {
  if (value == null) return '—'
  const n = Number(value) || 0
  const dp = currency === 'LBP' ? 0 : 2
  return `${currency} ${n.toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp })}`
}
