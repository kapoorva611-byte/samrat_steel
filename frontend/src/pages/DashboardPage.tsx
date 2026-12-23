import { BestSellers } from "../components/BestSellers";
import { useText } from "../language";
import { ArrowLeftRight, ClipboardCheck, FilePlus2, Search, PackageSearch, Undo2, Truck, ChevronRight, ListChecks, type LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useAuth } from "../auth";
import { formatDate, variantLabel } from "../format";
import type { Summary } from "../types";
import { Card, EmptyState, ErrorText, Loading, PageHeader, ReasonBadge } from "../components/ui";

function Shortcut({to,label,icon:Icon}:{to:string;label:string;icon:LucideIcon}){
  const tr = useText();
  return <Link to={to} className="flex min-h-20 items-center gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3 shadow-sm hover:border-green-400 hover:bg-green-50">
    <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-green-50 text-green-700"><Icon size={24}/></span>
    <span className="flex-1 text-lg font-semibold text-gray-900">{tr(label)}</span><ChevronRight className="text-green-600" size={20}/>
  </Link>
}

type Operations = {
  requests:number; receipts:number; outgoing:number; incoming:number; deliveries:number; backup:string|null;
  arrivals:{id:number; createdAt:string; quantityChange:number; godown:{name:string}; variant:{sku:string; product:{name:string}}}[];
};

function Stat({ label, value, warn, to }: { label:string; value:number; warn?:boolean; to?:string }) {
  const tr=useText();
  const content = <><p className="text-sm text-gray-600">{tr(label)}</p>
    <p className={"text-2xl font-semibold "+(warn?"text-amber-700":"text-gray-900")}>{value.toLocaleString("en-IN")}</p></>;
  return to ? <Link to={to} className="px-5 py-4 hover:bg-green-50">{content}</Link> : <div className="px-5 py-4">{content}</div>;
}

function DailyActions(){
  const {can}=useAuth();
  const tr=useText();
  const admin=can("stock.manage");
  const client=useQueryClient();
  const {data,error,dataUpdatedAt,isFetching}=useQuery({
    queryKey:["dashboard","operations"], queryFn:()=>api<Operations>("/dashboard/operations"), enabled:can("stock.view"), staleTime:15000,
  });
  const count=(label:string,n?:number)=>tr(label)+(n===undefined?"":" ("+n+")");
  return <>
    <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {!admin && can("stock.request") && <Shortcut to="/receive" label={count("Receive goods",data?.deliveries)} icon={Truck}/>}
      {!admin && !can("stock.request") && can("catalogue.view") && <Shortcut to="/products" label="Find products" icon={Search}/>}
      {can("stock.view") && <Shortcut to="/stock" label="Check stock" icon={PackageSearch}/>}
      {can("purchases.manage") && <Shortcut to="/purchases" label="Purchase Invoice" icon={FilePlus2}/>}
      {admin && <Shortcut to="/approvals" label={count("Pending Approvals",data?.receipts)} icon={ClipboardCheck}/>}
      {admin && <Shortcut to="/stock/requests" label={count("Returns and stock approvals",data?.requests)} icon={ListChecks}/>}
      {!admin && can("stock.transfer") && <Shortcut to="/stock/actions" label="Move stock" icon={ArrowLeftRight}/>}
      {!admin && can("returns.record") && <Shortcut to="/stock/requests" label="Customer returns" icon={Undo2}/>}
      {!admin && can("stock.request") && <Shortcut to="/submissions" label="My submissions" icon={ListChecks}/>}
    </div>
    <ErrorText error={error}/>
    {data && !!(data.outgoing || data.incoming) && <Link to="/stock/actions" className="mb-4 block rounded-xl bg-amber-50 p-4 font-semibold text-amber-900">
      {count("Awaiting dispatch",data.outgoing)} · {count("Incoming transfers",data.incoming)} →
    </Link>}
    {!!data?.arrivals.length && <Card className="mb-4">
      <h2 className="font-semibold">{tr("Recent arrivals")}</h2>
      {data.arrivals.map(a=><div key={a.id} className="flex justify-between gap-2 border-b border-gray-100 py-2">
        <div>{a.variant.product.name} · {a.variant.sku}<p className="text-sm text-gray-600">{a.godown.name} · {formatDate(a.createdAt)}</p></div>
        <strong className="text-green-800">+{a.quantityChange}</strong>
      </div>)}
    </Card>}
    {can("stock.view") && <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm text-gray-600">
      <span>{dataUpdatedAt>0 && tr("Updated")+" "+formatDate(new Date(dataUpdatedAt).toISOString())}</span>
      {admin && data?.backup && <span>{tr("Last backup")} · {formatDate(data.backup)}</span>}
      <button className="min-h-11 font-semibold underline" disabled={isFetching} onClick={()=>client.invalidateQueries({queryKey:["dashboard"]})}>{tr("Refresh")}</button>
    </div>}
  </>;
}

export default function DashboardPage() {
  const tr = useText();
  const { user, can } = useAuth(); const allowed = can("dashboard.view");
  const { data, isLoading, error } = useQuery({ queryKey: ["dashboard"], queryFn: () => api<Summary>("/dashboard/summary"), enabled: allowed, staleTime:15000 });
  if(!allowed) return <><PageHeader title={tr("Welcome")+", "+user?.name}/><DailyActions/></>;
  if(isLoading || error || !data) return <><DailyActions/>{isLoading && <Loading/>}<ErrorText error={error}/></>;
  const stock = can("stock.view") ? "/stock" : undefined;
  const products = can("catalogue.view") ? "/products" : undefined;
  const maxUnits = Math.max(1, ...data.stockByGodown.map((g) => g.units));
  const maxCategoryUnits = Math.max(1, ...data.stockByCategory.map((category) => category.units));
  return <div><PageHeader title={tr("Dashboard")}/>
    <DailyActions/>
    <div className="grid grid-cols-2 divide-gray-200 rounded-xl border border-gray-200 bg-white lg:grid-cols-4">
      <Stat label="Products" value={data.productCount} to={products}/>
      <Stat label="Variants" value={data.variantCount} to={products}/>
      <Stat label="Units in stock" value={data.totalUnits} to={stock}/>
      <Stat label="Below reorder level" value={data.lowStock.length} warn={data.lowStock.length>0} to={stock && "/stock?status=low"}/>
    </div>
    <Card className="mt-6"><h2 className="mb-4 font-semibold text-gray-900">{tr("Recent activity")}</h2>{data.recentMovements.length === 0 ? <EmptyState title={tr("No stock movements yet")} hint="Receive stock to see activity here."/> : <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-gray-500"><tr><th>{tr("When")}</th><th>{tr("Product")}</th><th>{tr("Godown")}</th><th>{tr("Type")}</th><th>{tr("By")}</th><th className="text-right">{tr("Change")}</th></tr></thead><tbody>{data.recentMovements.map((m) => <tr key={m.id} className="border-t border-gray-100"><td className="whitespace-nowrap py-2.5 pr-4 text-gray-600">{formatDate(m.createdAt)}</td><td className="py-2.5 pr-4"><span className="font-medium text-gray-800">{m.product}</span><span className="ml-2 text-xs text-gray-500">{m.sku}</span></td><td className="py-2.5 pr-4">{m.godown}</td><td className="py-2.5 pr-4"><ReasonBadge reason={m.reason}/></td><td className="py-2.5 pr-4">{m.createdBy?.name ?? "—"}</td><td className={`py-2.5 text-right font-medium ${m.quantityChange > 0 ? "text-green-700" : "text-red-700"}`}>{m.quantityChange > 0 ? "+" : ""}{m.quantityChange}</td></tr>)}</tbody></table></div>}</Card>
    <BestSellers />
    {data.totalUnits>0 && <>
    <Card className="mt-6"><h2 className="font-semibold text-gray-900">{tr("Stock by category")}</h2><p className="mb-4 text-sm text-gray-500">{tr("Units across active products and variants in each category.")}</p>{data.stockByCategory.length === 0 ? <EmptyState title={tr("No categories yet")} hint="Add categories to group your stock."/> : <ul className="space-y-4">{data.stockByCategory.map((category) => <li key={category.categoryId}><div className="flex items-baseline justify-between text-sm"><span className="font-medium text-gray-800">{category.category}</span><span className="tabular-nums text-gray-600">{category.units.toLocaleString("en-IN")} {tr("units")}</span></div><div className="mt-1.5 h-2 rounded-full bg-gray-100"><div className="h-2 rounded-full bg-green-600" style={{ width: `${(category.units / maxCategoryUnits) * 100}%` }}/></div></li>)}</ul>}</Card>
    <div className="mt-6 grid gap-6 lg:grid-cols-3">
      <Card className="lg:col-span-2"><h2 className="font-semibold text-gray-900">{tr("Stock by godown")}</h2><p className="mb-4 text-sm text-gray-500">{tr("Units held in each location.")}</p>{data.stockByGodown.length === 0 ? <EmptyState title={tr("No godowns yet")} hint="Add a godown, then receive stock into it."/> : <ul className="space-y-4">{data.stockByGodown.map((g) => <li key={g.godownId}><div className="flex items-baseline justify-between text-sm"><span className="font-medium text-gray-800">{g.godown}</span><span className="tabular-nums text-gray-600">{g.units.toLocaleString("en-IN")} {tr("units")}</span></div><div className="mt-1.5 h-2 rounded-full bg-gray-100"><div className="h-2 rounded-full bg-green-600" style={{ width: `${(g.units / maxUnits) * 100}%` }}/></div></li>)}</ul>}</Card>
    </div></>}
    {!!data.lowStock.length &&
      <Card><h2 className="font-semibold text-gray-900">{tr("Needs attention")}</h2><p className="mb-4 text-sm text-gray-500">{tr("Items below their reorder level.")}</p>{data.lowStock.length === 0 ? <EmptyState title={tr("All clear")} hint="Every item is above its reorder level."/> : <ul className="divide-y divide-gray-100">{data.lowStock.slice(0, 8).map((v) => <li key={v.variantId} className="flex items-center justify-between gap-3 py-2.5"><div className="min-w-0"><p className="truncate text-sm font-medium text-gray-800">{v.product}</p><p className="text-xs text-gray-500">{variantLabel(v)} · {tr("reorder at")} {v.reorderLevel}</p></div><span className="shrink-0 rounded-md bg-amber-100 px-2 py-0.5 text-sm font-medium text-amber-800">{v.total} {tr("left")}</span></li>)}</ul>}{data.lowStock.length > 8 && can("stock.view") && <Link className="mt-3 flex min-h-11 items-center text-green-800 underline" to="/stock?status=low">{tr("Low stock")} ({data.lowStock.length}) →</Link>}</Card>
    }
  </div>;
}
