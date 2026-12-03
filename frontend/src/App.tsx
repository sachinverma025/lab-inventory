import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./lib/auth";
import { Spinner } from "./components/ui";
import { Layout } from "./components/Layout";
import { LoginPage, SetupPage, ForcePasswordPage } from "./pages/Auth";
import { DashboardPage } from "./pages/Dashboard";
import { InventoryPage } from "./pages/Inventory";
import { ItemPage } from "./pages/Item";
import { TransactionsPage } from "./pages/Transactions";
import { BomsPage, BomPage } from "./pages/Boms";
import { ShortagesPage } from "./pages/Shortages";
import { VendorsPage } from "./pages/Vendors";
import { PurchaseOrdersPage, PurchaseOrderPage } from "./pages/PurchaseOrders";
import { CodingPage } from "./pages/Coding";
import { LabelsPage } from "./pages/Labels";
import { DataPage } from "./pages/Data";
import { UsersPage } from "./pages/Users";
import { AuditPage } from "./pages/Audit";
import { SettingsPage } from "./pages/Settings";
import { ProfilePage } from "./pages/Profile";
import { ScanPage } from "./pages/Scan";

/**
 * Three gates, in order:
 *  1. Brand-new install -> the one-time setup wizard (creates the first admin).
 *  2. Not logged in     -> login page.
 *  3. Temporary password -> must choose their own before anything else.
 */
export function App() {
  const { status, user, loading, can } = useAuth();
  if (loading || !status) return <Spinner label="Starting…" />;
  if (status.needs_setup) return <SetupPage />;
  if (!user) return <LoginPage />;
  if (user.must_change_password) return <ForcePasswordPage />;

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<DashboardPage />} />
        <Route path="items" element={<InventoryPage />} />
        <Route path="items/:code" element={<ItemPage />} />
        <Route path="transactions" element={<TransactionsPage />} />
        <Route path="scan" element={<ScanPage />} />
        <Route path="boms" element={<BomsPage />} />
        <Route path="boms/:id" element={<BomPage />} />
        <Route path="shortages" element={<ShortagesPage />} />
        <Route path="vendors" element={<VendorsPage />} />
        <Route path="purchase-orders" element={<PurchaseOrdersPage />} />
        <Route path="purchase-orders/:id" element={<PurchaseOrderPage />} />
        <Route path="coding" element={<CodingPage />} />
        <Route path="labels" element={<LabelsPage />} />
        <Route path="data" element={<DataPage />} />
        <Route path="profile" element={<ProfilePage />} />
        {can("admin") && (
          <>
            <Route path="users" element={<UsersPage />} />
            <Route path="audit" element={<AuditPage />} />
            <Route path="settings" element={<SettingsPage />} />
          </>
        )}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
