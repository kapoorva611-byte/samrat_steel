import GlobalSearch from "./GlobalSearch";
import { usePreference } from "../cataloguePrefs";
import { Suspense } from "react";
import { Loading } from "./ui";
import BrandLogo from "./BrandLogo";
import { useText } from "../language";
import LanguageToggle from "./LanguageToggle";
import ThemeToggle from "./ThemeToggle";
import { NavLink, Link, Outlet, useLocation } from "react-router-dom";
import { useState } from "react";
import {
  LayoutDashboard, ShoppingCart, Receipt, NotebookPen, IndianRupee, ChartColumn,
  Package,
  FileUp,
  Warehouse,
  ArrowLeftRight,
  History,
  Users,
  KeyRound,
  LogOut,
  MapPin,
  FileText,
  ClipboardCheck,
  Truck,
  Undo2,
  Menu,
  X,
  Store,
  ListChecks,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "../auth";
import Modal, { ConfirmDialog } from "./Modal";

type NavItem = { to: string; label: string; icon: LucideIcon; any: string[] };
const sections: { title: string; items: NavItem[] }[] = [
  { title: "Home", items: [{ to: "/", label: "Dashboard", icon: LayoutDashboard, any: [] }] },
  {title:"Sales",items:[
    {to:"/sales/new",label:"Create bill",icon:ShoppingCart,any:["sales.use"]},
    {to:"/sales/quote",label:"Create quotation",icon:NotebookPen,any:["sales.use"]},
    {to:"/sales/history",label:"Sales history",icon:Receipt,any:["sales.use"]},
    {to:"/sales/quotes",label:"Quotations",icon:FileText,any:["sales.use"]},
    {to:"/sales/customers",label:"Customers · Khata",icon:Users,any:["sales.use"]},
    {to:"/sales/due",label:"Pending payments",icon:IndianRupee,any:["sales.use"]},
    {to:"/sales/daily",label:"Sales & collections",icon:ChartColumn,any:["sales.use"]},
  ]},
  {
    title: "Find items",
    items: [
      { to: "/products", label: "Products", icon: Package, any: ["catalogue.view"] },
      { to: "/catalogue/imports?pdf=1", label: "Upload catalogue", icon: FileUp, any: ["catalogue.manage"] },
    ],
  },
  {
    title: "Stock",
    items: [
      { to: "/stock", label: "Stock overview", icon: Warehouse, any: ["stock.view"] },
      { to: "/reports/slow", label: "Slow-moving stock", icon: History, any:["stock.manage"] },
      { to: "/movements", label: "Movement history", icon: History, any: ["stock.manage"] },
      { to: "/godowns", label: "Godowns & Showrooms", icon: MapPin, any: ["godowns.manage"] },
      {
        to: "/stock/requests",
        label: "Returns",
        icon: Undo2,
        any: ["stock.request", "stock.manage", "returns.record"],
      },
      {
        to: "/stock/actions",
        label: "Transfers",
        icon: ArrowLeftRight,
        any: ["stock.manage", "stock.transfer"],
      },
    ],
  },
  {
    title: "Purchases",
    items: [
      { to: "/purchases", label: "Purchase Invoices", icon: FileText, any: ["purchases.manage"] },
      { to: "/approvals", label: "Pending Approvals", icon: ClipboardCheck, any: ["stock.manage"] },
      { to: "/purchases/suggested", label: "Suggested purchases", icon: ListChecks, any:["purchases.manage"] },
      { to: "/suppliers", label: "Suppliers", icon: Store, any: ["purchases.manage"] },
      { to: "/receive", label: "Receive goods", icon: Truck, any: ["stock.request"] },
      { to: "/submissions", label: "My submissions", icon: ListChecks, any: ["stock.request"] },
    ],
  },
  { title: "Administration", items: [{ to: "/staff", label: "Users", icon: Users, any: ["users.manage"] }] },
];

export default function Layout() {
  const tr = useText();
  const { user, logout, can } = useAuth();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [collapsed, fold] = usePreference<string[]>("collapsed",[]);
  function toggle(title:string) {
    fold(collapsed.includes(title)?collapsed.filter(v=>v!==title):[...collapsed,title]);
  }
  const [menu, setMenu] = useState(false);
  const {pathname}=useLocation();
  const checkout=/^\/sales\/(new|quote|order)$/.test(pathname);
  const [compact,setCompact]=usePreference("small-sidebar",false);
  const shortcuts=["/",...(can("sales.use")?["/sales/new"]:[]),"/stock",can("stock.manage")?"/approvals":can("stock.request")?"/receive":"/stock/requests"];
  const titles:Record<string,string>={"/":"Home","/sales/new":"Bill","/stock":"Stock","/approvals":"Approvals","/receive":"Count","/stock/requests":"Returns"};
  const manager = can("stock.request") && !can("stock.manage");
  const labels: Record<string, string> = can("stock.manage")
    ? {}
    : manager
      ? { "/stock": tr("My Godown Stock") }
      : {
          "/products": tr("Search Products"),
          "/stock": tr("Stock Availability"),
          "/stock/requests": tr("Customer Returns"),
        };
  const visibleSections = sections
    .map((section) => ({
      ...section,
      items: section.items
        .filter(
          (item) =>
            !(item.to==="/sales/daily" && user?.role!=="Admin") &&
            !(can("stock.manage") && ["/receive", "/submissions"].includes(item.to)) &&
            !(item.to === "/purchases/suggested" && !can("stock.manage")),
        )
        .map((item) => ({ ...item, label: labels[item.to] ?? item.label }))
        .filter((item) => item.any.length === 0 || item.any.some(can)),
    }))
    .filter((section) => section.items.length > 0);

  const initial = user?.name?.charAt(0).toUpperCase() ?? "?";

  return (
    <div className="flex min-h-screen">
      <aside className={"app-sidebar sticky top-0 hidden h-dvh w-56 xl:w-64 shrink-0 flex-col bg-green-900 text-green-50 "+(compact?"":"lg:flex")}>
        <div className="px-5 py-5">
          <Link to="/" className="block rounded" aria-label="Samrat Steel">
            <BrandLogo tone="white" className="block w-full" />
          </Link>
          <p className="mt-2 text-xs text-green-300">{tr("Darbhanga, Bihar")}</p>
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-2">
          {visibleSections.map((section) => (
            <div key={section.title}>
              <button className="flex min-h-10 w-full items-center justify-between px-3 pb-1 text-xs font-semibold uppercase tracking-widest text-green-200" aria-expanded={!collapsed.includes(section.title)} onClick={()=>toggle(section.title)}>
                  {tr(section.title)} <span aria-hidden>{collapsed.includes(section.title)?"+":"−"}</span>
                </button>
              <div className="space-y-0.5">
                {!collapsed.includes(section.title) && section.items.map(({ to, label, icon: Icon }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end
                    className={({ isActive }) =>
                      `flex items-center gap-3 rounded-lg px-3 py-2.5 text-[15px] ${isActive ? "bg-white font-semibold text-green-900" : "text-green-100 hover:bg-green-800/60"}`
                    }
                  >
                    <Icon size={19} />
                    {tr(label)}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>
        <div className="border-t border-green-800 p-3">
          <div className="flex items-center gap-3 px-2 py-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-green-700 text-sm font-medium">
              {initial}
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{user?.name}</p>
              <p className="text-xs text-green-300">{tr(user?.role ?? "")}</p>
            </div>
          </div>
          <Link
            to="/account"
            className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-green-100 hover:bg-green-800/60"
          >
            <KeyRound size={16} />
            {tr("Change password")}
          </Link>
          <button
            onClick={() => setConfirmOpen(true)}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-green-100 hover:bg-green-800/60"
          >
            <LogOut size={16} />
            {tr("Log out")}
          </button>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="app-topbar flex min-h-16 flex-wrap gap-2 items-center justify-between border-b border-gray-200 bg-white px-2 md:px-5">
          <button className="hidden size-11 items-center justify-center rounded-lg border border-gray-200 lg:flex" aria-expanded={!compact} aria-label={tr("Toggle sidebar")} onClick={()=>setCompact(!compact)}><Menu size={20}/></button>
          <Link to="/" className="flex min-h-11 min-w-11 items-center justify-center rounded lg:hidden" aria-label="Samrat Steel">
            <BrandLogo compact className="block w-10 min-[480px]:hidden" />
            <BrandLogo className="hidden w-44 min-[480px]:block" />
          </Link>
          {can("catalogue.view") && !user?.mustChangePassword && !checkout && <GlobalSearch/>}
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden text-sm font-medium xl:inline">
              {user?.name} · {tr(user?.role ?? "")}
            </span>
            <span className="hidden text-sm text-green-800 lg:inline">● {tr("Online")}</span>
            <LanguageToggle />
            <ThemeToggle />
            <button
              onClick={() => setMenu(true)}
              className="flex min-h-11 items-center gap-1 rounded-lg bg-green-700 px-2 font-medium text-white lg:hidden"
            >
              <Menu size={20} />
              {tr("Menu")}
            </button>
          </div>
        </header>
        <Modal open={menu} onClose={() => setMenu(false)} title={tr("Menu")}>
          <button
            aria-label={tr("Close menu")}
            className="absolute right-4 top-4 p-2"
            onClick={() => setMenu(false)}
          >
            <X />
          </button>
          <nav className="space-y-3">
            {visibleSections.map((section) => (
              <div key={section.title}>
                <button className="flex min-h-10 w-full items-center justify-between mb-1 text-xs font-semibold uppercase tracking-widest text-gray-500" aria-expanded={!collapsed.includes(section.title)} onClick={()=>toggle(section.title)}>
                  {tr(section.title)} <span aria-hidden>{collapsed.includes(section.title)?"+":"−"}</span>
                </button>
                {!collapsed.includes(section.title) && section.items.map(({ to, label, icon: Icon }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end
                    onClick={() => setMenu(false)}
                    className={({ isActive }) =>
                      "flex min-h-12 items-center gap-3 rounded-lg px-3 font-medium " +
                      (isActive ? "bg-green-100 text-green-800" : "")
                    }
                  >
                    <Icon size={21} />
                    {tr(label)}
                  </NavLink>
                ))}
              </div>
            ))}
          </nav>
          <div className="mt-3 border-t border-gray-200 pt-3">
            <p>
              {user?.name} · {tr(user?.role ?? "")}
            </p>
            <Link to="/account" onClick={() => setMenu(false)} className="my-4 flex items-center gap-3">
              <KeyRound size={18} />
              {tr("Change password")}
            </Link>
            <button
              className="flex items-center gap-3 text-red-700"
              onClick={() => {
                setMenu(false);
                setConfirmOpen(true);
              }}
            >
              <LogOut size={18} />
              {tr("Log out")}
            </button>
          </div>
        </Modal>
        <main className={"mx-auto w-full min-w-0 flex-1 px-3 py-4 sm:px-5 lg:py-5 xl:px-7 "+(checkout?"max-w-[1550px] billing":"max-w-7xl")}>
          <BrandLogo tone="print" className="mb-5 hidden w-52 print:block" />
          <Suspense fallback={<Loading />}><Outlet /></Suspense>
        </main>
        {!user?.mustChangePassword&&<nav className="phone-nav fixed inset-x-0 bottom-0 z-30 flex border-t border-gray-200 bg-white lg:hidden print:hidden" aria-label={tr("Quick navigation")}>
          {shortcuts.map(path=>{
            const item=visibleSections.flatMap(section=>section.items).find(item=>item.to===path);
            if(!item)return null;
            return <NavLink end key={path} to={path} className={({isActive})=>"flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-xs font-medium "+(isActive?"bg-green-50 text-green-800":"text-gray-600")}><item.icon size={19}/>{tr(titles[path])}</NavLink>
          })}
        </nav>}
      </div>
      <ConfirmDialog
        open={confirmOpen}
        title={tr("Log out?")}
        message="You will need to sign in again to continue."
        confirmLabel="Log out"
        onConfirm={() => {
          setConfirmOpen(false);
          void logout();
        }}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
