import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "./auth";
import type { PendingPhoto } from "./images";
import { api } from "./api";
import type { Brand, BrandColour, Category, Godown } from "./types";

export function useDebounced(value: string) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), 250);
    return () => clearTimeout(timer);
  }, [value]);
  return value ? settled : "";
}

export function usePendingPhotos() {
  const { can } = useAuth();
  const enabled = can("catalogue.manage");
  const { data, error } = useQuery({
    queryKey: ["pending-photos"],
    staleTime: 30_000,
    queryFn: () => api<PendingPhoto[]>("/catalogue-imports/pending-photos"),
    enabled,
  });
  const byProduct = useMemo(() => {
    const map = new Map<number, PendingPhoto[]>();
    if (enabled) for (const photo of data ?? []) {
      if (photo.sampleCode) continue;
      const photos = map.get(photo.productId) ?? [];
      photos.push(photo);
      map.set(photo.productId, photos);
    }
    return map;
  }, [data, enabled]);
  return {
    photos: enabled ? data?.filter((p) => !p.sampleCode) ?? [] : [],
    swatches: enabled ? data?.filter((p) => p.sampleCode) ?? [] : [],
    byProduct, error: enabled ? error : null,
  };
}

export const useGodowns = () =>
  useQuery({ staleTime: 30_000, queryKey: ["godowns"], queryFn: () => api<Godown[]>("/godowns") });

export const useBrands = () =>
  useQuery({ staleTime: 30_000, queryKey: ["brands"], queryFn: () => api<Brand[]>("/brands") });

export const useCategories = () =>
  useQuery({ staleTime: 30_000, queryKey: ["categories"], queryFn: () => api<Category[]>("/categories") });

export const useBrandColours = (brandId: string) =>
  useQuery({
    queryKey: ["brand-colours", brandId],
    queryFn: () => api<BrandColour[]>(`/brands/${brandId}/colours`),
    enabled: brandId !== "",
  });

