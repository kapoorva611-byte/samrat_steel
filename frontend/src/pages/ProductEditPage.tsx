import { PhotoColours } from "../components/PhotoColours";
import { useText } from "../language";
import { useRef, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiUpload } from "../api";
import { useAuth } from "../auth";
import { useBrandColours, useBrands, useCategories } from "../hooks";
import { productPhotos, sampleImageId } from "../images";
import type { Product, Variant } from "../types";
import DimensionsInput, { dimensionsFromJson, dimensionsToPatch } from "../components/DimensionsInput";
import ImagesPanel from "../components/ImagesPanel";
import SpecsInput, { specsFromJson, specsProblem, specsToPatch, type SpecRow } from "../components/SpecsInput";
import Swatch, { SWATCH_TEXT, swatchState } from "../components/Swatch";
import VariantQuickEntry, { blankRow, rowsToPayload, type VariantRow } from "../components/VariantQuickEntry";
import { Card, ErrorText, Field, Loading, PageHeader, inputClass, primaryBtn, secondaryBtn } from "../components/ui";

const PRODUCT_KEYS = ["product", "products", "product-images", "stock-summary", "variant-search"];

function useRefreshProduct() {
  const queryClient = useQueryClient();
  return () => {
    for (const key of PRODUCT_KEYS) queryClient.invalidateQueries({ queryKey: [key] });
  };
}

function VariantEditor({ variant, productId, sampleId, photos }: { photos: string[]; variant: Variant; productId: number; sampleId: number | null }) {
  const tr = useText();
  const refresh = useRefreshProduct();
  const fileRef = useRef<HTMLInputElement>(null);

  const [colourCode, setColourCode] = useState(variant.colourCode ?? "");
  const [colour, setColour] = useState(variant.colour ?? "");
  const [showPhotos, setShowPhotos] = useState(false);
  const [swatchHex, setSwatchHex] = useState(variant.swatchHex ?? "");
  const [size, setSize] = useState(variant.size ?? "");
  const {canPrice}=useAuth();
  const [price, setPrice] = useState(variant.listPrice ?? "");
  const [order,setOrder]=useState(variant.manufacturerAvailability??"UNCONFIRMED");
  const [reorder, setReorder] = useState(String(variant.reorderLevel));

  const save = useMutation({
    mutationFn: () =>
      api(`/variants/${variant.id}`, {
        method: "PATCH",
        body: {
          colourCode: colourCode.trim() || null,
          colour: colour.trim() || null,
          swatchHex: swatchHex.trim() || null,
          size: size.trim() || null,
          ...(canPrice && price.trim() !== (variant.listPrice ?? "") && {listPrice: price.trim() || null}),
          reorderLevel: Number(reorder || 0),manufacturerAvailability:order,
        },
      }),
    onSuccess: refresh,
  });

  const toggle = useMutation({
    mutationFn: () => api(`/variants/${variant.id}`, { method: "PATCH", body: { isActive: !variant.isActive } }),
    onSuccess: refresh,
  });

  const uploadSample = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append("kind", "COLOUR_SAMPLE");
      form.append("variantId", String(variant.id));
      form.append("sourceNote", "Manufacturer colour sample");
      form.append("images", file);
      return apiUpload(`/products/${productId}/images`, form);
    },
    onSuccess: refresh,
  });

  const removeSample = useMutation({
    mutationFn: (id: number) => api(`/images/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
  });

  const state = swatchState(swatchHex, sampleId);

  return (
    <div className="rounded-lg border border-gray-200 p-4">
      <div className="flex items-start gap-4">
        <Swatch size="lg" code={variant.colourCode} hex={swatchHex} name={variant.colour} sampleImageId={sampleId} />
        <div className={variant.isActive ? "" : "text-gray-400"}>
          <p className="font-medium">
            {[variant.colourCode, variant.colour, variant.size].filter(Boolean).join(" · ") || "Standard"}
            {!variant.isActive && " (inactive)"}
          </p>
          <p className="text-sm text-gray-500">SKU {variant.sku}</p>
          <p className="text-xs text-gray-500">{SWATCH_TEXT[state]}</p>
        </div>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <Field label="Manufacturer supply">
          <select className={inputClass} value={order} onChange={e=>setOrder(e.target.value as typeof order)}>
            <option value="UNCONFIRMED">{tr("Not confirmed")}</option>
            <option value="AVAILABLE_ON_REQUEST">{tr("Available on order")}</option>
            <option value="AVAILABLE">{tr("Available from manufacturer")}</option>
            <option value="DISCONTINUED">{tr("Discontinued")}</option>
          </select>
        </Field>
        <Field label="Colour code (as printed)">
          <input value={colourCode} onChange={(e) => setColourCode(e.target.value)} className={inputClass} />
        </Field>
        <Field label="Colour name">
          <input value={colour} onChange={(e) => setColour(e.target.value)} className={inputClass} />
        </Field>
        <Field label="Size or configuration">
          <input value={size} onChange={(e) => setSize(e.target.value)} className={inputClass} />
        </Field>
        {canPrice && <Field label="Selling price (₹)">
          <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} className={inputClass} />
          {variant.cost && <span className="text-sm text-gray-600">{tr("Purchase price (₹)")} {variant.cost.purchasePrice}</span>}
        </Field>}
        <Field label="Warn when stock is below">
          <input type="number" min="0" step="1" value={reorder} onChange={(e) => setReorder(e.target.value)} className={inputClass} />
        </Field>
        <div>
          <p className="text-sm font-medium text-gray-700">Approximate swatch</p>
          <div className="mt-1 flex items-center gap-2">
            <input
              type="color"
              aria-label="Pick an approximate swatch colour"
              value={/^#[0-9a-f]{6}$/i.test(swatchHex) ? swatchHex : "#cccccc"}
              onChange={(e) => setSwatchHex(e.target.value)}
              className="h-9 w-12 cursor-pointer rounded border border-gray-300 bg-white p-1"
            />
            <input
              value={swatchHex}
              onChange={(e) => setSwatchHex(e.target.value)}
              placeholder="#aabbcc"
              pattern="#[0-9a-fA-F]{6}"
              aria-label="Swatch colour value"
              className="w-28 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
            />
            <button type="button" onClick={() => setSwatchHex("")} className="text-sm text-gray-600 hover:underline">
              {tr("Clear")}
            </button>
          </div>
        </div>
      </div>

      {!sampleId && photos.length > 0 && <details className="my-3" onToggle={e => setShowPhotos(e.currentTarget.open)}>
        <summary className="cursor-pointer py-3 font-semibold text-green-800">{tr("Choose colour from photo")}</summary>
        {showPhotos && <PhotoColours photos={photos} selected={swatchHex} choose={setSwatchHex}/>}
      </details>}
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) uploadSample.mutate(file);
        }}
      />

      <div className="mt-4 flex flex-wrap items-center gap-4">
        <button type="button" onClick={() => save.mutate()} disabled={save.isPending} className={secondaryBtn}>
          {save.isPending ? tr("Saving...") : tr("Save variant")}
        </button>
        <button type="button" onClick={() => fileRef.current?.click()} disabled={uploadSample.isPending} className={secondaryBtn}>
          {uploadSample.isPending ? tr("Uploading...") : sampleId ? "Replace colour sample" : "Upload manufacturer colour sample"}
        </button>
        {sampleId && (
          <button type="button" onClick={() => removeSample.mutate(sampleId)} className="text-sm text-red-600 hover:underline">
            Remove colour sample
          </button>
        )}
        <button type="button" onClick={() => toggle.mutate()} disabled={toggle.isPending} className="text-sm text-red-600 hover:underline">
          {variant.isActive ? "Deactivate variant" : "Reactivate variant"}
        </button>
      </div>
      <ErrorText error={save.error ?? toggle.error ?? uploadSample.error ?? removeSample.error} />
      {save.isSuccess && <p className="mt-2 text-sm text-green-700">{tr("Saved.")}</p>}
    </div>
  );
}

function ModelDetails({ product }: { product: Product }) {
  const tr = useText();
  const navigate = useNavigate();
  const refresh = useRefreshProduct();
  const brands = useBrands();
  const categories = useCategories();

  const [name, setName] = useState(product.name);
  const [modelCode, setModelCode] = useState(product.modelCode ?? "");
  const [series, setSeries] = useState(product.series ?? "");
  const [description, setDescription] = useState(product.description ?? "");
  const [brandId, setBrandId] = useState(String(product.brand.id));
  const [categoryId, setCategoryId] = useState(String(product.category.id));
  const [dims, setDims] = useState(dimensionsFromJson(product.dimensions));
  const [specs, setSpecs] = useState<SpecRow[]>(specsFromJson(product.specifications));
  const [localProblem, setLocalProblem] = useState("");

  const mutation = useMutation({
    mutationFn: () =>
      api(`/products/${product.id}`, {
        method: "PATCH",
        body: {
          name: name.trim(),
          modelCode: modelCode.trim() || null,
          series: series.trim() || null,
          description: description.trim() || null,
          brandId: Number(brandId),
          categoryId: Number(categoryId),
          dimensions: dimensionsToPatch(dims),
          specifications: specsToPatch(specs),
        },
      }),
    onSuccess: refresh,
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const problem = specsProblem(specs);
    setLocalProblem(problem ?? "");
    if (!problem) mutation.mutate();
  }

  return (
    <form onSubmit={submit}>
      <Card>
        <h2 className="mb-3 font-semibold text-gray-900">{tr("Model details")}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field label="Model / product name">
              <input required value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
            </Field>
          </div>
          <Field label="Brand">
            <select value={brandId} onChange={(e) => setBrandId(e.target.value)} className={inputClass}>
              {brands.data?.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Category">
            <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={inputClass}>
              {categories.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Model code">
            <input value={modelCode} onChange={(e) => setModelCode(e.target.value)} className={inputClass} />
          </Field>
          <Field label="Series">
            <input value={series} onChange={(e) => setSeries(e.target.value)} className={inputClass} />
          </Field>
          <div className="sm:col-span-2">
            <p className="mb-1 text-sm font-medium text-gray-700">Dimensions, in millimetres</p>
            <DimensionsInput value={dims} onChange={setDims} />
          </div>
          <div className="sm:col-span-2">
            <Field label="Description">
              <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className={inputClass} />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <p className="mb-1 text-sm font-medium text-gray-700">{tr("Specifications")}</p>
            <SpecsInput rows={specs} onChange={setSpecs} />
          </div>
        </div>
        <ErrorText error={localProblem ? new Error(localProblem) : mutation.error} />
        {mutation.isSuccess && <p className="mt-3 text-sm text-green-700">{tr("Saved.")}</p>}
        <div className="mt-4 flex gap-3">
          <button type="submit" disabled={mutation.isPending} className={primaryBtn}>
            {mutation.isPending ? tr("Saving...") : tr("Save model details")}
          </button>
          <button type="button" onClick={() => navigate("/products")} className={secondaryBtn}>
            {tr("Back to products")}
          </button>
        </div>
      </Card>
    </form>
  );
}

function AddVariants({ product }: { product: Product }) {
  const tr = useText();
  const refresh = useRefreshProduct();
  const { can } = useAuth();
  const canSeeCost = can("costs.view");
  const palette = useBrandColours(String(product.brand.id));
  const [rows, setRows] = useState<VariantRow[]>([blankRow()]);

  const mutation = useMutation({
    mutationFn: () =>
      api(`/products/${product.id}/variants`, {
        method: "POST",
        body: { variants: rowsToPayload(rows, canSeeCost) },
      }),
    onSuccess: () => {
      setRows([blankRow()]);
      refresh();
    },
  });

  return (
    <Card>
      <h2 className="mb-1 font-semibold text-gray-900">{tr("Add more colours or sizes")}</h2>
      <p className="mb-4 text-sm text-gray-500">For a new colour or size of this model.</p>
      <VariantQuickEntry rows={rows} onChange={setRows} canSeeCost={canSeeCost} palette={palette.data ?? []} />
      <ErrorText error={mutation.error} />
      <button type="button" onClick={() => mutation.mutate()} disabled={mutation.isPending} className={`${primaryBtn} mt-4`}>
        {mutation.isPending ? tr("Adding...") : tr("Add variants")}
      </button>
    </Card>
  );
}

function EditForm({ product }: { product: Product }) {
  const tr = useText();
  return (
    <div className="max-w-3xl space-y-6">
      <ModelDetails product={product} />
      <ImagesPanel productId={product.id} variants={product.variants} />
      <Card>
        <h2 className="mb-1 font-semibold text-gray-900">{tr("Colours and sizes")}</h2>
        <p className="mb-4 text-sm text-gray-500">
          Price changes affect future bills only. To mark a colour as verified, upload the manufacturer's colour sample.
        </p>
        <div className="space-y-4">
          {product.variants.map((v) => (
            <VariantEditor key={v.id} variant={v} productId={product.id} photos={productPhotos(product.images, [], v.id).map(p => p.medium)} sampleId={sampleImageId(product.images, v.id)} />
          ))}
        </div>
      </Card>
      <AddVariants product={product} />
    </div>
  );
}

export default function ProductEditPage() {
  const tr = useText();
  const { id } = useParams();
  const productId = Number(id);

  const { data, isLoading, error } = useQuery({
    queryKey: ["product", productId],
    queryFn: () => api<Product>(`/products/${productId}`),
  });

  return (
    <div>
      <PageHeader title={tr("Edit product")} />
      {isLoading && <Loading />}
      <ErrorText error={error} />
      {data && <EditForm product={data} />}
    </div>
  );
}
