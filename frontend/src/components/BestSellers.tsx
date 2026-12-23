import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { useAuth } from "../auth";
import { useBrands, useCategories } from "../hooks";
import { useLanguage, useText } from "../language";
import { Card, ErrorText, Field, inputClass, Loading } from "./ui";

type Leader = {
  id: number; name: string; modelCode: string | null; brand: string | null; category: string | null;
  units: number; history: Record<string, number>;
};
type Ranking = {
  period: string;
  units: number;
  products: Leader[];
  brands: Leader[];
  categories: Leader[];
};

function CatalogueFilters({ brand, category, select }: {
  brand: string; category: string; select: (brand: string, category: string) => void;
}) {
  const tr = useText();
  const brands = useBrands();
  const categories = useCategories();
  return <>
    <Field label="Category">
      <select className={inputClass} value={category} onChange={e => select(brand, e.target.value)}>
        <option value="">{tr("All categories")}</option>
        {categories.data?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
    </Field>
    <Field label="Brand">
      <select className={inputClass} value={brand} onChange={e => select(e.target.value, category)}>
        <option value="">{tr("All brands")}</option>
        {brands.data?.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
    </Field>
    <ErrorText error={brands.error ?? categories.error}/>
  </>;
}

export function BestSellers() {
  const tr = useText();
  const { can } = useAuth();
  const [months, range] = useState("6");
  const [{ brand, category }, filter] = useState({ brand: "", category: "" });
  const params = new URLSearchParams({ months });
  if (brand) params.set("brandId", brand);
  if (category) params.set("categoryId", category);
  const { data, error, isLoading } = useQuery({
    queryKey: ["dashboard", "best-sellers", params.toString()],
    queryFn: () => api<{ overall: Ranking; monthly: Ranking[] }>("/dashboard/best-sellers?" + params),
    staleTime: 60_000,
  });
  if (data?.overall.units===0 && !brand && !category && months==="6") return <details className="mt-4 rounded-xl border border-gray-200 bg-white p-4">
    <summary className="cursor-pointer py-2 font-semibold">{tr("Best sellers")}</summary>
    <p>{tr("No sales recorded for this selection. Only recorded sales count here.")}</p>
    <button className="min-h-11 underline" onClick={()=>range("12")}>{tr("Last 12 months")}</button>
  </details>;
  return <Card className="mt-6">
    <h2 className="text-lg font-semibold">{tr("Best sellers")}</h2>
    <p className="text-sm text-gray-600">{tr("Units sold before returns. Tap a bar to see its monthly sales. Tap a month to compare the leaders.")}</p>
    <div className="my-4 grid gap-3 sm:grid-cols-3">
      <Field label="Period">
        <select className={inputClass} value={months} onChange={e => { range(e.target.value); }}>
          {["3", "6", "12"].map(n => <option key={n} value={n}>{tr("Last " + n + " months")}</option>)}
        </select>
      </Field>
      {can("catalogue.view") && <CatalogueFilters brand={brand} category={category}
        select={(brand, category) => { filter({ brand, category }); }}/>}
    </div>
    {isLoading && <Loading/>}
    <ErrorText error={error}/>
    {data && <SalesGraphs key={params.toString()} {...data}/>}
  </Card>;
}

const groups = { brands: "Top brands", products: "Top models", categories: "Top categories" } as const;
type Group = keyof typeof groups;
const colours = { brands: "bg-green-700", products: "bg-sky-700", categories: "bg-amber-600" };
const number = (n: number) => n.toLocaleString("en-IN");

export function SalesGraphs({ overall, monthly }: { overall: Ranking; monthly: Ranking[] }) {
  const tr = useText();
  const language = useLanguage();
  const chart = useRef<HTMLDivElement>(null);
  const [period, choose] = useState("all");
  const [focus, setFocus] = useState<{ group: Group; entry: Leader }>();
  const current = monthly.find(m => m.period === period) ?? overall;
  const month = new Intl.DateTimeFormat(language === "hi" ? "hi-IN" : "en-IN", { month: "short", year: "2-digit" });
  const label = (key: string) => key === "all" ? tr("All months") : month.format(new Date(key + "-01T12:00:00"));
  const series = monthly.map(m => ({
    period: m.period, units: focus ? focus.entry.history[m.period] ?? 0 : m.units,
  }));
  const peak = Math.max(1, ...series.map(m => m.units));
  const focusUnits = focus && (period === "all"
    ? Object.values(focus.entry.history).reduce((a, b) => a + b, 0)
    : focus.entry.history[period] ?? 0);
  const detail = focus && [focus.entry.name, focus.entry.modelCode, focus.entry.brand].filter(Boolean).join(" · ");
  const ranking = (group: Group) => (
    <section className="min-w-0" aria-label={tr(groups[group])}>
      <h3 className="font-semibold">{tr(groups[group])}</h3>
      <ol>
        {current[group].map((entry, i) => {
          const active = focus?.group === group && focus.entry.id === entry.id;
          return <li key={entry.id}>
            <button type="button" aria-pressed={active}
              onClick={() => {
                setFocus(active ? undefined : { group, entry });
                if (chart.current && chart.current.getBoundingClientRect().top < 64)
                  chart.current.scrollIntoView({ block: "start" });
              }}
              className="w-full rounded-lg px-2 py-2.5 text-left hover:bg-gray-50 aria-pressed:bg-green-50 aria-pressed:ring-1 aria-pressed:ring-green-600">
              <span className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 break-words font-medium">{i + 1}. {entry.name} {entry.modelCode !== entry.name && entry.modelCode}</span>
                <strong className="tabular-nums">{number(entry.units)}</strong>
              </span>
              {entry.brand && <span className="block break-words text-sm text-gray-600">{entry.brand} · {entry.category}</span>}
              <span className="mt-1.5 block h-3 overflow-hidden rounded bg-gray-100">
                <span className={"block h-full rounded " + colours[group]} style={{ width: (100 * entry.units / current[group][0].units) + "%" }}/>
              </span>
            </button>
          </li>;
        })}
      </ol>
    </section>
  );
  return <>
    <div ref={chart} className="flex scroll-mt-20 flex-wrap items-center justify-between gap-2">
      <h3 className="min-w-0 break-words font-semibold" aria-live="polite">{tr("Monthly sales")} · {detail || tr("All items")}{focus && " · " + number(focusUnits!) + " " + tr("units sold")}</h3>
      {(focus || period !== "all") && <button className="min-h-11 font-medium text-green-800 underline"
        onClick={() => { setFocus(undefined); choose("all"); }}>{tr("Show all")}</button>}
    </div>
    {!overall.units && <p className="mt-2 rounded-lg bg-gray-50 p-4">{tr("No sales recorded for this selection. Only recorded sales count here.")}</p>}
    <div className="mt-2 overflow-x-auto">
      <div className="flex gap-1 border-b border-gray-200 pb-1">
        {series.map(m => <button key={m.period} type="button" disabled={!overall.units} aria-pressed={period === m.period}
          onClick={() => choose(period === m.period ? "all" : m.period)}
          className="min-w-12 flex-1 rounded-lg py-2 text-sm hover:bg-gray-50 aria-pressed:bg-green-50 aria-pressed:underline">
          <span className={"flex flex-col items-center justify-end " + (overall.units ? "h-36" : "h-8")}>
            <b className="text-xs tabular-nums">{number(m.units)}</b>
            <span className={"mt-1 block w-3/5 max-w-16 rounded-t " + (focus ? colours[focus.group] : "bg-green-700")}
              style={{height: (80 * m.units / peak) + "%"}}/>
          </span>
          <span className="mt-2 block">{label(m.period)}</span>
        </button>)}
      </div>
    </div>
    {overall.units > 0 && <p className="my-3 font-medium" aria-live="polite">{label(current.period)} · {number(current.units)} {tr("units sold")} · {tr("All items")}</p>}
    {current.units > 0 && <div className="grid gap-5 lg:grid-cols-2 xl:grid-cols-3">
      {ranking("brands")}
      {ranking("products")}
      {ranking("categories")}
    </div>}
  </>;
}
