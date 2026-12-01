/* Quotation for customer delivery plans.

   Some customers are served on a plan rather than order by order: a fixed
   weekly or monthly schedule, days they choose for the month, or an allowance
   of trips per week or month. Today each of those trips is an order typed by
   hand, nothing counts the allowance, and nothing bills the plan. This module
   records the plan on the customer, makes the orders from it, counts the trips,
   bills the plan once per period, and monitors all of it on one page.

   Prices follow the estimate given on 1 December 2026: about ten to twelve
   hours of work, USD 500 before a 10% discount, USD 450 payable — the same
   scale as invoice NX-IDL3-INV-0003 (Summary Report USD 80).

   Run with:  node scripts/make-quotation-plans.cjs                            */

const { build, baseTerms, TERM_WARRANTY } = require('./lib/quotation.cjs')

/* ── the items ─────────────────────────────────────────────────────────── */

const sectionA = {
  title: 'Section A — Plans and the orders they make',
  short: 'Plans & orders',
  note:  'The plan is kept on the customer, and the orders it calls for are made '
       + 'from it instead of being typed one by one.',
  rows: [
    ['A1', 'Delivery plan on the customer',
           'Three kinds of plan on the customer profile: fixed days each week or month, dates the customer chooses for the month, or an allowance of trips per week or month. Start and end dates, pause and resume, and notes. Includes the database change.', 100],
    ['A2', 'Making the orders from a plan',
           'One click makes the week’s or the month’s orders from the plan, after a preview of what will be created. Running it twice never creates the same order twice.', 75],
    ['A3', '“Due today” list',
           'The plan deliveries due today and not yet made into orders, so none is forgotten.', 25],
  ],
}

const sectionB = {
  title: 'Section B — Trip allowance',
  short: 'Trip allowance',
  note:  'For customers who buy a number of trips per week or month.',
  rows: [
    ['B1', 'Trips used and remaining',
           'Counted on the customer profile for the current week or month. Cancelled orders are not counted.', 50],
    ['B2', 'Warning when the allowance is used up',
           'The order form shows the trips left and warns before an order goes over the allowance.', 25],
  ],
}

const sectionC = {
  title: 'Section C — Plan price',
  short: 'Plan price',
  note:  'A fixed price for the plan, charged once per period instead of order by order.',
  rows: [
    ['C1', 'Weekly or monthly price on the plan',
           'A price per week or per month in the plan’s own currency.', 50],
    ['C2', 'The period’s charge on the customer statement',
           'Each week’s or month’s charge is posted to the customer’s statement and collected through the existing Credit Customers page — per currency, with no conversion between currencies.', 75],
  ],
}

const sectionD = {
  title: 'Section D — Plans monitor',
  short: 'Plans monitor',
  note:  'Every plan customer on one page: what was planned, what was done, what '
       + 'was charged, and what is still to be paid.',
  rows: [
    ['D1', 'Plans monitor page',
           'One row per plan customer: plan type, current period, trips planned, done and remaining, trips over the allowance, the period’s charge, paid and pending (per currency), with flags for overdue payment, allowance used up and plan ending soon. Filters by plan type, payment state and period, with totals.', 70],
    ['D2', 'PDF of the monitor',
           'The page as printed, for any period chosen — this week, this month or any month — on the same letterhead as the existing reports.', 30],
  ],
}

/* ── terms particular to this module ───────────────────────────────────── */

const TERM_ONE_CLICK =
  'Orders are made from a plan when a user asks for them (item A2), after a preview. Making them '
  + 'automatically with nobody present requires a scheduled job on the database side; it is not '
  + 'included in this quotation and can be quoted separately if wanted.';

const TERM_COLLECTION =
  'The plan price is collected through the existing Credit Customers page and statement. Online '
  + 'payment, card payment or payment reminders sent to the customer are not included.';

const TERM_CURRENCY =
  'Amounts are held per currency and are never converted between currencies, matching how every '
  + 'other account in iDeliver III already works.';

const TERM_NO_DRIVER_RELEASE =
  'Orders made from a plan are ordinary orders, so no new version of the driver application is '
  + 'required and none is charged for.';

/* ── the document ──────────────────────────────────────────────────────── */

build({
  file: '_NXCORE_Quotation_CR_20261201_0004.pdf',
  quoteNo: 'CR-20261201-0004', date: '01 December 2026', validDays: 30, discount: 0.10,
  sections: [sectionA, sectionB, sectionC, sectionD],
  subject: 'New module — customer delivery plans (fixed schedules, chosen dates, trip allowances, plan billing and monitoring)',
  intro:
    'Some customers are served on a plan rather than order by order: a fixed weekly or monthly '
    + 'schedule, dates they choose for the month, or a number of trips per week or month. This module '
    + 'records the plan on the customer, makes the orders it calls for, counts the trips, bills the '
    + 'plan once per period and shows every plan customer on one page. Each item is priced individually '
    + 'so that any of them may be accepted, deferred or declined without affecting the others.',
  terms: [
    ...baseTerms(30),
    TERM_ONE_CLICK, TERM_COLLECTION, TERM_CURRENCY, TERM_NO_DRIVER_RELEASE,
    TERM_WARRANTY,
  ],
})
