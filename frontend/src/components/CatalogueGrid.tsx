import { useState, useRef, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useAuth } from "../auth";
import { api } from "../api";
import { useBrandColours } from "../hooks";
import { imageUrl, pickImageId, sampleImageId } from "../images";
import type { Product, Variant, BrandColour } from "../types";
import { secondaryBtn, ErrorText } from "./ui";
import Swatch from "./Swatch";

const supply = {
  AVAILABLE: "Available from manufacturer",
  AVAILABLE_ON_REQUEST: "Available on order",
  DISCONTINUED: "Discontinued",
  UNCONFIRMED: "Order availability unconfirmed",
};
function Stock({ variant: v }: { variant: Variant }) {
  return (
    <div className="text-sm leading-6">
      {v.total !== undefined && (
        <p className={v.total ? "text-green-800 font-semibold" : "text-stone-600"}>
          {v.total ? v.total + " in stock" : v.counted ? "Out of stock" : "0 recorded · Not counted"}
        </p>
      )}
      <p>{supply[v.manufacturerAvailability ?? "UNCONFIRMED"]}</p>
    </div>
  );
}
function Sample({
  product: p,
  variant: v,
  palette,
}: {
  product: Product;
  variant: Variant;
  palette?: BrandColour[];
}) {
  const image = sampleImageId(p.images, v.id);
  const known = palette?.find((c) => c.code === v.colourCode && (!v.colour || c.name === v.colour));
  if (!image && v.librarySampleId)
    return (
      <img
        className="size-9 rounded-lg"
        loading="lazy"
        alt=""
        src={`/api/brands/${p.brand.id}/colours/${v.librarySampleId}/sample`}
      />
    );
  if (!image && known?.swatchImageId)
    return (
      <img
        className="size-9 rounded-lg"
        alt={known.name || known.code}
        src={`/api/brands/${p.brand.id}/colours/${known.id}/sample`}
      />
    );
  return (
    <Swatch code={v.colourCode} name={v.colour} sampleImageId={image} hex={v.swatchHex ?? known?.swatchHex} />
  );
}
type Location = { godown: string; quantity: number; counted: boolean };
function ProductView({ product: p, first, close }: { product: Product; first: Variant; close: () => void }) {
  const { can } = useAuth();
  const [variant, setVariant] = useState(first);
  const [photo, setPhoto] = useState<number | null>(null);
  const photos = p.images.filter(
    (im) => im.kind === "PHOTO" && (!im.variantId || im.variantId === variant.id),
  );
  const selected = photo ?? pickImageId(photos, variant.id);
  const pallet = useBrandColours(String(p.brand.id));
  const stock = useQuery({
    queryKey: ["availability", variant.id, "counts"],
    enabled: can("stock.view"),
    queryFn: () =>
      api<{ total: number; godowns: Location[] }>("/stock/availability/" + variant.id + "?counts=true"),
  });
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      onCancel={close}
      className="m-auto max-h-[94dvh] w-[95vw] max-w-5xl overflow-y-auto rounded-2xl bg-white text-gray-900 shadow-xl backdrop:bg-slate-950/50"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-gray-100 bg-white px-5 py-3">
        <p className="font-semibold text-green-900">
          {p.brand.name} · {p.category.name}
        </p>
        <button className={secondaryBtn} onClick={close}>
          Close
        </button>
      </div>
      <div className="grid gap-5 p-5 md:grid-cols-2">
        <div>
          {selected ? (
            <img
              className="h-64 w-full rounded-xl bg-stone-50 object-contain md:h-96"
              src={imageUrl(selected, "medium")}
              alt={p.name}
            />
          ) : (
            <div className="rounded-xl bg-stone-50 p-6 text-center text-stone-500">No photo yet</div>
          )}
          {photos.length > 1 && (
            <div className="my-3 flex flex-wrap gap-2">
              {photos.map((im) => (
                <button
                  key={im.id}
                  onClick={() => setPhoto(im.id)}
                  className={
                    "rounded-lg border p-1 " + (im.id === selected ? "border-green-700" : "border-stone-200")
                  }
                >
                  <img className="size-16 object-contain" src={imageUrl(im.id, "thumb")} alt="Show photo" />
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="space-y-4">
          <div>
            <h2 className="text-2xl font-bold">{p.name}</h2>
            <p className="text-sm text-gray-500">
              {[p.modelCode, p.series, variant.sku].filter(Boolean).join(" · ")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {p.variants
              .filter((v) => v.isActive)
              .map((v) => (
                <button
                  key={v.id}
                  onClick={() => {
                    setVariant(v);
                    setPhoto(null);
                  }}
                  aria-pressed={v.id === variant.id}
                  className={
                    "flex items-center gap-2 rounded-xl border p-2 text-sm " +
                    (v.id === variant.id ? "border-green-800 bg-green-50" : "border-gray-200")
                  }
                >
                  <Sample product={p} variant={v} palette={pallet.data} />
                  {[
                    v.colour ?? v.libraryName ?? pallet.data?.find((c) => c.code === v.colourCode)?.name,
                    v.colourCode,
                    v.size,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "Standard"}
                </button>
              ))}
          </div>
          <div className="rounded-xl bg-stone-50 p-4">
            <Stock
              variant={
                stock.data
                  ? {
                      ...variant,
                      total: stock.data.total,
                      counted: stock.data.godowns.some((g) => g.counted),
                    }
                  : variant
              }
            />
            {stock.isLoading && <p>Checking locations…</p>}
            <ErrorText error={stock.error} />
            {stock.data?.godowns.map((g) => (
              <div className="mt-2 flex justify-between border-t border-stone-200 pt-2" key={g.godown}>
                <span>{g.godown}</span>
                <b>{g.counted ? g.quantity : "Not counted"}</b>
              </div>
            ))}
            {stock.data && <p className="pt-3 font-semibold">Total recorded · {stock.data.total}</p>}
          </div>
          {p.description && <p>{p.description}</p>}
          {[p.dimensions, variant.dimensions].map(
            (dims, i) =>
              dims && (
                <p key={i}>
                  {Object.entries(dims)
                    .map(([k, v]) => k + " " + v + " mm")
                    .join(" · ")}
                </p>
              ),
          )}
          {[p.specifications, variant.specifications]
            .flatMap((a) => (Array.isArray(a) ? a : []))
            .map((v, i) => (
              <p key={i} className="text-sm">
                {v.label !== "Details" && <b>{v.label} </b>}
                {v.value}
              </p>
            ))}
          {can("catalogue.manage") && (
            <Link className={secondaryBtn} to={`/products/${p.id}/edit`}>
              Edit product
            </Link>
          )}
        </div>
      </div>
    </dialog>
  );
}

export default function CatalogueGrid({
  products,
  colour,
  availability,
}: {
  products: Product[];
  colour: string;
  availability: string;
}) {
  const [open, setOpen] = useState<{ product: Product; first: Variant } | null>(null);
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
      {!products.length && <p>No products found.</p>}
      {products.map((p) => {
        const variants = p.variants.filter((v) => v.isActive);
        const first =
          variants.find(
            (v) =>
              (!colour ||
                [v.colourCode, v.colour ?? v.libraryName].some((x) =>
                  x?.toLowerCase().includes(colour.toLowerCase()),
                )) &&
              (!availability ||
                (availability === "stock" && !!v.total) ||
                (availability === "out" && v.counted && !v.total) ||
                (availability === "uncounted" && !v.counted) ||
                (availability === "order" && v.manufacturerAvailability?.startsWith("AVAILABLE")) ||
                (availability === "discontinued" && v.manufacturerAvailability === "DISCONTINUED")),
          ) ?? variants[0];
        const id = pickImageId(p.images, first?.id);
        return (
          <button
            key={p.id}
            disabled={!first}
            className="flex flex-col overflow-hidden rounded-xl border border-stone-200 bg-white text-left transition hover:border-green-600 hover:shadow-md"
            onClick={() => setOpen({ product: p, first })}
          >
            {id ? (
              <img
                className="h-48 w-full bg-stone-50 object-contain"
                loading="lazy"
                src={imageUrl(id, "thumb")}
                alt={p.name}
              />
            ) : (
              <div className="flex h-28 w-full items-center justify-center bg-stone-50 text-stone-400">
                Photo unavailable
              </div>
            )}
            <div className="space-y-2 p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-green-800">
                {p.brand.name} · {p.category.name}
              </p>
              <h3 className="text-lg font-semibold">
                {p.name} {p.modelCode !== p.name && p.modelCode}
              </h3>
              <div className="flex flex-wrap items-center gap-1">
                {variants.slice(0, 6).map((v) => (
                  <Sample product={p} variant={v} key={v.id} />
                ))}
                {variants.length > 6 && "+" + (variants.length - 6)}
              </div>
              {first && (
                <>
                  <p className="text-sm text-gray-500">
                    {[first.colour ?? first.libraryName, first.colourCode, first.size]
                      .filter(Boolean)
                      .join(" · ") || "Standard"}
                  </p>
                  <Stock variant={first} />
                </>
              )}
            </div>
          </button>
        );
      })}
      {open && <ProductView {...open} close={() => setOpen(null)} />}
    </div>
  );
}
