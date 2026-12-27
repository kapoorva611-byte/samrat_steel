import { Navigate, Route, Routes } from "react-router-dom";
import ProtectedRoute from "./components/ProtectedRoute";
import LoginPage from "./pages/LoginPage";
import DashboardPage from "./pages/DashboardPage";
import RequirePermission from "./components/RequirePermission";
import Layout from "./components/Layout";
import { lazy, Suspense } from "react";
import { Loading } from "./components/ui";
const SalesPage=lazy(()=>import("./sales/SalesPage"));
const ReceiptsPage = lazy(()=>import("./pages/ReceiptsPage"));
const ProductsPage = lazy(()=>import("./pages/ProductsPage"));
const StockPage = lazy(()=>import("./pages/StockPage"));
const StockActionsPage = lazy(()=>import("./pages/StockActionsPage"));
const MovementsPage = lazy(()=>import("./pages/MovementsPage"));
const AccountPage = lazy(()=>import("./pages/AccountPage"));
const StockRequestsPage = lazy(()=>import("./pages/StockRequestsPage"));
const CustomerDisplay = lazy(()=>import("./pages/CustomerDisplay"));
const SuggestedPurchases = lazy(()=>import("./pages/SuggestedPurchases"));
const SlowStock = lazy(()=>import("./pages/SlowStock"));

const PurchasesPage = lazy(() => import("./pages/PurchasesPage"));
const SupplierProfilePage = lazy(() => import("./pages/SupplierProfilePage"));
const StaffPage = lazy(() => import("./pages/StaffPage"));
const ProductFormPage = lazy(() => import("./pages/ProductFormPage"));
const ProductEditPage = lazy(() => import("./pages/ProductEditPage"));
const GodownsPage = lazy(() => import("./pages/GodownsPage"));
const CatalogueImportsPage = lazy(() => import("./pages/CatalogueImportsPage"));

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<ProtectedRoute />}>
        <Route element={<RequirePermission permission="catalogue.view" />}>
          <Route path="/display/:id" element={<Suspense fallback={<Loading/>}><CustomerDisplay/></Suspense>}/>
        </Route>
        <Route element={<Layout />}>
          <Route path="/" element={<DashboardPage />} />
          <Route element={<RequirePermission permission="sales.use" />}>
            <Route path="/sales/*" element={<SalesPage />} />
          </Route>
          <Route element={<RequirePermission permission="catalogue.view" />}>
            <Route path="/products" element={<ProductsPage />} />
          </Route>
          <Route element={<RequirePermission permission="catalogue.manage" />}>
            <Route path="/products/new" element={<ProductFormPage />} />
            <Route path="/products/:id/edit" element={<ProductEditPage />} />
            <Route path="/catalogue/imports" element={<CatalogueImportsPage />} />
          </Route>
          <Route element={<RequirePermission permission="stock.view" />}>
            <Route path="/stock" element={<StockPage />} />
            <Route path="/movements" element={<MovementsPage />} />
          </Route>
          <Route path="/stock/actions" element={<StockActionsPage />} />
          <Route path="/stock/requests" element={<StockRequestsPage />} />
          <Route element={<RequirePermission permission="purchases.manage" />}>
            <Route path="/purchases" element={<PurchasesPage />} />
            <Route path="/suppliers" element={<PurchasesPage suppliersOnly />} />
            <Route path="/suppliers/:id" element={<SupplierProfilePage />} />
          </Route>
          <Route element={<RequirePermission permission="stock.request" />}>
            <Route path="/receive" element={<ReceiptsPage view="receive"/>}/>
            <Route path="/submissions" element={<ReceiptsPage view="history"/>}/>
          </Route>
          <Route element={<RequirePermission permission="stock.manage" />}>
            <Route path="/reports/slow" element={<SlowStock/>}/>
            <Route element={<RequirePermission permission="purchases.manage" />}>
              <Route path="/purchases/suggested" element={<SuggestedPurchases/>}/>
            </Route>
            <Route path="/approvals" element={<ReceiptsPage view="approve"/>}/>
          </Route>
          <Route element={<RequirePermission permission="godowns.manage" />}>
            <Route path="/godowns" element={<GodownsPage />} />
          </Route>
          <Route path="/account" element={<AccountPage />} />
          <Route element={<RequirePermission permission="users.manage" />}>
            <Route path="/staff" element={<StaffPage />} />
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
