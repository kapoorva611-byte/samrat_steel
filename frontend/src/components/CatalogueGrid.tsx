import { useShelf } from "../cataloguePrefs";
import { formatDate } from "../format";
import { ShelfActions } from "./ProductShelf";
import { useText } from "../language";
import { useState, useRef, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useAuth } from "../auth";
import { api } from "../api";
import { useBrandColours } from "../hooks";
import { productPhotos, sampleImageId, type PendingPhoto } from "../images";
import { ProductPhoto } from "./ProductPhoto";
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
  const tr = useText();
  return (
    <div className="text-sm leading-6">
      {v.total !== undefined && (
        <p className={v.total ? "text-green-800 font-semibold" : "text-stone-600"}>
          {v.total ? v.total + tr(" in stock") : v.counted ? tr("Out of stock") : tr("0 recorded · Not counted")}
        </p>
      )}
      <p>{tr(supply[v.manufacturerAvailability ?? "UNCONFIRMED"])}</p>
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
  const sampleId = v.librarySampleId ?? (known?.swatchImageId ? known.id : undefined);
  return (
    <Swatch code={v.colourCode} name={v.colour ?? v.libraryName ?? known?.name} sampleImageId={image}
      library={sampleId ? { brandId: p.brand.id, id: sampleId } : undefined} hex={v.swatchHex ?? known?.swatchHex} />
  );
}
type Location = { lastMovement?:string; countedAt?:string; godown: string; quantity: number; counted: boolean };
export function ProductView({ product: p, first, close, pending }: { pending?: PendingPhoto[]; product: Product; first: Variant; close: () => void }) {
  const tr = useText();
  const { can } = useAuth();
  const [variant, setVariant] = useState(first);
  const [photo, setPhoto] = useState<string | null>(null);
  const photos = productPhotos(p.images, pending, variant.id);
  const selected = photos.find((im) => im.thumb === photo) ?? photos[0];
  const pallet = useBrandColours(String(p.brand.id));
  const stock = useQuery({
    queryKey: ["availability", variant.id, "counts"],
    enabled: can("stock.view"),
    queryFn: () =>
      api<{ total: number; godowns: Location[] }>("/stock/availability/" + variant.id + "?counts=true"),
  });
  const similar = useQuery({
    queryKey: ["products","similar",p.id], enabled:can("stock.view") && stock.data?.total===0,
    queryFn:()=>api<{id:number;name:string;modelCode:string|null;brand:string}[]>("/products/"+p.id+"/similar"),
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
          {tr("Close")}
        </button>
      </div>
      <div className="grid gap-5 p-5 md:grid-cols-2">
        <div>
          <ProductPhoto name={p.name} photo={selected} large />
          {photos.length > 1 && (
            <div className="my-3 flex flex-wrap gap-2">
              {photos.map((im) => (
                <button
                  key={im.thumb}
                  onClick={() => setPhoto(im.thumb)}
                  className={
                    "rounded-lg border p-1 " + (im === selected ? "border-green-700" : "border-stone-200")
                  }
                >
                  <img className="size-16 object-contain" src={im.thumb} alt="Show photo" />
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
          <Link className={secondaryBtn} to={"/display/"+p.id}>{tr("Show customer")}</Link>
          <ShelfActions id={p.id}/>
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
                    .join(" · ") || tr("Standard")}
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
            {stock.isLoading && <p>{tr("Checking locations…")}</p>}
            <ErrorText error={stock.error} />
            {stock.data?.godowns.map((g) => (
              <div className="mt-2 flex justify-between border-t border-stone-200 pt-2" key={g.godown}>
                <span>{g.godown}
                  {g.lastMovement && <small className="block">{tr("Last movement")} · {formatDate(g.lastMovement)}</small>}
                  {g.countedAt && <small className="block">{tr("Last counted")} · {formatDate(g.countedAt)}</small>}
                </span>
                <b>{g.counted ? g.quantity : tr("Not counted")}</b>
              </div>
            ))}
            {stock.data && <p className="pt-3 font-semibold">{tr("Total recorded ·")} {stock.data.total}</p>}
          </div>
          {stock.data?.total===0 && !!similar.data?.length && <div>
            <b>{tr("Similar items in stock")}</b>
            {similar.data.map(a=><Link className="block min-h-11 py-2 text-green-800 underline" key={a.id} to={"/display/"+a.id}>
              {a.brand} · {a.name} {a.modelCode}
            </Link>)}
          </div>}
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
              {tr("Edit product")}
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
  pending,
}: {
  pending: Map<number, PendingPhoto[]>;
  products: Product[];
  colour: string;
  availability: string;
}) {
  const tr = useText();
  const shelf = useShelf();
  const [open, setOpen] = useState<{ product: Product; first: Variant } | null>(null);
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
      {!products.length && <p>{tr("No products found.")}</p>}
      {products.map((p) => {
        const variants = p.variants.filter((v) => v.isActive);
        const matches =
          variants.filter(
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
          );
        const drafts = pending.get(p.id);
        // Pick a photographed option without stepping outside a colour or stock filter.
        const first = matches.find((v) => p.images.some((i) => i.kind === "PHOTO" && (!i.variantId || i.variantId === v.id)))
          ?? matches.find((v) => drafts?.some((i) => !i.variantId || i.variantId === v.id))
          ?? matches[0] ?? variants[0];
        const photo = productPhotos(p.images, drafts, first?.id)[0];
        return (
          <button
            key={p.id}
            disabled={!first}
            className="flex flex-col overflow-hidden rounded-xl border border-stone-200 bg-white text-left transition hover:border-green-600 hover:shadow-md"
            onClick={() => {shelf.visit(p.id);setOpen({ product: p, first });}}
          >
            <ProductPhoto photo={photo} name={p.name} />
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
                      .join(" · ") || tr("Standard")}
                  </p>
                  <Stock variant={first} />
                </>
              )}
            </div>
          </button>
        );
      })}
      {open && <ProductView {...open} pending={pending.get(open.product.id)} close={() => setOpen(null)} />}
    </div>
  );
}
