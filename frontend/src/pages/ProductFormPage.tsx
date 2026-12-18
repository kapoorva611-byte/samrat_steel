import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useAuth } from "../auth";
import { useBrands, useCategories } from "../hooks";
import { Card, ErrorText, Field, PageHeader, inputClass, primaryBtn, secondaryBtn } from "../components/ui";

type VariantRow = { sku: string; colour: string; size: string; listPrice: string; purchasePrice: string; reorderLevel: string };
const emptyVariant: VariantRow = { sku: "", colour: "", size: "", listPrice: "", purchasePrice: "", reorderLevel: "" };

function QuickAdd({ label, path, queryKey }: { label: string; path: string; queryKey: string }) {
  const client = useQueryClient(); const [name, setName] = useState("");
  const mutation = useMutation({ mutationFn: () => api(path, { method: "POST", body: { name: name.trim() } }), onSuccess: () => { setName(""); client.invalidateQueries({ queryKey: [queryKey] }); } });
  function add() { if (name.trim()) mutation.mutate(); }
  return <div className="mt-2"><div className="flex gap-2"><input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} placeholder={label} className="w-full rounded-lg border border-gray-300 px-3 py-1.5 text-sm"/><button type="button" onClick={add} disabled={mutation.isPending} className={secondaryBtn}>Add</button></div><ErrorText error={mutation.error}/></div>;
}

export default function ProductFormPage() {
  const navigate = useNavigate(); const client = useQueryClient(); const { can } = useAuth(); const canSeeCost = can("costs.view");
  const brands = useBrands(); const categories = useCategories();
  const [name, setName] = useState(""); const [description, setDescription] = useState(""); const [brandId, setBrandId] = useState(""); const [categoryId, setCategoryId] = useState(""); const [variants, setVariants] = useState<VariantRow[]>([{ ...emptyVariant }]);
  const mutation = useMutation({ mutationFn: (body: unknown) => api("/products", { method: "POST", body }), onSuccess: () => { client.invalidateQueries({ queryKey: ["products"] }); client.invalidateQueries({ queryKey: ["variant-search"] }); navigate("/products"); } });
  function updateVariant(index: number, field: keyof VariantRow, value: string) { setVariants((prev) => prev.map((v, i) => i === index ? { ...v, [field]: value } : v)); }
  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    mutation.mutate({ name: name.trim(), description: description.trim() || undefined, brandId: Number(brandId), categoryId: Number(categoryId), variants: variants.map((v) => ({ sku: v.sku.trim(), colour: v.colour.trim() || undefined, size: v.size.trim() || undefined, listPrice: Number(v.listPrice), purchasePrice: canSeeCost && v.purchasePrice.trim() ? Number(v.purchasePrice) : undefined, reorderLevel: v.reorderLevel ? Number(v.reorderLevel) : undefined })) });
  }
  return <div className="max-w-3xl"><PageHeader title="Add product"/><form onSubmit={handleSubmit} className="space-y-6">
    <Card><div className="grid gap-4 sm:grid-cols-2"><div className="sm:col-span-2"><Field label="Product name"><input required value={name} onChange={(e) => setName(e.target.value)} className={inputClass}/></Field></div>
      <div><Field label="Brand"><select required value={brandId} onChange={(e) => setBrandId(e.target.value)} className={inputClass}><option value="">Choose a brand</option>{brands.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field><QuickAdd label="New brand name" path="/brands" queryKey="brands"/></div>
      <div><Field label="Category"><select required value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={inputClass}><option value="">Choose a category</option>{categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field><QuickAdd label="New category name" path="/categories" queryKey="categories"/></div>
      <div className="sm:col-span-2"><Field label="Description (optional)"><textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className={inputClass}/></Field></div>
    </div></Card>
    <Card><h2 className="mb-1 font-semibold text-green-900">Variants</h2><p className="mb-4 text-sm text-gray-500">Every product needs at least one. If it has no colour or size, add just one row.</p><div className="space-y-4">
      {variants.map((v, i) => <div key={i} className="rounded-lg border border-gray-200 p-4"><div className="grid gap-3 sm:grid-cols-3">
        <Field label="SKU"><input required value={v.sku} onChange={(e) => updateVariant(i, "sku", e.target.value)} className={inputClass}/></Field>
        <Field label="Colour"><input value={v.colour} onChange={(e) => updateVariant(i, "colour", e.target.value)} className={inputClass}/></Field>
        <Field label="Size"><input value={v.size} onChange={(e) => updateVariant(i, "size", e.target.value)} className={inputClass}/></Field>
        <Field label="Selling price (₹)"><input required inputMode="decimal" pattern="\d+(\.\d{1,2})?" title="Like 850 or 850.50" value={v.listPrice} onChange={(e) => updateVariant(i, "listPrice", e.target.value)} className={inputClass}/></Field>
        {canSeeCost && <Field label="Purchase price (₹)"><input inputMode="decimal" pattern="\d+(\.\d{1,2})?" title="Like 620 or 620.50" value={v.purchasePrice} onChange={(e) => updateVariant(i, "purchasePrice", e.target.value)} className={inputClass}/></Field>}
        <Field label="Warn when stock below"><input type="number" min="0" step="1" value={v.reorderLevel} onChange={(e) => updateVariant(i, "reorderLevel", e.target.value)} className={inputClass}/></Field>
      </div>{variants.length > 1 && <button type="button" onClick={() => setVariants((prev) => prev.filter((_, idx) => idx !== i))} className="mt-3 text-sm text-red-600">Remove this variant</button>}</div>)}
    </div><button type="button" onClick={() => setVariants((prev) => [...prev, { ...emptyVariant }])} className={`${secondaryBtn} mt-4`}>Add another variant</button></Card>
    <ErrorText error={mutation.error}/><div className="flex gap-3"><button type="submit" disabled={mutation.isPending} className={primaryBtn}>{mutation.isPending ? "Saving..." : "Save product"}</button><button type="button" onClick={() => navigate("/products")} className={secondaryBtn}>Cancel</button></div>
  </form></div>;
}
