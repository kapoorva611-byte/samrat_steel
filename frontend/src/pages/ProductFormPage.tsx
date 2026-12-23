import { useText } from "../language";
import { useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useAuth } from "../auth";
import { useBrandColours, useBrands, useCategories } from "../hooks";
import DimensionsInput, { dimensionsToPayload, emptyDimensions } from "../components/DimensionsInput";
import SpecsInput, { specsProblem, specsToPayload, type SpecRow } from "../components/SpecsInput";
import VariantQuickEntry, { blankRow, rowsToPayload, type VariantRow } from "../components/VariantQuickEntry";
import { Card, ErrorText, Field, PageHeader, inputClass, primaryBtn, secondaryBtn } from "../components/ui";

function QuickAdd({ label, path, queryKey }: { label: string; path: string; queryKey: string }) {
  const tr = useText();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");

  const mutation = useMutation({
    mutationFn: () => api(path, { method: "POST", body: { name: name.trim() } }),
    onSuccess: () => {
      setName("");
      queryClient.invalidateQueries({ queryKey: [queryKey] });
    },
  });

  function add() {
    if (name.trim()) mutation.mutate();
  }

  return (
    <div className="mt-2">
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
          placeholder={label}
          className="w-full rounded-lg border border-gray-300 px-3 py-1.5 text-sm"
        />
        <button type="button" onClick={add} className={secondaryBtn}>
          {tr("Add")}
        </button>
      </div>
      {mutation.error && <ErrorText error={mutation.error} />}
    </div>
  );
}

export default function ProductFormPage() {
  const tr = useText();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const canSeeCost = can("costs.view");
  const brands = useBrands();
  const categories = useCategories();

  const nameRef = useRef<HTMLInputElement>(null);
  const modeRef = useRef<"list" | "another" | "photos">("list");

  const [name, setName] = useState("");
  const [modelCode, setModelCode] = useState("");
  const [series, setSeries] = useState("");
  const [description, setDescription] = useState("");
  const [dims, setDims] = useState(emptyDimensions());
  const [specs, setSpecs] = useState<SpecRow[]>([]);
  const [brandId, setBrandId] = useState(() => localStorage.getItem("lastBrandId") ?? "");
  const [categoryId, setCategoryId] = useState(() => localStorage.getItem("lastCategoryId") ?? "");
  const [rows, setRows] = useState<VariantRow[]>([blankRow()]);
  const [savedName, setSavedName] = useState("");
  const [localProblem, setLocalProblem] = useState("");

  const palette = useBrandColours(brandId);

  const mutation = useMutation({
    mutationFn: (body: unknown) => api<{ id: number }>("/products", { method: "POST", body }),
    onSuccess: (created) => {
      for (const key of ["products", "variant-search", "stock-summary", "dashboard", "brand-colours"]) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
      localStorage.setItem("lastBrandId", brandId);
      localStorage.setItem("lastCategoryId", categoryId);

      if (modeRef.current === "another") {
        setSavedName(name.trim());
        setName("");
        setModelCode("");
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
        subtitle="Only the name, brand and category are needed. Everything else can be added later."
      />

      {savedName && (
        <p className="mb-4 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">
          Saved "{savedName}". Add the next one below.
        </p>
      )}

      <form onSubmit={submit} className="space-y-6">
        <Card>
          <h2 className="mb-3 font-semibold text-gray-900">1. The model</h2>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="sm:col-span-3">
              <Field label="Model / product name (as the catalogue prints it)">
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
              <QuickAdd label="New brand" path="/brands" queryKey="brands" />
            </div>

            <div className="sm:col-span-2">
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
              <QuickAdd label="New category" path="/categories" queryKey="categories" />
            </div>

            <Field label="Model code (optional)">
              <input
                value={modelCode}
                onChange={(e) => setModelCode(e.target.value)}
                placeholder="For example: CHR2213"
                className={inputClass}
              />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Series (optional)">
                <input
                  value={series}
                  onChange={(e) => setSeries(e.target.value)}
                  placeholder="Models that belong together, for example: Crystal"
                  className={inputClass}
                />
              </Field>
            </div>
          </div>

          <details className="mt-5">
            <summary className="cursor-pointer text-sm text-green-700">
              Model details: dimensions, description, specifications (optional)
            </summary>
            <div className="mt-4 space-y-5">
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
          <h2 className="mb-1 font-semibold text-gray-900">2. Colours and sizes</h2>
          <p className="mb-4 text-sm text-gray-500">
            If the product has no colours or sizes, leave this as it is. One variant is created automatically.
          </p>
          <VariantQuickEntry rows={rows} onChange={setRows} canSeeCost={canSeeCost} palette={palette.data ?? []} />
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
