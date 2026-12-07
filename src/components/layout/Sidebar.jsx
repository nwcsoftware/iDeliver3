import React, { useEffect, useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import {
  LayoutDashboard, Users, Package, PackageCheck, MapPin, BarChart3,
  Building2, Tag, ChevronLeft, ChevronRight, FileText, Receipt, Car,
  ChevronDown, BookUser, Building, UserCheck, Handshake, Settings, UserCog, BookText, Menu, X, ClipboardList, RotateCcw, HandCoins, Trash2, Wallet, PackageX, Megaphone, MessageSquare, CreditCard, ShieldCheck, Store, Truck, CalendarRange, Boxes, Banknote, Tags, Image as ImageIcon, ClipboardPen, AppWindow, Ban,
  ArrowRightLeft, Palette, Trophy, UserX, TrendingUp, Scale, Globe, Film, Archive, BookOpen, CalendarClock,
} from 'lucide-react'
import { useApp } from '../../context/AppContext'
import { useAuth } from '../../context/AuthContext'
import { isStrictAdmin, canSeePlanMoney } from '../../lib/roles'
import logo from '../../assets/Logo.png'
import AboutPopup from '../about/AboutPopup'
import MessagesIndicator from '../messages/MessagesIndicator'
import SearchField from '../ui/SearchField'

/* The menu, as three pinned screens plus collapsible groups.

   Pinned: opened dozens of times a day, so never behind a click.
   Groups: everything else, gathered by the job being done rather than by which
   table it reads. Each group carries `adminOnly` / `superOnly` where the whole
   group is restricted; individual items may restrict themselves the same way.

   Open groups are remembered per user on this device, and the group holding the
   current page opens itself. */

export const pinnedNav = [
  { to: '/',                 icon: LayoutDashboard, label: 'Dashboard' },
  { to: '/deliveries',       icon: Package,         label: 'Orders'    },
  // On the rail since 3 Oct 2026 (the menu sheet): opened as often as Orders.
  { to: '/packages',         icon: Boxes,           label: 'Packages' },
  { to: '/returnable-items', icon: RotateCcw,       label: 'Returnable Items' },
  { to: '/tracking',         icon: MapPin,          label: 'Tracking'  },
]

/* The foot of the bar, above NX: screens reached from anywhere without
   opening a menu — the training manual, your own colours, and (admin and super
   admin) the settings that apply to everyone. */
export const railBottomNav = [
  { to: '/manual',              icon: BookOpen, label: 'Training Manual' },
  { to: '/settings/appearance', icon: Palette,  label: 'Appearance' },
  { to: '/settings/app',        icon: Settings, label: 'App Settings', strictAdminOnly: true },
]

export const navGroups = [
  {
    key: 'orders', label: 'Orders & Delivery', icon: PackageCheck,
    items: [
      { to: '/closed-orders',    icon: PackageCheck,  label: 'Closed Orders' },
      // The only list of cancelled orders — they are excluded everywhere else.
      { to: '/cancelled-orders', icon: Ban,           label: 'Cancelled Orders' },
      // Customers served on a schedule or a trip allowance (fix178).
      { to: '/delivery-plans',   icon: CalendarClock, label: 'Delivery Plans' },
      // Plan money: admin, super admin and Senior Call Center (7 Dec 2026).
      { to: '/plans-monitor',    icon: BarChart3,     label: 'Plans Monitor', allowed: canSeePlanMoney },
    ],
  },
  {
    /* Every settlement in one place — drivers, credit accounts, partners,
       suppliers, retail invoices — with the day's money beside them. */
    key: 'cash', label: 'Cash & Collections', icon: Banknote,
    items: [
      { to: '/driver-dues',          icon: HandCoins,      label: 'Driver Settlements' },
      { to: '/credit-customers',     icon: CreditCard,     label: 'Credit Accounts Settlements' },
      { to: '/partner-dues',         icon: Handshake,      label: 'Partner Settlements' },
      { to: '/supplier-settlements', icon: Store,          label: 'Supplier Settlements' },
      { to: '/party-statements',     icon: Wallet,         label: 'Shop Statements' },
      // Amounts that look like they were typed against the wrong currency.
      { to: '/currency-check',       icon: ArrowRightLeft, label: 'Currency Check' },
      { to: '/daily-collection',     icon: Banknote,       label: 'Daily Collection' },
      { to: '/cashier-box',          icon: Wallet,         label: 'Cashier Box' },
      { to: '/retail-invoices',      icon: Receipt,        label: 'Retail Invoices Settlements' },
    ],
  },
  {
    key: 'products', label: 'Products & Inventory', icon: Tag,
    items: [
      { to: '/products',  icon: Tag,   label: 'Products' },
      // What is actually on hand, as opposed to what we sell (fix126).
      { to: '/inventory', icon: Boxes, label: 'Inventory' },
    ],
  },
  {
    key: 'accounting', label: 'Accounting', icon: BookText,
    items: [
      { to: '/purchase-invoices',    icon: FileText,      label: 'Purchases' },
      { to: '/price-list',           icon: ClipboardList, label: 'Price List' },
      { to: '/account-statements',   icon: BookText,      label: 'Account Statements' },
      { to: '/account-transactions', icon: BookText,      label: 'Account Transactions' },
    ],
  },
  {
    key: 'people', label: 'People & Fleet', icon: BookUser,
    items: [
      { to: '/contacts/suppliers', icon: Building,   label: 'Suppliers' },
      { to: '/contacts/customers', icon: UserCheck,  label: 'Customers' },
      { to: '/contacts/partners',  icon: Handshake,  label: 'Partners' },
      { to: '/drivers',            icon: Users,      label: 'Drivers' },
      { to: '/vehicles',           icon: Car,        label: 'Vehicles' },
      { to: '/company',            icon: Building2,  label: 'Company' },
    ],
  },
  {
    /* Reports is super admin and admin only — the first of the Senior Call
       Center exceptions. These pages carry costs, margins and company-wide
       money, which is not what that rank is for. */
    key: 'reports', label: 'Reports', icon: BarChart3, strictAdminOnly: true,
    items: [
      // Cost and margin per item, so admin and super admin only — the rest of
      // the Reports group shows revenue, which the whole office may see.
      { to: '/top-items', icon: Trophy, label: 'Most Sold Items', adminOnly: true },
      { to: '/reports', icon: BarChart3, label: 'Reports' },
      // Moved here from Orders & Delivery (3 Oct 2026); it also opens from the
      // Packages page, which is how the rest of the office reaches it.
      { to: '/package-labels', icon: Tags, label: 'Package Labels' },
      // Finished work only, per currency: fees, stories, packages, invoices —
      // with the split by order type and by month.
      { to: '/closed-orders-report', icon: PackageCheck, label: 'Closed Orders Report' },
      // Four lines at a glance — credit orders, ads, partners, retails by item —
      // with a PDF.
      { to: '/summary-report', icon: ClipboardList, label: 'Summary Report' },
      // Advertising sold, over time — read from the "story" order-service lines.
      { to: '/story-orders-report', icon: Megaphone, label: 'Story Orders Report' },
      // Earnings & volume over a chosen window (week / month / 3 months / all).
      { to: '/performance', icon: TrendingUp, label: 'Performance' },
      // Credit vs regular customers: fees, packages and shop invoices,
      // what came in and what is still owed either way.
      { to: '/customer-categories', icon: Scale, label: 'Customer Categories' },
    ],
  },
]

/* Administration and Super Admin: set-up and control work, opened now and then,
   so they live in the panel that slides in from the right (AdminDrawer, opened
   from the gear after the user's name) rather than among the daily pages. */
export const adminNavGroups = [
  {
    key: 'admin', label: 'Administration', icon: Settings, adminOnly: true,
    items: [
      // The public page visitors meet before signing in (web only).
      { to: '/settings/front-page',             icon: Globe,        label: 'Front Page', strictAdminOnly: true },
      { to: '/settings/users',                  icon: UserCog,      label: 'User Accounts', strictAdminOnly: true },
      { to: '/settings/subscriptions',          icon: CreditCard,   label: 'Subscriptions' },
      // Who paid the office, and what the office owes the super admin (fix172).
      { to: '/settings/subscription-accounts',  icon: Scale,        label: 'Subscription Accounts', strictAdminOnly: true },
      { to: '/settings/software-subscriptions', icon: AppWindow,    label: 'Software Subscriptions', strictAdminOnly: true },
      { to: '/settings/change-requests',        icon: ClipboardPen, label: 'Change Requests', strictAdminOnly: true },
      /* Moved here from Super Admin: an administrator may delete an order.
         A super admin still can — they satisfy adminOnly — and the bulk
         "Delete Orders by Date" stays under Super Admin, because deleting one
         order by number and clearing a date range are different acts. */
      { to: '/settings/delete-order',           icon: PackageX,     label: 'Delete Order', strictAdminOnly: true },
    ],
  },
  {
    // Destructive and developer-only work, deliberately last and on its own.
    key: 'super', label: 'Super Admin', icon: ShieldCheck, superOnly: true, tone: 'danger',
    items: [
      { to: '/settings/account',             icon: ShieldCheck,   label: 'Developer Account' },
      { to: '/settings/driver-collections',  icon: Truck,         label: 'Driver App (Collect)' },
      { to: '/settings/shop-categories',     icon: Tags,          label: 'Shop Categories' },
      { to: '/settings/header-background',   icon: ImageIcon,     label: 'Header Background' },
      // The clip behind the public front page — heavy media, so it sits with
      // the other decorative media rather than with the page's words.
      { to: '/settings/front-page-background', icon: Film,        label: 'Front Page Background' },
      // The customer app's seasonal look: colours + a background movie, by date.
      { to: '/settings/customer-theme',      icon: Palette,       label: 'Customer App Theme' },
      { to: '/settings/messages',            icon: Megaphone,     label: 'Broadcast Messages' },
      { to: '/settings/delete-orders-range', icon: CalendarRange, label: 'Delete Orders by Date' },
      { to: '/settings/delete-driver',       icon: UserX,         label: 'Delete Driver' },
      // The shelf deactivation puts contacts on, and the only door out of it.
      { to: '/settings/retired-contacts',    icon: Archive,       label: 'Retired Contacts' },
      { to: '/settings/reset-cashier-box',   icon: Wallet,        label: 'Reset Cashier Box' },
      { to: '/settings/reset',               icon: Trash2,        label: 'Reset Data' },
    ],
  },
]

/* Only the groups this user may see, with their permitted items. One function
   for both menus, so a role rule can never differ between them.

   `adminOnly` counts a Senior Call Center user as an admin, because that rank
   inherits admin. `strictAdminOnly` does NOT — it is the flag for the handful
   of things the senior rank is deliberately kept out of. */
export function filterNavGroups(groups, { isAdmin, isSuperAdmin, strictAdmin, role = null }) {
  return groups
    .filter(g => (!g.adminOnly || isAdmin) && (!g.superOnly || isSuperAdmin)
              && (!g.strictAdminOnly || strictAdmin))
    .map(g => ({ ...g, items: g.items.filter(i =>
         (!i.superOnly || isSuperAdmin) && (!i.adminOnly || isAdmin)
      && (!i.strictAdminOnly || strictAdmin)
      // `allowed` is the roles.js predicate its route is gated by, so the
      // entry and the address can never disagree.
      && (!i.allowed || i.allowed(role))) }))
    .filter(g => g.items.length > 0)
}

const GROUPS_KEY = (userId) => `ideliver:navGroups:${userId || 'anon'}`

/* A menu label with the searched-for part picked out, so it is plain why each
   result is there. */
function Highlight({ text, q }) {
  const i = q ? text.toLowerCase().indexOf(q) : -1
  if (i < 0) return text
  return (
    <>
      {text.slice(0, i)}
      <span className="text-brand-300 font-semibold">{text.slice(i, i + q.length)}</span>
      {text.slice(i + q.length)}
    </>
  )
}

function NavItem({ to, icon: Icon, label, collapsed, onMouseEnter, onMouseLeave }) {
  return (
    <NavLink
      to={to}
      end={to === '/'}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={({ isActive }) =>
        `flex items-center gap-3 rounded-lg text-sm font-medium transition-colors duration-150 border
         ${collapsed ? 'justify-center px-0 py-2.5' : 'px-3 py-2.5'}
         ${isActive
           ? 'bg-brand-600/20 text-brand-400 border-brand-600/30'
           : 'text-slate-400 hover:text-slate-100 hover:bg-surface-hover border-transparent'
         }`
      }
    >
      <Icon className="w-[18px] h-[18px] flex-shrink-0" />
      {!collapsed && <span>{label}</span>}
    </NavLink>
  )
}

export default function Sidebar() {
  const { stats } = useApp()
  const { hasRole, currentUser } = useAuth()

  const isAdmin      = hasRole('super_admin', 'admin')
  const isSuperAdmin = hasRole('super_admin')
  // Admin or super admin and nothing else — a Senior Call Center user is not
  // one, even though they satisfy hasRole('admin') everywhere else.
  const strictAdmin  = isStrictAdmin(currentUser?.role)

  const [collapsed,     setCollapsed]     = useState(true)
  const [secondaryOpen, setSecondaryOpen] = useState(false)   // the all-in-one fly-out
  const navigate = useNavigate()

  /* SEARCHING THE MENU. The box at the top of the Menu fly-out narrows it to
     the buttons whose name — or whose group's name — holds what was typed.
     It is emptied every time the menu is put away (closed, or the sidebar
     minimised): a word left in it is how a menu comes to look half empty the
     next time it is opened. */
  const [menuQuery, setMenuQuery] = useState('')
  useEffect(() => { if (!secondaryOpen || collapsed) setMenuQuery('') }, [secondaryOpen, collapsed])

  /* Which groups are open. Several may be at once, and the choice is kept per
     user on this device so the menu opens tomorrow the way it was left. */
  const location = useLocation()
  const userKey  = GROUPS_KEY(currentUser?.user_id)
  const [openGroups, setOpenGroups] = useState(() => {
    try {
      const raw = localStorage.getItem(GROUPS_KEY(currentUser?.user_id))
      if (raw) return new Set(JSON.parse(raw))
    } catch { /* first run */ }
    return new Set(['orders'])          // a sensible first impression
  })
  useEffect(() => {
    try { localStorage.setItem(userKey, JSON.stringify([...openGroups])) } catch { /* ignore */ }
  }, [openGroups, userKey])

  /* The group holding the current page opens itself — landing on a page whose
     group is shut, with no way to see where you are, is disorienting. */
  useEffect(() => {
    const path = location.pathname
    const hit = navGroups.find(g => g.items.some(i => i.to === path))
    if (hit) setOpenGroups(prev => (prev.has(hit.key) ? prev : new Set([...prev, hit.key])))
  }, [location.pathname])

  const toggleGroup = (key) => setOpenGroups(prev => {
    const next = new Set(prev)
    next.has(key) ? next.delete(key) : next.add(key)
    return next
  })

  const roles = { isAdmin, isSuperAdmin, strictAdmin, role: currentUser?.role }
  const visibleGroups = filterNavGroups(navGroups, roles)
  // The administration pages are not in this menu, but searching it still
  // finds them — typing "users" should not come up empty.
  const visibleAdminGroups = filterNavGroups(adminNavGroups, roles)
  const bottomItems = filterNavGroups([{ key: 'bottom', items: railBottomNav }], roles)[0]?.items ?? []
  const q = menuQuery.trim().toLowerCase()
  const searching = q.length > 0
  const hit = (text) => String(text || '').toLowerCase().includes(q)
  /* While searching: every group with a match, opened, holding only its
     matches (all of it when the group's own name matched). The three screens
     on the rail are found too, under "Main". */
  const shownGroups = !searching ? visibleGroups : [
    { key: 'main', label: 'Main', icon: LayoutDashboard, items: [...pinnedNav, ...bottomItems] },
    ...visibleGroups,
    ...visibleAdminGroups,
  ].map(g => ({ ...g, items: hit(g.label) ? g.items : g.items.filter(i => hit(i.label)) }))
   .filter(g => g.items.length > 0)
  const firstHit = searching ? shownGroups[0]?.items[0] : null

  function onMenuSearchKey(e) {
    if (e.key === 'Enter' && firstHit) {         // straight to the first result
      navigate(firstHit.to); setSecondaryOpen(false)
    } else if (e.key === 'Escape') {
      if (menuQuery) setMenuQuery('')            // first Escape empties the box,
      else setSecondaryOpen(false)               // the second puts the menu away
    }
  }

  const [aboutOpen,     setAboutOpen]     = useState(false)   // "About _NXCORE" popup
  const [tip,           setTip]           = useState({ label: '', y: 0, visible: false })

  function showTip(e, label) {
    const rect = e.currentTarget.getBoundingClientRect()
    setTip({ label, y: rect.top + rect.height / 2, visible: true })
  }
  function hideTip() { setTip(t => ({ ...t, visible: false })) }

  function handleCollapse() { setCollapsed(true); setTip(t => ({ ...t, visible: false })) }

  return (
    <>
      <aside className={`${collapsed ? 'w-16' : 'w-64'} flex-shrink-0 bg-surface-card border-r border-surface-border flex flex-col transition-all duration-200`}>

        {/* ── Logo ──────────────────────────────────────────────── */}
        <div className={`flex items-center border-b border-surface-border h-[64px] px-3 ${collapsed ? 'justify-center' : 'justify-between'}`}>
          <div className="flex items-center gap-3 min-w-0">
            <div
              onClick={collapsed ? () => setCollapsed(false) : undefined}
              className={`w-9 h-9 flex items-center justify-center flex-shrink-0 ${collapsed ? 'cursor-pointer hover:opacity-80 transition-opacity' : ''}`}
            >
              <img src={logo} alt="iDeliver" className="w-9 h-9 object-contain" />
            </div>
            {!collapsed && (
              <div className="min-w-0 overflow-hidden">
                <p className="text-white font-bold text-base leading-none">iDeliver</p>
                <p className="text-brand-400 text-xs font-semibold tracking-widest mt-0.5">III</p>
              </div>
            )}
          </div>
          {!collapsed && (
            <button onClick={handleCollapse}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-200 hover:bg-surface-hover transition-colors flex-shrink-0"
              title="Collapse sidebar">
              <ChevronLeft className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* ── Nav ───────────────────────────────────────────────── */}
        <nav className="flex-1 px-2 py-3 space-y-0.5 overflow-y-auto">

          {/* Hamburger — toggles the secondary fly-out menu */}
          <button
            onClick={() => setSecondaryOpen(o => !o)}
            onMouseEnter={collapsed ? (e) => showTip(e, 'Menu') : undefined}
            onMouseLeave={collapsed ? hideTip : undefined}
            className={`w-full flex items-center gap-3 rounded-lg text-sm font-medium transition-colors duration-150 border mb-1
              ${collapsed ? 'justify-center px-0 py-2.5' : 'px-3 py-2.5'}
              ${secondaryOpen
                ? 'bg-brand-600/20 text-brand-400 border-brand-600/30'
                : 'text-slate-400 hover:text-slate-100 hover:bg-surface-hover border-transparent'}`}
          >
            <Menu className="w-[18px] h-[18px] flex-shrink-0" />
            {!collapsed && <span>Menu</span>}
          </button>

          {/* The rail is deliberately short: the three screens opened all day.
              Everything else lives in the Menu fly-out beside it. */}
          {pinnedNav.map(({ to, icon, label }) => (
            <NavItem key={to} to={to} icon={icon} label={label} collapsed={collapsed}
              onMouseEnter={collapsed ? (e) => showTip(e, label) : undefined}
              onMouseLeave={collapsed ? hideTip : undefined}
            />
          ))}
        </nav>

        {/* ── Messages + Expand button (collapsed) ───────────────── */}
        {collapsed && (
          <div className="flex flex-col items-center gap-2 py-3 border-t border-surface-border">
            <MessagesIndicator collapsed />
            <button onClick={() => setCollapsed(false)}
              className="p-2 rounded-lg text-slate-500 hover:text-slate-200 hover:bg-surface-hover transition-colors"
              title="Expand sidebar">
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* ── Quick Stats (expanded only) ────────────────────────── */}
        {!collapsed && (
          <div className="px-4 pb-4 pt-4 space-y-2 border-t border-surface-border">
            <MessagesIndicator />
            <p className="text-xs text-slate-500 font-medium uppercase tracking-wider mb-2">Quick Stats</p>
            <div className="flex justify-between text-xs">
              <span className="text-slate-400">Available Drivers</span>
              <span className="text-green-400 font-semibold">{stats.activeDrivers}</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-slate-400">In Transit</span>
              <span className="text-brand-400 font-semibold">{stats.inTransit}</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-slate-400">Pending</span>
              <span className="text-yellow-400 font-semibold">{stats.pendingOrders}</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-slate-400">Failed / Cancelled</span>
              <span className="text-red-400 font-semibold">{stats.failed + stats.cancelled}</span>
            </div>
          </div>
        )}

        {/* ── Appearance and App Settings, just above NX ──────────── */}
        {bottomItems.length > 0 && (
          <div className="border-t border-surface-border space-y-0.5 px-2 py-2">
            {bottomItems.map(({ to, icon, label }) => (
              <NavItem key={to} to={to} icon={icon} label={label} collapsed={collapsed}
                onMouseEnter={collapsed ? (e) => showTip(e, label) : undefined}
                onMouseLeave={collapsed ? hideTip : undefined}
              />
            ))}
          </div>
        )}

        {/* ── Powered by _NXCORE — opens the About popup ──────────── */}
        <button
          onClick={() => setAboutOpen(true)}
          onMouseEnter={collapsed ? (e) => showTip(e, 'About _NXCORE') : undefined}
          onMouseLeave={collapsed ? hideTip : undefined}
          className={`border-t border-surface-border py-2.5 text-slate-500 hover:text-slate-200 hover:bg-surface-hover transition-colors ${collapsed ? 'flex justify-center' : 'w-full text-center'}`}
          title="About _NXCORE"
        >
          {collapsed
            ? <span className="text-[10px] font-bold tracking-widest">NX</span>
            : <span className="text-[10px] tracking-widest">POWERED BY <span className="font-bold text-slate-300">_NXCORE</span></span>}
        </button>
      </aside>

      {/* ── Secondary fly-out menu — sits right next to the sidebar and moves
            with it (collapse/expand) since it's the next flex sibling. w-80:
            wide enough for the longest names ("Credit Accounts Settlements"). ── */}
      {secondaryOpen && (
        <aside className="w-80 flex-shrink-0 bg-surface-card border-r border-surface-border flex flex-col transition-all duration-200">
          <div className="h-[64px] flex items-center justify-between px-4 border-b border-surface-border">
            <span className="text-sm font-semibold text-slate-200">Menu</span>
            <button onClick={() => setSecondaryOpen(false)}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-200 hover:bg-surface-hover transition-colors"
              title="Close menu">
              <X className="w-4 h-4" />
            </button>
          </div>
          {/* Search — above the list, so it stays put while the list scrolls. */}
          <div className="px-2 pt-3 pb-1">
            <div className="relative">
              <SearchField
                value={menuQuery}
                onChange={e => setMenuQuery(e.target.value)}
                onKeyDown={onMenuSearchKey}
                placeholder="Search the menu…"
                aria-label="Search the menu"
                autoFocus
                className="input pl-9 py-1.5 text-sm"
              />
            </div>
          </div>
          <nav className="flex-1 px-2 py-2 space-y-0.5 overflow-y-auto">
            {searching && shownGroups.length === 0 && (
              <p className="px-3 py-4 text-xs text-slate-500">
                Nothing in the menu matches &ldquo;{menuQuery.trim()}&rdquo;.
              </p>
            )}
            {/* Grouped by the job being done. Several groups may be open at
                once and the choice is remembered per user; the group holding
                the current page opens itself. While searching, every group
                with a match is shown open, without touching that choice. */}
            {shownGroups.map(g => {
              const open = searching || openGroups.has(g.key)
              const GroupIcon = g.icon
              const danger = g.tone === 'danger'
              return (
                <div key={g.key}>
                  <button type="button" onClick={() => { if (!searching) toggleGroup(g.key) }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[11px] font-semibold
                                uppercase tracking-wider transition-colors
                                ${danger
                                  ? 'text-red-400/80 hover:text-red-300 hover:bg-red-500/10'
                                  : 'text-slate-500 hover:text-slate-300 hover:bg-surface-hover'}`}>
                    <GroupIcon className="w-[15px] h-[15px] flex-shrink-0" />
                    <span className="truncate">{g.label}</span>
                    <span className={`ml-auto text-[10px] px-1.5 py-0.5 rounded-full ${
                      danger ? 'bg-red-500/10 text-red-300/80' : 'bg-surface-hover text-slate-500'}`}>
                      {g.items.length}
                    </span>
                    {!searching && (
                      <ChevronDown className={`w-3.5 h-3.5 flex-shrink-0 transition-transform ${open ? '' : '-rotate-90'}`} />
                    )}
                  </button>
                  {open && (
                    <div className="mt-0.5 mb-1.5 ml-3 pl-2 border-l border-surface-border space-y-0.5">
                      {g.items.map(({ to, icon: Icon, label }) => (
                        <NavLink key={to} to={to} end={to === '/'}
                          onClick={() => setSecondaryOpen(false)}
                          className={({ isActive }) =>
                            `flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors duration-150 border
                             ${isActive
                               ? 'bg-brand-600/20 text-brand-400 border-brand-600/30'
                               : 'text-slate-400 hover:text-slate-100 hover:bg-surface-hover border-transparent'}`
                          }>
                          <Icon className="w-[18px] h-[18px] flex-shrink-0" />
                          <span className="truncate"><Highlight text={label} q={q} /></span>
                        </NavLink>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}

            {/* About keeps its place at the foot of the menu. */}
            <div className="pt-2 mt-1 border-t border-surface-border">
              <button onClick={() => { setSecondaryOpen(false); setAboutOpen(true) }}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors duration-150 border border-transparent text-slate-400 hover:text-slate-100 hover:bg-surface-hover">
                <Building2 className="w-[18px] h-[18px] flex-shrink-0" />
                <span>About _NXCORE</span>
              </button>
            </div>
          </nav>
        </aside>
      )}

      {/* ── Floating tooltip ───────────────────────────────────── */}
      {collapsed && tip.visible && (
        <div className="fixed z-[200] pointer-events-none"
          style={{ top: tip.y, left: 68, transform: 'translateY(-50%)' }}>
          <div className="bg-slate-900 border border-slate-700 text-slate-100 text-xs font-medium px-2.5 py-1.5 rounded-lg shadow-xl whitespace-nowrap">
            {tip.label}
          </div>
        </div>
      )}

      {/* ── About _NXCORE popup ─────────────────────────────────── */}
      <AboutPopup open={aboutOpen} onClose={() => setAboutOpen(false)} />
    </>
  )
}
