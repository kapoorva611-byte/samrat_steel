import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { useAuth } from "../auth";
import { formatDate, formatReason, variantLabel } from "../format";
import type { Summary } from "../types";
import { Card, ErrorText, Loading, PageHeader } from "../components/ui";

function Stat({ label, value, warn = false }: { label: string; value: number; warn?: boolean }) {
  return <Card><p className="text-sm text-gray-500">{label}</p><p className={`mt-1 text-3xl font-bold ${warn ? "text-red-600" : "text-green-900"}`}>{value.toLocaleString("en-IN")}</p></Card>;
}

export default function DashboardPage() {
  const { user, can } = useAuth();
  const allowed = can("dashboard.view");
  const { data, isLoading, error } = useQuery({ queryKey: ["dashboard"], queryFn: () => api<Summary>("/dashboard/summary"), enabled: allowed });
  if (!allowed) return <div><PageHeader title={`Welcome, ${user?.name ?? ""}`}/><p className="text-gray-600">Use the menu to get started.</p></div>;
  if (isLoading) return <Loading/>;
  if (error) return <ErrorText error={error}/>;
  if (!data) return null;
  return <div><PageHeader title="Dashboard"/>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><Stat label="Products" value={data.productCount}/><Stat label="Variants" value={data.variantCount}/><Stat label="Total units in stock" value={data.totalUnits}/><Stat label="Low-stock items" value={data.lowStock.length} warn={data.lowStock.length > 0}/></div>
    <div className="mt-6 grid gap-6 lg:grid-cols-2">
      <Card><h2 className="mb-3 font-semibold text-green-900">Stock by godown</h2><table className="w-full text-sm"><thead className="text-left text-gray-500"><tr><th className="pb-2">Godown</th><th className="pb-2 text-right">Units</th></tr></thead><tbody>{data.stockByGodown.map((g) => <tr key={g.godownId} className="border-t"><td className="py-2">{g.godown}</td><td className="py-2 text-right">{g.units.toLocaleString("en-IN")}</td></tr>)}</tbody></table></Card>
      <Card><h2 className="mb-3 font-semibold text-green-900">Low stock</h2>{data.lowStock.length === 0 ? <p className="text-sm text-gray-500">Nothing is below its reorder level.</p> : <table className="w-full text-sm"><thead className="text-left text-gray-500"><tr><th className="pb-2">Product</th><th className="pb-2 text-right">In stock</th><th className="pb-2 text-right">Reorder at</th></tr></thead><tbody>{data.lowStock.map((v) => <tr key={v.variantId} className="border-t"><td className="py-2">{v.product} <span className="text-gray-500">({variantLabel(v)})</span></td><td className="py-2 text-right font-medium text-red-600">{v.total}</td><td className="py-2 text-right">{v.reorderLevel}</td></tr>)}</tbody></table>}</Card>
    </div>
    <Card className="mt-6"><h2 className="mb-3 font-semibold text-green-900">Recent movements</h2><div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-gray-500"><tr><th className="pb-2">When</th><th className="pb-2">Product</th><th className="pb-2">Godown</th><th className="pb-2 text-right">Change</th><th className="pb-2 pl-4">Reason</th></tr></thead><tbody>{data.recentMovements.map((m) => <tr key={m.id} className="border-t"><td className="whitespace-nowrap py-2">{formatDate(m.createdAt)}</td><td className="py-2">{m.product}</td><td className="py-2">{m.godown}</td><td className={`py-2 text-right font-medium ${m.quantityChange > 0 ? "text-green-700" : "text-red-600"}`}>{m.quantityChange > 0 ? "+" : ""}{m.quantityChange}</td><td className="py-2 pl-4 capitalize">{formatReason(m.reason)}</td></tr>)}</tbody></table></div></Card>
  </div>;
}
