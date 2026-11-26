import { supabase, fetchAllRows } from './supabase'
import { subscriptionStatus, isFreeSeatRow, isTrialSubscription, todayStr, contactLabel } from './subscriptions'
import { isPartnerSubscription } from './subscriptionAccounts'
import { SEAT_BY_ROLE } from './billing'
import { fetchSeatSettings } from './seatSettings'
import { fetchPriceFloors } from './subscriptionPrices'
import { fetchSoftwareSubscriptions, paymentSummary } from './softwareSubscriptions'

/* THE SUBSCRIPTIONS STATUS REPORT — every subscription, from the super admin's
   side: what is owed to them, what is paid, what is pending, and what is free.

   Who owes the super admin, by kind:

     software       the office — the yearly fee (Software Subscriptions record)
     partners       the office — the super admin's share of each partner
                    subscription (vendor_amount, fix172); the partner pays the
                    office the selling price, shown alongside
     suppliers      the supplier itself (fix136: a supplier is invoiced for itself) — after
                    its free trial, its monthly plan
     office seats   the office — each administrator / call-centre seat beyond
                    the free ones (a charge on the login, fix146/fix174)
     driver seats   the office — each driver beyond the free ones (a charge on
                    the driver, fix174)

   WHAT IS LISTED. Everything still current (its period has not ended) and
   everything that still owes money, whenever it ended. A period that ended and
   is paid (or free) is history: counted, not listed. Nothing is dropped
   silently — a row that fits no kind is listed under "Other".

   A SEAT IS A YEAR'S CHARGE (rule of 26 Nov 2026): once taken it is owed for
   its whole year, whatever happens to the account. A deactivated login or
   driver keeps its row and stays on the bill; a DELETED one would take its row
   with it, so fix177 keeps a copy (seat_charges_cancelled) and it is counted
   here exactly like a row still standing.

   Money is per currency and never added across currencies. An unknown amount
   is counted as unknown, never as zero. */

const r2 = n => Math.round((Number(n) || 0) * 100) / 100
const OFFICE_ROLES = ['admin', 'senior_call_center', 'call_center']

export const KIND_LABEL = {
  software: 'Software — yearly fee',
  partner:  'Partners',
  supplier: 'Suppliers',
  office:   'Application users — seats',
  driver:   'Drivers — seats',
  other:    'Other',
}

/* A seat charge whose login or driver was deleted (fix177), in the shape of
   the subscription row it was — so the same rules count it. Its payment is
   the one recorded since (the copy in `sub` is as it stood when deleted). */
export function cancelledSeatRow(a) {
  return {
    ...a.sub, id: a.id, contact: null,
    is_hidden: a.is_hidden, is_paid: a.is_paid, paid_at: a.paid_at, payment_reference: a.payment_reference,
    cancelled: { at: a.cancelled_at, kind: a.kind, name: a.holder_name, role: a.holder_role },
  }
}

/* Who a seat is for, and whether they are still there: active, deactivated
   (the charge stands), or deleted (the charge stands — fix177). */
export function seatHolder(r, loginById = new Map()) {
  if (r.cancelled) return { name: r.cancelled.name || '—', role: r.cancelled.role || null, state: 'deleted' }
  if (r.contact) return { name: contactLabel(r.contact), role: 'driver', state: r.contact.is_active === false ? 'deactivated' : 'active' }
  const u = loginById.get(r.user_account_id)
  return { name: u ? `@${u.username}` : '—', role: u?.role ?? null, state: !u ? 'deleted' : u.status === 'active' ? 'active' : 'deactivated' }
}

/* Which kind a subscription row is. */
export function kindOf(r, loginById = new Map()) {
  if (r?.cancelled) return r.cancelled.kind
  const types = r?.contact?.contact_types?.length ? r.contact.contact_types : [r?.contact?.contact_type].filter(Boolean)
  if (types.includes('driver')) return 'driver'
  if (!r?.contact_id && r?.user_account_id && OFFICE_ROLES.includes(loginById.get(r.user_account_id)?.role)) return 'office'
  if (isPartnerSubscription(r)) return 'partner'
  if (r?.subscription_role === 'supplier' || isTrialSubscription(r)) return 'supplier'
  return 'other'
}

/* One row, as the super admin reads it: what they are owed for it and where
   that stands. `state` is free | paid | pending | unknown. */
export function lineOf(r, kind, today = todayStr()) {
  const currency = r.currency || 'USD'
  const ended = !!r.end_date && String(r.end_date) < today
  const access = subscriptionStatus(r, today)
  let owed, owedCurrency = currency, state
  if (kind === 'partner') {
    if (isFreeSeatRow(r)) { owed = 0; state = 'free' }
    else if (r.vendor_amount == null) { owed = null; state = 'unknown' }
    else {
      owed = r2(r.vendor_amount); owedCurrency = r.vendor_currency || currency
      state = owed === 0 ? 'free' : r.vendor_settled_at ? 'paid' : 'pending'
    }
  } else {
    owed = r2(r.amount)
    state = owed === 0 ? 'free' : r.is_paid ? 'paid' : 'pending'
  }
  return {
    id: r.id, kind, row: r, ended, access, owed, owedCurrency, state,
    trial: kind === 'supplier' && isTrialSubscription(r),
    // partners: what the partner pays the office, and whether it has
    sold: kind === 'partner' && !isFreeSeatRow(r) ? r2(r.amount) : null,
    soldCurrency: currency,
    partnerPaid: kind === 'partner' ? !!r.is_paid : null,
    // history: ended and nothing owed — counted, not listed
    history: ended && state !== 'pending' && state !== 'unknown',
  }
}

const money = () => ({ owed: 0, paid: 0, pending: 0, unknown: 0 })
function addMoney(bag, l) {
  if (l.state === 'unknown') { (bag[l.soldCurrency] ||= money()).unknown += 1; return }
  const c = (bag[l.owedCurrency] ||= money())
  c.owed = r2(c.owed + (l.owed || 0))
  if (l.state === 'paid') c.paid = r2(c.paid + l.owed)
  if (l.state === 'pending') c.pending = r2(c.pending + l.owed)
}

/* Everything the report shows, from the raw records. Pure: the PDF and the
   tests both read it. */
export function buildSubscriptionReport({ subs: liveSubs = [], cancelled = [], users: allUsers = [], drivers: allDrivers = [], seats, software = [], today = todayStr() }) {
  const allSubs = [...liveSubs, ...cancelled.map(cancelledSeatRow)]
  // Hidden (test) logins, contacts and subscriptions are not in the report
  // (fix176) — nor a seat on a hidden login, which would otherwise land in
  // "Other" for want of the login it belongs to.
  const hiddenContacts = new Set([...allDrivers.filter(d => d.is_hidden).map(d => d.id)])
  const hiddenLogins = new Set(allUsers.filter(u => u.is_hidden).map(u => u.id))
  const subs = allSubs.filter(r => !r.is_hidden && !r.contact?.is_hidden && !hiddenContacts.has(r.contact_id) && !hiddenLogins.has(r.user_account_id))
  const users = allUsers.filter(u => !u.is_hidden)
  const drivers = allDrivers.filter(d => !d.is_hidden)
  const loginById = new Map(users.map(u => [u.id, u]))
  const lines = subs.map(r => {
    const l = lineOf(r, kindOf(r, loginById), today)
    if (l.kind === 'office' || l.kind === 'driver') l.holder = seatHolder(r, loginById)
    return l
  })
  const kinds = {}
  for (const k of ['partner', 'supplier', 'office', 'driver', 'other']) {
    const all = lines.filter(l => l.kind === k)
    const listed = all.filter(l => !l.history)
    const money_ = {}
    for (const l of listed) addMoney(money_, l)
    kinds[k] = {
      key: k, label: KIND_LABEL[k], listed, historyCount: all.length - listed.length,
      count: listed.length,
      free: listed.filter(l => l.state === 'free').length,
      paid: listed.filter(l => l.state === 'paid').length,
      pending: listed.filter(l => l.state === 'pending').length,
      unknown: listed.filter(l => l.state === 'unknown').length,
      money: money_,
    }
  }

  // Partners: the office's own side too — what partners were charged and paid.
  const pSide = {}
  for (const l of kinds.partner.listed) {
    if (l.sold == null) continue
    const c = (pSide[l.soldCurrency] ||= { charged: 0, received: 0, pending: 0 })
    c.charged = r2(c.charged + l.sold)
    if (l.partnerPaid) c.received = r2(c.received + l.sold); else c.pending = r2(c.pending + l.sold)
  }
  kinds.partner.officeSide = pSide
  kinds.partner.freeSeatsHeld = new Set(kinds.partner.listed.filter(l => isFreeSeatRow(l.row)).map(l => l.row.contact_id)).size
  kinds.partner.freeSeatsIncluded = seats?.partner?.included ?? null
  kinds.supplier.inTrial = kinds.supplier.listed.filter(l => l.trial && !l.ended).length
  // Free but not a trial — a plan the super admin priced at 0 (e.g. "System
  // Reserve"). Counted apart, so the free count above always adds up.
  kinds.supplier.freeOther = kinds.supplier.listed.filter(l => l.state === 'free' && !l.trial)
    .map(l => l.row.description || 'priced at 0')

  // Seats: who is inside the free allowance, who is beyond it, and how many of
  // those beyond carry a charge on record.
  const active = users.filter(u => u.status === 'active')
  const seatUse = ['admin', 'call_center'].map(family => {
    const holders = active.filter(u => SEAT_BY_ROLE[u.role] === family)
    const included = seats?.[family]?.included ?? 0
    const beyond = Math.max(0, holders.length - included)
    // Charges on seats still held — the ones "beyond" is counting. A charge
    // that outlived its holder is owed, but it is not a seat in use.
    const charged = kinds.office.listed.filter(l => SEAT_BY_ROLE[l.holder?.role] === family && l.holder?.state === 'active' && !l.ended).length
    return { family, label: family === 'admin' ? 'Administrators' : 'Call centre & Senior Call Center',
             active: holders.length, included, beyond, charged, rate: seats?.[family]?.extraRate, currency: seats?.[family]?.currency || 'USD' }
  })
  const activeDrivers = drivers.filter(d => d.is_active !== false).length
  const driverIncluded = seats?.driver?.included ?? 0
  const driverUse = { active: activeDrivers, included: driverIncluded, beyond: Math.max(0, activeDrivers - driverIncluded),
    charged: kinds.driver.listed.filter(l => !l.ended && l.holder?.state === 'active').length, rate: seats?.driver?.extraRate, currency: seats?.driver?.currency || 'USD' }

  /* THE SEAT ROSTER — every seat, not only the charged ones: each active
     application user and driver, free (inside the package) or charged (paid
     or pending), and every charge whose holder has since been deactivated or
     deleted. A holder beyond the free seats with no charge on record is said
     so — never shown as free: the free seats are only `included` many. Which
     uncharged holders are the free ones is a matter of who came first. */
  const byAge = (a, b) => String(a.created_at || '').localeCompare(String(b.created_at || ''))
  const rosterOf = (family, holders, lines, keyOf, nameOf, roleOf) => {
    const included = family === 'driver' ? driverIncluded : (seats?.[family]?.included ?? 0)
    const chargedIds = new Set(lines.filter(l => !l.ended).map(keyOf))
    const out = lines.map(l => ({
      name: l.holder?.name || '—', role: l.holder?.role || roleOf(null), holderState: l.holder?.state || 'active',
      state: l.state, amount: l.owed, currency: l.owedCurrency, start: l.row.start_date, end: l.row.end_date,
      seat: l.row.description || 'Seat', paidAt: l.row.paid_at, reference: l.row.payment_reference,
    }))
    let free = 0
    for (const h of holders.filter(h => !chargedIds.has(h.id)).sort(byAge)) {
      const isFree = free < included
      if (isFree) free += 1
      out.push({ name: nameOf(h), role: roleOf(h), holderState: 'active', state: isFree ? 'free' : 'missing',
                 amount: isFree ? 0 : null, currency: seats?.[family]?.currency || 'USD', start: null, end: null,
                 seat: isFree ? 'Included in the package' : 'Beyond the free seats — no charge on record' })
    }
    const order = { pending: 0, unknown: 1, missing: 2, paid: 3, free: 4 }
    return out.sort((a, b) => (order[a.state] - order[b.state]) || a.name.localeCompare(b.name))
  }
  const officeLines = (family) => kinds.office.listed.filter(l => SEAT_BY_ROLE[l.holder?.role] === family)
  const roster = {
    office: ['admin', 'call_center'].flatMap(family => rosterOf(family,
      active.filter(u => SEAT_BY_ROLE[u.role] === family), officeLines(family),
      l => l.row.user_account_id, u => `@${u.username}`, u => u?.role ?? null)),
    driver: rosterOf('driver', drivers.filter(d => d.is_active !== false), kinds.driver.listed,
      l => l.row.contact_id, d => contactLabel(d), () => 'driver'),
  }
  for (const k of ['office', 'driver']) {
    const list = roster[k]
    roster[k + 'Counts'] = Object.fromEntries(['free', 'paid', 'pending', 'unknown', 'missing'].map(s => [s, list.filter(x => x.state === s).length]))
  }

  // Software: the yearly fee for the current period, paid when a confirmed
  // payment covers to the end of it.
  const sw = software.map(rec => {
    const p = paymentSummary(rec)
    const paid = !!p.coveredUntil && String(p.coveredUntil) >= String(rec.expiry_date || '')
    return { id: rec.id, name: rec.software_name, start: rec.start_date, end: rec.expiry_date, owed: r2(rec.amount),
             owedCurrency: rec.currency || 'USD', state: paid ? 'paid' : 'pending', paidThrough: p.coveredUntil }
  })
  const swMoney = {}
  for (const s of sw) addMoney(swMoney, s)

  // Everything owed to the super admin, per currency.
  const total = {}
  const fold = (bag) => { for (const [c, m] of Object.entries(bag)) { const t = (total[c] ||= money()); for (const k of ['owed', 'paid', 'pending', 'unknown']) t[k] = r2(t[k] + m[k]) } }
  fold(swMoney)
  for (const k of ['partner', 'supplier', 'office', 'driver', 'other']) fold(kinds[k].money)

  return { today, kinds, software: { lines: sw, money: swMoney }, seatUse, driverUse, roster, total }
}

// Never '*' on user_accounts: it also holds the password hashes.
const LOGIN_COLS = 'id, username, role, status, contact_id, created_at'

/* Read every record the report needs, whole (paged past PostgREST's 1000). */
export async function loadSubscriptionReport({ companyId = null } = {}) {
  const [subsQ, usersQ, driversQ, seatsQ, floorsQ, swQ, cancelledQ] = await Promise.all([
    fetchAllRows(() => {
      let q = supabase.from('subscriptions')
        .select('*, contact:contacts!contact_id(*)')
        .order('id')
      if (companyId) q = q.eq('company_id', companyId)
      return q
    }),
    fetchAllRows(() => supabase.from('user_accounts').select(LOGIN_COLS + ', is_hidden').order('id'))
      // Before fix176 there is no is_hidden column: read without it.
      .then(r => (r.error ? fetchAllRows(() => supabase.from('user_accounts').select(LOGIN_COLS).order('id')) : r)),
    fetchAllRows(() => supabase.from('contacts').select('*').eq('contact_type', 'driver').order('id')),
    fetchSeatSettings(),
    fetchPriceFloors(),
    fetchSoftwareSubscriptions(companyId),
    loadCancelledSeats(companyId),
  ])
  const error = subsQ.error?.message || usersQ.error?.message || driversQ.error?.message || swQ.error || cancelledQ.error || null
  const partial = !!(subsQ.partial || usersQ.partial || driversQ.partial || cancelledQ.partial)
  const report = buildSubscriptionReport({
    subs: subsQ.data ?? [], cancelled: cancelledQ.rows, users: usersQ.data ?? [], drivers: driversQ.data ?? [],
    seats: seatsQ.seats, software: (swQ.rows ?? []).filter(x => x.is_active !== false && x.billing_cycle === 'annual'),
  })
  return { report, floors: floorsQ.floors, seats: seatsQ.seats, users: usersQ.data ?? [], error, partial }
}

/* The seat charges kept when their login or driver was deleted (fix177).
   Before fix177 the table does not exist, and there is nothing to keep yet:
   that alone is not an error. Anything else is — a report without them would
   understate what is owed. */
export async function loadCancelledSeats(companyId = null) {
  const r = await fetchAllRows(() => {
    let q = supabase.from('seat_charges_cancelled').select('*').order('id')
    if (companyId) q = q.eq('company_id', companyId)
    return q
  })
  if (r.error && /seat_charges_cancelled|schema cache|does not exist/i.test(r.error.message || '')) return { rows: [], error: null, partial: false, missing: true }
  return { rows: r.data ?? [], error: r.error?.message || null, partial: !!r.partial, missing: false }
}
