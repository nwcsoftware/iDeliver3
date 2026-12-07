/* What each role is allowed to be, in one place.
 *
 * ── SENIOR CALL CENTER ───────────────────────────────────────────────────────
 * AN UPGRADED CALL-CENTRE USER, NOT A MEMBER OF ADMINISTRATION. It sits above
 * call centre and below admin: super admin → admin → senior call center →
 * call centre. Nothing about the rank is administrative, and it should not be
 * designed as "an admin with restrictions" — that is backwards, and designing
 * from it would keep handing the rank things it was never meant to have.
 *
 * The code below says the opposite, for now. Inheritance was the way to
 * introduce the rank without anybody losing work overnight, and it makes each
 * exception a deliberate, visible removal instead of a guess about what was
 * never granted. It is scaffolding while the list arrives, not the intent.
 *
 * SO: when a new feature is administrative, do not let the inheritance decide
 * it. Ask. The answer is usually no.
 *
 * It is done as INHERITANCE rather than by editing every check in the app.
 * There are 57 role checks across these pages, 15 of them asking for
 * "super_admin or admin"; going through them by hand to add a third name would
 * have missed some, and a missed one is a screen that silently refuses
 * somebody who could use it yesterday. Instead `hasRole('admin')` answers yes
 * for a senior call centre user, here, once.
 *
 * WHEN THE EXCEPTIONS ARRIVE they go in as explicit checks at the few places
 * that need them — `hasRole('super_admin', 'admin')` written as an exact test,
 * or a named capability below. Each exception is then one visible removal, and
 * the default stays "a senior call centre user works like an administrator"
 * rather than drifting into a half-defined role nobody can describe.
 */

/* Roles that inherit another role's permissions. Asking for the key grants the
   value as well — never the other way round: a senior call centre user counts
   as an admin, an admin is not a senior call centre user.

   This entry is the scaffolding described above. As exceptions are named it
   shrinks in effect, and if the list ever covers everything administrative it
   should be removed and the rank given its own permissions outright. */
const INHERITS = {
  admin: ['senior_call_center'],
}

/* Expand a list of asked-for roles into every role that satisfies it. */
export function rolesSatisfying(asked = []) {
  const out = new Set()
  for (const r of asked) {
    if (!r) continue
    out.add(r)
    for (const extra of (INHERITS[r] || [])) out.add(extra)
  }
  return out
}

/** Does `role` satisfy a request for any of `asked`? */
export function roleSatisfies(role, asked = []) {
  return rolesSatisfying(asked).has(role)
}

/** Exactly this role, ignoring inheritance — for a permission a senior call
 *  centre user must NOT get by virtue of being admin-like. */
export const roleIsExactly = (role, ...asked) => asked.includes(role)

/* ── THE EXCEPTIONS ──────────────────────────────────────────────────────────
   What a Senior Call Center user does NOT get, despite the inheritance above.
   Each is a deliberate, named removal, and this list is the whole of the
   difference between that rank and an administrator — readable in one place
   rather than scattered across whichever screens implement it.

     Reports        the Reports menu and all six pages under it. They carry
                    costs, margins and company-wide money.

     Deleting an    any order, open or closed. Removing an order takes its
     order          items, payments, packages and ledger lines with it, and it
                    cannot be undone.

     Reopening a    and therefore editing one. A closed order's money has been
     closed order   counted, its stock moved and its partner credited; undoing
                    that is an administrator's decision.

     Administration most of the menu: App Settings, Front Page, User Accounts,
                    Software Subscriptions and Change Requests. Company policy,
                    who may sign in, the public site and what work gets paid
                    for are not this rank's to set.

     Subscriptions  readable, not writable, and without prices. Knowing whether
                    a partner is paid up is part of dealing with them; issuing,
                    pricing and activating one is not. (Admins add and price
                    them, at or above the super admin's minimum — fix169; the
                    payment, switching on/off and deleting stay super admin.)
                    The rank does accept the charge when it makes a contact a
                    partner — the prompt shows it no price.

     Admin powers   on pages the rank still uses daily: deactivating a contact,
     on shared      driver administration, editing the company, reactivating a
     pages          cancelled order, erasing a credit settlement, backdating a
                    driver settlement, setting order/delivery status by hand,
                    and bypassing the payment / saved-invoice locks. The pages
                    stay open — the powers do not.

     Products       readable, not editable (canEditProducts). Unlike Call
                    Center, the rank still sees what a product costs.

     Empties        correcting the empty count on Inventory (canManageEmpties).
                    Refilling them the rank MAY do (canRefillEmpties) — it is
                    the everyday counterpart of a stock in.

   WHAT IS LEFT OF THE INHERITANCE, now that the list is this long: seeing the
   Administration menu (which holds one readable page for this rank) and
   reading Subscriptions. Nothing else administrative comes through it. When
   the next exception lands it is probably time to delete the INHERITS entry
   and give the rank its own permissions outright, rather than keep subtracting
   from a grant that no longer carries anything.

   CLOSING an order is NOT on this list. A senior call centre user may close an
   eligible order, as an ordinary call centre user may — the rank is an upgrade
   of that job, not a restriction of it. */
export const isStrictAdmin = (role) => roleIsExactly(role, 'super_admin', 'admin')

/* Named for the two order powers above, so a call site says what it is asking
   about rather than repeating a role list that would drift. */
export const canDeleteOrders      = (role) => isStrictAdmin(role)

/* Adding a partner's or supplier's PORTAL login from its profile, and resetting
   one's password when the user forgets it (fix160/fix161). An explicit grant to
   the senior rank — exact roles, not inheritance — and the ONLY things any of
   these three may do to a login other than the super admin: once created, a
   login cannot be edited, moved, switched off or deleted by them. The database
   (_assert_login_creator) refuses the same. Call Center: none of it. */
export const canManagePartyLogins = (role) =>
  roleIsExactly(role, 'super_admin', 'admin', 'senior_call_center')

/* A contact's CUSTOMER APP login (fix162): the same three may create it and
   reset its password. Once saved, the username is fixed for all but the super
   admin, who alone may change it or remove the login altogether.
   contact_login_set / _clear refuse the same in the database. */
export const canManageCustomerLogin = (role) =>
  roleIsExactly(role, 'super_admin', 'admin', 'senior_call_center')
export const canRenameCustomerLogin = (role) => roleIsExactly(role, 'super_admin')
export const canReopenClosedOrder = (role) => isStrictAdmin(role)

/* The product catalog — the Products page, and the same form the Inventory page
   opens from a product code. Changing it (price, cost, kind, options, adding a
   product, switching one on or off) sets what every order is charged, so it is
   the administrators'. Senior Call Center and Call Center open the same form
   read-only. */
export const canEditProducts = (role) => isStrictAdmin(role)

/* What a product COSTS us: the cost price, the Cost column and the purchase
   history behind it. The senior rank sees it; Call Center does not. Exact roles,
   not inheritance — this is a grant, not something the rank picks up by being
   "admin-like". */
export const canSeeProductCosts = (role) =>
  roleIsExactly(role, 'super_admin', 'admin', 'senior_call_center')

/* The EMPTIES of a refillable (gas, water) on the Inventory page.

     canRefillEmpties   recording a refill — empties sent out and back full.
                        Administrators and Senior Call Center (granted 2 Oct):
                        it is the everyday work of keeping gas and water in
                        stock, like a stock in.
     canManageEmpties   correcting the empty COUNT — a count overrides the
                        record, so it stays with the administrators.

   Call Center sees the empty count but neither button. Stock in, stock out and
   adjustments are a separate, wider rule on that page. */
export const canRefillEmpties = (role) => roleIsExactly(role, 'super_admin', 'admin', 'senior_call_center')
export const canManageEmpties = (role) => isStrictAdmin(role)

/* DELIVERY PLANS (fix178, decided 7 Dec 2026).

     canManagePlans    creating a plan and editing its schedule and template —
                       administrators only. Client-side: the page hides it.
     canPricePlans     setting or changing what a plan costs — administrators
                       only; admin_set_plan_price refuses anyone else in the
                       database too.
     canSeePlanMoney   the plan's price, its charges, paid and pending, and the
                       Plans monitor page. Senior Call Center is GRANTED this
                       outright (exact roles, not inheritance); Call Center
                       does not see plan money.

   Pausing and resuming a plan and making its orders is everyday work, open to
   every office rank — the plan itself is set up by an administrator. */
export const canManagePlans  = (role) => isStrictAdmin(role)
export const canPricePlans   = (role) => isStrictAdmin(role)
export const canSeePlanMoney = (role) => roleIsExactly(role, 'super_admin', 'admin', 'senior_call_center')

/* Display names. `user_role` stores snake_case; nothing should be shown to a
   person that way. */
export const ROLE_LABELS = {
  super_admin:        'Super Admin',
  admin:              'Admin',
  senior_call_center: 'Senior Call Center',
  call_center:        'Call Center',
  driver:             'Driver',
  customer:           'Customer',
  supplier:           'Supplier',
  partner:            'Partner',
}

export const roleLabel = (r) => ROLE_LABELS[r] || String(r || '').replace(/_/g, ' ')
