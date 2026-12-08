import { useEffect } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ShieldAlert } from 'lucide-react';
import { realtimeClient } from '@/lib/realtimeClient';
import { useRmsStore } from '@/stores/useRmsStore';
import { ToastProvider } from '@/components/ui/ToastProvider';
import { AppShell } from '@/components/layout/AppShell';
import { LoginPage } from '@/features/auth/LoginPage';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { TablesPage } from '@/features/tables/TablesPage';
import { PosPage } from '@/features/pos/PosPage';
import { OrdersPage } from '@/features/orders/OrdersPage';
import { KitchenPage } from '@/features/kitchen/KitchenPage';
import { QrOrderPage } from '@/features/qr/QrOrderPage';
import { EmployeesPage } from '@/features/employees/EmployeesPage';
import { MenuManagementPage } from '@/features/menu/MenuManagementPage';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { ModuleWorkspacePage } from '@/features/phases/ModuleWorkspacePage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 10_000,
    },
  },
});

function PermissionRoute({
  anyOf,
  children,
}: {
  anyOf?: string[];
  children: React.ReactNode;
}) {
  const permissions = useRmsStore((s) => s.permissions);
  if (!anyOf || anyOf.length === 0) return <>{children}</>;
  const allowed = anyOf.some((code) => permissions.includes(code));
  if (!allowed) {
    return (
      <div className="flex flex-col items-center justify-center rounded-lg border border-[#501744]/20 bg-white p-12 text-center">
        <ShieldAlert className="h-9 w-9 text-[#501744]" />
        <h2 className="mt-3 text-lg font-semibold text-[#202A32]">Access Restricted</h2>
        <p className="mt-1 max-w-md text-xs text-[#202A32]/70">
          Your current role does not hold permission for this operational screen. Contact an
          Administrator to update role capabilities.
        </p>
      </div>
    );
  }
  return <>{children}</>;
}

function AuthenticatedApp() {
  const token = useRmsStore((s) => s.token);
  const serverUrl = useRmsStore((s) => s.serverUrl);
  const terminalCode = useRmsStore((s) => s.terminalCode);

  useEffect(() => {
    if (token) {
      realtimeClient.start(queryClient);
      return () => realtimeClient.stop();
    }
    realtimeClient.stop();
    return undefined;
  }, [token, serverUrl, terminalCode]);

  return (
    <HashRouter>
      <Routes>
        {/* Customer Table QR Route works independently over LAN or preview */}
        <Route path="/qr/:qrToken" element={<QrOrderPage />} />

        {!token ? (
          <Route path="*" element={<LoginPage />} />
        ) : (
          <Route element={<AppShell />}>
            <Route path="/" element={<DashboardPage />} />

            <Route
              path="/pos"
              element={
                <PermissionRoute anyOf={['pos:access', 'orders:create']}>
                  <PosPage />
                </PermissionRoute>
              }
            />

            <Route
              path="/tables"
              element={
                <PermissionRoute anyOf={['tables:view', 'sessions:view']}>
                  <TablesPage />
                </PermissionRoute>
              }
            />

            <Route
              path="/orders"
              element={
                <PermissionRoute anyOf={['orders:view']}>
                  <OrdersPage />
                </PermissionRoute>
              }
            />

            <Route
              path="/kitchen"
              element={
                <PermissionRoute anyOf={['kitchen:view']}>
                  <KitchenPage />
                </PermissionRoute>
              }
            />

            <Route
              path="/menu"
              element={
                <PermissionRoute
                  anyOf={[
                    'menu:view',
                    'menu:create',
                    'menu:edit',
                    'menu:update_price',
                    'menu:archive',
                    'menu:toggle_availability',
                    'menu:manage_categories',
                    'menu:manage',
                  ]}
                >
                  <MenuManagementPage />
                </PermissionRoute>
              }
            />

            <Route
              path="/inventory"
              element={
                <PermissionRoute anyOf={['inventory:view']}>
                  <ModuleWorkspacePage
                    title="Inventory & Recipe Management"
                    phase="Phase 4"
                    metricKey="inventory"
                    summaryText="Ingredient stock ledger, expiry alerts, wastage tracking, and idempotent recipe consumption."
                    workflowItems={[
                      'Normalized unit measurements & low-stock alerts',
                      'Dish recipes linking menu items & variants to ingredients',
                      'Idempotent consumption ledger keyed by order revision',
                      'Audited wastage & manual stock adjustments',
                    ]}
                  />
                </PermissionRoute>
              }
            />

            <Route
              path="/purchases"
              element={
                <PermissionRoute anyOf={['purchasing:view']}>
                  <ModuleWorkspacePage
                    title="Suppliers & Purchase Orders"
                    phase="Phase 4"
                    metricKey="inventory"
                    summaryText="Supplier profiles, purchase orders, partial Goods Receipts (GRN), and payments."
                    workflowItems={[
                      'Supplier directory, GSTIN & payment terms',
                      'PO creation and partial Goods Received verification',
                      'Discrepancy logging between ordered vs. received quantities',
                      'Inventory increments strictly on verified GRN commit',
                    ]}
                  />
                </PermissionRoute>
              }
            />

            <Route
              path="/employees"
              element={
                <PermissionRoute anyOf={['employees:view', 'employees:manage_roles']}>
                  <EmployeesPage />
                </PermissionRoute>
              }
            />

            <Route
              path="/reports"
              element={
                <PermissionRoute anyOf={['reports:operational', 'reports:financial']}>
                  <ModuleWorkspacePage
                    title="Operational & Financial Reports"
                    phase="Phase 5"
                    metricKey="reports"
                    summaryText="Real-transaction GST, sales trends, recipe profitability, and cashier closing reports."
                    workflowItems={[
                      'Daily/Weekly/Custom gross vs net sales, discounts & refunds',
                      'Best/least selling dishes & category profitability',
                      'Kitchen prep timing, table turnover & peak hour analytics',
                      'Payment method breakdown, inventory valuation & shift closing',
                    ]}
                  />
                </PermissionRoute>
              }
            />

            <Route
              path="/settings"
              element={
                <PermissionRoute anyOf={['settings:view', 'backup:view']}>
                  <SettingsPage />
                </PermissionRoute>
              }
            />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        )}
      </Routes>
    </HashRouter>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthenticatedApp />
      </ToastProvider>
    </QueryClientProvider>
  );
}
