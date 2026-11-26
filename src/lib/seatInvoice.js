import { roleLabel } from './roles'

/* THE SEATS INVOICE — what the office owes the super admin for application
   users (administrators, Senior Call Center, call centre) and drivers beyond
   the free seats, on one invoice.

   Not a second calculation: it is the office-seat and driver-seat part of the
   Subscriptions status report (lib/subscriptionReport), so the two documents
   cannot disagree. That report has already
     · left out hidden test accounts (fix176),
     · kept the seats whose holder was deactivated or deleted — a seat is a
       year's charge once taken (fix177),
     · listed what is current or still unpaid; a past year, ended and paid, is
       history and only counted.
   Money per currency, never combined. */

const r2 = n => Math.round((Number(n) || 0) * 100) / 100

// Administrators first, then the call centre ranks, then drivers.
const ROLE_ORDER = { admin: 0, senior_call_center: 1, call_center: 2, driver: 3 }

export function seatInvoiceOf(rep) {
  const K = rep.kinds
  const lines = [...K.office.listed, ...K.driver.listed]
    .map(l => ({
      id: l.id,
      kind: l.kind,
      holder: l.holder?.name || '—',
      holderState: l.holder?.state || 'active',
      role: l.holder?.role || (l.kind === 'driver' ? 'driver' : null),
      roleLabel: l.holder?.role ? roleLabel(l.holder.role) : (l.kind === 'driver' ? 'Driver' : 'Office seat'),
      seat: l.row.description || 'Seat',
      start: l.row.start_date, end: l.row.end_date,
      amount: l.owed, currency: l.owedCurrency,
      state: l.state,                               // free | paid | pending | unknown
      paidAt: l.row.paid_at, reference: l.row.payment_reference,
    }))
    .sort((a, b) => ((ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9))
      || String(a.start || '').localeCompare(String(b.start || ''))
      || a.seat.localeCompare(b.seat, undefined, { numeric: true }))

  const totals = {}
  let unknown = 0
  for (const l of lines) {
    if (l.state === 'unknown' || l.amount == null) { unknown += 1; continue }
    const t = (totals[l.currency] ||= { total: 0, paid: 0, due: 0 })
    t.total = r2(t.total + l.amount)
    if (l.state === 'paid') t.paid = r2(t.paid + l.amount)
    if (l.state === 'pending') t.due = r2(t.due + l.amount)
  }

  /* Seats in use beyond the free ones with no charge on record — something
     the super admin should look at (the page says so), never something this
     invoice invents or prints for the client. */
  const allowances = [
    ...rep.seatUse.map(s => ({ ...s })),
    { family: 'driver', label: 'Drivers', ...rep.driverUse },
  ].map(s => ({ ...s, missing: Math.max(0, s.beyond - s.charged) }))

  return {
    today: rep.today,
    number: `SI-${rep.today.replace(/-/g, '')}`,
    lines, totals, unknown, allowances,
    history: K.office.historyCount + K.driver.historyCount,
  }
}
