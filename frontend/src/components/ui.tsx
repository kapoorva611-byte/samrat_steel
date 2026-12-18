import type { ReactNode } from "react";

export const inputClass =
  "mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";
export const primaryBtn =
  "rounded-lg bg-green-700 px-4 py-2 text-sm font-medium text-white hover:bg-green-800 disabled:opacity-50";
export const secondaryBtn =
  "rounded-lg border border-gray-300 px-4 py-2 text-sm hover:bg-gray-50 disabled:opacity-50";

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="mb-6 flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold text-green-900">{title}</h1>{children}</div>;
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-xl bg-white p-5 shadow-sm ${className}`}>{children}</div>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-sm font-medium text-gray-700">{label}{children}</label>;
}

export function ErrorText({ error }: { error: unknown }) {
  if (!error) return null;
  return <p className="mt-3 text-sm text-red-600">{error instanceof Error ? error.message : "Something went wrong"}</p>;
}

export function Loading() {
  return <p className="text-gray-500">Loading...</p>;
}
