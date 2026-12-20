import type { ImageRef } from "./images";

export type Brand = { id: number; name: string };
export type BrandColour = {
  id: number;
  brandId: number;
  code: string;
  shortCode: string | null;
  name: string | null;
  swatchHex: string | null;
  sourceNote: string | null;
};
export type Category = { id: number; name: string };
export type Godown = { id: number; name: string; address: string | null; isActive: boolean };

export type Dimensions = {
  height?: number;
  width?: number;
  depth?: number;
  length?: number;
  diameter?: number;
  seatHeight?: number;
};
export type Spec = { label: string; value: string };

export type Variant = {
  id: number;
  productId: number;
  sku: string;
  colour: string | null;
  colourCode: string | null;
  swatchHex: string | null;
  size: string | null;
  dimensions: Dimensions | null;
  specifications: Spec[] | null;
  listPrice: string | null;
  reorderLevel: number;
  isActive: boolean;
};

export type Product = {
  id: number;
  name: string;
  description: string | null;
  modelCode: string | null;
  series: string | null;
  dimensions: Dimensions | null;
  specifications: Spec[] | null;
  isActive: boolean;
  brand: Brand;
  category: Category;
  variants: Variant[];
  images: ImageRef[];
};

export type ProductList = { items: Product[]; total: number; page: number; pageSize: number };

export type StockLevel = {
  variantId: number;
  godownId: number;
  quantity: number;
  godown: Godown;
  variant: Variant & { product: { id: number; name: string } };
};

export type Movement = {
  id: number;
  createdAt: string;
  reason: string;
  quantityChange: number;
  note: string | null;
  godown: { name: string };
  variant: { sku: string; colour: string | null; size: string | null; product: { name: string } };
  createdBy: { name: string } | null;
};

export type Summary = {
  productCount: number;
  variantCount: number;
  totalUnits: number;
  stockByGodown: { godownId: number; godown: string; units: number }[];
  stockByCategory: { categoryId: number; category: string; units: number }[];
  lowStock: {
    variantId: number;
    sku: string;
    product: string;
    colour: string | null;
    size: string | null;
    reorderLevel: number;
    total: number;
  }[];
  recentMovements: {
    id: number;
    createdAt: string;
    reason: string;
    quantityChange: number;
    godown: string;
    product: string;
    sku: string;
    note: string | null;
  }[];
};

export type Role = { id: number; name: string; permissions: string[] };

export type StaffUser = {
  id: number;
  name: string;
  email: string;
  isActive: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  role: { id: number; name: string };
};

export type StockSummary = {
  totalUnits: number;
  productCount: number;
  variantCount: number;
  items: {
    productId: number;
    name: string;
    modelCode: string | null;
    series: string | null;
    dimensions: Dimensions | null;
    brand: string;
    category: string;
    images: ImageRef[];
    totalUnits: number;
    variants: {
      variantId: number;
      sku: string;
      colour: string | null;
      colourCode: string | null;
      swatchHex: string | null;
      size: string | null;
      totalUnits: number;
      godowns: { godownId: number; godown: string; quantity: number }[];
    }[];
  }[];
};
