import { useState } from "react";
import { Link } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import CatalogueGrid from "../components/CatalogueGrid";
import Thumb from "../components/Thumb";
import { ProductTitle, VariantList } from "../components/ProductParts";
import { pickImageId } from "../images";
import { useAuth } from "../auth";
import { useBrands, useCategories } from "../hooks";
import type { ProductList } from "../types";
import { Card, ErrorText, Loading, PageHeader, inputClass, primaryBtn, secondaryBtn } from "../components/ui";

export default function ProductsPage() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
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
      for (const key of ["products", "product", "stock-summary", "dashboard", "variant-search"])
        void queryClient.invalidateQueries({ queryKey: [key] });
    },
  });
  const remove = useMutation({
    mutationFn: (id: number) => api(`/products/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      for (const key of ["products", "product", "stock-summary", "dashboard", "variant-search"])
        void queryClient.invalidateQueries({ queryKey: [key] });
    },
  });

  const params = new URLSearchParams({ page: String(page), pageSize: "20" });
  if (grid) params.set("browse", "true");
  if (availability) params.set("availability", availability);
  if (search.trim()) params.set("search", search.trim());
  if (modelCode.trim()) params.set("modelCode", modelCode.trim());
  if (colour.trim()) params.set("colour", colour.trim());
  if (brandId) params.set("brandId", brandId);
  if (categoryId) params.set("categoryId", categoryId);
  if (showInactive) params.set("includeInactive", "true");

  const { data, isLoading, error } = useQuery({
    queryKey: ["products", params.toString()],
    queryFn: () => api<ProductList>(`/products?${params}`),
    placeholderData: keepPreviousData,
  });
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div>
      <PageHeader title="Products">
        {can("catalogue.manage") && (
          <div className="flex flex-wrap gap-2">
            <Link to="/products/new" className={primaryBtn}>
              Add Product Manually
            </Link>
            <Link to="/catalogue/imports?pdf=1" className={secondaryBtn}>
              Upload catalogue PDF
            </Link>
            <Link to="/catalogue/imports" className={secondaryBtn}>
              Import Excel
            </Link>
          </div>
        )}
      </PageHeader>
      <Card className="mb-4">
        <div className="space-y-2">
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            aria-label="Search products"
            placeholder="Find a product by name, colour or code"
            className={inputClass}
          />
          <div className="flex flex-wrap gap-2">
            <button className={grid ? primaryBtn : secondaryBtn} onClick={() => setGrid(true)}>
              Photo grid
            </button>
            <button className={!grid ? primaryBtn : secondaryBtn} onClick={() => setGrid(false)}>
              Table
            </button>
            <select
              aria-label="Availability"
              className="rounded-lg border border-stone-300 p-2"
              value={availability}
              onChange={(e) => {
                setAvailability(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All availability</option>
              {can("stock.view") && (
                <>
                  <option value="stock">In stock</option>
                  <option value="out">Out of stock</option>
                  <option value="uncounted">Not counted</option>
                </>
              )}
              <option value="order">Available on order</option>
              <option value="discontinued">Discontinued</option>
            </select>
          </div>
          <details>
            <summary>More filters {(brandId || modelCode || categoryId || colour) && "· Filtered"}</summary>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <input
                value={modelCode}
                onChange={(e) => {
                  setModelCode(e.target.value);
                  setPage(1);
                }}
                placeholder="Model code"
                className={inputClass}
              />
              <input
                value={colour}
                onChange={(e) => {
                  setColour(e.target.value);
                  setPage(1);
                }}
                placeholder="Colour name or code"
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
                <option value="">All manufacturers / brands</option>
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
                <option value="">All product types</option>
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
            Show deactivated products
          </label>
        )}
      </Card>
      {isLoading && <Loading />}
      <ErrorText error={error} />
      <ErrorText error={toggle.error ?? remove.error} />
      {data && (
        <Card>
          {grid ? (
            <CatalogueGrid products={data.items} colour={colour.trim()} availability={availability} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-gray-500">
                  <tr>
                    <th className="w-14 pb-2"></th>
                    <th className="pb-2">Product</th>
                    <th className="pb-2">Brand</th>
                    <th className="pb-2">Category</th>
                    <th className="pb-2">Variants</th>
                    {can("catalogue.manage") && <th className="pb-2">Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((product) => (
                    <tr key={product.id} className="align-top border-t">
                      <td className="py-3 pr-3">
                        <Thumb imageId={pickImageId(product.images)} alt={product.name} />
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
                                Edit
                              </Link>
                              <button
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
                                {product.isActive ? "Deactivate" : "Reactivate"}
                              </button>
                              <button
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
                                Delete
                              </button>
                            </div>
                          )}
                          {!product.isActive && (
                            <span className="mt-1 block text-xs text-gray-400">Deactivated</span>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                  {data.items.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-gray-500">
                        No products found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-gray-600">
            <span>
              {data.total} products · page {data.page} of {totalPages}
            </span>
            <div className="flex gap-2">
              <button className={secondaryBtn} disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Previous
              </button>
              <button
                className={secondaryBtn}
                disabled={page >= totalPages}
                onClick={() => setPage(page + 1)}
              >
                Next
              </button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
