import { useText } from "../language";
import type { ReactNode } from "react";

export const inputClass =
  "mt-1 block min-h-11 min-w-0 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-base placeholder:text-gray-500 focus:border-green-500 focus:ring-2 focus:ring-green-100";
export const primaryBtn =
  "inline-flex min-h-11 items-center gap-2 justify-center rounded-lg bg-green-700 px-4 py-2 text-[15px] font-semibold shadow-sm text-white hover:bg-green-800 disabled:cursor-not-allowed disabled:opacity-50";
export const secondaryBtn =
  "inline-flex min-h-11 items-center gap-2 justify-center rounded-lg border border-gray-300 bg-white px-4 py-2 text-[15px] font-semibold shadow-sm text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50";

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) {
  const tr = useText();
  return <div className="mb-6 flex flex-wrap items-end justify-between gap-3"><div><h1 className="text-2xl font-semibold tracking-tight text-gray-900 lg:text-3xl">{tr(title)}</h1>{subtitle && <p className="mt-1 text-[15px] text-gray-600">{tr(subtitle)}</p>}</div>{children}</div>;
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-xl border border-gray-200 bg-white p-4 shadow-[0_2px_4px_rgba(15,46,32,0.035)] sm:p-5 ${className}`}>{children}</div>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  const tr = useText();
  return <label className="block min-w-0 text-[15px] font-medium text-gray-800">{tr(label)}{children}</label>;
}

export function ErrorText({ error }: { error: unknown }) {
  const tr = useText();
  if (!error) return null;
  return <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error instanceof Error ? tr(error.message) : tr("Something went wrong")}</p>;
}

export function Loading() {
  const tr = useText();
   return <p className="py-6 text-sm text-gray-500">{tr("Loading...")}</p>; }

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  const tr = useText();
  return <div className="py-8 text-center"><p className="font-medium text-gray-700">{tr(title)}</p>{hint && <p className="mt-1 text-sm text-gray-500">{tr(hint)}</p>}</div>;
}

const tones = {
  green: "bg-green-100 text-green-800",
  blue: "bg-sky-100 text-sky-800",
  amber: "bg-amber-100 text-amber-800",
  red: "bg-red-100 text-red-800",
  gray: "bg-gray-100 text-gray-700",
};

export function Badge({ tone = "gray", children }: { tone?: keyof typeof tones; children: ReactNode }) {
  const tr = useText();
  return <span className={`inline-block break-words rounded-md px-2.5 py-1 text-sm font-medium ${tones[tone]}`}>{typeof children === "string" ? tr(children) : children}</span>;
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
