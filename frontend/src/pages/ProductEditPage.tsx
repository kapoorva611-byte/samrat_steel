import { useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useAuth } from "../auth";
import { useBrands, useCategories } from "../hooks";
import { variantLabel } from "../format";
import type { Product, Variant } from "../types";
import VariantQuickEntry from "../components/VariantQuickEntry";
import { blankRow, rowsToPayload, type VariantRow } from "../components/variantQuickEntryHelpers";
import ImagesPanel from "../components/ImagesPanel";
import { Card, ErrorText, Field, Loading, PageHeader, inputClass, primaryBtn, secondaryBtn } from "../components/ui";

function VariantEditor({ variant, productId }: { variant: Variant; productId: number }) {
  const client = useQueryClient();
  const [price, setPrice] = useState(variant.listPrice ?? "");
  const [reorder, setReorder] = useState(String(variant.reorderLevel));
  const refresh = () => { client.invalidateQueries({ queryKey: ["product", productId] }); client.invalidateQueries({ queryKey: ["products"] }); };
  const save = useMutation({ mutationFn: () => api(`/variants/${variant.id}`, { method: "PATCH", body: { ...(price.trim() ? { listPrice: price.trim() } : {}), reorderLevel: Number(reorder || 0) } }), onSuccess: refresh });
  const toggle = useMutation({ mutationFn: () => api(`/variants/${variant.id}`, { method: "PATCH", body: { isActive: !variant.isActive } }), onSuccess: refresh });
  return <div className="rounded-lg border border-gray-200 p-4">
    <p className={`font-medium ${variant.isActive ? "" : "text-gray-400 line-through"}`}>{variantLabel(variant)} <span className="text-sm text-gray-500">({variant.sku})</span></p>
    <div className="mt-3 grid gap-3 sm:grid-cols-2"><Field label="Selling price (₹)"><input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} className={inputClass}/></Field><Field label="Warn when stock below"><input type="number" min="0" step="1" value={reorder} onChange={(e) => setReorder(e.target.value)} className={inputClass}/></Field></div>
    <div className="mt-3 flex gap-3"><button type="button" onClick={() => save.mutate()} disabled={save.isPending} className={secondaryBtn}>{save.isPending ? "Saving..." : "Save variant"}</button><button type="button" onClick={() => toggle.mutate()} disabled={toggle.isPending} className="text-sm text-red-600 hover:underline">{variant.isActive ? "Deactivate variant" : "Reactivate variant"}</button></div>
    <ErrorText error={save.error ?? toggle.error}/>{save.isSuccess && <p className="mt-2 text-sm text-green-700">Saved.</p>}
  </div>;
}

function AddVariants({ productId }: { productId: number }) {
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const canSeeCost = can("costs.view");
  const [rows, setRows] = useState<VariantRow[]>([blankRow()]);
  const mutation = useMutation({
    mutationFn: () => api(`/products/${productId}/variants`, { method: "POST", body: { variants: rowsToPayload(rows, canSeeCost) } }),
    onSuccess: () => {
      setRows([blankRow()]);
      queryClient.invalidateQueries({ queryKey: ["product", productId] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["stock-summary"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
  return <Card><h2 className="mb-1 font-semibold text-green-900">Add more variants</h2><p className="mb-4 text-sm text-gray-500">For a new colour or size of this product.</p><VariantQuickEntry rows={rows} onChange={setRows} canSeeCost={canSeeCost}/><ErrorText error={mutation.error}/><button type="button" onClick={() => mutation.mutate()} disabled={mutation.isPending} className={`${primaryBtn} mt-4`}>{mutation.isPending ? "Adding..." : "Add variants"}</button></Card>;
}

function EditForm({ product }: { product: Product }) {
  const navigate = useNavigate(); const client = useQueryClient(); const brands = useBrands(); const categories = useCategories();
  const [name, setName] = useState(product.name); const [description, setDescription] = useState(product.description ?? ""); const [brandId, setBrandId] = useState(String(product.brand.id)); const [categoryId, setCategoryId] = useState(String(product.category.id));
  const mutation = useMutation({ mutationFn: () => api(`/products/${product.id}`, { method: "PATCH", body: { name: name.trim(), description: description.trim(), brandId: Number(brandId), categoryId: Number(categoryId) } }), onSuccess: () => { client.invalidateQueries({ queryKey: ["products"] }); client.invalidateQueries({ queryKey: ["product", product.id] }); navigate("/products"); } });
  function submit(e: FormEvent) { e.preventDefault(); mutation.mutate(); }
  return <div className="max-w-3xl space-y-6"><form onSubmit={submit}><Card><div className="grid gap-4 sm:grid-cols-2"><div className="sm:col-span-2"><Field label="Product name"><input required value={name} onChange={(e) => setName(e.target.value)} className={inputClass}/></Field></div><Field label="Brand"><select value={brandId} onChange={(e) => setBrandId(e.target.value)} className={inputClass}>{brands.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field><Field label="Category"><select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={inputClass}>{categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field><div className="sm:col-span-2"><Field label="Description"><textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className={inputClass}/></Field></div></div><ErrorText error={mutation.error}/><div className="mt-4 flex gap-3"><button type="submit" disabled={mutation.isPending} className={primaryBtn}>{mutation.isPending ? "Saving..." : "Save product"}</button><button type="button" onClick={() => navigate("/products")} className={secondaryBtn}>Back</button></div></Card></form>
    <ImagesPanel productId={product.id} variants={product.variants} />
    <Card><h2 className="mb-1 font-semibold text-green-900">Variants</h2><p className="mb-4 text-sm text-gray-500">Price changes affect future bills only. The SKU can't be changed here.</p><div className="space-y-4">{product.variants.map((v) => <VariantEditor key={v.id} variant={v} productId={product.id}/>)}</div></Card>
    <AddVariants productId={product.id}/>
  </div>;
}

export default function ProductEditPage() {
  const { id } = useParams(); const productId = Number(id);
  const { data, isLoading, error } = useQuery({ queryKey: ["product", productId], queryFn: () => api<Product>(`/products/${productId}`) });
  return <div><PageHeader title="Edit product"/>{isLoading && <Loading/>}<ErrorText error={error}/>{data && <EditForm product={data}/>}</div>;
}
