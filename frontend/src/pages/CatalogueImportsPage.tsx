import {SheetUpdate, type ReviewInfo} from "../components/CatalogueUpdate";
import { useText } from "../language";
import { usePendingPhotos } from "../hooks";
import PhotoReview from "../components/PhotoReview";
import PdfReview, { PdfUpload, type PdfBatch } from "../components/PdfReview";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../auth";
import { useState } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiUpload } from "../api";
import { Card, ErrorText, PageHeader, primaryBtn, secondaryBtn } from "../components/ui";

type ImportRow = {
  id: number;
  rowKey: string;
  extractedData: {
    name: string;
    brand: string;
    category: string;
    modelCode?: string;
    series?: string;
    description?: string;
    specifications?: { label: string; value: string }[];
    variants?: { sku?: string; colour?: string; colourCode?: string; size?: string; listPrice?: string }[];
  };
  reviewedAt: string | null;
  matchInfo: ReviewInfo & {
    productId: number | null;
    newVariants: number;
    newBrand: boolean;
    newCategory: boolean;
    rowNumbers?: number[];
  };
  status: string;
  error: string | null;
};
type ImportImage = {
  id: number;
  sourceName: string;
  sourcePage: number | null;
  sourceSheet: string | null;
  extractionMetadata: Record<string, unknown>;
  confidence: string;
  matchEvidence: string[];
  proposedProductId: number | null;
  proposedVariantId: number | null;
  reviewStatus: string;
  rightsStatus: string;
  duplicateOfImageId: number | null;
};
type Batch = {
  id: number;
  sourceName: string;
  status: string;
  sourceType: string;
  remaining: number;
  uploadedAt: string;
  rows: ImportRow[];
  images: ImportImage[];
};

export default function CatalogueImportsPage() {
  const tr = useText();
  const { can } = useAuth();
  const pending = usePendingPhotos();
  const [params, setParams] = useSearchParams();
  const pdf = params.has("pdf");
  const selected = Number(params.get("batch"));
  function setSelected(id: number, isPdf = pdf) {
    setParams(isPdf ? { pdf: "1", batch: String(id) } : { batch: String(id) });
    setLimit(50);
  }
  const [file, setFile] = useState<File | null>(null);
  const [productIds, setProductIds] = useState<Record<number, string>>({});
  const [variantIds, setVariantIds] = useState<Record<number, string>>({});
  const [rights, setRights] = useState<Record<number, boolean>>({});
  const [limit, setLimit] = useState(50);
  const client = useQueryClient();
  const batches = useQuery({
    queryKey: ["catalogue-imports"],
    queryFn: () => api<Omit<Batch, "rows" | "images">[]>("/catalogue-imports"),
  });
  const currentId = Number.isSafeInteger(selected) && selected > 0 ? selected :
    batches.data?.find(b => (b.sourceType === "application/pdf") === pdf)?.id ?? null;
  const matching = useIsMutating({mutationKey:["catalogue-match",currentId]}) > 0;
  const batch = useQuery({
    queryKey: ["catalogue-import", currentId],
    queryFn: () => api<Batch & PdfBatch>(`/catalogue-imports/${currentId}?compact=true`),
    refetchInterval: (q) =>
      ["QUEUED", "READING"].includes(q.state.data?.pdfProgress?.state ?? "") ? 2500 : false,
    enabled: currentId !== null,
  });
  const refresh = () => {
    client.invalidateQueries({ queryKey: ["pending-photos"] });
    client.invalidateQueries({ queryKey: ["product-images"] });
    client.invalidateQueries({ queryKey: ["catalogue-imports"] });
    return client.invalidateQueries({ queryKey: ["catalogue-import", currentId] });
  };
  const upload = useMutation({
    mutationFn: async () => {
      const form = new FormData();
      form.append("file", file!);
      return apiUpload<Batch>("/catalogue-imports", form);
    },
    onSuccess: (value) => {
      setSelected(value.id);
      setFile(null);
      refresh();
    },
  });
  const reviewRow = useMutation({
    mutationFn: (id: number) =>
      api(`/catalogue-imports/${currentId}/rows/${id}`, { method: "PATCH", body: { decision: "REJECT" } }),
    onSuccess: refresh,
  });
  const reviewImage = useMutation({
    mutationFn: (input: { id: number; body: Record<string, unknown> }) =>
      api(`/catalogue-imports/${currentId}/images/${input.id}`, { method: "PATCH", body: input.body }),
    onSuccess: () => {
      refresh();
      for (const key of ["product", "products", "stock-summary"])
        void client.invalidateQueries({ queryKey: [key] });
    },
  });
  const replaceImage = useMutation({
    mutationFn: async (input: { id: number; file: File }) => {
      const form = new FormData();
      form.append("file", input.file);
      return apiUpload(`/catalogue-imports/${currentId}/images/${input.id}/replacement`, form);
    },
    onSuccess: refresh,
  });
  const finalize = useMutation({
    mutationFn: (id: number) =>
      api<{ imported: number; newVariants: number }>(`/catalogue-imports/${id}/finalize`, {
        method: "POST",
        body: { approveAll: true },
      }),
    onSuccess: () => {
      refresh();
      for (const key of [
        "products",
        "product",
        "variant-search",
        "brand-colours",
        "stock-summary",
        "dashboard",
        "brands",
        "categories",
      ])
        void client.invalidateQueries({ queryKey: [key] });
    },
  });
  const classicRows = (batch.data?.rows ?? []).filter((row) => !row.rowKey.startsWith("ai-"));

  const valid = classicRows.filter(
    (row) => !row.error && (row.status==="APPROVED" || (row.status==="PENDING" && !row.matchInfo.requiresReview)) && row.matchInfo.rowNumbers,
  );
  const media = <>
    <PhotoReview key={"swatches-" + currentId} photos={pending.swatches.filter(p => p.importId === currentId)} />
    <PhotoReview key={currentId} photos={pending.photos.filter(p => p.importId === currentId)} />
  </>;
  const errors = classicRows.filter(r=>r.error && !r.matchInfo.canLink && r.status!=="REJECTED");
  const toReview = classicRows.filter(r=>(r.status==="ERROR" && r.matchInfo.canLink) ||
    (r.status==="PENDING" && r.matchInfo.requiresReview));
  const priority = new Set([...errors,...toReview]);
  const sortedRows = [...priority,...classicRows.filter(row=>!priority.has(row))];
  return (
    <div>
      <PageHeader title={tr("Upload catalogue")} subtitle="Import product details and photos. New models start with zero recorded stock.">
        <Link to="/products/new" className={secondaryBtn}>
          {tr("Add product manually")}
        </Link>
      </PageHeader>
      <div className="mb-3 flex flex-wrap gap-2">
        <button className={pdf ? primaryBtn : secondaryBtn} aria-pressed={pdf} onClick={() => setParams({ pdf: "1" })}>
          {tr("Upload catalogue PDF")}
        </button>
        <button className={!pdf ? primaryBtn : secondaryBtn} aria-pressed={!pdf} onClick={() => setParams({})}>
          {tr("Import Excel")}
        </button>
        {can("stock.view") && can("stock.manage") && (
          <Link to="/stock?import=1" className={secondaryBtn}>{tr("Import stock quantities")}</Link>
        )}
      </div>
      {pdf ? (
        <PdfUpload
          select={(id) => {
            setSelected(id);
            void client.invalidateQueries({ queryKey: ["catalogue-import", id] });
            refresh();
          }}
        />
      ) : (
        <>
          <a className={secondaryBtn} href="/api/catalogue-imports/template">
            {tr("Download Excel template")}
          </a>
          <Card className="mb-5">
            <p className="mb-3 text-sm">
              {tr("Leave SKU blank to generate it. Enter quantities separately in Stock overview. Photos can be added later.")}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <input
                aria-label={tr("Catalogue file")}
                type="file"
                accept=".csv,.xlsx"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              <button
                className={primaryBtn}
                disabled={!file || upload.isPending}
                onClick={() => upload.mutate()}
              >
                {upload.isPending ? tr("Reading…") : tr("Preview products")}
              </button>
            </div>
            <ErrorText error={upload.error} />
          </Card>
        </>
      )}
      <ErrorText error={batches.error ?? batch.error ?? pending.error} />
      <div className="grid gap-5 lg:grid-cols-[240px_minmax(0,1fr)]">
        <details className="min-w-0 self-start rounded-xl border border-gray-200 bg-white p-4">
          <summary className="cursor-pointer py-2 font-semibold">{tr("Import history")} ({batches.data?.length ?? 0})</summary>
          <div className="space-y-2">
            {batches.data?.map((item) => (
              <button
                key={item.id}
                onClick={() => {
                  setSelected(item.id, item.sourceType === "application/pdf");
                }}
                className={`block w-full rounded-lg border p-3 text-left text-sm ${item.id === currentId ? "border-green-700 bg-green-50" : "border-gray-200"}`}
              >
                <span className="block truncate font-medium">{item.sourceName}</span>
                <span className="text-gray-500">
                  {new Date(item.uploadedAt).toLocaleDateString("en-IN")} · {item.remaining ? item.remaining + " " + tr("to review") : item.status === "COMPLETED" ? tr("Added") : tr("Open")}
                </span>
              </button>
            ))}
          </div>
        </details>
        <div className="min-w-0 space-y-5">
          {batch.data?.pdfProgress ? (
            <PdfReview media={media} batch={batch.data} key={batch.data.id} refresh={refresh} />
          ) : (
            batch.data && (
              <>
                {media}
                <Card>
                  <h2 className="break-all font-semibold">{batch.data.sourceName}</h2>
                  <p className="my-2 text-sm">
                    {valid.length} {tr("Ready")} · {toReview.length} {tr("Review updates")} · {errors.length} {tr("Errors")}
                    Approval creates missing brands, categories and variants.
                  </p>
                  <button
                    className={primaryBtn}
                    disabled={!valid.length || matching || finalize.isPending || reviewRow.isPending}
                    onClick={() => finalize.mutate(batch.data!.id)}
                  >
                    {finalize.isPending ? tr("Importing…") : "Approve and import " + valid.length + " models"}
                  </button>
                  {finalize.isSuccess && finalize.variables === currentId && (
                    <p role="status" className="mt-2 text-green-800">
                      Processed {finalize.data.imported} models. Added {finalize.data.newVariants ?? 0}{" "}
                      variants.
                    </p>
                  )}
                  <ErrorText error={reviewRow.error ?? finalize.error} />
                  {errors.length > 0 && (
                    <p className="mt-3 text-sm text-red-700">
                      Correct the flagged rows in your file and upload again. Only valid models will be
                      imported.
                    </p>
                  )}
                  <div className="mt-3 divide-y divide-gray-200">
                    {sortedRows.slice(0, limit).map((row) => {
                      const p = row.extractedData,
                        m = row.matchInfo;
                      return (
                        <div className="py-3 text-sm" key={row.id}>
                          <div className="flex flex-wrap justify-between gap-2">
                            <b>
                              Row {m.rowNumbers?.join(", ") ?? row.rowKey} · {p.name || "Missing name"}{" "}
                              {p.modelCode}
                            </b>
                            {(row.status === "PENDING" || (row.status==="ERROR" && m.canLink)) && m.rowNumbers && (
                              <button
                                className="text-red-700"
                                disabled={reviewRow.isPending || finalize.isPending}
                                onClick={() => reviewRow.mutate(row.id)}
                              >
                                {tr("Skip model")}
                              </button>
                            )}
                          </div>
                          <p>
                            {p.brand} {m.newBrand && "(new brand)"} · {p.category}{" "}
                            {m.newCategory && "(new category)"} · {p.series}
                          </p>
                          <p className="text-green-800">
                            {row.status === "PENDING"
                              ? m.rowNumbers
                                ? (m.productId ? tr("Existing model") : tr("New model")) +
                                  " · " +
                                  m.newVariants +
                                  " new variants"
                                : "Previous import – upload a new spreadsheet"
                              : row.status==="APPROVED" ? tr("Ready") : row.status}
                          </p>
                          {row.error && <p className="text-red-700">{row.error}</p>}
                          {p.variants?.map((v, i) => (
                            <p key={i}>
                              {[
                                v.sku || tr("Automatic SKU"),
                                v.colour,
                                v.colourCode,
                                v.size,
                                v.listPrice && "₹" + v.listPrice,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                          ))}
                          <p className="text-gray-500">
                            {p.description}{" "}
                            {Array.isArray(p.specifications) &&
                              p.specifications.map((v) => v.label + ": " + v.value).join(" · ")}
                          </p>
                          {m.rowNumbers && ((!row.error && ["PENDING","APPROVED"].includes(row.status)) || (m.canLink && row.status==="ERROR")) &&
                            <SheetUpdate key={row.reviewedAt??row.id} batch={batch.data!.id} row={row} refresh={refresh}/>}
                        </div>
                      );
                    })}
                  </div>
                  {limit < classicRows.length && (
                    <button className={secondaryBtn} onClick={() => setLimit(limit + 50)}>
                      {tr("Show more models")}
                    </button>
                  )}
                </Card>
                {batch.data.images.length > 0 && (
                  <Card>
                    <h2 className="mb-1 font-semibold">Extracted images · separate approval</h2>
                    <p className="mb-4 text-sm text-gray-500">
                      Low-confidence captures stay unassigned. Verify usage rights before approving an image.
                    </p>
                    {batch.data.images.length === 0 ? (
                      <p className="text-sm text-gray-500">No images were extracted from this file.</p>
                    ) : (
                      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                        {batch.data.images.map((image) => (
                          <div key={image.id} className="overflow-hidden rounded-lg border border-gray-200">
                            <img loading="lazy" decoding="async"
                              className="h-44 w-full bg-gray-100 object-contain"
                              src={`/api/catalogue-imports/${currentId}/images/${image.id}/preview`}
                              alt={`Extracted ${image.sourceName}`}
                            />
                            <div className="space-y-2 p-3">
                              <p className="truncate text-sm font-medium">{image.sourceName}</p>
                              <p className="text-xs text-gray-500">
                                {image.sourcePage
                                  ? `Page ${image.sourcePage}`
                                  : image.sourceSheet
                                    ? `Sheet ${image.sourceSheet}`
                                    : "Source location unavailable"}{" "}
                                · {image.confidence} · {image.reviewStatus}
                              </p>
                              {typeof image.extractionMetadata.extractedText === "string" &&
                                image.extractionMetadata.extractedText && (
                                  <details className="text-xs">
                                    <summary className="cursor-pointer text-green-800">
                                      View extracted page text (
                                      {String(image.extractionMetadata.textExtractionMethod ?? "text")})
                                    </summary>
                                    <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-gray-50 p-2">
                                      {image.extractionMetadata.extractedText}
                                    </pre>
                                  </details>
                                )}
                              {image.duplicateOfImageId && (
                                <p className="text-xs text-amber-700">
                                  Possible duplicate of image #{image.duplicateOfImageId}
                                </p>
                              )}
                              <p className="text-xs text-gray-600">{image.matchEvidence.join("; ")}</p>
                              <details>
                                <summary className="cursor-pointer text-xs text-green-800">
                                  Change photo assignment
                                </summary>
                                <input
                                  aria-label="Product ID"
                                  placeholder="Product ID (manual reassignment)"
                                  value={productIds[image.id] ?? image.proposedProductId ?? ""}
                                  onChange={(e) =>
                                    setProductIds({ ...productIds, [image.id]: e.target.value })
                                  }
                                  className="w-full rounded border px-2 py-1 text-sm"
                                />
                                <input
                                  aria-label="Variant ID"
                                  placeholder="Variant ID (optional)"
                                  value={variantIds[image.id] ?? image.proposedVariantId ?? ""}
                                  onChange={(e) =>
                                    setVariantIds({ ...variantIds, [image.id]: e.target.value })
                                  }
                                  className="w-full rounded border px-2 py-1 text-sm"
                                />
                              </details>
                              <label className="flex items-center gap-2 text-xs">
                                <input
                                  type="checkbox"
                                  checked={rights[image.id] ?? false}
                                  onChange={(e) => setRights({ ...rights, [image.id]: e.target.checked })}
                                />
                                {tr("I verified usage rights")}
                              </label>
                              <label className="block text-xs">
                                {tr("Replace image")}
                                <input
                                  disabled={image.reviewStatus !== "PENDING"}
                                  type="file"
                                  accept="image/jpeg,image/png,image/webp"
                                  onChange={(e) => {
                                    const replacement = e.target.files?.[0];
                                    if (replacement) replaceImage.mutate({ id: image.id, file: replacement });
                                  }}
                                  className="mt-1 block w-full text-xs"
                                />
                              </label>
                              <div className="flex gap-2">
                                <button
                                  disabled={
                                    !rights[image.id] ||
                                    image.reviewStatus !== "PENDING" ||
                                    !Number(productIds[image.id] ?? image.proposedProductId) ||
                                    reviewImage.isPending
                                  }
                                  className={primaryBtn}
                                  onClick={() =>
                                    reviewImage.mutate({
                                      id: image.id,
                                      body: {
                                        decision: "APPROVE",
                                        productId: Number(productIds[image.id] ?? image.proposedProductId),
                                        variantId: variantIds[image.id]
                                          ? Number(variantIds[image.id])
                                          : image.proposedVariantId,
                                        rightsStatus: "VERIFIED",
                                        role: "SECONDARY",
                                      },
                                    })
                                  }
                                >
                                  {tr("Approve image")}
                                </button>
                                <button
                                  disabled={image.reviewStatus !== "PENDING"}
                                  className="rounded-lg border px-3 text-sm text-red-700"
                                  onClick={() =>
                                    reviewImage.mutate({
                                      id: image.id,
                                      body: { decision: "REJECT", rejectedReason: "Rejected during review" },
                                    })
                                  }
                                >
                                  {tr("Reject")}
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    <ErrorText error={reviewImage.error} />
                    <ErrorText error={replaceImage.error} />
                  </Card>
                )}
              </>
            )
          )}
        </div>
      </div>
    </div>
  );
}
