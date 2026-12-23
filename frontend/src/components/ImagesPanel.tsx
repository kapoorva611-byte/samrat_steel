import { useText } from "../language";
import { useRef, useState, type ChangeEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, ImagePlus } from "lucide-react";
import { api, apiUpload } from "../api";
import { usePendingPhotos } from "../hooks";
import PhotoReview from "./PhotoReview";
import { imageUrl } from "../images";
import { variantLabel } from "../format";
import type { Variant } from "../types";
import { ConfirmDialog } from "./Modal";
import { Badge, Card, ErrorText, Field, Loading, inputClass, secondaryBtn } from "./ui";

type ImageInfo = {
  id: number;
  productId: number;
  variantId: number | null;
  kind: "PHOTO" | "COLOUR_SAMPLE";
  isPrimary: boolean;
  position: number;
  sourceNote: string | null;
};

const SOURCES = ["Own photo", "Manufacturer or supplier catalogue", "Other"];

export default function ImagesPanel({
  productId,
  variants,
}: {
  productId: number;
  variants: Variant[];
}) {
  const tr = useText();
  const pending = usePendingPhotos();
  const queryClient = useQueryClient();
  const chooseRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState("");
  const [source, setSource] = useState(SOURCES[0]);
  const [removing, setRemoving] = useState<ImageInfo | null>(null);

  const images = useQuery({
    queryKey: ["product-images", productId],
    queryFn: () => api<ImageInfo[]>(`/products/${productId}/images`),
  });

  const refresh = () => {
    for (const key of ["product-images", "product", "products", "stock-summary", "variant-search"]) {
      queryClient.invalidateQueries({ queryKey: [key] });
    }
  };

  const upload = useMutation({
    mutationFn: (files: File[]) => {
      const form = new FormData();
      if (target) form.append("variantId", target);
      form.append("sourceNote", source);
      files.forEach((file) => form.append("images", file));
      return apiUpload<ImageInfo[]>(`/products/${productId}/images`, form);
    },
    onSuccess: refresh,
  });

  const patch = useMutation({
    mutationFn: (input: { id: number; body: Record<string, unknown> }) =>
      api(`/images/${input.id}`, { method: "PATCH", body: input.body }),
    onSuccess: refresh,
  });

  const reorder = useMutation({
    mutationFn: (ids: number[]) =>
      api(`/products/${productId}/images/order`, { method: "PUT", body: { imageIds: ids } }),
    onSuccess: refresh,
  });

  const remove = useMutation({
    mutationFn: (id: number) => api(`/images/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
    onSettled: () => setRemoving(null),
  });

  function onPick(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length > 0) upload.mutate(files);
  }

  function move(index: number, delta: number) {
    const list = [...(images.data ?? [])];
    const other = index + delta;
    if (other < 0 || other >= list.length) return;
    [list[index], list[other]] = [list[other], list[index]];
    reorder.mutate(list.map((image) => image.id));
  }

  const list = (images.data ?? []).filter((image) => image.kind === "PHOTO");
  const activeVariants = variants.filter((variant) => variant.isActive);
  const nameOf = (id: number | null) => {
    const variant = variants.find((item) => item.id === id);
    return variant ? variantLabel(variant) : null;
  };

  return (
    <Card>
      <h2 className="mb-1 font-semibold text-green-900">{tr("Photos")}</h2>
      <p className="mb-4 text-sm text-gray-500">
        Photos help staff recognise products quickly. They are never required.
      </p>

      <ErrorText error={pending.error} />
      <PhotoReview photos={pending.byProduct.get(productId) ?? []} expanded />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="The photos are of">
          <select value={target} onChange={(event) => setTarget(event.target.value)} className={inputClass}>
            <option value="">{tr("The whole product")}</option>
            {activeVariants.map((variant) => (
              <option key={variant.id} value={variant.id}>
                {variantLabel(variant)} ({variant.sku})
              </option>
            ))}
          </select>
        </Field>
        <Field label="Where did the photo come from?">
          <select value={source} onChange={(event) => setSource(event.target.value)} className={inputClass}>
            {SOURCES.map((item) => <option key={item}>{item}</option>)}
          </select>
        </Field>
      </div>

      {source !== SOURCES[0] && (
        <p className="mt-2 text-sm text-amber-700">
          Only use pictures from a manufacturer if their terms allow it.
        </p>
      )}

      <input ref={chooseRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={onPick} />
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={onPick} />

      <div className="mt-4 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => chooseRef.current?.click()}
          disabled={upload.isPending}
          className={`${secondaryBtn} gap-2`}
        >
          <ImagePlus size={16} /> {tr("Choose photos")}
        </button>
        <button
          type="button"
          onClick={() => cameraRef.current?.click()}
          disabled={upload.isPending}
          className={`${secondaryBtn} gap-2`}
        >
          <Camera size={16} /> {tr("Take a photo")}
        </button>
        {upload.isPending && <span className="self-center text-sm text-gray-500">Uploading and resizing...</span>}
      </div>

      <ErrorText error={upload.error ?? patch.error ?? reorder.error ?? remove.error ?? images.error} />
      {images.isLoading && <Loading />}

      {list.length > 0 && (
        <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {list.map((image, index) => (
            <div key={image.id} className="rounded-lg border border-gray-200 p-2">
              <a href={imageUrl(image.id, "medium")} target="_blank" rel="noreferrer">
                <img
                  src={imageUrl(image.id, "thumb")}
                  alt=""
                  loading="lazy"
                  className="aspect-square w-full rounded-md bg-white object-contain"
                />
              </a>

              <div className="mt-2 flex flex-wrap gap-1">
                {image.isPrimary && <Badge tone="green">{tr("Main photo")}</Badge>}
                {nameOf(image.variantId) && <Badge tone="blue">{nameOf(image.variantId)}</Badge>}
              </div>
              {image.sourceNote && <p className="mt-1 text-xs text-gray-500">{image.sourceNote}</p>}

              <select
                value={image.variantId ?? ""}
                onChange={(event) =>
                  patch.mutate({
                    id: image.id,
                    body: { variantId: event.target.value ? Number(event.target.value) : null },
                  })
                }
                aria-label="This photo shows"
                className="mt-2 w-full rounded border border-gray-300 px-2 py-1 text-xs"
              >
                <option value="">{tr("Whole product")}</option>
                {activeVariants.map((variant) => (
                  <option key={variant.id} value={variant.id}>{variantLabel(variant)}</option>
                ))}
              </select>

              <div className="mt-2 flex items-center justify-between text-xs">
                <div className="flex gap-2">
                  <button
                    type="button"
                    aria-label="Move earlier"
                    disabled={index === 0 || reorder.isPending}
                    onClick={() => move(index, -1)}
                    className="rounded border border-gray-300 px-2 py-0.5 disabled:opacity-40"
                  >
                    ←
                  </button>
                  <button
                    type="button"
                    aria-label="Move later"
                    disabled={index === list.length - 1 || reorder.isPending}
                    onClick={() => move(index, 1)}
                    className="rounded border border-gray-300 px-2 py-0.5 disabled:opacity-40"
                  >
                    →
                  </button>
                </div>
                <div className="flex gap-3">
                  {!image.isPrimary && image.variantId === null && (
                    <button
                      type="button"
                      onClick={() => patch.mutate({ id: image.id, body: { isPrimary: true } })}
                      className="text-green-700 hover:underline"
                    >
                      {tr("Make main")}
                    </button>
                  )}
                  <button type="button" onClick={() => setRemoving(image)} className="text-red-600 hover:underline">
                    {tr("Delete")}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={removing !== null}
        title={tr("Delete this photo?")}
        message="The photo is removed for good. You can upload another one afterwards."
        confirmLabel="Delete"
        danger
        onConfirm={() => removing && remove.mutate(removing.id)}
        onCancel={() => setRemoving(null)}
      />
    </Card>
  );
}
