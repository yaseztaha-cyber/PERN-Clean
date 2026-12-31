import { HashRouter, Routes, Route, Link, useLocation } from 'react-router';
import { motion, AnimatePresence } from 'framer-motion';
import { useState, useEffect, lazy, Suspense } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PageErrorBoundary } from './components/PageErrorBoundary';
import { OrganizationProvider } from './lib/organization-context';
import { DeviceProvider } from './lib/device-context';
import { DataProvider } from './lib/data-provider';
import { AuthProvider, useAuth } from './lib/auth-context';
import RequireAuth from './components/RequireAuth';
import { ToastProvider } from './components/Toast';
import { I18nProvider } from './lib/i18n';
import { CommandPalette } from './components/CommandPalette';
import OnboardingModal from './components/OnboardingModal';
import { LoadingState } from './components/ui';
import MobileBottomNav, { OPEN_MOBILE_NAV_EVENT } from './components/MobileBottomNav';
import { Sidebar } from './layouts/Sidebar';
import { Topbar, LiveStatusBar, BackToTop } from './layouts/Topbar';
const SignalFlow = lazy(() => import('./components/SignalFlow'));
import { LayoutDashboard } from 'lucide-react';

// Lazy-loaded pages
const Dashboard = lazy(() => import('./pages/Dashboard'));
const SensorsPage = lazy(() => import('./pages/Sensors'));
const AgriculturePage = lazy(() => import('./pages/Agriculture'));
const ObservatoryPage = lazy(() => import('./pages/Observatory'));
const ExplorerPage = lazy(() => import('./pages/Explorer'));
const EnvironmentalAtlasPage = lazy(() => import('./pages/EnvironmentalAtlas'));
const DevicesPage = lazy(() => import('./pages/Devices'));
const DeviceDetail = lazy(() => import('./pages/DeviceDetail'));
const AlertsPage = lazy(() => import('./pages/Alerts'));
const NotificationsCenter = lazy(() => import('./pages/NotificationsCenter'));
const AutomationPage = lazy(() => import('./pages/Automation'));
const AIPage = lazy(() => import('./pages/AI'));
const PredictionsPage = lazy(() => import('./pages/Predictions'));
const ReportsPage = lazy(() => import('./pages/Reports'));
const SettingsPage = lazy(() => import('./pages/Settings'));
const Login = lazy(() => import('./pages/Login'));
const Register = lazy(() => import('./pages/Register'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const VerifyEmail = lazy(() => import('./pages/VerifyEmail'));
const VulnerablePage = lazy(() => import('./pages/Vulnerable'));
const DigitalTwinPage = lazy(() => import('./pages/DigitalTwin'));
const CompliancePage = lazy(() => import('./pages/Compliance'));
const ChatbotPage = lazy(() => import('./pages/Chatbot'));
const AnalyticsPage = lazy(() => import('./pages/Analytics'));
const AreaIntelligencePage = lazy(() => import('./pages/AreaIntelligence'));
const Atlas2Page = lazy(() => import('./pages/Atlas2'));
const AuthCallback = lazy(() => import('./pages/AuthCallback'));
const BenchmarkResultsPage = lazy(() => import('./pages/BenchmarkResults'));
const RealDataValidation = lazy(() => import('./pages/RealDataValidation'));
const CompareVirtualSensors = lazy(() => import('./pages/CompareVirtualSensors'));
const RealSensorMap = lazy(() => import('./pages/RealSensorMap'));
const SensorCalibrationPage = lazy(() => import('./pages/SensorCalibration'));
const SecurityAudit = lazy(() => import('./pages/SecurityAudit'));
const ShowcasePage = lazy(() => import('./pages/Showcase'));
const ProtocolStatusDashboard = lazy(() => import('./pages/ProtocolStatus'));
const RuleGeneratorPage = lazy(() => import('./pages/RuleGenerator'));
const VirtualSensorsPage = lazy(() => import('./pages/VirtualSensors'));
const GlobalSensorsV3 = lazy(() => import('./pages/GlobalSensorsV3'));
const DataSources = lazy(() => import('./pages/DataSources'));
const TrustDashboard = lazy(() => import('./pages/TrustDashboard'));
const KnowledgeHub = lazy(() => import('./pages/KnowledgeHub'));
const DeviceHub = lazy(() => import('./pages/DeviceHub'));
const ApiConsole = lazy(() => import('./pages/ApiConsole'));
const MapsWeatherHub = lazy(() => import('./pages/MapsWeatherHub'));
const MonitorHub = lazy(() => import('./pages/MonitorHub'));
const DeviceConnectionPage = lazy(() => import('./pages/DeviceConnection'));
const DeviceSetupGuidePage = lazy(() => import('./pages/DeviceSetupGuide'));
const ConnectionTestPage = lazy(() => import('./pages/ConnectionTest'));
const SystemStatusPage = lazy(() => import('./pages/SystemStatus'));
const WeatherPage = lazy(() => import('./pages/Weather'));
const DeviceLifecyclePage = lazy(() => import('./pages/DeviceLifecycle'));
const DeviceHealthDashboard = lazy(() => import('./pages/DeviceHealthDashboard'));
const HistoryPage = lazy(() => import('./pages/History'));
const FirmwarePage = lazy(() => import('./pages/Firmware'));
const ResearchPage = lazy(() => import('./pages/Research'));
const KnowledgePage = lazy(() => import('./pages/Knowledge'));
const ResourcesPage = lazy(() => import('./pages/Resources'));
const ReferencesPage = lazy(() => import('./pages/References'));
const PlumeMap = lazy(() => import('./pages/PlumeMap'));
const GlobalSensorMap = lazy(() => import('./components/GlobalSensorMap'));
const SupportPage = lazy(() => import('./pages/Support'));

/* ===================== SHARED STATES ===================== */

function PageLoader() {
  return (
    <div className="flex items-center justify-center h-64">
      <LoadingState />
    </div>
  );
}

function NotFoundPage() {
  return (
    <div className="flex flex-col items-center justify-center min-h-[60vh] text-center animate-fade-in">
      <div className="text-[80px] font-bold text-white/[0.06] leading-none">404</div>
      <h1 className="text-xl font-semibold mt-2">Page not found</h1>
      <p className="text-[var(--text-tertiary)] text-sm mt-2 max-w-sm">
        The page you're looking for doesn't exist or has been moved.
      </p>
      <Link to="/" className="btn btn-primary mt-6">
        <LayoutDashboard size={16} /> Back to Dashboard
      </Link>
    </div>
  );
}

/* ===================== APP CONTENT ===================== */

function AppContent() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const location = useLocation();
  const { isAuthenticated } = useAuth();

  // Scroll to top of the main scroll container on route change
  useEffect(() => {
    const el = document.getElementById('main-content');
    if (el) el.scrollTo({ top: 0, behavior: 'auto' });
  }, [location.pathname]);

  return (
    <div className="pern-shell">
      <a href="#main-content" className="skip-link">Skip to main content</a>

      {isAuthenticated && <Sidebar collapsed={sidebarCollapsed} />}

      {/* Main content */}
      <div className="pern-shell-main">
        {isAuthenticated && <OnboardingModal />}

        {/* Header */}
        {isAuthenticated && (
          <Topbar
            collapsed={sidebarCollapsed}
            onToggleCollapsed={() => setSidebarCollapsed((c) => !c)}
            onOpenMobileNav={() => window.dispatchEvent(new Event(OPEN_MOBILE_NAV_EVENT))}
          />
        )}

        {isAuthenticated && <LiveStatusBar />}

        {/* Scrollable content */}
        <main id="main-content" className="flex-1 overflow-auto p-4 md:p-6 lg:p-8 relative" role="main" aria-label="Main content">
          <AnimatePresence>
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            >
              <PageErrorBoundary resetKey={location.pathname}>
                <Suspense fallback={<PageLoader />}>
                  <Routes>
                <Route path="/login" element={<Login />} />
                <Route path="/register" element={<Register />} />
                <Route path="/forgot-password" element={<ForgotPassword />} />
                <Route path="/reset-password" element={<ResetPassword />} />
                <Route path="/verify-email" element={<VerifyEmail />} />
                <Route path="/auth/callback" element={<AuthCallback />} />
                <Route path="/*" element={
                  <RequireAuth>
                    <Routes>
                      <Route path="/" element={<Dashboard />} />
                      <Route path="/observatory" element={<ObservatoryPage />} />
                      <Route path="/explorer" element={<ExplorerPage />} />
                      <Route path="/sensors" element={<SensorsPage />} />
                      <Route path="/agriculture" element={<AgriculturePage />} />
                      <Route path="/atlas" element={<EnvironmentalAtlasPage />} />
                      <Route path="/atlas2" element={<Atlas2Page />} />
                      <Route path="/devices" element={<DevicesPage />} />
                      <Route path="/devices/:deviceId" element={<DeviceDetail />} />
                      <Route path="/alerts" element={<AlertsPage />} />
                      <Route path="/notifications" element={<NotificationsCenter />} />
                      <Route path="/automation" element={<AutomationPage />} />
                      <Route path="/ai" element={<AIPage />} />
                      <Route path="/predictions" element={<PredictionsPage />} />
                      <Route path="/benchmark-results" element={<BenchmarkResultsPage />} />
                      <Route path="/real-sensor-map" element={<RealSensorMap />} />
                      <Route path="/reports" element={<ReportsPage />} />
                      <Route path="/area-intelligence" element={<AreaIntelligencePage />} />
                      <Route path="/settings" element={<SettingsPage />} />
                      <Route path="/compliance" element={<CompliancePage />} />
                      <Route path="/vulnerable" element={<VulnerablePage />} />
                      <Route path="/digital-twin" element={<DigitalTwinPage />} />
                      <Route path="/chatbot" element={<ChatbotPage />} />
                      <Route path="/analytics" element={<AnalyticsPage />} />
                      <Route path="/calibration" element={<SensorCalibrationPage />} />
                      <Route path="/showcase" element={<ShowcasePage />} />
                      <Route path="/security-audit" element={<SecurityAudit />} />
                      <Route path="/protocol-status" element={<ProtocolStatusDashboard />} />
                      <Route path="/signal-flow" element={<SignalFlow />} />
                      <Route path="/rule-generator" element={<RuleGeneratorPage />} />
                      <Route path="/real-data-validation" element={<RealDataValidation />} />
                      <Route path="/compare-virtual-sensors" element={<CompareVirtualSensors />} />
                      <Route path="/virtual-sensors" element={<VirtualSensorsPage />} />
                      <Route path="/global-sensors-v3" element={<GlobalSensorsV3 />} />
                      <Route path="/data-sources" element={<DataSources />} />
                      <Route path="/trust" element={<TrustDashboard />} />
                      <Route path="/knowledge-hub" element={<KnowledgeHub />} />
                      <Route path="/device-hub" element={<DeviceHub />} />
                      <Route path="/api-console" element={<ApiConsole />} />
                      <Route path="/maps-weather" element={<MapsWeatherHub />} />
                      <Route path="/monitor-hub" element={<MonitorHub />} />
                      <Route path="/device-connection" element={<DeviceConnectionPage />} />
                      <Route path="/device-setup-guide" element={<DeviceSetupGuidePage />} />
                      <Route path="/connection-test" element={<ConnectionTestPage />} />
                      <Route path="/system-status" element={<SystemStatusPage />} />
                      <Route path="/weather" element={<WeatherPage />} />
                      <Route path="/device-lifecycle" element={<DeviceLifecyclePage />} />
                      <Route path="/device-health" element={<DeviceHealthDashboard />} />
                      <Route path="/history" element={<HistoryPage />} />
                      <Route path="/firmware" element={<FirmwarePage />} />
                      <Route path="/research" element={<ResearchPage />} />
                      <Route path="/knowledge" element={<KnowledgePage />} />
                      <Route path="/resources" element={<ResourcesPage />} />
                      <Route path="/references" element={<ReferencesPage />} />
                      <Route path="/plume-map" element={<PlumeMap />} />
                      <Route path="/map" element={<div className="p-4"><GlobalSensorMap /></div>} />
                      <Route path="/support" element={<SupportPage />} />
                      <Route path="*" element={<NotFoundPage />} />
                    </Routes>
                  </RequireAuth>
                } />
              </Routes>
            </Suspense>
              </PageErrorBoundary>
            </motion.div>
          </AnimatePresence>
        </main>

        {isAuthenticated && <MobileBottomNav />}
        {isAuthenticated && <BackToTop />}
      </div>
    </div>
  );
}

/* ===================== ROOT ===================== */

export default function App() {
  return (
    <ErrorBoundary>
      <HashRouter>
        <I18nProvider>
          <AuthProvider>
            <DeviceProvider>
              <DataProvider>
                <OrganizationProvider>
                  <ToastProvider>
                    <CommandPalette />
                    <AppContent />
                  </ToastProvider>
                </OrganizationProvider>
              </DataProvider>
            </DeviceProvider>
          </AuthProvider>
        </I18nProvider>
      </HashRouter>
    </ErrorBoundary>
  );
}
