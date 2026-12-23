-- Additive only. No changes to existing products, stock or images.
CREATE INDEX "products_isActive_name_id_idx" ON "products" ("isActive", "name", "id");
CREATE INDEX "stock_levels_godownId_variantId_idx" ON "stock_levels" ("godownId", "variantId");
CREATE INDEX "catalogue_import_images_contentHash_idx" ON "catalogue_import_images" ("contentHash");
CREATE INDEX "products_normalized_name_idx" ON "products" (lower(trim(name)));
CREATE INDEX "products_normalized_model_idx" ON "products" (lower(trim("modelCode")));
CREATE INDEX "variants_normalized_sku_idx" ON "product_variants" (lower(trim(sku)));
