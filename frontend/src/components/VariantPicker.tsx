import { useText } from "../language";
import { useDebounced } from "../hooks";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { variantLabel } from "../format";
import { pickImageId, sampleImageId } from "../images";
import type { ProductList } from "../types";
import { Field, inputClass, secondaryBtn } from "./ui";
import Swatch from "./Swatch";
import Thumb from "./Thumb";

type Option = {
  id: number;
  product: string;
  listPrice: string | null;
  brand: string;
  label: string;
  sku: string;
  imageId: number | null;
  colourCode: string | null;
  swatchHex: string | null;
  colour: string | null;
  sampleId: number | null;
};

function OptionSwatch({ o }: { o: Option }) {
  return <Swatch size="sm" code={o.colourCode} hex={o.swatchHex} name={o.colour} sampleImageId={o.sampleId} />;
}

export default function VariantPicker({
  value,
  onChange,
  initialSearch = "",
}: {
  value: number | null;
  onChange: (id: number | null, option?: Option) => void;
  initialSearch?: string;
}) {
  const tr = useText();
  const [search, setSearch] = useState(initialSearch);
  const [picked, setPicked] = useState<Option | null>(null);

  const term = useDebounced(search.trim());
  const { data, isLoading, error } = useQuery({
    queryKey: ["variant-search", term],
    enabled: !picked || picked.id !== value,
    queryFn: ({ signal }) => api<ProductList>(`/products?pageSize=30&search=${encodeURIComponent(term)}`, { signal }),
  });

  const options: Option[] = (term === search.trim() ? data?.items ?? [] : []).flatMap((p) =>
    p.variants
      .filter((v) => v.isActive)
      .map((v) => ({
        id: v.id,
        product: p.name,
        listPrice: v.listPrice,
        brand: p.brand.name,
        label: variantLabel(v),
        sku: v.sku,
        imageId: pickImageId(p.images, v.id),
        colourCode: v.colourCode,
        swatchHex: v.swatchHex,
        colour: v.colour,
        sampleId: sampleImageId(p.images, v.id),
      }))
  );

  if (picked && value === picked.id) {
    return (
      <div>
        <p className="text-sm font-medium text-gray-700">{tr("Product")}</p>
        <div className="mt-1 flex items-center gap-3 rounded-lg border border-gray-300 bg-white p-3">
          <Thumb imageId={picked.imageId} size={48} />
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium text-gray-900">{picked.product}</p>
            <p className="flex items-center gap-2 text-sm text-gray-500">
              <OptionSwatch o={picked} />
              {picked.brand} · {picked.label} · {picked.sku}
            </p>
          </div>
          <button
            type="button"
            className={secondaryBtn}
            onClick={() => {
              setPicked(null);
              onChange(null);
            }}
          >
            {tr("Change")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Field label="Find a product">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={tr("Type a name, colour or code")}
          className={inputClass}
        />
      </Field>
      <ul className="max-h-72 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200 bg-white">
        {options.length === 0 && <li className="px-3 py-4 text-sm text-gray-500">{isLoading || term !== search.trim() ? tr("Looking for products…") : error ? tr("Could not load products. Try again.") : tr("No matching products.")}</li>}
        {options.map((o) => (
          <li key={o.id}>
            <button
              type="button"
              onClick={() => {
                setPicked(o);
                onChange(o.id, o);
              }}
              className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-gray-50"
            >
              <Thumb imageId={o.imageId} size={40} />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-gray-900">{o.product}</p>
                <p className="flex items-center gap-2 text-xs text-gray-500">
                  <OptionSwatch o={o} />
                  {o.brand} · {o.label} · {o.sku}
                </p>
              </div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
