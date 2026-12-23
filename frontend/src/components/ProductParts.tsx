import { formatDimensions, formatMoney, variantLabel } from "../format";
import { sampleImageId } from "../images";
import type { Product } from "../types";
import Swatch from "./Swatch";

// Name, model code, series and size, for lists
export function ProductTitle({ product }: { product: Product }) {
  const line = [
    product.modelCode,
    product.series ? `Series: ${product.series}` : null,
    formatDimensions(product.dimensions) || null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div>
      <p className="font-medium text-gray-900">{product.name}</p>
      {line && <p className="text-xs text-gray-500">{line}</p>}
    </div>
  );
}

// One line per variant, each with its colour swatch
export function VariantList({ product }: { product: Product }) {
  return (
    <ul className="space-y-1.5">
      {product.variants.map((v) => (
        <li key={v.id} className={`flex items-center gap-2 ${v.isActive ? "" : "text-gray-400 line-through"}`}>
          <Swatch
            size="sm"
            code={v.colourCode}
            hex={v.swatchHex}
            name={v.colour ?? v.libraryName}
            library={v.librarySampleId ? { brandId: product.brand.id, id: v.librarySampleId } : undefined}
            sampleImageId={sampleImageId(product.images, v.id)}
          />
          <span>{variantLabel(v)}</span>
          <span className="text-gray-500">
            · {v.sku} · {formatMoney(v.listPrice)}
          </span>
        </li>
      ))}
    </ul>
  );
}
