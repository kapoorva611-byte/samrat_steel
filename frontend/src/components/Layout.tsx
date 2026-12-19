import { Link, NavLink, Outlet } from "react-router-dom";
import { ArrowLeftRight, History, LayoutDashboard, LogOut, Package, Users, Warehouse } from "lucide-react";
import { useAuth } from "../auth";

const links = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, any: [] as string[] },
  { to: "/products", label: "Products", icon: Package, any: ["catalogue.view"] },
  { to: "/stock", label: "Stock by godown", icon: Warehouse, any: ["stock.view"] },
  { to: "/stock/actions", label: "Receive / Transfer", icon: ArrowLeftRight, any: ["stock.receive", "stock.transfer", "stock.adjust"] },
  { to: "/movements", label: "Movement history", icon: History, any: ["stock.view"] },
  { to: "/staff", label: "Staff", icon: Users, any: ["users.manage"] },
];

export default function Layout() {
  const { user, logout, can } = useAuth();
  const visible = links.filter((link) => link.any.length === 0 || link.any.some(can));
  return <div className="flex min-h-screen bg-gray-50">
    <aside className="hidden w-60 shrink-0 flex-col bg-green-900 p-4 text-green-50 md:flex">
      <div className="mb-8 px-2"><p className="text-lg font-bold">Samrat Steel</p><p className="text-xs text-green-200">Darbhanga, Bihar</p></div>
      <nav className="flex flex-col gap-1">{visible.map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} end className={({ isActive }) => `flex items-center gap-3 rounded-lg px-3 py-2 text-sm ${isActive ? "bg-green-700 font-medium" : "hover:bg-green-800"}`}><Icon size={18}/>{label}</NavLink>)}</nav>
    </aside>
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex items-center justify-between border-b bg-white px-6 py-3"><span className="text-sm font-semibold text-green-900 md:hidden">Samrat Steel</span><span className="hidden text-sm text-gray-500 md:inline">Admin portal</span><div className="flex items-center gap-4"><span className="text-sm font-medium text-gray-700">{user?.name}</span><Link to="/account" className="text-sm text-gray-600 hover:text-gray-900">Change password</Link><button onClick={() => void logout()} className="flex items-center gap-1 text-sm text-gray-600 hover:text-gray-900"><LogOut size={16}/>Log out</button></div></header>
      <nav className="flex gap-2 overflow-x-auto border-b bg-white px-4 py-2 md:hidden">{visible.map(({ to, label }) => <NavLink key={to} to={to} end className={({ isActive }) => `whitespace-nowrap rounded-full px-3 py-1 text-sm ${isActive ? "bg-green-700 text-white" : "bg-gray-100 text-gray-700"}`}>{label}</NavLink>)}</nav>
      <main className="p-6"><Outlet/></main>
    </div>
  </div>;
}
