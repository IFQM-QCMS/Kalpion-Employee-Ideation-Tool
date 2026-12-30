import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { BrandingProvider } from './context/BrandingContext';
import { ToastProvider } from './context/ToastContext';
import { LangProvider } from './context/LangContext';
import { NotifProvider } from './context/NotifContext';
import { LiveProvider } from './context/LiveContext';
import AppShell from './components/Layout/AppShell';
import ErrorBoundary from './components/ErrorBoundary';
import PageMeta from './components/PageMeta';
import NotFoundPage from './pages/NotFoundPage';
import { ROLE_PRIV, ROLE_REPORTS } from './utils/helpers';

/*
 * KAL-033: every page used to be a static import, so the landing page and the sign-in screen -
 * the two screens an unauthenticated, first-time visitor actually loads - shipped the entire
 * platform in one bundle: Admin, every Platform screen, Analytics, the lot. Routed through
 * React.lazy instead, so a visitor only ever downloads the chunk for the page they're on; the
 * one shared Suspense boundary below the providers covers all of them. NotFoundPage stays a
 * static import - small, and a mistyped URL should not wait on a network round trip to say so.
 */
const LandingPage               = lazy(() => import('./pages/LandingPage'));
const LoginPage                 = lazy(() => import('./pages/LoginPage'));
const SignupPage                = lazy(() => import('./pages/SignupPage'));
const ResetPasswordPage         = lazy(() => import('./pages/ResetPasswordPage'));
const ForcePasswordChangePage   = lazy(() => import('./pages/ForcePasswordChangePage'));
const DashboardPage             = lazy(() => import('./pages/DashboardPage'));
const MyIdeasPage               = lazy(() => import('./pages/MyIdeasPage'));
const SubmitPage                = lazy(() => import('./pages/SubmitPage'));
const ReviewQueuePage           = lazy(() => import('./pages/ReviewQueuePage'));
const AllIdeasPage              = lazy(() => import('./pages/AllIdeasPage'));
const RejectedIdeasPage         = lazy(() => import('./pages/RejectedIdeasPage'));
const BoardPage                 = lazy(() => import('./pages/BoardPage'));
const ChallengesPage            = lazy(() => import('./pages/ChallengesPage'));
const AuditPage                 = lazy(() => import('./pages/AuditPage'));
const LeaderboardPage           = lazy(() => import('./pages/LeaderboardPage'));
const AnalyticsPage             = lazy(() => import('./pages/AnalyticsPage'));
const AdminPage                 = lazy(() => import('./pages/AdminPage'));
const SuperAdminPage            = lazy(() => import('./pages/SuperAdminPage'));
const ProfilePage               = lazy(() => import('./pages/ProfilePage'));
const PlatformDashPage          = lazy(() => import('./pages/PlatformDashPage'));
const PlatformTenantsPage       = lazy(() => import('./pages/PlatformTenantsPage'));
const PlatformTicketsPage       = lazy(() => import('./pages/PlatformTicketsPage'));
const PlatformRegistrationsPage = lazy(() => import('./pages/PlatformRegistrationsPage'));
const PlatformSettingsPage      = lazy(() => import('./pages/PlatformSettingsPage'));
const PlatformLoginsPage        = lazy(() => import('./pages/PlatformLoginsPage'));
const PlatformBillingPage       = lazy(() => import('./pages/PlatformBillingPage'));
const PlatformSystemPage        = lazy(() => import('./pages/PlatformSystemPage'));
const PlatformInsightsPage      = lazy(() => import('./pages/PlatformInsightsPage'));
const PlatformAnnouncementsPage = lazy(() => import('./pages/PlatformAnnouncementsPage'));
const BillingPage               = lazy(() => import('./pages/BillingPage'));
const PlatformPlansPage         = lazy(() => import('./pages/PlatformPlansPage'));
const SupportPage               = lazy(() => import('./pages/SupportPage'));
const HelpPage                  = lazy(() => import('./pages/HelpPage'));
const UserGuidePage             = lazy(() => import('./pages/UserGuidePage'));
const RewardsPage               = lazy(() => import('./pages/RewardsPage'));
const PlatformVerifyPage        = lazy(() => import('./pages/PlatformVerifyPage'));
const LegalPage                 = lazy(() => import('./pages/LegalPage'));

// Who may open each restricted screen - the same lists the sidebar uses to show the item, so a
// screen is reachable by URL exactly when it is reachable from the menu.
const REVIEWERS = ROLE_PRIV;
const REPORTERS = ROLE_REPORTS;
const ORG_ADMIN = ['admin', 'super_admin'];
const PLATFORM  = ['platform_admin'];

// Same spinner PrivateRoute/PublicRoute already show while auth is resolving, reused here so a
// lazy chunk loading looks identical rather than like a second, different kind of wait.
function RouteFallback() {
  return (
    <div style={{ display:'flex',alignItems:'center',justifyContent:'center',height:'100vh',background:'var(--bg)' }}>
      <div className="spinner" style={{ width:36,height:36,borderWidth:3 }}></div>
    </div>
  );
}

function PrivateRoute({ children }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <RouteFallback />;
  // "/" is the public marketing page now, so an expired session belongs on the sign-in
  // screen rather than back at the pitch.
  if (!user) return <Navigate to="/login" replace />;

  // A bulk-imported employee with an email address starts on a temporary password that was
  // emailed to them and must be changed before anything else is reachable. A no-email
  // employee never reaches this screen with must_change_password still set - they activate
  // through "First time signing in?" instead, which clears it as part of setting their
  // first real password (see authService.resetPassword).
  if (user.must_change_password && location.pathname !== '/support') {
    return <ForcePasswordChangePage />;
  }

  // Screens that document the software rather than anybody's data.
  const ROLE_NEUTRAL = ['/user-guide'];
  const roleNeutral = ROLE_NEUTRAL.some((p) => location.pathname.startsWith(p));

  // A platform admin who has not proved both channels sees one screen.
  if (user.role === 'platform_admin' && user.must_verify) {
    return <PlatformVerifyPage />;
  }

  // Platform admin can only access /platform routes
  if (user.role === 'platform_admin' && !roleNeutral && !location.pathname.startsWith('/platform')) {
    return <Navigate to="/platform" replace />;
  }
  // Super admin home is /super-admin, not /dashboard
  if (user.role === 'super_admin' && location.pathname === '/dashboard') {
    return <Navigate to="/super-admin" replace />;
  }
  return children;
}

function PublicRoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <RouteFallback />;
  if (user) {
    const role = user.role;
    if (role === 'platform_admin') return <Navigate to="/platform" replace />;
    if (role === 'super_admin')    return <Navigate to="/super-admin" replace />;
    return <Navigate to="/dashboard" replace />;
  }
  return children;
}

/*
 * A screen only some roles may open. The server already refuses the data underneath - every
 * admin call answered 403 - but the shell still drew itself, and its User List then read
 * "No users yet", which looks like an empty organisation rather than a door that is shut.
 */
function RoleRoute({ allow, children }) {
  const { user } = useAuth();
  if (user && !allow.includes(user.role)) {
    const home = user.role === 'platform_admin' ? '/platform'
      : user.role === 'super_admin' ? '/super-admin' : '/dashboard';
    return <Navigate to={home} replace />;
  }
  return children;
}

/** A signed-in screen inside the app shell, optionally limited to some roles. */
const Page = ({ allow, children }) => (
  <PrivateRoute>
    {allow
      ? <RoleRoute allow={allow}><AppShell>{children}</AppShell></RoleRoute>
      : <AppShell>{children}</AppShell>}
  </PrivateRoute>
);

function AppRoutes() {
  return (
    <>
      <PageMeta />
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<PublicRoute><LandingPage /></PublicRoute>} />
        <Route path="/login" element={<PublicRoute><LoginPage /></PublicRoute>} />
        <Route path="/signup" element={<PublicRoute><SignupPage /></PublicRoute>} />
        <Route path="/reset-password" element={<PublicRoute><ResetPasswordPage /></PublicRoute>} />
        <Route path="/app" element={<PrivateRoute><AppShell /></PrivateRoute>}>
          <Route index element={<Navigate to="/dashboard" replace />} />
        </Route>
        <Route path="/dashboard"       element={<Page><DashboardPage /></Page>} />
        <Route path="/my-ideas"        element={<Page><MyIdeasPage /></Page>} />
        <Route path="/submit"          element={<Page><SubmitPage /></Page>} />
        <Route path="/review"          element={<Page allow={REVIEWERS}><ReviewQueuePage /></Page>} />
        <Route path="/all-ideas"       element={<Page><AllIdeasPage /></Page>} />
        <Route path="/rejected"        element={<Page><RejectedIdeasPage /></Page>} />
        <Route path="/board"           element={<Page><BoardPage /></Page>} />
        <Route path="/challenges"      element={<Page><ChallengesPage /></Page>} />
        <Route path="/audit"           element={<Page allow={REPORTERS}><AuditPage /></Page>} />
        <Route path="/leaderboard"     element={<Page><LeaderboardPage /></Page>} />
        {/* Rewards & Recognition - the leaderboard as a document HR can act on. */}
        <Route path="/rewards"         element={<Page allow={REPORTERS}><RewardsPage /></Page>} />
        <Route path="/analytics"       element={<Page allow={REPORTERS}><AnalyticsPage /></Page>} />
        <Route path="/admin"           element={<Page allow={['admin','super_admin']}><AdminPage /></Page>} />
        <Route path="/super-admin"     element={<Page allow={['super_admin']}><SuperAdminPage /></Page>} />
        <Route path="/profile"         element={<Page><ProfilePage /></Page>} />
        {/* What the organisation pays is the organisation admin's business, not every employee's. */}
        <Route path="/billing"         element={<Page allow={ORG_ADMIN}><BillingPage /></Page>} />
        <Route path="/support"         element={<Page><SupportPage /></Page>} />
        {/* One route for all three manuals - the page picks by role. */}
        <Route path="/user-guide"      element={<Page><UserGuidePage /></Page>} />
        <Route path="/help"            element={<Page><HelpPage /></Page>} />
        {/* The platform console: platform admins only. A tenant user used to get the console's
            shell with every request failing 401 behind it. */}
        <Route path="/platform"        element={<Page allow={PLATFORM}><PlatformDashPage /></Page>} />
        <Route path="/platform/registrations" element={<Page allow={PLATFORM}><PlatformRegistrationsPage /></Page>} />
        <Route path="/platform/tickets" element={<Page allow={PLATFORM}><PlatformTicketsPage /></Page>} />
        <Route path="/platform/settings" element={<Page allow={PLATFORM}><PlatformSettingsPage /></Page>} />
        <Route path="/platform/logins"   element={<Page allow={PLATFORM}><PlatformLoginsPage /></Page>} />
        <Route path="/platform/plans"    element={<Page allow={PLATFORM}><PlatformPlansPage /></Page>} />
        <Route path="/platform/billing"  element={<Page allow={PLATFORM}><PlatformBillingPage /></Page>} />
        <Route path="/platform/system"   element={<Page allow={PLATFORM}><PlatformSystemPage /></Page>} />
        <Route path="/platform/insights" element={<Page allow={PLATFORM}><PlatformInsightsPage /></Page>} />
        <Route path="/platform/announcements" element={<Page allow={PLATFORM}><PlatformAnnouncementsPage /></Page>} />
        <Route path="/platform/tenants/:id" element={<Page allow={PLATFORM}><PlatformTenantsPage /></Page>} />
        {/* Public legal pages - linked from the landing page and the sign-in screen. */}
        <Route path="/privacy" element={<LegalPage kind="privacy" />} />
        <Route path="/terms"   element={<LegalPage kind="terms" />} />
        {/* A page, not a silent redirect. */}
        <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <BrandingProvider>
          <LangProvider>
            <ToastProvider>
              <LiveProvider>
              <NotifProvider>
                {/* Inside the providers, not outside them. */}
                <ErrorBoundary>
                  <AppRoutes />
                </ErrorBoundary>
              </NotifProvider>
              </LiveProvider>
            </ToastProvider>
          </LangProvider>
        </BrandingProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
