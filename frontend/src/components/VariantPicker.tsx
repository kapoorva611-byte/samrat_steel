import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { variantLabel } from "../format";
import { pickImageId } from "../images";
import type { ProductList } from "../types";
import { Field, inputClass, secondaryBtn } from "./ui";
import Thumb from "./Thumb";

type Option = {
  id: number;
  product: string;
  brand: string;
  label: string;
  sku: string;
  imageId: number | null;
};

export default function VariantPicker({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (id: number | null) => void;
}) {
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Option | null>(null);

  const { data } = useQuery({
    queryKey: ["variant-search", search],
    queryFn: () => api<ProductList>(`/products?pageSize=30&search=${encodeURIComponent(search)}`),
  });

  const options: Option[] = (data?.items ?? []).flatMap((product) =>
    product.variants
      .filter((variant) => variant.isActive)
      .map((variant) => ({
        id: variant.id,
        product: product.name,
        brand: product.brand.name,
        label: variantLabel(variant),
        sku: variant.sku,
        imageId: pickImageId(product.images, variant.id),
      })),
  );

  if (picked && value === picked.id) {
    return (
      <div>
        <p className="text-sm font-medium text-gray-700">Product</p>
        <div className="mt-1 flex items-center gap-3 rounded-lg border border-gray-300 bg-white p-3">
          <Thumb imageId={picked.imageId} size={48} />
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium text-gray-900">{picked.product}</p>
            <p className="text-sm text-gray-500">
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
            Change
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
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Type a name, brand or SKU"
          className={inputClass}
        />
      </Field>

      <ul className="max-h-72 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200 bg-white">
        {options.length === 0 && (
          <li className="px-3 py-4 text-sm text-gray-500">No matching products.</li>
        )}
        {options.map((option) => (
          <li key={option.id}>
            <button
              type="button"
              onClick={() => {
                setPicked(option);
                onChange(option.id);
              }}
              className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-gray-50"
            >
              <Thumb imageId={option.imageId} size={40} />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-gray-900">{option.product}</p>
                <p className="text-xs text-gray-500">
                  {option.brand} · {option.label} · {option.sku}
                </p>
              </div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
