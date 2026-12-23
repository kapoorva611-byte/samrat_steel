import { useText } from "../language";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { formatDate, variantLabel } from "../format";
import type { Movement } from "../types";
import { Card, ErrorText, Loading, PageHeader, ReasonBadge } from "../components/ui";

export default function MovementsPage() {
  const tr = useText();
  const { data = [], isLoading, error } = useQuery({ queryKey: ["movements"], queryFn: () => api<Movement[]>("/stock/movements") });
  return <div><PageHeader title={tr("Movement history")}/>{isLoading && <Loading/>}<ErrorText error={error}/><Card><p className="mb-3 text-sm text-gray-500">{tr("The last 100 changes. Nothing here can be edited or deleted.")}</p><div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-gray-500"><tr><th className="pb-2">{tr("When")}</th><th className="pb-2">{tr("Product")}</th><th className="pb-2">{tr("Godown")}</th><th className="pb-2 text-right">{tr("Change")}</th><th className="pb-2 pl-4">{tr("Reason")}</th><th className="pb-2">{tr("Note")}</th><th className="pb-2">{tr("By")}</th></tr></thead><tbody>{data.map((m) => <tr key={m.id} className="border-t"><td className="whitespace-nowrap py-2">{formatDate(m.createdAt)}</td><td className="py-2">{m.variant.product.name} <span className="text-gray-500">({variantLabel(m.variant)})</span></td><td className="py-2">{m.godown.name}</td><td className={`py-2 text-right font-medium ${m.quantityChange > 0 ? "text-green-700" : "text-red-600"}`}>{m.quantityChange > 0 ? "+" : ""}{m.quantityChange}</td><td className="py-2 pl-4"><ReasonBadge reason={m.reason}/></td><td className="py-2">{m.note}</td><td className="py-2">{m.createdBy?.name ?? "-"}</td></tr>)}</tbody></table></div></Card></div>;
}
