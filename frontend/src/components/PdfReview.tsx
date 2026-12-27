import {CatalogueUpdate, initialChoices, type Choices, type ReviewInfo} from "./CatalogueUpdate";
import { PhotoColours } from "./PhotoColours";
import { useText } from "../language";
import { useState, type ReactNode, type PointerEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiUpload } from "../api";
import { useBrands, useCategories } from "../hooks";
import type { Product, ProductList, Spec } from "../types";
import { Card, ErrorText, Field, inputClass, primaryBtn, secondaryBtn } from "./ui";

type Option = { swatchHex?: string; sku?: string; colour?: string; colourCode?: string; size?: string };
type Model = {
  name: string;
  brand: string;
  category: string;
  modelCode?: string;
  series?: string;
  description?: string;
  specifications: Spec[];
  variants: Option[];
};
type Row = {
  id: number;
  rowKey: string;
  status: string;
  resultProductId: number | null;
  reviewedAt: string | null;
  error: string | null;
  extractedData: Model;
  reviewedData: Model | null;
  matchInfo: ReviewInfo & {
    page: number;
    productId: number | null;
    newVariants: number;
    changes: Record<string, unknown>;
    overwrite: string[];
    warning: string;
  };
};
type Image = {
  id: number;
  reviewStatus: string;
  sourcePage: number;
  duplicateOfImageId: number | null;
  proposedProductId: number | null;
  proposedVariantId: number | null;
  extractionMetadata: {
    kind: string;
    rowKey: string;
    name?: string;
    code?: string;
    method: string;
    replacementName?: string;
  };
};
export type PdfBatch = {
  id: number;
  sourceName: string;
  pdfProgress: {
    brand: string;
    category: string;
    state: string;
    models?: number;
    matched?: number;
    pending?: number;
    done: number[];
    total: number;
    failed: number[];
    empty: number[];
    photos: number;
    colours: number;
  };
  uploadError: string | null;
  rows: Row[];
  images: Image[];
};
const root = "/catalogue-imports";
const pdf = root + "/pdf";
const dataOf = (row: Row) => row.reviewedData ?? row.extractedData;
const thumb = (batch: number, img: Image) =>
  "/api" +
  root +
  "/" +
  batch +
  "/images/" +
  img.id +
  "/preview?v=" +
  encodeURIComponent(img.extractionMetadata.replacementName ?? "");

export function PdfUpload({ select }: { select: (id: number) => void }) {
  const tr = useText();
  const [brand, setBrand] = useState(""),
    [category, setCategory] = useState("");
  const brands = useBrands(),
    categories = useCategories();
  const [file, setFile] = useState<File>();
  const upload = useMutation({
    mutationFn: () => {
      const form = new FormData();
      form.append("file", file!);
      form.append("brand", brand.trim());
      if (category.trim()) form.append("category", category.trim());
      return apiUpload<{ id: number; resumed: boolean }>(pdf, form);
    },
    onSuccess: (r) => select(r.id),
  });
  return (
    <Card className="mb-5">
      <div className="grid gap-3 lg:grid-cols-3">
        <Field label="Manufacturer">
          <input
            className={inputClass}
            list="pdf-brands"
            placeholder="Choose or type a brand"
            value={brand}
            onChange={(e) => setBrand(e.target.value)}
          />
        </Field>
        <datalist id="pdf-brands">
          {brands.data?.map((b) => (
            <option key={b.id} value={b.name} />
          ))}
        </datalist>
        <Field label="Default category (optional)">
          <input
            className={inputClass}
            list="pdf-categories"
            placeholder="Uncategorised"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          />
        </Field>
        <datalist id="pdf-categories">
          {categories.data?.map((b) => (
            <option key={b.id} value={b.name} />
          ))}
        </datalist>
        <Field label="Catalogue PDF">
          <input
            className="w-full py-2"
            type="file"
            accept="application/pdf,.pdf"
            onChange={(e) => setFile(e.target.files?.[0])}
          />
        </Field>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          className={primaryBtn}
          disabled={!brand.trim() || !file || upload.isPending}
          onClick={() => upload.mutate()}
        >
          {upload.isPending ? tr("Uploading…") : tr("Read catalogue")}
        </button>
        <p className="text-sm text-gray-600">
          Up to 100 MB. You can leave this page and return from import history.
        </p>
      </div>
      {upload.data?.resumed && <p role="status">Opened the previous import for this file.</p>}
      <ErrorText error={upload.error} />
    </Card>
  );
}

type Refresh = { refresh: () => void };
function EditModel({ batch, row, close, refresh, photos }: { photos: string[]; batch: number; row: Row; close: () => void } & Refresh) {
  const tr = useText();
  const [model, set] = useState(dataOf(row));
  const [picker, pick] = useState<number | null>(null);
  const needsComparison = !!row.matchInfo.productId && JSON.stringify(dataOf(row)) !== JSON.stringify(model);
  const [choices, choose] = useState(() => initialChoices(row.matchInfo, !!row.reviewedData));
  const update = useMutation({
    mutationFn: (verify: boolean | Choices) =>
      api<Row>(pdf + "/" + batch + "/rows/" + row.id, {
        method: "PATCH",
        body: { data: model, ...(typeof verify === "boolean" ? choices : verify), verify: verify === true },
      }),
    onSuccess: (_, verify) => {
      refresh();
      if (verify === true) close();
    },
  });
  const fields = {
    name: tr("Product"),
    category: tr("Category"),
    modelCode: tr("Model code"),
    series: tr("Series"),
    description: tr("Description"),
  };
  return (
    <div className="space-y-3 border-t border-gray-200 pt-3">
      {Object.entries(fields).map(([k, title]) => (
        <Field key={k} label={title}>
          <input
            className={inputClass}
            value={model[k as keyof typeof fields] ?? ""}
            onChange={(e) => set({ ...model, [k]: e.target.value || undefined })}
          />
        </Field>
      ))}
      <b>{tr("Specifications")}</b>
      {model.specifications.map((spec, i) => (
        <div className="flex gap-1" key={i}>
          {(["label", "value"] as const).map((k) => (
            <input
              key={k}
              className={inputClass}
              aria-label={k}
              value={spec[k]}
              onChange={(e) =>
                set({
                  ...model,
                  specifications: model.specifications.map((s, j) =>
                    j === i ? { ...s, [k]: e.target.value } : s,
                  ),
                })
              }
            />
          ))}
          <button
            className="text-red-700"
            onClick={() => set({ ...model, specifications: model.specifications.filter((_, j) => j !== i) })}
          >
            {tr("Remove")}
          </button>
        </div>
      ))}
      <button
        className={secondaryBtn}
        onClick={() => set({ ...model, specifications: [...model.specifications, { label: "", value: "" }] })}
      >
        Add detail
      </button>
      <p className="font-semibold">Colour and size options</p>
      {model.variants.map((v, i) => (
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-gray-50 p-2" key={i}>
          {(["colour", "colourCode", "size", "sku"] as const).map((k) => (
            <input
              key={k}
              aria-label={k}
              className={inputClass}
              placeholder={k === "colourCode" ? tr("Colour code") : k}
              value={v[k] ?? ""}
              onChange={(e) =>
                set({
                  ...model,
                  variants: model.variants.map((s, j) =>
                    i === j ? { ...s, [k]: e.target.value || undefined } : s,
                  ),
                })
              }
            />
          ))}
          {!!photos.length && <>
            <button type="button" className={secondaryBtn + " col-span-2"} onClick={() => pick(picker === i ? null : i)}>
              {v.swatchHex && <span className="inline-block h-6 w-6 rounded border" style={{ backgroundColor: v.swatchHex }}/>}
              {tr("Choose colour from photo")}
            </button>
            {picker === i && <div className="col-span-2">
              <PhotoColours photos={photos} selected={v.swatchHex} choose={hex => set({
                ...model, variants: model.variants.map((item, j) => j === i ? { ...item, swatchHex: hex || undefined } : item),
              })}/>
            </div>}
          </>}
          <button
            className="text-red-700"
            onClick={() => {
              pick(null);
              set({
                ...model,
                variants: model.variants.length > 1 ? model.variants.filter((_, j) => i !== j) : [{}],
              });
            }}
          >
            {model.variants.length > 1 ? tr("Remove") : tr("Clear")}
          </button>
        </div>
      ))}
      <button className={secondaryBtn} onClick={() => set({ ...model, variants: [...model.variants, {}] })}>
        Add option
      </button>
      {!needsComparison && <CatalogueUpdate info={row.matchInfo} model={model} choices={choices} change={choose} busy={update.isPending}
        match={id=>update.mutate({targetProductId:id,overwrite:[]})} />}
      {needsComparison && <p>{tr("Save a draft to compare new edits.")}</p>}
      <div className="flex flex-wrap gap-2">
        <button className={secondaryBtn} disabled={update.isPending} onClick={() => update.mutate(needsComparison ? {...choices,assignOption:undefined} : false)}>
          {tr("Save draft")}
        </button>
        <button disabled={update.isPending || needsComparison || !!row.matchInfo.assignment && choices.assignOption==null} className={primaryBtn} onClick={() => update.mutate(true)}>
          {tr("Verify model")}
        </button>
        <button onClick={close}>{tr("Cancel")}</button>
      </div>
      <ErrorText error={update.error} />
    </div>
  );
}

type Point = { x: number; y: number };
function Crop({ batch, row, refresh }: { batch: PdfBatch; row: Row } & Refresh) {
  const [page, setPage] = useState(row.matchInfo.page);
  const [start, setStart] = useState<Point>(),
    [end, setEnd] = useState<Point>();
  const [code, setCode] = useState("");
  const box =
    start && end
      ? {
          x: Math.min(start.x, end.x),
          y: Math.min(start.y, end.y),
          w: Math.abs(start.x - end.x),
          h: Math.abs(start.y - end.y),
        }
      : null;
  const crop = useMutation({
    mutationFn: () =>
      api(pdf + "/" + batch.id + "/crop", {
        method: "POST",
        body: { ...box, rowId: row.id, page, colourCode: code || undefined },
      }),
    onSuccess: () => {
      setStart(undefined);
      refresh();
    },
  });
  function point(e: PointerEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    };
  }
  return (
    <details>
      <summary>Crop from page {row.matchInfo.page}</summary>
      <select
        aria-label="Source page"
        className={inputClass}
        value={page}
        onChange={(e) => {
          setPage(Number(e.target.value));
          setStart(undefined);
        }}
      >
        {batch.pdfProgress.done.map((n) => (
          <option key={n} value={n}>
            Page {n}
          </option>
        ))}
      </select>
      <p>Drag around the photo or sample.</p>
      <div
        className="relative my-2 cursor-crosshair touch-none select-none"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          setStart(point(e));
          setEnd(point(e));
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) setEnd(point(e));
        }}
      >
        <img
          loading="lazy"
          className="pointer-events-none w-full"
          src={"/api" + pdf + "/" + batch.id + "/page/" + page}
          alt="Original page"
        />
        {box && (
          <div
            className="absolute border-2 border-green-600 bg-green-600/20"
            style={{
              left: box.x * 100 + "%",
              top: box.y * 100 + "%",
              width: box.w * 100 + "%",
              height: box.h * 100 + "%",
            }}
          />
        )}
      </div>
      <select
        aria-label="Crop type"
        value={code}
        className={inputClass}
        onChange={(e) => setCode(e.target.value)}
      >
        <option value="">Product photo</option>
        {dataOf(row)
          .variants.filter((v) => v.colourCode)
          .map((v, i) => (
            <option key={i} value={v.colourCode}>
              Swatch · {v.colourCode}
            </option>
          ))}
      </select>
      <button
        className={secondaryBtn}
        disabled={!box || box.w < 0.01 || box.h < 0.01 || crop.isPending}
        onClick={() => crop.mutate()}
      >
        Save crop for review
      </button>
      <ErrorText error={crop.error} />
    </details>
  );
}

function Photo({ batch, img, refresh }: { batch: number; img: Image } & Refresh) {
  const tr = useText();
  const [search, find] = useState("");
  const [productId, pick] = useState(img.proposedProductId ?? 0);
  const [variantId, variant] = useState(img.proposedVariantId ?? 0);
  const [primary, main] = useState(false);
  const [rights, grant] = useState(false);
  const searchResults = useQuery({
    queryKey: ["products", "photo", search],
    queryFn: () => api<ProductList>("/products?search=" + encodeURIComponent(search)),
    enabled: !!search.trim(),
  });
  const target = useQuery({
    queryKey: ["product", productId],
    queryFn: () => api<Product>("/products/" + productId),
    enabled: !!productId,
  });
  const sample = img.extractionMetadata.kind === "sample";
  const url = root + "/" + batch + "/images/" + img.id;
  const save = useMutation({
    mutationFn: (action: File | "APPROVE" | "REJECT") => {
      if (action instanceof File) {
        const form = new FormData();
        form.append("file", action);
        return apiUpload(url + "/replacement", form);
      }
      return api(url, {
        method: "PATCH",
        body:
          action === "REJECT"
            ? { decision: action }
            : {
                decision: action,
                productId,
                variantId: variantId || null,
                rightsStatus: "VERIFIED",
                role: sample ? "COLOUR_SAMPLE" : primary && !variantId ? "PRIMARY" : "SECONDARY",
              },
      });
    },
    onSuccess: () => {
      grant(false);
      refresh();
    },
  });
  return (
    <div className="space-y-2 rounded-lg border border-gray-200 p-3">
      <h4 className="font-semibold">
        {sample ? "Colour sample " + img.extractionMetadata.code : "Product photograph"}
      </h4>
      <img
        loading="lazy"
        className="h-40 w-full object-contain"
        alt="Extracted image"
        src={thumb(batch, img)}
      />
      <p>
        {img.extractionMetadata.method} · page {img.sourcePage} {img.extractionMetadata.code}
      </p>
      {img.duplicateOfImageId && (
        <p className="text-amber-800">Possible duplicate of image #{img.duplicateOfImageId}</p>
      )}
      <label className="block">
        {sample ? "Replace sample" : "Replace photo"}
        <input
          type="file"
          className="w-full"
          accept="image/jpeg,image/png,image/webp"
          disabled={save.isPending}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) save.mutate(file);
          }}
        />
      </label>
      <details>
        <summary>Assign to another product</summary>
        <input
          placeholder="Search name or model"
          className={inputClass}
          value={search}
          onChange={(e) => find(e.target.value)}
        />
        {searchResults.data?.items.map((p) => (
          <button
            className="block p-2 text-left text-green-800"
            key={p.id}
            onClick={() => {
              pick(p.id);
              variant(0);
              find("");
              grant(false);
            }}
          >
            {p.brand.name} · {p.name} {p.modelCode}
          </button>
        ))}
      </details>
      <b>{target.data ? target.data.name + " · " + target.data.brand.name : "Choose a product"}</b>
      {target.data && (
        <select
          aria-label="Assign image"
          value={variantId}
          className={inputClass}
          onChange={(e) => {
            variant(Number(e.target.value));
            grant(false);
          }}
        >
          <option value="">{sample ? "Choose a colour" : tr("Whole product")}</option>
          {target.data.variants.map((v) => (
            <option key={v.id} value={v.id}>
              {[v.colourCode, v.colour, v.size, v.sku].filter(Boolean).join(" · ")}
            </option>
          ))}
        </select>
      )}
      {!sample && !variantId && (
        <label className="block">
          <input type="checkbox" checked={primary} onChange={(e) => main(e.target.checked)} /> Make primary
          photo
        </label>
      )}
      <label className="block">
        <input type="checkbox" checked={rights} onChange={(e) => grant(e.target.checked)} /> I checked the{" "}
        {sample ? "swatch" : "photo"} and usage rights
      </label>
      <button
        className={primaryBtn}
        disabled={!rights || !target.data || (sample && !variantId) || save.isPending}
        onClick={() => save.mutate("APPROVE")}
      >
        {sample ? "Approve swatch" : tr("Approve photo")}
      </button>
      <button className="ml-3 text-red-700" disabled={save.isPending} onClick={() => save.mutate("REJECT")}>
        {tr("Remove")}
      </button>
      <ErrorText error={save.error ?? target.error ?? searchResults.error} />
    </div>
  );
}

function Palette({ batch, images, refresh }: { batch: number; images: Image[] } & Refresh) {
  const [rights, grant] = useState(false);
  const [exclude, skip] = useState<number[]>([]);
  const ids = images.filter((i) => i.reviewStatus === "PENDING" && !exclude.includes(i.id)).map((i) => i.id);
  const approve = useMutation({
    mutationFn: () =>
      api<{ added: number; kept: number }>(pdf + "/" + batch + "/library", {
        method: "POST",
        body: { verified: true, ids: ids.slice(0, 300) },
      }),
    onSuccess: () => {
      refresh();
      grant(false);
    },
  });
  if (!images.length) return null;
  return (
    <details className="rounded-xl border border-gray-200 bg-white p-4">
      <summary>Manufacturer colour library · {images.length} printed samples</summary>
      <p className="my-2 text-sm">
        Uncheck incorrect samples. Existing colours are kept. A colour becomes available on a model only when
        its code is listed on that model.
      </p>
      <button className={secondaryBtn} disabled={approve.isPending} onClick={() => {
        skip(exclude.length ? [] : images.map((i) => i.id));
        grant(false);
      }}>{exclude.length ? "Select all colours" : "Clear colour selection"}</button>
      <div className="grid max-h-80 grid-cols-2 gap-3 overflow-auto py-3 md:grid-cols-3">
        {images.map((img) => (
          <label key={img.id} className="flex items-center gap-2 text-sm">
            {img.reviewStatus === "PENDING" && (
              <input
                type="checkbox"
                checked={!exclude.includes(img.id)}
                onChange={(e) =>
                  skip(e.target.checked ? exclude.filter((i) => i !== img.id) : [...exclude, img.id])
                }
              />
            )}
            <img className="size-10" loading="lazy" alt="" src={thumb(batch, img)} />
            {img.extractionMetadata.code} · {img.extractionMetadata.name}
          </label>
        ))}
      </div>
      <label className="mr-3 text-sm">
        <input type="checkbox" checked={rights} onChange={(e) => grant(e.target.checked)} /> I checked these
        samples and usage rights
      </label>
      <button
        className={primaryBtn}
        disabled={!rights || !ids.length || approve.isPending}
        onClick={() => approve.mutate()}
      >
        Save {Math.min(ids.length, 300)} colours
      </button>
      {approve.data && (
        <p>
          {approve.data.added} added · {approve.data.kept} existing colours kept
        </p>
      )}
      <ErrorText error={approve.error} />
    </details>
  );
}

function eligible(row: Row) {
  return row.status === "PENDING" && !row.error && !row.matchInfo.requiresReview && !row.matchInfo.overwrite?.length &&
    !Object.keys(row.matchInfo.changes ?? {}).length && !row.matchInfo.warning?.startsWith("Repeated model");
}

async function verifyRows(batch: number, rows: Row[]) {
  let verified = 0;
  // Keep each request below Express's JSON size limit even for large catalogues.
  for (let start = 0; start < rows.length; start += 500) {
    const result = await api<{ verified: number }>(pdf + "/" + batch + "/verify-all", {
      method: "POST", body: { rows: rows.slice(start, start + 500).map(({ id, reviewedAt }) => ({ id, reviewedAt })) },
    });
    verified += result.verified;
  }
  return { verified, skipped: rows.length - verified };
}

function ModelCard({
  batch,
  row,
  images,
  refresh,
}: { batch: PdfBatch; row: Row; images: Image[] } & Refresh) {
  const tr = useText();
  const [edit, toggle] = useState(false),
    [media, review] = useState(false);
  const info = row.matchInfo,
    p = dataOf(row),
    done = row.status === "IMPORTED";
  const check = useMutation({
    mutationFn: () => verifyRows(batch.id, [row]),
    onSuccess: result => { if (result.skipped) toggle(true); refresh(); },
  });
  const skip = useMutation({
    mutationFn: () =>
      api(root + "/" + batch.id + "/rows/" + row.id, { method: "PATCH", body: { decision: "REJECT" } }),
    onSuccess: refresh,
  });
  const photos = images.filter((i) => i.extractionMetadata.kind === "photo" && i.reviewStatus !== "REJECTED");
  const pending = images
    .filter((i) => i.reviewStatus === "PENDING")
    .sort(
      (a, b) =>
        Number(a.extractionMetadata.kind === "sample") - Number(b.extractionMetadata.kind === "sample"),
    );
  return (
    <article className="min-w-0 space-y-3 rounded-xl border border-stone-200 bg-white p-4 text-sm">
      <div className="flex items-center justify-between">
        <b className={row.status === "APPROVED" || done ? "text-green-800" : "text-amber-800"}>
          {tr(done ? "Added" : row.status === "APPROVED" ? "Ready to add" :
            row.status === "REJECTED" ? "Skipped" : "Needs checking")}
        </b>
        <a
          className="text-green-800 underline"
          href={"/api" + root + "/" + batch.id + "/source#page=" + info.page}
          target="_blank"
          rel="noreferrer"
        >
          Page {info.page} ↗
        </a>
      </div>
      <div className="flex gap-2 overflow-x-auto rounded-lg bg-stone-50">
        {photos.map((img) => (
          <img
            key={img.id}
            className="h-48 w-full shrink-0 object-contain"
            alt={p.name}
            loading="lazy"
            src={thumb(batch.id, img)}
          />
        ))}
        {!photos.length && <p className="p-3 text-stone-500">No individual photo</p>}
      </div>
      <div>
        <h3 className="break-words text-lg font-semibold">
          {p.name} {p.name !== p.modelCode && p.modelCode}
        </h3>
        <p>
          {p.brand} · {p.category}
        </p>
        <p className="text-gray-500">
          {info.productId ? tr("Existing model") : tr("New model")} · {info.newVariants} new options
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {p.variants.map((v, i) => {
          const sample = images.find(
            (a) =>
              a.reviewStatus !== "REJECTED" &&
              a.extractionMetadata.kind === "sample" &&
              a.extractionMetadata.code === v.colourCode,
          );
          return (
            <div className="flex items-center gap-1 rounded-md bg-stone-50 p-1" key={i}>
              {sample && (
                <img loading="lazy" className="h-8" alt="Colour sample" src={thumb(batch.id, sample)} />
              )}
              {!sample && v.swatchHex && <span className="h-7 w-7 rounded border border-dashed" title={tr("Approximate swatch")} style={{backgroundColor:v.swatchHex}}/>}
              {[v.colour, v.colourCode, v.size, v.sku].filter(Boolean).join(" · ") || "Standard"}
            </div>
          );
        })}
      </div>
      {(p.description || !!p.specifications.length) && <details>
        <summary className="cursor-pointer py-2">{tr("Product details")}</summary>
        {p.description && <p>{p.description}</p>}
        {p.specifications.map((s, i) => (
        <p key={i} className="text-gray-600">
          {s.label === "Details" ? "" : s.label + " "}
          {s.value}
        </p>
      ))}
      </details>}
      {!done && (row.error || info.warning) && <p className="text-amber-800">{tr(row.error || info.warning)}</p>}
      {!done && (
        <div className="flex flex-wrap gap-4">
          {!edit && eligible(row) && <button className={primaryBtn} disabled={check.isPending || skip.isPending}
            onClick={() => check.mutate()}>{tr("Looks correct")}</button>}
          <button className={secondaryBtn} disabled={check.isPending || skip.isPending} onClick={() => toggle(!edit)}>
            {tr(edit ? "Close" : row.status === "REJECTED" ? "Review again" : info.requiresReview ? "Review updates" : "Edit details")}
          </button>
          {!edit && row.status !== "REJECTED" && (
            <button disabled={check.isPending || skip.isPending} className="min-h-11 text-red-700" onClick={() => skip.mutate()}>
              {tr("Skip model")}
            </button>
          )}
        </div>
      )}
      <ErrorText error={skip.error ?? check.error} />
      {check.data?.skipped && edit ? <p>{tr("Check this product individually.")}</p> : null}
      {edit && <EditModel key={row.reviewedAt??row.id} photos={photos.map(img => thumb(batch.id, img) + "&size=medium")} batch={batch.id} row={row} close={() => toggle(false)} refresh={refresh} />}
      {(done || edit) && <Crop batch={batch} row={row} refresh={refresh} />}
      {done && row.resultProductId && (
        <Link className="block text-green-800 underline" to={"/products/" + row.resultProductId + "/edit"}>
          Open product or upload photos
        </Link>
      )}
      {done && !!pending.length && (
        <button className="font-medium text-green-800" onClick={() => review(!media)}>
          {media ? "Hide images" : tr("Review images")} ({pending.length})
        </button>
      )}
      {media &&
        pending.map((img) => (
          <Photo key={img.id + "-" + img.proposedProductId} batch={batch.id} img={img} refresh={refresh} />
        ))}
    </article>
  );
}

export default function PdfReview({ batch, refresh, media }: { media: ReactNode; batch: PdfBatch } & Refresh) {
  const tr = useText();
  const client = useQueryClient();
  const [selection, filter] = useState(""),
    [page, turn] = useState(0);
  const p = batch.pdfProgress;
  const complete = p.state === "READY";
  const rows = batch.rows;
  const pending = rows.filter((r) => r.status === "PENDING" || r.status === "ERROR");
  const candidates = pending.filter(eligible);
  const ready = rows.filter((r) => r.status === "APPROVED");
  const added = rows.filter(r => r.status === "IMPORTED");
  const skipped = rows.filter(r => r.status === "REJECTED");
  const groups = [
    { name: "Needs checking", rows: pending },
    { name: "Ready to add", rows: ready },
    { name: "Added", rows: added },
    { name: "Skipped", rows: skipped },
  ];
  const active = groups.find(g => g.name === selection && g.rows.length) ?? groups.find(g => g.rows.length);
  const tab = active?.name;
  const items = active?.rows ?? [];
  const modelCount = complete ? rows.length : (p.models ?? 0);
  const byRow = new Map<string, Image[]>();
  for (const img of batch.images) {
    const key = img.extractionMetadata.rowKey;
    if (!byRow.has(key)) byRow.set(key, []);
    byRow.get(key)!.push(img);
  }
  const refreshAll = () => {
    refresh();
    for (const key of [
      "product",
      "products",
      "stock-summary",
      "brand-colours",
      "brands",
      "categories",
      "variant-search",
      "dashboard",
    ])
      void client.invalidateQueries({ queryKey: [key] });
  };
  const verify = useMutation({
    mutationFn: () => verifyRows(batch.id, candidates),
    onSuccess: result => { filter(result.verified ? "Ready to add" : "Needs checking"); turn(0); },
    onSettled: refresh,
  });
  const approve = useMutation({
    mutationFn: () =>
      api<{ imported: number }>(root + "/" + batch.id + "/finalize", {
        method: "POST",
        body: { approveAll: true },
      }),
    onSuccess: () => { refreshAll(); filter("Added"); turn(0); },
  });
  const retry = useMutation({
    mutationFn: () => api(pdf + "/" + batch.id + "/retry", { method: "POST" }),
    onSuccess: refresh,
  });
  const pages = Math.max(1, Math.ceil(items.length / 12)),
    current = Math.min(pages - 1, page);
  const unassigned = batch.images.filter(
    (img) =>
      img.extractionMetadata.kind === "photo" &&
      !img.extractionMetadata.rowKey &&
      img.reviewStatus === "PENDING",
  );
  return (
    <>
      <Card>
        <h2 className="break-words font-semibold">{batch.sourceName}</h2>
        <p>
          {p.brand} ·{" "}
          {p.state === "QUEUED"
            ? "Waiting to start"
            : p.state === "READING"
              ? "Reading pages"
              : p.state === "STOPPED"
                ? "Stopped"
                : tr("Review")}{" "}
          · {p.done.length} of {p.total || "…"} pages
        </p>
        {!complete && <progress className="my-3 w-full accent-green-800" value={p.done.length} max={p.total || 1} />}
        <p className="my-2 text-sm text-gray-600">{modelCount} {tr("Models")} · {p.photos} {tr("Photos")} · {p.colours} {tr("Swatches")}</p>
        {batch.uploadError && <p className="text-red-700">{batch.uploadError}</p>}
        {!!p.empty.length && (
          <p className="mb-2 text-sm">
            No models detected on pages {p.empty.join(", ")}.{" "}
            <a
              href={"/api" + root + "/" + batch.id + "/source"}
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              Check original
            </a>
          </p>
        )}
        {(p.state === "STOPPED" || !!p.failed.length) && (
          <button
            className={secondaryBtn}
            disabled={retry.isPending || p.state === "READING"}
            onClick={() => retry.mutate()}
          >
            Retry unfinished pages {p.failed.join(", ")}
          </button>
        )}
        <ErrorText error={approve.error ?? retry.error ?? verify.error} />
        {complete && (
          <>
            <h2 className="mt-4 text-lg font-semibold">{tr("1. Check products")}</h2>
            <p className="mb-3 text-gray-600">{tr("Unchecked products stay here as drafts. Adding a product leaves stock unchanged.")}</p>
            <div className="flex flex-wrap gap-2">
              {groups.map(g => (
                <button key={g.name} aria-pressed={tab === g.name}
                  className={tab === g.name ? primaryBtn : secondaryBtn} disabled={!g.rows.length}
                  onClick={() => { filter(g.name); turn(0); }}>
                  {tr(g.name)} ({g.rows.length})
                </button>
              ))}
            </div>
            {tab === "Needs checking" && candidates.length > 0 &&
              <button className={secondaryBtn + " mt-3"} disabled={verify.isPending || approve.isPending}
                onClick={() => {
                  if (window.confirm(tr("Have you checked these products across all pages? Conflicts stay in review.") + " (" + candidates.length + ")"))
                    verify.mutate();
                }}>
                {tr(verify.isPending ? "Saving…" : "Verify all eligible products")} ({candidates.length})
              </button>}
            {verify.data && !approve.isSuccess && <p role="status" className="my-2 text-sm">
              {verify.data.verified} {tr("verified")} · {verify.data.skipped} {tr("to review")}
            </p>}
            {tab === "Ready to add" &&
              <button className={primaryBtn + " mt-3"} disabled={approve.isPending || verify.isPending}
                onClick={() => {
                  if (window.confirm(tr("Add all ready products to the catalogue? Stock will stay the same.") + " (" + ready.length + ")"))
                    approve.mutate();
                }}>
                {approve.isPending ? tr("Saving…") : tr("Add to catalogue")} ({ready.length})
              </button>}
            {approve.data && (
              <p role="status" className="mt-2 text-green-800">
                {approve.data.imported} {tr("products added. Check photos and colours separately.")}
              </p>
            )}
          </>
        )}
      </Card>
      {complete && (
        <>
          {(tab === "Added" || !rows.length || batch.images.some(i => i.extractionMetadata.kind === "library")) && <>
            <h2 className="text-lg font-semibold">{tr("2. Photos and colours")}</h2>
            {tab === "Added" && media}
          <Palette
            batch={batch.id}
            images={batch.images.filter((img) => img.extractionMetadata.kind === "library")}
            refresh={refreshAll}
          />
          </>}
          {!!unassigned.length && (
            <details>
              <summary>Unassigned photos ({unassigned.length})</summary>
              {unassigned.map((img) => (
                <Photo key={img.id} batch={batch.id} img={img} refresh={refreshAll} />
              ))}
            </details>
          )}
          <div className="grid items-start gap-4 xl:grid-cols-2">
            {items.slice(current * 12, current * 12 + 12).map((row) => (
              <ModelCard
                key={row.id}
                batch={batch}
                row={row}
                images={byRow.get(row.rowKey) ?? []}
                refresh={refreshAll}
              />
            ))}
          </div>
          {!items.length && <p>No models in this view.</p>}
          {pages > 1 && (
            <div className="flex items-center gap-3">
              <button className={secondaryBtn} disabled={!current} onClick={() => turn(current - 1)}>
                {tr("Previous")}
              </button>
              {current + 1} of {pages}
              <button
                className={secondaryBtn}
                disabled={current + 1 >= pages}
                onClick={() => turn(current + 1)}
              >
                {tr("Next")}
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}
