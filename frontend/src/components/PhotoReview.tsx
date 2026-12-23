import { useText } from "../language";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { previewUrl, type PendingPhoto } from "../images";
import { ErrorText, primaryBtn, secondaryBtn } from "./ui";

const pageSize = 20;

export default function PhotoReview({ photos, expanded = false }: { photos: PendingPhoto[]; expanded?: boolean }) {
  const tr = useText();
  const reviewLabel = tr(photos[0]?.sampleCode ? "Review swatches" : "Review photos");
  const [open, setOpen] = useState(expanded);
  const [page, setPage] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const [progress, setProgress] = useState(0);
  const client = useQueryClient();
  const approve = useMutation({
    mutationFn: async (selected: PendingPhoto[]) => {
      setProgress(0);
      // Use the same permission, rights and duplicate checks as individual approvals.
      for (const photo of selected) {
        await api(`/catalogue-imports/${photo.importId}/images/${photo.id}`, {
          method: "PATCH",
          body: {
            decision: "APPROVE", rightsStatus: "VERIFIED", role: photo.sampleCode ? "COLOUR_SAMPLE" : "SECONDARY",
            productId: photo.productId, variantId: photo.variantId, revision: photo.revision,
          },
        });
        setProgress((n) => n + 1);
      }
    },
    onSettled: async () => {
      await Promise.all(["pending-photos", "catalogue-import", "product-images", "product", "products", "stock-summary", "variant-search"]
        .map((key) => client.invalidateQueries({ queryKey: [key] })));
    },
  });
  if (!photos.length && !approve.isSuccess && !approve.error) return null;
  const pages = Math.ceil(photos.length / pageSize);
  const current = Math.min(page, Math.max(0, pages - 1));
  const showing = showAll ? photos : photos.slice(current * pageSize, (current + 1) * pageSize);
  return (
    <section className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {photos.length > 0 && <p className="text-sm font-medium">{tr("Only admins can see these previews.")} {tr("Check each match before showing it to staff.")}</p>}
          {approve.isSuccess && <p role="status" className="text-sm font-medium text-green-800">{progress} {tr("approved. Staff can now see them.")}</p>}
        </div>
        {photos.length > 0 && <button type="button" className={secondaryBtn} aria-expanded={open} disabled={approve.isPending}
          onClick={() => setOpen(!open)}>{open ? tr("Hide previews") : `${reviewLabel} (${photos.length})`}</button>}
      </div>
      <ErrorText error={approve.error} />
      {open && showing.length > 0 && <>
        {pages > 1 && <button type="button" className={secondaryBtn + " mt-2"} disabled={approve.isPending}
          onClick={() => setShowAll(!showAll)}>{showAll ? tr("Show one page") : tr("Review all") + " (" + photos.length + ")"}</button>}
        <ReviewPage key={showing.map((p) => [p.id, p.revision, p.productId, p.variantId].join("/")).join(",")}
          photos={showing} submit={(selected) => approve.mutate(selected)} progress={progress} busy={approve.isPending} />
        {pages > 1 && !showAll && <div className="mt-3 flex items-center gap-3">
          <button type="button" className={secondaryBtn} disabled={!current || approve.isPending} onClick={() => setPage(current - 1)}>{tr("Previous")}</button>
          {current + 1} / {pages}
          <button type="button" className={secondaryBtn} disabled={current + 1 === pages || approve.isPending} onClick={() => setPage(current + 1)}>{tr("Next")}</button>
        </div>}
      </>}
    </section>
  );
}

function ReviewPage({ photos, submit, progress, busy }: {
  photos: PendingPhoto[]; submit: (photos: PendingPhoto[]) => void; progress: number; busy: boolean;
}) {
  const tr = useText();
  const [selected, setSelected] = useState<number[]>([]);
  const [loaded, setLoaded] = useState<number[]>([]);
  const [rights, setRights] = useState(false);
  function choose(ids: number[]) {
    setSelected(ids);
    setRights(false);
  }
  const all = selected.length === photos.length;
  return (
    <fieldset className="mt-3 min-w-0" disabled={busy}>
      <button type="button" className={secondaryBtn} disabled={loaded.length !== photos.length}
        onClick={() => choose(all ? [] : photos.map((p) => p.id))}>{all ? tr("Clear selection") : tr("Select all") + " (" + photos.length + ")"}</button>
      <div className="my-3 grid max-h-[55vh] grid-cols-2 overflow-auto p-1 gap-2 md:grid-cols-3 xl:grid-cols-4">
        {photos.map((photo) => (
          <label key={photo.id} className="cursor-pointer rounded-lg border border-gray-200 bg-white p-2 text-sm has-checked:border-green-700 has-checked:ring-1 has-checked:ring-green-700">
            <img loading="lazy" decoding="async" className="h-32 w-full bg-white object-contain" src={previewUrl(photo)} alt={photo.name}
              onLoad={() => setLoaded((ids) => ids.includes(photo.id) ? ids : [...ids, photo.id])} />
            <span className="mt-1 flex items-center gap-2 break-words font-medium">
              <input className="size-5 shrink-0" type="checkbox" disabled={!loaded.includes(photo.id)}
                checked={selected.includes(photo.id)} onChange={(e) => choose(e.target.checked ? [...selected, photo.id] : selected.filter((id) => id !== photo.id))}/>
              {photo.name}{photo.sampleCode && " · " + photo.sampleCode}
            </span>
            <span className="block break-words text-xs text-gray-600">
              {[photo.brand, photo.modelCode !== photo.name && photo.modelCode, photo.sku,
                photo.page ? tr("Page") + " " + photo.page : photo.sheet, photo.row && tr("Row") + " " + photo.row].filter(Boolean).join(" · ")}
            </span>
          </label>
        ))}
      </div>
      <label className="mb-3 flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-5 shrink-0" checked={rights} disabled={!selected.length} onChange={(e) => setRights(e.target.checked)} />
        {tr("I checked the selected images and have permission to use them.")}
      </label>
      <button type="button" className={primaryBtn} disabled={!selected.length || !rights}
        onClick={() => submit(photos.filter((p) => selected.includes(p.id)))}>
        {busy ? `Saving ${progress} of ${selected.length}…` : `${tr(photos[0]?.sampleCode ? "Approve swatches" : "Approve photos")} (${selected.length})`}
      </button>
    </fieldset>
  );
}
