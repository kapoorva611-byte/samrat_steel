import { useText } from "../language";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useAuth } from "../auth";
import { useBrandColours, useBrands, useCategories } from "../hooks";
import DimensionsInput, { dimensionsToPayload, emptyDimensions } from "../components/DimensionsInput";
import SpecsInput, { specsProblem, specsToPayload, type SpecRow } from "../components/SpecsInput";
import VariantQuickEntry, { blankRow, rowsToPayload, type VariantRow } from "../components/VariantQuickEntry";
import { Card, ErrorText, Field, PageHeader, inputClass, primaryBtn, secondaryBtn } from "../components/ui";

function QuickAdd({ label, path, queryKey, select }: { select: (value: string) => void; label: string; path: string; queryKey: string }) {
  const tr = useText();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");

  const panel = useRef<HTMLDetailsElement>(null);
  const mutation = useMutation({
    mutationFn: () => api<{ id: number }>(path, { method: "POST", body: { name: name.trim() } }),
    onSuccess: (item) => {
      select(String(item.id));
      if (panel.current) panel.current.open = false;
      setName("");
      queryClient.invalidateQueries({ queryKey: [queryKey] });
    },
  });

  function add() {
    if (name.trim() && !mutation.isPending) mutation.mutate();
  }

  return (
    <details className="mt-1" ref={panel}>
      <summary className="cursor-pointer py-2 font-medium text-green-800">{tr(label)}</summary>
      <div className="flex gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder={tr(label)} aria-label={tr(label)}
          className="w-full rounded-lg border border-gray-300 px-3 py-1.5 text-sm"
        />
        <button type="button" disabled={!name.trim() || mutation.isPending} onClick={add} className={secondaryBtn}>
          {tr("Add")}
        </button>
      </div>
      {mutation.error && <ErrorText error={mutation.error} />}
    </details>
  );
}

export default function ProductFormPage() {
  const tr = useText();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can, user } = useAuth();
  const draftKey = "new-product-" + user?.id;
  const [draft] = useState(() => {
    try {
      const data = JSON.parse(sessionStorage.getItem(draftKey) ?? "null");
      if (typeof data?.name === "string" && typeof data.modelCode === "string" && typeof data.series === "string")
        return {name: String(data.name), modelCode: String(data.modelCode), series: String(data.series)};
    } catch { /* Storage is optional. */ }
  });
  const canSeeCost = can("costs.view");
  const brands = useBrands();
  const categories = useCategories();

  const nameRef = useRef<HTMLInputElement>(null);
  const modeRef = useRef<"list" | "another" | "photos">("list");

  const [name, setName] = useState(draft?.name ?? "");
  const [modelCode, setModelCode] = useState(draft?.modelCode ?? "");
  const [series, setSeries] = useState(draft?.series ?? "");
  const [description, setDescription] = useState("");
  const [dims, setDims] = useState(emptyDimensions());
  const [specs, setSpecs] = useState<SpecRow[]>([]);
  const [brandId, setBrandId] = useState(() => localStorage.getItem("lastBrandId") ?? "");
  const [categoryId, setCategoryId] = useState(() => localStorage.getItem("lastCategoryId") ?? "");
  const [rows, setRows] = useState<VariantRow[]>([blankRow()]);
  const [savedName, setSavedName] = useState("");
  const [localProblem, setLocalProblem] = useState("");

  useEffect(() => {
    const dirty = !!(name || modelCode || series);
    try {
      if (dirty) sessionStorage.setItem(draftKey, JSON.stringify({name,modelCode,series}));
      else sessionStorage.removeItem(draftKey);
    } catch { /* Keep the current form even if storage is unavailable. */ }
    function warn(e: BeforeUnloadEvent) { e.preventDefault(); e.returnValue = true; }
    if (dirty) window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draftKey,name,modelCode,series]);

  const palette = useBrandColours(brandId);

  const mutation = useMutation({
    mutationFn: (body: unknown) => api<{ id: number }>("/products", { method: "POST", body }),
    onSuccess: (created) => {
      try { sessionStorage.removeItem(draftKey); } catch { /* private mode */ }
      for (const key of ["products", "variant-search", "stock-summary", "dashboard", "brand-colours"]) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
      localStorage.setItem("lastBrandId", brandId);
      localStorage.setItem("lastCategoryId", categoryId);

      if (modeRef.current === "another") {
        setSavedName(name.trim());
        setName("");
        setModelCode("");
        setSeries("");
        setDescription("");
        setDims(emptyDimensions());
        setSpecs([]);
        setRows([blankRow()]);
        nameRef.current?.focus();
      } else if (modeRef.current === "photos") {
        navigate(`/products/${created.id}/edit`);
      } else {
        navigate("/products");
      }
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (mutation.isPending) return;
    setSavedName("");

    const problem = specsProblem(specs);
    setLocalProblem(problem ?? "");
    if (problem) return;

    mutation.mutate({
      name: name.trim(),
      description: description.trim() || undefined,
      brandId: Number(brandId),
      categoryId: Number(categoryId),
      modelCode: modelCode.trim() || undefined,
      series: series.trim() || undefined,
      dimensions: dimensionsToPayload(dims),
      specifications: specsToPayload(specs),
      variants: rowsToPayload(rows, canSeeCost),
    });
  }

  return (
    <div className="max-w-3xl">
      <PageHeader
        title={tr("Add product")}
        subtitle="Enter name, brand and category. We create an SKU for every colour and size."
      />

      {savedName && (
        <p className="mb-4 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">
          Saved "{savedName}". Add the next one below.
        </p>
      )}

      {draft && !savedName && <p className="mb-3 text-green-800">{tr("Name, model and series restored. Please check the other fields.")}</p>}
      <form onSubmit={submit} className="space-y-6">
        <Card>
          <ErrorText error={brands.error ?? categories.error} />
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label="Product name">
                <input
                  ref={nameRef}
                  required
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="For example: Hexa"
                  className={inputClass}
                />
              </Field>
            </div>

            <div>
              <Field label="Brand">
                <select required value={brandId} onChange={(e) => setBrandId(e.target.value)} className={inputClass}>
                  <option value="">{tr("Choose a brand")}</option>
                  {brands.data?.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </Field>
              <QuickAdd label="New brand" path="/brands" queryKey="brands" select={setBrandId} />
            </div>

            <div>
              <Field label="Category">
                <select required value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={inputClass}>
                  <option value="">{tr("Choose a category")}</option>
                  {categories.data?.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
              <QuickAdd label="New category" path="/categories" queryKey="categories" select={setCategoryId} />
            </div>

            <Field label="Model code (optional)">
              <input
                value={modelCode}
                onChange={(e) => setModelCode(e.target.value)}
                placeholder="For example: CHR2213"
                className={inputClass}
              />
            </Field>
          </div>

          <details className="mt-5">
            <summary className="cursor-pointer py-2 font-medium text-green-800">
              {tr("More details (optional)")}
            </summary>
            <div className="mt-4 space-y-5">
              <Field label="Series (optional)">
                <input
                  value={series}
                  onChange={(e) => setSeries(e.target.value)}
                  placeholder="Models that belong together, for example: Crystal"
                  className={inputClass}
                />
              </Field>
              <div>
                <p className="mb-1 text-sm font-medium text-gray-700">Dimensions, in millimetres, as printed</p>
                <DimensionsInput value={dims} onChange={setDims} />
              </div>
              <Field label="Description">
                <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className={inputClass} />
              </Field>
              <div>
                <p className="mb-1 text-sm font-medium text-gray-700">{tr("Specifications")}</p>
                <SpecsInput rows={specs} onChange={setSpecs} />
              </div>
            </div>
          </details>
        </Card>

        <Card>
          <details>
            <summary className="cursor-pointer py-2 font-semibold text-green-800">
              {tr("Colours, sizes and prices (optional)")} {rows.length > 1 && "(" + rows.length + ")"}
            </summary>
            <p className="mb-4 text-sm text-gray-600">{tr("Leave blank for one standard option.")}</p>
            <VariantQuickEntry rows={rows} onChange={setRows} canSeeCost={canSeeCost} palette={palette.data ?? []} />
          </details>
        </Card>

        <ErrorText error={localProblem ? new Error(localProblem) : mutation.error} />

        <div className="flex flex-wrap gap-3">
          <button type="submit" onClick={() => (modeRef.current = "list")} disabled={mutation.isPending} className={primaryBtn}>
            {mutation.isPending ? tr("Saving...") : tr("Save product")}
          </button>
          <button type="submit" onClick={() => (modeRef.current = "another")} disabled={mutation.isPending} className={secondaryBtn}>
            {tr("Save and add another")}
          </button>
          <button type="submit" onClick={() => (modeRef.current = "photos")} disabled={mutation.isPending} className={secondaryBtn}>
            {tr("Save and add photos")}
          </button>
          <button type="button" onClick={() => navigate("/products")} className={secondaryBtn}>
            {tr("Cancel")}
          </button>
        </div>
      </form>
    </div>
  );
}
