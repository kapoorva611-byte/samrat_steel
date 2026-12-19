import { useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useAuth } from "../auth";
import { useBrands, useCategories } from "../hooks";
import VariantQuickEntry from "../components/VariantQuickEntry";
import { blankRow, rowsToPayload, type VariantRow } from "../components/variantQuickEntryHelpers";
import { Card, ErrorText, Field, PageHeader, inputClass, primaryBtn, secondaryBtn } from "../components/ui";

function QuickAdd({ label, path, queryKey }: { label: string; path: string; queryKey: string }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const mutation = useMutation({
    mutationFn: () => api(path, { method: "POST", body: { name: name.trim() } }),
    onSuccess: () => { setName(""); queryClient.invalidateQueries({ queryKey: [queryKey] }); },
  });
  function add() { if (name.trim()) mutation.mutate(); }
  return <div className="mt-2"><div className="flex gap-2"><input value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); add(); } }} placeholder={label} className="w-full rounded-lg border border-gray-300 px-3 py-1.5 text-sm"/><button type="button" onClick={add} className={secondaryBtn}>Add</button></div>{mutation.error && <ErrorText error={mutation.error}/>}</div>;
}

export default function ProductFormPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const canSeeCost = can("costs.view");
  const brands = useBrands();
  const categories = useCategories();
  const nameRef = useRef<HTMLInputElement>(null);
  const modeRef = useRef<"list" | "another" | "photos">("list");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [brandId, setBrandId] = useState(() => localStorage.getItem("lastBrandId") ?? "");
  const [categoryId, setCategoryId] = useState(() => localStorage.getItem("lastCategoryId") ?? "");
  const [rows, setRows] = useState<VariantRow[]>([blankRow()]);
  const [savedName, setSavedName] = useState("");
  const mutation = useMutation({
    mutationFn: (body: unknown) => api<{ id: number }>("/products", { method: "POST", body }),
    onSuccess: (created) => {
      for (const key of ["products", "variant-search", "stock-summary", "dashboard"]) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
      localStorage.setItem("lastBrandId", brandId);
      localStorage.setItem("lastCategoryId", categoryId);
      if (modeRef.current === "another") {
        setSavedName(name.trim());
        setName("");
        setDescription("");
        setRows([blankRow()]);
        nameRef.current?.focus();
      } else if (modeRef.current === "photos") {
        navigate(`/products/${created.id}/edit`);
      } else {
        navigate("/products");
      }
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    setSavedName("");
    mutation.mutate({
      name: name.trim(),
      description: description.trim() || undefined,
      brandId: Number(brandId),
      categoryId: Number(categoryId),
      variants: rowsToPayload(rows, canSeeCost),
    });
  }

  return <div className="max-w-3xl">
    <PageHeader title="Add product" subtitle="Only the name, brand and category are needed. Everything else can be added later."/>
    {savedName && <p className="mb-4 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">Saved "{savedName}". Add the next one below.</p>}
    <form onSubmit={submit} className="space-y-6">
      <Card><div className="grid gap-4 sm:grid-cols-3">
        <div className="sm:col-span-3"><Field label="Product name"><input ref={nameRef} required autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="For example: Plastic Chair" className={inputClass}/></Field></div>
        <div className="sm:col-span-1"><Field label="Brand"><select required value={brandId} onChange={(event) => setBrandId(event.target.value)} className={inputClass}><option value="">Choose a brand</option>{brands.data?.map((brand) => <option key={brand.id} value={brand.id}>{brand.name}</option>)}</select></Field><QuickAdd label="New brand" path="/brands" queryKey="brands"/></div>
        <div className="sm:col-span-2"><Field label="Category"><select required value={categoryId} onChange={(event) => setCategoryId(event.target.value)} className={inputClass}><option value="">Choose a category</option>{categories.data?.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></Field><QuickAdd label="New category" path="/categories" queryKey="categories"/></div>
      </div>
        <details className="mt-4"><summary className="cursor-pointer text-sm text-green-700">More details (optional)</summary><div className="mt-3"><Field label="Description"><textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={2} className={inputClass}/></Field></div></details>
      </Card>
      <Card><h2 className="mb-1 font-semibold text-gray-900">Colours and sizes</h2><p className="mb-4 text-sm text-gray-500">If the product has no colours or sizes, leave the single row empty.</p><VariantQuickEntry rows={rows} onChange={setRows} canSeeCost={canSeeCost}/></Card>
      <ErrorText error={mutation.error}/>
      <div className="flex flex-wrap gap-3">
        <button type="submit" onClick={() => { modeRef.current = "list"; }} disabled={mutation.isPending} className={primaryBtn}>{mutation.isPending ? "Saving..." : "Save product"}</button>
        <button type="submit" onClick={() => { modeRef.current = "another"; }} disabled={mutation.isPending} className={secondaryBtn}>Save and add another</button>
        <button type="submit" onClick={() => { modeRef.current = "photos"; }} disabled={mutation.isPending} className={secondaryBtn}>Save and add photos</button>
        <button type="button" onClick={() => navigate("/products")} className={secondaryBtn}>Cancel</button>
      </div>
    </form>
  </div>;
}
