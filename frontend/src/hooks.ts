import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import type { Brand, Category, Godown } from "./types";

export const useGodowns = () =>
  useQuery({ queryKey: ["godowns"], queryFn: () => api<Godown[]>("/godowns") });

export const useBrands = () =>
  useQuery({ queryKey: ["brands"], queryFn: () => api<Brand[]>("/brands") });

export const useCategories = () =>
  useQuery({ queryKey: ["categories"], queryFn: () => api<Category[]>("/categories") });

