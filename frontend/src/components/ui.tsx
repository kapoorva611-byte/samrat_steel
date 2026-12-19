import type { ReactNode } from "react";

export const inputClass =
  "mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm placeholder:text-gray-400";
export const primaryBtn =
  "inline-flex items-center justify-center rounded-lg bg-green-700 px-4 py-2 text-sm font-medium text-white hover:bg-green-800 disabled:cursor-not-allowed disabled:opacity-50";
export const secondaryBtn =
  "inline-flex items-center justify-center rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50";

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) {
  return <div className="mb-6 flex flex-wrap items-end justify-between gap-3"><div><h1 className="text-2xl font-semibold text-gray-900">{title}</h1>{subtitle && <p className="mt-1 text-sm text-gray-500">{subtitle}</p>}</div>{children}</div>;
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-xl border border-gray-200 bg-white p-5 ${className}`}>{children}</div>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-sm font-medium text-gray-700">{label}{children}</label>;
}

export function ErrorText({ error }: { error: unknown }) {
  if (!error) return null;
  return <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error instanceof Error ? error.message : "Something went wrong"}</p>;
}

export function Loading() { return <p className="py-6 text-sm text-gray-500">Loading...</p>; }

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return <div className="py-8 text-center"><p className="font-medium text-gray-700">{title}</p>{hint && <p className="mt-1 text-sm text-gray-500">{hint}</p>}</div>;
}

const tones = {
  green: "bg-green-100 text-green-800",
  blue: "bg-sky-100 text-sky-800",
  amber: "bg-amber-100 text-amber-800",
  red: "bg-red-100 text-red-800",
  gray: "bg-gray-100 text-gray-700",
};

export function Badge({ tone = "gray", children }: { tone?: keyof typeof tones; children: ReactNode }) {
  return <span className={`inline-block whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>;
}

const reasons: Record<string, { label: string; tone: keyof typeof tones }> = {
  RECEIPT: { label: "Received", tone: "green" },
  TRANSFER_IN: { label: "Transfer in", tone: "blue" },
  TRANSFER_OUT: { label: "Transfer out", tone: "blue" },
  ADJUSTMENT: { label: "Adjustment", tone: "amber" },
  DAMAGE: { label: "Damaged", tone: "red" },
  RETURN: { label: "Return", tone: "gray" },
  SALE: { label: "Sale", tone: "gray" },
};

export function ReasonBadge({ reason }: { reason: string }) {
  const item = reasons[reason] ?? { label: reason, tone: "gray" as const };
  return <Badge tone={item.tone}>{item.label}</Badge>;
}
