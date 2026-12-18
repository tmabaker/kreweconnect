import { CompactArea } from "./shared/components/CompactArea";
import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation } from "react-router-dom";
import {
  FluentProvider,
  webDarkTheme,
} from "@fluentui/react-components";
import { AuthProvider, RequireAuth, MspAdminRoute, ModuleGate } from "./shared/auth";
import { detectUserTenantContext } from "./services/tenantService";
import { AppShell } from "./shared/components/AppShell";
import { ErrorBoundary } from "./shared/components/ErrorBoundary";
import { TenantProvider } from "./shared/hooks/useTenantContext";

// Lazy-loaded page components
const DashboardPage = lazy(() =>
  import("./apps/dashboard/DashboardPage").then((m) => ({ default: m.DashboardPage }))
);
const DirectoryPage = lazy(() =>
  import("./apps/directory/DirectoryPage").then((m) => ({ default: m.DirectoryPage }))
);
const EmployeeDetailPage = lazy(() =>
  import("./apps/directory/EmployeeDetailPage").then((m) => ({ default: m.EmployeeDetailPage }))
);
const OrgChartPage = lazy(() =>
  import("./apps/directory/OrgChartPage").then((m) => ({ default: m.OrgChartPage }))
);
const ContractsPage = lazy(() =>
  import("./apps/contracts/ContractsPage").then((m) => ({ default: m.ContractsPage }))
);
const ContractListPage = lazy(() =>
  import("./apps/contracts/ContractListPage").then((m) => ({ default: m.ContractListPage }))
);
const ContractDetailPage = lazy(() =>
  import("./apps/contracts/ContractDetailPage").then((m) => ({ default: m.ContractDetailPage }))
);
const ContractFormPage = lazy(() =>
  import("./apps/contracts/ContractFormPage").then((m) => ({ default: m.ContractFormPage }))
);
const RenewalsPage = lazy(() =>
  import("./apps/contracts/RenewalsPage").then((m) => ({ default: m.RenewalsPage }))
);
const PicklistsPage = lazy(() =>
  import("./apps/contracts/PicklistsPage").then((m) => ({ default: m.PicklistsPage }))
);
const SettingsPage = lazy(() =>
  import("./apps/settings/SettingsPage").then((m) => ({ default: m.SettingsPage }))
);
const GovernancePage = lazy(() =>
  import("./apps/governance/GovernancePage").then((m) => ({ default: m.GovernancePage }))
);
const PolicyDetailPage = lazy(() =>
  import("./apps/governance/PolicyDetailPage").then((m) => ({ default: m.PolicyDetailPage }))
);
const PolicyFormPage = lazy(() =>
  import("./apps/governance/PolicyFormPage").then((m) => ({ default: m.PolicyFormPage }))
);
const PolicyVariablesPage = lazy(() =>
  import("./apps/governance/PolicyVariablesPage").then((m) => ({ default: m.PolicyVariablesPage }))
);
const WizardPage = lazy(() =>
  import("./apps/governance/WizardPage").then((m) => ({ default: m.WizardPage }))
);
const GovClientsPage = lazy(() =>
  import("./apps/governance/ClientsPage").then((m) => ({ default: m.ClientsPage }))
);
const GovClientDetailPage = lazy(() =>
  import("./apps/governance/ClientDetailPage").then((m) => ({ default: m.ClientDetailPage }))
);
const KreweWorksPage = lazy(() =>
  import("./apps/kreweworks/KreweWorksPage").then((m) => ({ default: m.KreweWorksPage }))
);
const MyWorkPage = lazy(() =>
  import("./apps/mywork/MyWorkPage").then((m) => ({ default: m.MyWorkPage }))
);
const KreweAimPage = lazy(() =>
  import("./apps/kreweaim/KreweAimPage").then((m) => ({ default: m.KreweAimPage }))
);
const AdvisorReviewPage = lazy(() =>
  import("./apps/kreweaim/AdvisorReviewPage").then((m) => ({ default: m.AdvisorReviewPage }))
);
const AiAdvisorPage = lazy(() =>
  import("./apps/kreweaim/AiAdvisorPage").then((m) => ({ default: m.AiAdvisorPage }))
);
const PublicAdvisorPage = lazy(() =>
  import("./apps/kreweaim/PublicAdvisorPage").then((m) => ({ default: m.PublicAdvisorPage }))
);
const KreweBenchmarkPage = lazy(() =>
  import("./apps/krewebenchmark/KreweBenchmarkPage").then((m) => ({ default: m.KreweBenchmarkPage }))
);
const AssembledPolicyPage = lazy(() =>
  import("./apps/governance/AssembledPolicyPage").then((m) => ({ default: m.AssembledPolicyPage }))
);

// Use dark theme by default (NOIT branding)
const theme = webDarkTheme;

/** Sends an old address to the same page at the app's own address, keeping the rest of the path and query. */
function MovedTo({ from, to }: { from: string; to: string }) {
  const { pathname, search, hash } = useLocation();
  return <Navigate to={`${to}${pathname.slice(from.length)}${search}${hash}`} replace />;
}

/** KreweGovernance home: NOIT staff get the policy library; a provisioned client goes to their own company. */
function GovernanceHome() {
  if (detectUserTenantContext().isMspAdmin) return <GovernancePage />;
  return (
    <ModuleGate module="krewegovernance">
      <Navigate to="/krewegovernance/clients" replace />
    </ModuleGate>
  );
}

/** The one page anyone can open without signing in: the public "Find the right AI" advisor. */
const PUBLIC_ADVISOR_PATH = /^\/app\/ai-advisor\/?$/;

function App() {
  if (PUBLIC_ADVISOR_PATH.test(window.location.pathname)) {
    return (
      <FluentProvider theme={theme} style={{ minHeight: "100vh" }}>
        <ErrorBoundary>
          <BrowserRouter basename="/app">
            <Suspense fallback={null}>
              <PublicAdvisorPage />
            </Suspense>
          </BrowserRouter>
        </ErrorBoundary>
      </FluentProvider>
    );
  }
  return (
    <FluentProvider theme={theme} style={{ height: "100vh" }}>
      <ErrorBoundary>
      <AuthProvider>
        <RequireAuth>
          <TenantProvider>
          <BrowserRouter basename="/app">
            <Routes>
              <Route element={<AppShell />}>
                {/* MSP-admin-only landing, and where sign-in returns. Clients are redirected to the directory. */}
                <Route path="/kreweconnect" element={<MspAdminRoute redirect><DashboardPage /></MspAdminRoute>} />
                {/* KreweConnect — available to clients (their own tenant only). */}
                <Route path="/kreweconnect/directory" element={<DirectoryPage />} />
                <Route path="/kreweconnect/directory/:id" element={<EmployeeDetailPage />} />
                <Route path="/kreweconnect/org-chart" element={<OrgChartPage />} />
                <Route path="/kreweconnect/my-work" element={<MyWorkPage />} />
                {/* KreweReview: every client sees it in the menu; reading needs NOIT to
                    provision them (KREWEREVIEW_CLIENT_ACCESS), writing is NOIT only. */}
                <Route element={<CompactArea><Outlet /></CompactArea>}>
                  <Route path="/krewereview" element={<ModuleGate module="krewereview"><ContractsPage /></ModuleGate>} />
                  <Route path="/krewereview/all" element={<ModuleGate module="krewereview"><ContractListPage /></ModuleGate>} />
                  <Route path="/krewereview/new" element={<MspAdminRoute area="KreweReview"><ContractFormPage mode="new" /></MspAdminRoute>} />
                  <Route path="/krewereview/renewals" element={<ModuleGate module="krewereview"><RenewalsPage /></ModuleGate>} />
                  <Route path="/krewereview/lists" element={<MspAdminRoute area="KreweReview"><PicklistsPage /></MspAdminRoute>} />
                  <Route path="/krewereview/:tenantId/:id" element={<ModuleGate module="krewereview"><ContractDetailPage /></ModuleGate>} />
                  <Route path="/krewereview/:tenantId/:id/edit" element={<MspAdminRoute area="KreweReview"><ContractFormPage mode="edit" /></MspAdminRoute>} />
                  <Route path="/krewereview/:tenantId/:id/renew" element={<MspAdminRoute area="KreweReview"><ContractFormPage mode="renew" /></MspAdminRoute>} />
                  <Route path="/krewereview/:tenantId/:id/amend" element={<MspAdminRoute area="KreweReview"><ContractFormPage mode="amend" /></MspAdminRoute>} />
                </Route>
                <Route path="/settings" element={<MspAdminRoute area="Settings"><SettingsPage /></MspAdminRoute>} />
                {/* KreweGovernance: library management is MSP-only; the wizard, client
                    profile and assembled viewer open for a client the governance API has
                    provisioned (it scopes them to the caller's own company). */}
                <Route path="/krewegovernance" element={<GovernanceHome />} />
                <Route path="/krewegovernance/policies/new" element={<MspAdminRoute area="KREWE Governance"><PolicyFormPage /></MspAdminRoute>} />
                <Route path="/krewegovernance/policies/:id" element={<MspAdminRoute area="KREWE Governance"><PolicyDetailPage /></MspAdminRoute>} />
                <Route path="/krewegovernance/policies/:id/edit" element={<MspAdminRoute area="KREWE Governance"><PolicyFormPage /></MspAdminRoute>} />
                <Route path="/krewegovernance/policies/:id/variables" element={<MspAdminRoute area="KREWE Governance"><PolicyVariablesPage /></MspAdminRoute>} />
                <Route path="/krewegovernance/policies/:id/wizard" element={<ModuleGate module="krewegovernance"><WizardPage /></ModuleGate>} />
                <Route path="/krewegovernance/clients" element={<ModuleGate module="krewegovernance"><GovClientsPage /></ModuleGate>} />
                <Route path="/krewegovernance/clients/:id" element={<ModuleGate module="krewegovernance"><GovClientDetailPage /></ModuleGate>} />
                <Route path="/krewegovernance/assembled/:id" element={<ModuleGate module="krewegovernance"><AssembledPolicyPage /></ModuleGate>} />
                <Route path="/kreweworks" element={<KreweWorksPage />} />
                {/* KreweAIM — client-reachable; members are scoped to the caller. */}
                <Route path="/kreweaim" element={<KreweAimPage />} />
                {/* The KreweAIM Advisor: open to every signed-in person; runs in the browser and stores nothing. */}
                <Route path="/kreweaim/advisor" element={<AiAdvisorPage />} />
                {/* Advisor activity across every company: NOIT staff only (the API refuses anyone else too). */}
                <Route path="/kreweaim/advisor/review" element={<MspAdminRoute area="Advisor activity"><AdvisorReviewPage /></MspAdminRoute>} />
                {/* KreweBenchmark — client-reachable by invitation only; the API decides from the caller's token. */}
                <Route path="/krewebenchmark" element={<KreweBenchmarkPage />} />
              </Route>
              {/* Each app has its own address. Links from before that keep working. */}
              <Route path="/kreweconnect/kreweaim" element={<MovedTo from="/kreweconnect/kreweaim" to="/kreweaim" />} />
              <Route path="/kreweconnect/contracts/*" element={<MovedTo from="/kreweconnect/contracts" to="/krewereview" />} />
              <Route path="/kreweconnect/governance/*" element={<MovedTo from="/kreweconnect/governance" to="/krewegovernance" />} />
              <Route path="/kreweconnect/kreweworks" element={<MovedTo from="/kreweconnect/kreweworks" to="/kreweworks" />} />
              <Route path="/kreweconnect/settings" element={<MovedTo from="/kreweconnect/settings" to="/settings" />} />
              <Route path="*" element={<Navigate to="/kreweconnect" replace />} />
            </Routes>
          </BrowserRouter>
          </TenantProvider>
        </RequireAuth>
      </AuthProvider>
      </ErrorBoundary>
    </FluentProvider>
  );
}

export default App;
