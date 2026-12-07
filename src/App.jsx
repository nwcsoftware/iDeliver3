import React, { useEffect, useState } from 'react'
import { HashRouter, Routes, Route } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import { AppProvider }  from './context/AppContext'
import Sidebar          from './components/layout/Sidebar'
import Header           from './components/layout/Header'
import PartnerShell      from './components/layout/PartnerShell'
import StrictAdminRoute, { GrantedRoute } from './components/RoleGate'
import { canSeePlanMoney } from './lib/roles'
import DeliveryPlansPage from './pages/DeliveryPlansPage'
import PlansMonitorPage  from './pages/PlansMonitorPage'
import LoginPage        from './pages/LoginPage'
import ForcePasswordChangePage from './pages/ForcePasswordChangePage'
import DashboardPage    from './pages/DashboardPage'
import DriversPage      from './pages/DriversPage'
import DeliveriesPage   from './pages/DeliveriesPage'
import TrackingPage     from './pages/TrackingPage'
import ReportsPage      from './pages/ReportsPage'
import PerformanceReportPage from './pages/PerformanceReportPage'
import CustomerCategoryReportPage from './pages/CustomerCategoryReportPage'
import ClosedOrdersReportPage from './pages/ClosedOrdersReportPage'
import SummaryReportPage from './pages/SummaryReportPage'
import ManualPage from './pages/ManualPage'
import StoryOrdersReportPage from './pages/StoryOrdersReportPage'
import CompanyPage      from './pages/CompanyPage'
import ProductsPage          from './pages/ProductsPage'
import ProductInventoryPage  from './pages/ProductInventoryPage'
import PurchaseInvoicesPage  from './pages/PurchaseInvoicesPage'
import RetailInvoicesPage     from './pages/RetailInvoicesPage'
import PriceListPage          from './pages/PriceListPage'
import ReturnableItemsPage     from './pages/ReturnableItemsPage'
import PackagesReportPage       from './pages/PackagesReportPage'
import CancelledOrdersPage     from './pages/CancelledOrdersPage'
import DailyCollectionPage       from './pages/DailyCollectionPage'
import AccountTransactionsPage from './pages/AccountTransactionsPage'
import ContactStatementsPage    from './pages/ContactStatementsPage'
import DriverDuesPage           from './pages/DriverDuesPage'
import CreditCustomersPage      from './pages/CreditCustomersPage'
import SupplierSettlementsPage   from './pages/SupplierSettlementsPage'
import PartnerDuesPage          from './pages/PartnerDuesPage'
import CashierBoxPage           from './pages/CashierBoxPage'
import VehiclesPage          from './pages/VehiclesPage'
import ContactsPage          from './pages/ContactsPage'
import UserAccountsPage       from './pages/UserAccountsPage'
import ShopCategoriesPage     from './pages/ShopCategoriesPage'
import HeaderBackgroundPage   from './pages/HeaderBackgroundPage'
import CustomerThemePage     from './pages/CustomerThemePage'
import SubscriptionsPage      from './pages/SubscriptionsPage'
import SubscriptionAccountsPage from './pages/SubscriptionAccountsPage'
import PartyStatementPage     from './pages/PartyStatementPage'
import CurrencyCheckPage      from './pages/CurrencyCheckPage'
import { OrderQuickViewProvider } from './components/orders/OrderQuickView'
import SoftwareSubscriptionsPage from './pages/SoftwareSubscriptionsPage'
import ChangeRequestsPage     from './pages/ChangeRequestsPage'
import PackageLabelsPage      from './pages/PackageLabelsPage'
import DeveloperAccountPage    from './pages/DeveloperAccountPage'
import AppSettingsPage         from './pages/AppSettingsPage'
import MessagesPage            from './pages/MessagesPage'
import BroadcastPopup         from './components/messages/BroadcastPopup'
import SoftwareSubscriptionAlert from './components/SoftwareSubscriptionAlert'
import ResetOrdersPage        from './pages/ResetOrdersPage'
import DeleteOrderPage         from './pages/DeleteOrderPage'
import DeleteOrdersRangePage   from './pages/DeleteOrdersRangePage'
import DeleteDriverPage        from './pages/DeleteDriverPage'
import RetiredContactsPage     from './pages/RetiredContactsPage'
import CashierBoxResetPage      from './pages/CashierBoxResetPage'
import DriverCollectionsPage   from './pages/DriverCollectionsPage'
import CustomerMobileApp       from './customer-mobile/CustomerMobileApp'
import LandingPage            from './pages/LandingPage'
import AppearancePage        from './pages/AppearancePage'
import TopItemsReportPage   from './pages/TopItemsReportPage'
import LandingAdminPage       from './pages/LandingAdminPage'
import LandingBackgroundPage  from './pages/LandingBackgroundPage'
import { fetchLandingSettings, isDesktopApp } from './lib/landingPage'
import ChristmasLights from './components/layout/ChristmasLights'
import logo             from './assets/Logo.png'
/* The company's mark, for the wait before the public page appears. The one on
   the session splash below stays the application's own: by that point the
   visitor is a user, and it is iDeliver they are waiting for. */
import brandLogo        from './assets/3asari3-logo-white.png'

const LANDING_COMPANY_ID = import.meta.env.VITE_COMPANY_ID || null

/* What a visitor meets before there is any session (supabase-fix140.sql).

   The web address opens on the public front page; sign-in is one click away at
   #/signin, and the hash is kept in step so the back button and a bookmarked
   link both behave.

   Two deliberate fallbacks to the plain sign-in box:

     · The DESKTOP app, always. Someone who launched the installed Windows app
       is staff arriving at work, and making them click past a brochure every
       morning would be an insult dressed as marketing.
     · The web, whenever there is nothing published — including before
       fix140 has been run, or if the fetch fails. The front page is an
       addition; it must never be able to stand between a user and their work. */
function PublicShell() {
  const [status, setStatus] = useState('checking')   // checking | landing | login
  const [signingIn, setSigningIn] = useState(() => window.location.hash.startsWith('#/signin'))

  useEffect(() => {
    const onHash = () => setSigningIn(window.location.hash.startsWith('#/signin'))
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  useEffect(() => {
    let alive = true
    fetchLandingSettings(LANDING_COMPANY_ID).then(({ settings }) => {
      if (alive) setStatus(settings ? 'landing' : 'login')
    })
    return () => { alive = false }
  }, [])

  if (status === 'checking') {
    return (
      <div className="h-screen flex flex-col items-center justify-center bg-surface gap-4">
        {/* Sized by height so the mark's own 16:9 sets the width. bg-surface is
            #0f172a, which is why this is the white cut of the logo. */}
        <img src={brandLogo} alt="3asari3" className="h-20 w-auto object-contain" />
        <div className="flex items-center gap-2 text-slate-500 text-sm">
          <span className="w-1.5 h-1.5 bg-brand-500 rounded-full animate-bounce [animation-delay:0ms]"   />
          <span className="w-1.5 h-1.5 bg-brand-500 rounded-full animate-bounce [animation-delay:150ms]" />
          <span className="w-1.5 h-1.5 bg-brand-500 rounded-full animate-bounce [animation-delay:300ms]" />
        </div>
      </div>
    )
  }

  if (status === 'login' || signingIn) {
    return <LoginPage onBack={status === 'landing' ? () => { window.location.hash = '#/' } : null} />
  }
  return <LandingPage onSignIn={() => { window.location.hash = '#/signin' }} />
}

function AppShell() {
  const { currentUser, loading, hasRole } = useAuth()

  /* Signing in lands on the dashboard, always.
     Two reasons it did not before. The hash is still #/signin at the moment the
     session appears — the sign-in screen is a hash route — and no Route matches
     /signin inside the console, so the main area came up empty. And someone who
     had been on, say, #/deliveries when their session ended was dropped straight
     back there, which is a page rather than a starting point.
     Only the TRANSITION into a session is redirected. Navigating inside the app
     afterwards is untouched, so the header's "open this order" links and the
     back button still work. */
  const wasSignedIn = React.useRef(!!currentUser)
  useEffect(() => {
    if (currentUser && !wasSignedIn.current) window.location.hash = '#/'
    wasSignedIn.current = !!currentUser
  }, [currentUser])

  const isCustomerMobileRoute =
    window.location.hash.startsWith('#/customer') ||
    window.location.pathname === '/customer' ||
    window.location.pathname.startsWith('/customer/')

  // Customer mobile app runs as a separate experience under customer routes.
  if (isCustomerMobileRoute) {
    return <CustomerMobileApp />
  }

  // Full-screen splash while rehydrating session
  if (loading) {
    return (
      <div className="h-screen flex flex-col items-center justify-center bg-surface gap-4">
        <img src={logo} alt="iDeliver" className="w-16 h-16 object-contain" />
        <div className="flex items-center gap-2 text-slate-500 text-sm">
          <span className="w-1.5 h-1.5 bg-brand-500 rounded-full animate-bounce [animation-delay:0ms]"   />
          <span className="w-1.5 h-1.5 bg-brand-500 rounded-full animate-bounce [animation-delay:150ms]" />
          <span className="w-1.5 h-1.5 bg-brand-500 rounded-full animate-bounce [animation-delay:300ms]" />
        </div>
      </div>
    )
  }

  if (!currentUser) {
    // The desktop app goes straight to the sign-in window, exactly as it always
    // has; only the web build meets a visitor with the front page first.
    return isDesktopApp() ? <LoginPage /> : <PublicShell />
  }

  // New account or admin-reset password: block the app until it's changed.
  if (currentUser.must_change_password) {
    return <ForcePasswordChangePage />
  }

  // Suppliers & Partners are limited to their own portal: only Sold Orders and
  // Completed Orders. The full app (and all its routes) is never mounted for them.
  if (hasRole('supplier', 'partner')) {
    return <PartnerShell />
  }

  return (
    <AppProvider>
      {/* One quick-view popup for the whole app: click an order number on any
          page and read the order without leaving it. */}
      <OrderQuickViewProvider>
      <HashRouter>
        <div className="h-screen flex flex-col overflow-hidden">
          <BroadcastPopup />
          {/* "Your software subscription is due" — office roles, once per launch. */}
          <SoftwareSubscriptionAlert />
          <Header />
          <div className="flex flex-1 overflow-hidden">
            <Sidebar />
            <main className="flex-1 flex flex-col overflow-hidden relative">
              {/* December to 5 January only; draws nothing the rest of the year. */}
              <ChristmasLights />
              <Routes>
                <Route path="/"           element={<DashboardPage  />} />
                <Route path="/drivers"    element={<DriversPage    />} />
                <Route path="/deliveries"    element={<DeliveriesPage />} />
                <Route path="/closed-orders" element={<DeliveriesPage closed />} />
                <Route path="/tracking"   element={<TrackingPage   />} />
                {/* Customer delivery plans (fix178): every office rank runs them;
                    the monitor carries plan money, so admin, super admin and
                    Senior Call Center only (7 Dec 2026). */}
                <Route path="/delivery-plans" element={<DeliveryPlansPage />} />
                <Route path="/plans-monitor" element={
                  <GrantedRoute allowed={canSeePlanMoney} what="The Plans monitor" who="administrators and Senior Call Center">
                    <PlansMonitorPage />
                  </GrantedRoute>} />
                {/* Every office rank reads the manual; the page shows each rank
                    its own sessions (lib/manual). */}
                <Route path="/manual"     element={<ManualPage     />} />
                {/* The Reports group: administrators and super administrators
                    only. Gated on the ROUTE rather than inside each page — a
                    hidden menu entry is not a restriction while the address
                    still opens, and a report added later is covered by being
                    listed here instead of by somebody remembering a check. */}
                <Route path="/reports"    element={<StrictAdminRoute what="Reports"><ReportsPage /></StrictAdminRoute>} />
                <Route path="/performance" element={<StrictAdminRoute what="Performance"><PerformanceReportPage /></StrictAdminRoute>} />
                <Route path="/customer-categories" element={<StrictAdminRoute what="Customer Categories"><CustomerCategoryReportPage /></StrictAdminRoute>} />
                <Route path="/closed-orders-report" element={<StrictAdminRoute what="The Closed Orders Report"><ClosedOrdersReportPage /></StrictAdminRoute>} />
                <Route path="/summary-report" element={<StrictAdminRoute what="The Summary Report"><SummaryReportPage /></StrictAdminRoute>} />
                <Route path="/story-orders-report" element={<StrictAdminRoute what="The Story Orders Report"><StoryOrdersReportPage /></StrictAdminRoute>} />
                <Route path="/top-items" element={<StrictAdminRoute what="Most Sold Items"><TopItemsReportPage /></StrictAdminRoute>} />
                <Route path="/company"   element={<CompanyPage    />} />
                <Route path="/products"       element={<ProductsPage          />} />
                <Route path="/inventory"      element={<ProductInventoryPage  />} />
                <Route path="/purchase-invoices"    element={<PurchaseInvoicesPage />} />
                <Route path="/retail-invoices"      element={<RetailInvoicesPage />} />
                <Route path="/price-list"           element={<PriceListPage />} />
                <Route path="/returnable-items"     element={<ReturnableItemsPage />} />
                <Route path="/packages"             element={<PackagesReportPage />} />
                <Route path="/cancelled-orders"     element={<CancelledOrdersPage />} />
                <Route path="/package-labels"       element={<PackageLabelsPage />} />
                <Route path="/daily-collection"     element={<DailyCollectionPage />} />
                <Route path="/account-transactions" element={<AccountTransactionsPage />} />
                <Route path="/account-statements" element={<ContactStatementsPage />} />
                <Route path="/driver-dues"          element={<DriverDuesPage />} />
                <Route path="/credit-customers"     element={<CreditCustomersPage />} />
                <Route path="/supplier-settlements" element={<SupplierSettlementsPage />} />
                <Route path="/party-statements"     element={<PartyStatementPage />} />
                <Route path="/currency-check"       element={<CurrencyCheckPage  />} />
                <Route path="/partner-dues"         element={<PartnerDuesPage />} />
                <Route path="/cashier-box"          element={<CashierBoxPage />} />
                <Route path="/vehicles"             element={<VehiclesPage />} />
                <Route path="/contacts/suppliers"  element={<ContactsPage type="supplier" />} />
                <Route path="/contacts/customers"  element={<ContactsPage type="customer" />} />
                <Route path="/contacts/partners"   element={<ContactsPage type="partner"  />} />
                <Route path="/settings/app" element={<StrictAdminRoute what="App Settings"><AppSettingsPage /></StrictAdminRoute>} />
                <Route path="/settings/appearance" element={<AppearancePage />} />
                <Route path="/settings/messages"   element={<MessagesPage />} />
                <Route path="/settings/users" element={<StrictAdminRoute what="User Accounts"><UserAccountsPage /></StrictAdminRoute>} />
                <Route path="/settings/account"    element={<DeveloperAccountPage />} />
                <Route path="/settings/shop-categories" element={<ShopCategoriesPage />} />
                <Route path="/settings/header-background" element={<HeaderBackgroundPage />} />
                <Route path="/settings/front-page" element={<StrictAdminRoute what="The Front Page editor"><LandingAdminPage /></StrictAdminRoute>} />
                <Route path="/settings/front-page-background" element={<LandingBackgroundPage />} />
                <Route path="/settings/customer-theme"    element={<CustomerThemePage />} />
                <Route path="/settings/subscriptions" element={<SubscriptionsPage />} />
                <Route path="/settings/subscription-accounts" element={<StrictAdminRoute what="Subscription Accounts"><SubscriptionAccountsPage /></StrictAdminRoute>} />
                <Route path="/settings/software-subscriptions" element={<StrictAdminRoute what="Software Subscriptions"><SoftwareSubscriptionsPage /></StrictAdminRoute>} />
                <Route path="/settings/change-requests" element={<StrictAdminRoute what="Change Requests"><ChangeRequestsPage /></StrictAdminRoute>} />
                <Route path="/settings/delete-order" element={<StrictAdminRoute what="Delete Order"><DeleteOrderPage /></StrictAdminRoute>} />
                <Route path="/settings/delete-orders-range" element={<DeleteOrdersRangePage />} />
                <Route path="/settings/delete-driver" element={<DeleteDriverPage />} />
                <Route path="/settings/retired-contacts" element={<RetiredContactsPage />} />
                <Route path="/settings/reset-cashier-box" element={<CashierBoxResetPage />} />
                <Route path="/settings/driver-collections" element={<DriverCollectionsPage />} />
                <Route path="/settings/reset"      element={<ResetOrdersPage />} />
              </Routes>
            </main>
          </div>
        </div>
      </HashRouter>
      </OrderQuickViewProvider>
    </AppProvider>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  )
}
