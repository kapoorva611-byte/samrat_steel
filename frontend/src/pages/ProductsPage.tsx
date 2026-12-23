import { useText } from "../language";
import { useState } from "react";
import { Link } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import CatalogueGrid from "../components/CatalogueGrid";
import { ProductThumb } from "../components/ProductPhoto";
import PhotoReview from "../components/PhotoReview";
import { ProductTitle, VariantList } from "../components/ProductParts";
import { productPhotos } from "../images";
import { useAuth } from "../auth";
import { useBrands, useDebounced, useCategories, usePendingPhotos } from "../hooks";
import type { ProductList } from "../types";
import { Card, ErrorText, Loading, PageHeader, inputClass, primaryBtn, secondaryBtn } from "../components/ui";

export default function ProductsPage() {
  const tr = useText();
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const pending = usePendingPhotos();
  const brands = useBrands();
  const categories = useCategories();
  const [grid, setGrid] = useState(!can("catalogue.manage"));
  const [availability, setAvailability] = useState("");
  const [search, setSearch] = useState("");
  const [modelCode, setModelCode] = useState("");
  const [colour, setColour] = useState("");
  const [brandId, setBrandId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [page, setPage] = useState(1);
  const [showInactive, setShowInactive] = useState(false);

  const toggle = useMutation({
    mutationFn: (product: { id: number; isActive: boolean }) =>
      api(`/products/${product.id}`, {
        method: "PATCH",
        body: { isActive: product.isActive },
      }),
    onSuccess: () => {
      for (const key of ["products", "product", "pending-photos", "stock-summary", "dashboard", "variant-search"])
        void queryClient.invalidateQueries({ queryKey: [key] });
    },
  });
  const remove = useMutation({
    mutationFn: (id: number) => api(`/products/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      for (const key of ["products", "product", "pending-photos", "stock-summary", "dashboard", "variant-search"])
        void queryClient.invalidateQueries({ queryKey: [key] });
    },
  });

  const params = new URLSearchParams({ page: String(page), pageSize: "20" });
  if (grid) params.set("browse", "true");
  if (availability) params.set("availability", availability);
  const term = useDebounced(search.trim());
  const code = useDebounced(modelCode.trim());
  const shade = useDebounced(colour.trim());
  if (term) params.set("search", term);
  if (code) params.set("modelCode", code);
  if (shade) params.set("colour", shade);
  if (brandId) params.set("brandId", brandId);
  if (categoryId) params.set("categoryId", categoryId);
  if (showInactive) params.set("includeInactive", "true");

  const { data, isLoading, isPlaceholderData, error } = useQuery({
    queryKey: ["products", params.toString()],
    queryFn: ({ signal }) => api<ProductList>(`/products?${params}`, { signal }),
    placeholderData: keepPreviousData,
  });
  const searching = isPlaceholderData || term !== search.trim() || code !== modelCode.trim() || shade !== colour.trim();
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div>
      <PageHeader title={tr("Products")}>
        {can("catalogue.manage") && (
          <div className="flex flex-wrap gap-2">
            <Link to="/products/new" className={primaryBtn}>
              {tr("Add Product Manually")}
            </Link>
            <Link to="/catalogue/imports?pdf=1" className={secondaryBtn}>
              {tr("Upload catalogue PDF")}
            </Link>
            <Link to="/catalogue/imports" className={secondaryBtn}>
              {tr("Import Excel")}
            </Link>
          </div>
        )}
      </PageHeader>
      <ErrorText error={pending.error} />
      <PhotoReview photos={pending.photos} />
      <Card className="mb-4">
        <div className="space-y-2">
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            aria-label={tr("Search products")}
            placeholder={tr("Name, model, brand, category or SKU")}
            className={inputClass}
          />
          <div className="flex flex-wrap gap-2">
            <button aria-pressed={grid} className={grid ? primaryBtn : secondaryBtn} onClick={() => setGrid(true)}>
              {tr("Photo grid")}
            </button>
            <button aria-pressed={!grid} className={!grid ? primaryBtn : secondaryBtn} onClick={() => setGrid(false)}>
              {tr("Table")}
            </button>
            <select
              aria-label={tr("Availability")}
              className="rounded-lg border border-stone-300 p-2"
              value={availability}
              onChange={(e) => {
                setAvailability(e.target.value);
                setPage(1);
              }}
            >
              <option value="">{tr("All availability")}</option>
              {can("stock.view") && (
                <>
                  <option value="stock">{tr("In stock")}</option>
                  <option value="out">{tr("Out of stock")}</option>
                  <option value="uncounted">{tr("Not counted")}</option>
                </>
              )}
              <option value="order">{tr("Available on order")}</option>
              <option value="discontinued">{tr("Discontinued")}</option>
            </select>
          </div>
          {(search || modelCode || brandId || categoryId || availability || colour || showInactive) && (
            <button className="min-h-11 text-sm font-medium text-green-700 underline" onClick={() => {
              setSearch(""); setModelCode(""); setBrandId(""); setCategoryId(""); setColour("");
              setAvailability(""); setShowInactive(false); setPage(1);
            }}>{tr("Clear filters")}</button>
          )}
          <details>
            <summary>More filters {(brandId || modelCode || categoryId || colour) && "· Filtered"}</summary>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <input
                value={modelCode}
                onChange={(e) => {
                  setModelCode(e.target.value);
                  setPage(1);
                }}
                placeholder={tr("Model code")}
                className={inputClass}
              />
              <input
                value={colour}
                onChange={(e) => {
                  setColour(e.target.value);
                  setPage(1);
                }}
                placeholder={tr("Colour name or code")}
                className={inputClass}
              />
              <select
                value={brandId}
                onChange={(e) => {
                  setBrandId(e.target.value);
                  setPage(1);
                }}
                className={inputClass}
              >
                <option value="">{tr("All manufacturers / brands")}</option>
                {brands.data?.map((brand) => (
                  <option key={brand.id} value={brand.id}>
                    {brand.name}
                  </option>
                ))}
              </select>
              <select
                value={categoryId}
                onChange={(e) => {
                  setCategoryId(e.target.value);
                  setPage(1);
                }}
                className={inputClass}
              >
                <option value="">{tr("All product types")}</option>
                {categories.data?.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
            </div>
          </details>
        </div>
        {can("catalogue.manage") && (
          <label className="mt-3 flex items-center gap-2 text-sm text-gray-600">
            <input
              type="checkbox"
              checked={showInactive}
              onChange={(e) => {
                setShowInactive(e.target.checked);
                setPage(1);
              }}
            />
            {tr("Show deactivated products")}
          </label>
        )}
      </Card>
      {(isLoading || searching) && <Loading />}
      <ErrorText error={error} />
      <ErrorText error={toggle.error ?? remove.error} />
      {data && !searching && (
        <Card>
          {grid ? (
            <CatalogueGrid pending={pending.byProduct} products={data.items} colour={shade} availability={availability} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-gray-500">
                  <tr>
                    <th className="w-14 pb-2"></th>
                    <th className="pb-2">{tr("Product")}</th>
                    <th className="pb-2">{tr("Brand")}</th>
                    <th className="pb-2">{tr("Category")}</th>
                    <th className="pb-2">{tr("Variants")}</th>
                    {can("catalogue.manage") && <th className="pb-2">{tr("Actions")}</th>}
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((product) => (
                    <tr key={product.id} className="align-top border-t">
                      <td className="py-3 pr-3">
                        <ProductThumb photo={productPhotos(product.images, pending.byProduct.get(product.id))[0]} name={product.name} />
                      </td>
                      <td className="min-w-36 py-3">
                        <ProductTitle product={product} />
                      </td>
                      <td className="py-3">{product.brand.name}</td>
                      <td className="py-3">{product.category.name}</td>
                      <td className="py-3">
                        <VariantList product={product} />
                      </td>
                      {can("catalogue.manage") && (
                        <td className="whitespace-nowrap py-3">
                          {can("catalogue.manage") && (
                            <div className="flex flex-col items-start gap-1">
                              <Link
                                to={`/products/${product.id}/edit`}
                                className="text-green-700 hover:underline"
                              >
                                {tr("Edit")}
                              </Link>
                              <button
                                disabled={toggle.isPending || remove.isPending}
                                className={
                                  product.isActive
                                    ? "text-red-600 hover:underline"
                                    : "text-green-700 hover:underline"
                                }
                                onClick={() => {
                                  if (
                                    !product.isActive ||
                                    window.confirm(
                                      `Deactivate "${product.name}"? It will be hidden from lists.`,
                                    )
                                  ) {
                                    toggle.mutate({ id: product.id, isActive: !product.isActive });
                                  }
                                }}
                              >
                                {product.isActive ? tr("Deactivate") : tr("Reactivate")}
                              </button>
                              <button
                                disabled={toggle.isPending || remove.isPending}
                                className="text-red-600 hover:underline"
                                onClick={() => {
                                  if (
                                    window.confirm(
                                      `Permanently delete "${product.name}"? This cannot be undone.`,
                                    )
                                  ) {
                                    remove.mutate(product.id);
                                  }
                                }}
                              >
                                {tr("Delete")}
                              </button>
                            </div>
                          )}
                          {!product.isActive && (
                            <span className="mt-1 block text-xs text-gray-400">{tr("Deactivated")}</span>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                  {data.items.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-gray-500">
                        {tr("No products found.")}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-gray-600">
            <span>
              {data.total} {tr("products · page")} {data.page} / {totalPages}
            </span>
            <div className="flex gap-2">
              <button className={secondaryBtn} disabled={page <= 1} onClick={() => setPage(page - 1)}>
                {tr("Previous")}
              </button>
              <button
                className={secondaryBtn}
                disabled={page >= totalPages}
                onClick={() => setPage(page + 1)}
              >
                {tr("Next")}
              </button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
