import ReceiptsPage from "./pages/ReceiptsPage";
import { Navigate, Route, Routes } from "react-router-dom";
import ProtectedRoute from "./components/ProtectedRoute";
import LoginPage from "./pages/LoginPage";
import DashboardPage from "./pages/DashboardPage";
import ProductsPage from "./pages/ProductsPage";
import ProductFormPage from "./pages/ProductFormPage";
import StockPage from "./pages/StockPage";
import StockActionsPage from "./pages/StockActionsPage";
import MovementsPage from "./pages/MovementsPage";
import RequirePermission from "./components/RequirePermission";
import Layout from "./components/Layout";
import ProductEditPage from "./pages/ProductEditPage";
import StaffPage from "./pages/StaffPage";
import AccountPage from "./pages/AccountPage";
import GodownsPage from "./pages/GodownsPage";
import StockRequestsPage from "./pages/StockRequestsPage";
import PurchasesPage from "./pages/PurchasesPage";
import {lazy,Suspense} from "react";
const CatalogueImportsPage=lazy(()=>import("./pages/CatalogueImportsPage"));
import SupplierProfilePage from "./pages/SupplierProfilePage";

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<ProtectedRoute />}>
        <Route element={<Layout />}>
          <Route path="/" element={<DashboardPage />} />
          <Route element={<RequirePermission permission="catalogue.view" />}>
            <Route path="/products" element={<ProductsPage />} />
          </Route>
          <Route element={<RequirePermission permission="catalogue.manage" />}>
            <Route path="/products/new" element={<ProductFormPage />} />
            <Route path="/products/:id/edit" element={<ProductEditPage />} />
            <Route path="/catalogue/imports" element={<Suspense fallback={<p>Loading catalogue…</p>}><CatalogueImportsPage /></Suspense>} />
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
