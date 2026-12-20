import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import type { Brand, BrandColour, Category, Godown } from "./types";

export const useGodowns = () =>
  useQuery({ queryKey: ["godowns"], queryFn: () => api<Godown[]>("/godowns") });

export const useBrands = () =>
  useQuery({ queryKey: ["brands"], queryFn: () => api<Brand[]>("/brands") });

export const useCategories = () =>
  useQuery({ queryKey: ["categories"], queryFn: () => api<Category[]>("/categories") });

export const useBrandColours = (brandId: string) =>
  useQuery({
    queryKey: ["brand-colours", brandId],
    queryFn: () => api<BrandColour[]>(`/brands/${brandId}/colours`),
    enabled: brandId !== "",
  });

