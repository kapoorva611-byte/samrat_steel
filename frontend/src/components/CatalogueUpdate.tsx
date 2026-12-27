import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { useDebounced, useBrands } from "../hooks";
import { useText } from "../language";
import type { ProductList, Spec } from "../types";
import { ErrorText, inputClass, primaryBtn } from "./ui";

type Option = { sku?: string; colour?: string; size?: string; colourCode?: string; swatchHex?: string };
type Model = {
  brand: string;
  name: string;
  category: string;
  modelCode?: string;
  description?: string;
  series?: string;
  specifications?: Spec[];
  variants?: Option[];
};
export type Choices = { overwrite: string[]; targetProductId?: number; assignOption?: number };
export type ReviewInfo = Partial<Choices> & {
  productId: number | null;
  currentName?: string | null;
  onInvoice?: boolean;
  requiresReview?: boolean;
  changes?: Record<string, unknown>;
  canLink?: boolean;
  assignment?: { sku: string; choices: number[] } | null;
  variantChanges?: { index: number; sku: string; fields: Option; before: Record<string, string | null> }[];
};

const labels: Record<string, string> = {
  name: "Product",
  category: "Category",
  modelCode: "Model code",
  series: "Series",
  description: "Description",
  specifications: "Specifications",
  variants: "Update colours and sizes",
};
function display(value: unknown) {
  return Array.isArray(value) ? value.map((s) => s.label + " " + s.value).join(", ") : String(value ?? "");
}
function optionLabel(v: Option = {}) {
  return [v.colour, v.colourCode, v.size, v.swatchHex, v.sku].filter(Boolean).join(" · ");
}

export function initialChoices(info: ReviewInfo, reviewed: boolean): Choices {
  const missing = Object.entries(info.changes ?? {})
    .filter(
      ([key, value]) =>
        !display(value) || (key === "category" && display(value).toLowerCase() === "uncategorised"),
    )
    .map(([key]) => key);
  if (
    info.variantChanges?.length &&
    info.variantChanges.every((c) => Object.values(c.before).every((v) => !v))
  )
    missing.push("variants");
  return {
    overwrite: reviewed ? (info.overwrite ?? []) : missing,
    targetProductId: info.targetProductId,
    assignOption: info.assignOption,
  };
}

// Mount the search only when requested. A large spreadsheet can have hundreds of rows.
function FindProduct({ brand, match }: { brand: string; match: (id: number) => void }) {
  const tr = useText();
  const [text, setText] = useState("");
  const query = useDebounced(text.trim());
  const brands = useBrands();
  const brandId = brands.data?.find((b) => b.name.trim().toLowerCase() === brand.trim().toLowerCase())?.id;
  const results = useQuery({
    queryKey: ["products", "catalogue-match", brandId, query],
    queryFn: () => api<ProductList>("/products?brandId=" + brandId + "&search=" + encodeURIComponent(query)),
    enabled: !!brandId && !!query,
  });
  return (
    <div className="space-y-2">
      <label className="block">
        {tr("Find existing product")} · {brand}
        <input
          className={inputClass}
          value={text}
          placeholder={tr("Product name, model or SKU")}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <ErrorText error={brands.error || results.error} />
      {query &&
        query === text.trim() &&
        (brands.isLoading || results.isFetching ? (
          <p>{tr("Searching…")}</p>
        ) : results.data?.items.length ? (
          results.data.items.map((p) => (
            <button
              type="button"
              className="block min-h-11 w-full rounded-lg border p-2 text-left"
              key={p.id}
              onClick={() => match(p.id)}
            >
              {[p.name, p.modelCode, p.category.name, p.variants[0]?.sku].filter(Boolean).join(" · ")}
            </button>
          ))
        ) : (
          <p>{tr("No matching product for this brand")}</p>
        ))}
    </div>
  );
}

type Props = {
  info: ReviewInfo;
  model: Model;
  busy: boolean;
  choices: Choices;
  change: (next: Choices) => void;
  match: (id?: number) => void;
};
export function CatalogueUpdate({ model, info, busy, choices, change, match }: Props) {
  const tr = useText();
  const [search, setSearch] = useState(false);
  const checkbox = (field: string) => (
    <input
      type="checkbox"
      className="h-5 w-5 shrink-0"
      checked={choices.overwrite.includes(field)}
      onChange={(e) =>
        change({
          ...choices,
          overwrite: e.target.checked
            ? [...choices.overwrite, field]
            : choices.overwrite.filter((k) => k !== field),
        })
      }
    />
  );
  const changes = info.variantChanges?.filter((c) => !info.assignment?.choices.includes(c.index)) ?? [];
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-2">
      {info.productId ? (
        <>
          <p className="font-semibold">
            {tr(info.onInvoice ? "Found on an invoice" : "Existing model")} · {info.currentName || model.name}{" "}
            #{info.productId}
          </p>
          {info.requiresReview && (
            <>
              <p>
                {tr(
                  "Select details to update. Stock, prices and existing SKUs stay unchanged. Review photos separately.",
                )}
              </p>
              {Object.entries(info.changes ?? {}).map(([key, old]) => (
                <label key={key} className="flex min-h-11 cursor-pointer items-center gap-3 break-words">
                  {checkbox(key)}
                  <span className="min-w-0">
                    <strong>{tr(labels[key] ?? key)}</strong> · {display(old) || "—"} →{" "}
                    {display(model[key as keyof Model])}
                  </span>
                </label>
              ))}
              {!!changes.length && (
                <label className="flex min-h-11 cursor-pointer items-center gap-3">
                  {checkbox("variants")}
                  <span>
                    {tr(labels.variants)}
                    {changes.map((c) => (
                      <span key={c.index} className="block">
                        {c.sku} · {Object.values(c.before).filter(Boolean).join(" · ") || "—"} →{" "}
                        {optionLabel(c.fields)}
                      </span>
                    ))}
                  </span>
                </label>
              )}
              {info.assignment && (
                <label className="block font-medium">
                  {tr("Which option matches the stock already counted?")} · {info.assignment.sku}
                  <select
                    className={inputClass}
                    value={choices.assignOption ?? ""}
                    onChange={(e) =>
                      change({
                        ...choices,
                        assignOption: e.target.value === "" ? undefined : Number(e.target.value),
                      })
                    }
                  >
                    <option value="">{tr("Choose an option")}</option>
                    <option value="-1">{tr("Keep existing stock unlabelled")}</option>
                    {info.assignment.choices.map((i) => (
                      <option key={i} value={i}>
                        {optionLabel(model.variants?.[i])}
                      </option>
                    ))}
                  </select>
                  <span className="text-sm font-normal">{tr("Other new options start at zero stock.")}</span>
                </label>
              )}
            </>
          )}
        </>
      ) : null}
      {(!info.productId || info.targetProductId) && (
        <button type="button" className="min-h-11 underline" onClick={() => setSearch(!search)}>
          {tr(search ? "Close" : "Find existing product")}
        </button>
      )}
      {info.targetProductId && (
        <button type="button" className="ml-3 min-h-11 underline" onClick={() => match()}>
          {tr("Undo match")}
        </button>
      )}
      {search && <FindProduct brand={model.brand} match={match} />}
    </fieldset>
  );
}

export function SheetUpdate({
  batch,
  row,
  refresh,
}: {
  batch: number;
  row: { id: number; matchInfo: ReviewInfo; extractedData: Model; status: string };
  refresh: () => void;
}) {
  const tr = useText();
  const info = row.matchInfo;
  const confirmed = row.status === "APPROVED";
  const [choices, set] = useState(() => initialChoices(info, confirmed));
  const save = useMutation({
    mutationKey: ["catalogue-match", batch],
    mutationFn: (input: Choices & { previewOnly?: boolean }) =>
      api("/catalogue-imports/" + batch + "/rows/" + row.id, {
        method: "PATCH",
        body: { decision: "UPDATE", ...input },
      }),
    onSuccess: refresh,
  });
  const refreshMatch = () =>
    save.mutate({ previewOnly: true, targetProductId: info.targetProductId, overwrite: [] });
  if (confirmed)
    return (
      <div className="mt-2 space-y-1">
        <p className="font-semibold text-green-800">
          {tr("Updates confirmed")} · {info.currentName}
        </p>
        <p>{choices.overwrite.map((key) => tr(labels[key] ?? key)).join(" · ")}</p>
        {info.assignment && choices.assignOption != null && (
          <p>
            {info.assignment.sku} ·{" "}
            {choices.assignOption < 0
              ? tr("Keep existing stock unlabelled")
              : optionLabel(row.extractedData.variants?.[choices.assignOption])}
          </p>
        )}
        <button className="min-h-11 underline" disabled={save.isPending} onClick={refreshMatch}>
          {tr("Review again")}
        </button>
        <ErrorText error={save.error} />
      </div>
    );
  return (
    <div
      className={info.requiresReview ? "mt-3 space-y-2 rounded-xl border border-gray-300 p-3 text-base" : ""}
    >
      {info.requiresReview && <p className="font-bold">{tr("Review updates")}</p>}
      <CatalogueUpdate
        choices={choices}
        change={set}
        info={info}
        busy={save.isPending}
        model={row.extractedData}
        match={(id) => save.mutate({ targetProductId: id, overwrite: [], previewOnly: true })}
      />
      {!!info.productId && (
        <div className="flex flex-wrap gap-2">
          {info.requiresReview && (
            <button
              className={primaryBtn}
              disabled={save.isPending || (!!info.assignment && choices.assignOption == null)}
              onClick={() => save.mutate(choices)}
            >
              {tr("Confirm updates")}
            </button>
          )}
          <button className="min-h-11 underline" disabled={save.isPending} onClick={refreshMatch}>
            {tr("Refresh match")}
          </button>
        </div>
      )}
      <ErrorText error={save.error} />
    </div>
  );
}
