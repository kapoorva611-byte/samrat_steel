import { NavLink, Link, Outlet } from "react-router-dom";
import { useState } from "react";
import { LayoutDashboard, Package, Warehouse, ArrowLeftRight, History, Users, KeyRound, LogOut, MapPin, FileText, FileSpreadsheet, type LucideIcon } from "lucide-react";
import { useAuth } from "../auth";
import { ConfirmDialog } from "./Modal";

type NavItem = { to: string; label: string; icon: LucideIcon; any: string[] };
const sections: { title: string; items: NavItem[] }[] = [
  { title: "Overview", items: [{ to: "/", label: "Dashboard", icon: LayoutDashboard, any: [] }] },
  { title: "Catalogue", items: [{ to: "/products", label: "Products", icon: Package, any: ["catalogue.view"] }, { to: "/catalogue/imports", label: "Manufacturer imports", icon: FileSpreadsheet, any: ["catalogue.manage"] }] },
  { title: "Inventory", items: [
    { to: "/stock", label: "Stock overview", icon: Warehouse, any: ["stock.view"] },
    { to: "/godowns", label: "Godowns", icon: MapPin, any: ["godowns.manage"] },
    { to: "/stock/requests", label: "Stock requests", icon: History, any: ["stock.request", "stock.manage", "returns.record"] },
    { to: "/stock/actions", label: "Stock changes", icon: ArrowLeftRight, any: ["stock.manage", "stock.transfer"] },
    { to: "/purchases", label: "Purchases & receipts", icon: FileText, any: ["purchases.manage", "stock.request", "stock.manage"] },
    { to: "/movements", label: "Movement history", icon: History, any: ["stock.view"] },
  ] },
  { title: "Administration", items: [{ to: "/staff", label: "Staff accounts", icon: Users, any: ["users.manage"] }] },
];

export default function Layout() {
  const { user, logout, can } = useAuth();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const visibleSections = sections.map((section) => ({ ...section, items: section.items.filter((item) => item.any.length === 0 || item.any.some(can)) })).filter((section) => section.items.length > 0);
  const allItems = visibleSections.flatMap((section) => section.items);
  const today = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const initial = user?.name?.charAt(0).toUpperCase() ?? "?";

  return <div className="flex min-h-screen">
    <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col bg-green-900 text-green-50 md:flex">
      <div className="flex items-center gap-3 px-5 py-5"><div className="flex h-9 w-9 items-center justify-center rounded-lg bg-green-600 text-sm font-semibold text-white">SS</div><div><p className="font-semibold leading-tight">Samrat Steel</p><p className="text-xs text-green-300">Darbhanga, Bihar</p></div></div>
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-2">{visibleSections.map((section) => <div key={section.title}><p className="px-3 pb-1 text-xs font-medium text-green-300">{section.title}</p><div className="space-y-0.5">{section.items.map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} end className={({ isActive }) => `flex items-center gap-3 rounded-lg px-3 py-2 text-sm ${isActive ? "bg-green-800 font-medium text-white" : "text-green-100 hover:bg-green-800/60"}`}><Icon size={17}/>{label}</NavLink>)}</div></div>)}</nav>
      <div className="border-t border-green-800 p-3"><div className="flex items-center gap-3 px-2 py-2"><div className="flex h-8 w-8 items-center justify-center rounded-full bg-green-700 text-sm font-medium">{initial}</div><div className="min-w-0"><p className="truncate text-sm font-medium">{user?.name}</p><p className="text-xs text-green-300">{user?.role}</p></div></div><Link to="/account" className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-green-100 hover:bg-green-800/60"><KeyRound size={16}/>Change password</Link><button onClick={() => setConfirmOpen(true)} className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-green-100 hover:bg-green-800/60"><LogOut size={16}/>Log out</button></div>
    </aside>
    <div className="flex min-w-0 flex-1 flex-col"><header className="flex h-14 items-center justify-between border-b border-gray-200 bg-white px-6"><span className="font-semibold text-green-800 md:hidden">Samrat Steel</span><span className="hidden text-sm text-gray-500 md:inline">{today}</span><div className="flex items-center gap-3"><span className="hidden text-sm text-gray-700 sm:inline">{user?.name}</span><button onClick={() => setConfirmOpen(true)} className="text-sm text-gray-500 hover:text-gray-800 md:hidden">Log out</button></div></header>
      <nav className="flex gap-2 overflow-x-auto border-b border-gray-200 bg-white px-4 py-2 md:hidden">{allItems.map(({ to, label }) => <NavLink key={to} to={to} end className={({ isActive }) => `whitespace-nowrap rounded-md px-3 py-1 text-sm ${isActive ? "bg-green-700 text-white" : "bg-gray-100 text-gray-700"}`}>{label}</NavLink>)}</nav>
      <main className="mx-auto w-full max-w-7xl flex-1 p-6 lg:p-8"><Outlet/></main>
    </div>
    <ConfirmDialog open={confirmOpen} title="Log out?" message="You will need to sign in again to continue." confirmLabel="Log out" onConfirm={() => { setConfirmOpen(false); void logout(); }} onCancel={() => setConfirmOpen(false)} />
  </div>;
}
