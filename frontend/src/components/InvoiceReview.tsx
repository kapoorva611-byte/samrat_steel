import { useText } from "../language";
import { useState } from "react";
import { ExternalLink, Plus, Check } from "lucide-react";
import { useBrands, useCategories } from "../hooks";
import { useAuth } from "../auth";
import { Card, Field, Badge, inputClass, primaryBtn, secondaryBtn } from "./ui";
import Modal from "./Modal";
import VariantPicker from "./VariantPicker";
import GodownSelect from "./GodownSelect";
import type { InvoiceImport, InvoiceModel, ImportLine, Supplier } from "../pages/PurchasesPage";

const modelFields = {
  name: "Model name", brand: "Brand", category: "Category (optional)", modelCode: "Model code (optional)",
  colour: "Colour (optional)", size: "Size (optional)",
};
export default function InvoiceReview({
  batch,
  suppliers,
  change,
  edit,
  add,
  create,
  busy,
  approve,
  reject,
  save,
}: {
  batch: InvoiceImport;
  suppliers: Supplier[];
  change: (patch: Partial<InvoiceImport>) => void;
  edit: (id: number, patch: Partial<ImportLine>) => void;
  add: () => void;
  create: (input: Omit<Supplier, "id">, done: () => void) => void;
  busy: boolean;
  approve: () => void;
  reject: () => void;
  save: () => void;
}) {
  const tr = useText();
  const [picker, setPicker] = useState<ImportLine | null>(null);
  const [verified, setVerified] = useState(false);
  const [newSupplier, setNewSupplier] = useState(false);
  const { can } = useAuth();
  const [sharedBrand, setBrand] = useState("");
  const [sharedCategory, setCategory] = useState("");
  const brands = useBrands();
  const categories = useCategories();
  const seller = batch.extractedHeader?.extracted?.supplier;
  const sheet = /\.(csv|xlsx)$/i.test(batch.sourceName);
  const original =
    "/api/purchases/imports/" +
    batch.id +
    "/source" +
    (batch.extractedHeader?.document ? "?attachment=1" : "");
  const [exceptions, setExceptions] = useState(false);
  const stock = batch.lines.filter((l) => !l.reviewedData?.skipped && l.lineType === "STOCK");
  const unmatched = stock.filter((l) => !l.variantId && !l.reviewedData?.newModel);
  function propose(line: ImportLine) {
    const newModel = {
      name: line.description || line.supplierProductCode || "", brand: sharedBrand.trim(),
      category: sharedCategory.trim(), modelCode: "", colour: "", size: "",
    };
    rowChange(line.id, { reviewedData: { ...line.reviewedData, newModel }, matchClass: "UNMATCHED", variantId: null, variant: null });
  }
  const missing = stock.filter(
    (l) =>
      (l.reviewedData?.newModel
        ? !l.reviewedData.newModel.name.trim() || !l.reviewedData.newModel.brand.trim()
        : !l.variantId || l.matchClass !== "EXACT") || !Number.isInteger(l.quantity) || Number(l.quantity) < 1,
  );
  const suggestions = missing.filter((l) => l.variantId && l.matchClass === "POSSIBLE");
  const count = stock.reduce((n, l) => n + (l.quantity ?? 0), 0);
  const printed = batch.extractedHeader?.extracted?.printedQuantity;
  const duplicate =
    new Set(stock.map((l) => l.variantId).filter(Boolean)).size !== stock.filter((l) => l.variantId).length;
  const issue = !batch.supplierId
    ? tr("Choose the supplier.")
    : !batch.invoiceNumber?.trim()
      ? tr("Enter the invoice number.")
      : !batch.destinationGodownId
        ? tr("Choose the destination.")
        : !stock.length
          ? tr("Add a product.")
          : missing.length
            ? "Check the product and quantity on " + missing.length + " highlighted row(s)."
            : duplicate
              ? "Combine rows for the same product and colour before continuing."
              : "";
  function update(patch: Partial<InvoiceImport>) {
    setVerified(false);
    change(patch);
  }
  function rowChange(id: number, patch: Partial<ImportLine>) {
    setVerified(false);
    edit(id, patch);
  }
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="min-w-0 break-all font-semibold">{batch.sourceName}</h2>
        <button className={secondaryBtn} onClick={save}>
          {tr("Save draft")}
        </button>
        <a href={original} target="_blank" rel="noreferrer" className={secondaryBtn}>
          <ExternalLink size={18} />
          {tr("Open original")}
        </a>
      </div>
      {!sheet && (
        <details>
          <summary>See invoice and text</summary>
          <div className="mt-2 grid gap-3 xl:grid-cols-2">
            {batch.sourceType === "application/pdf" ? (
              <iframe src={original} title={tr("Supplier invoice")} className="h-[32rem] w-full rounded-lg" />
            ) : (
              <img src={original} alt="Supplier invoice" className="max-h-[32rem] w-full object-contain" />
            )}
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-white p-4 text-sm">
              {batch.rawText || "No readable text"}
            </pre>
          </div>
        </details>
      )}
      {batch.extractedHeader?.extracted?.ocrUsed && (
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-950">
          Read from a photo. Check the quantities, prices and totals carefully.
        </p>
      )}
      {batch.extractionError && (
        <p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-950">
          {batch.extractionError}
        </p>
      )}
      <Card>
        <h2 className="mb-4 text-lg font-semibold">{tr("1. Check the bill")}</h2>
        {seller?.name && (
          <p className="mb-3 text-sm text-gray-600">
            On the bill · {seller.name} {seller.gstin}
          </p>
        )}
        {Object.entries(batch.extractedHeader?.extracted?.references ?? {}).map(([name, value]) => (
          <span key={name} className="mb-3 mr-4 inline-block text-sm text-gray-600">
            {name} · {value}
          </span>
        ))}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Field label="Supplier">
            <select
              aria-label={tr("Supplier")}
              className={inputClass}
              value={batch.supplierId ?? ""}
              onChange={(e) => {
                setNewSupplier(false);
                update({ supplierId: Number(e.target.value) || null });
              }}
            >
              <option value="">{tr("Choose supplier")}</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Invoice number">
            <input
              className={inputClass}
              value={batch.invoiceNumber ?? ""}
              onChange={(e) => update({ invoiceNumber: e.target.value })}
            />
          </Field>
          <Field label="Invoice date">
            <input
              className={inputClass}
              type="date"
              value={batch.invoiceDate?.slice(0, 10) ?? ""}
              onChange={(e) => update({ invoiceDate: e.target.value })}
            />
          </Field>
          <GodownSelect
            label="Destination godown"
            value={String(batch.destinationGodownId ?? "")}
            onChange={(v) => update({ destinationGodownId: Number(v) || null })}
          />
        </div>
        <button
          type="button"
          className="mt-3 text-sm font-semibold text-green-700"
          onClick={() => setNewSupplier(!newSupplier)}
        >
          {newSupplier ? "Cancel new supplier" : "+ New supplier"}
        </button>
        {newSupplier && (
          <form
            className="mt-2 grid gap-3 rounded-lg bg-green-50 p-4 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const field = (name: string) => String(data.get(name) ?? "").trim();
              create(
                {
                  name: field("name"),
                  address: field("address") || null,
                  phone: field("phone") || null,
                  email: field("email") || null,
                  gstin: field("gstin").toUpperCase() || null,
                },
                () => {
                  setNewSupplier(false);
                  setVerified(false);
                },
              );
            }}
          >
            {(["name", "gstin", "phone", "email", "address"] as const).map((k, i) => (
              <Field key={k} label={["Business name", "GSTIN", "Phone", "Email", "Address"][i]}>
                <input
                  required={k === "name"}
                  name={k}
                  className={inputClass}
                  defaultValue={seller?.[k] ?? ""}
                />
              </Field>
            ))}
            <button className={primaryBtn + " self-end"}>Save supplier</button>
          </form>
        )}
      </Card>
      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{tr("2. Check the items")}</h2>
          <Badge tone="green">
            {stock.length} products · {count} units
          </Badge>
        </div>
        {can("catalogue.manage") && <>
          <datalist id="bill-brands">{brands.data?.map((b) => <option key={b.id} value={b.name} />)}</datalist>
          <datalist id="bill-categories">{categories.data?.map((c) => <option key={c.id} value={c.name} />)}</datalist>
          {unmatched.length > 0 && <div className="mb-4 rounded-lg bg-green-50 p-3">
            <p className="font-semibold">Missing from the catalogue?</p>
            <p className="mb-2 text-sm">Use the names on this bill. Check the brand and each model. New models are saved when the count is approved.</p>
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Brand for new models"><input list="bill-brands" className={inputClass} maxLength={100} value={sharedBrand} onChange={(e) => setBrand(e.target.value)} /></Field>
              <Field label="Category (optional)"><input list="bill-categories" className={inputClass} maxLength={100} value={sharedCategory} onChange={(e) => setCategory(e.target.value)} /></Field>
              <button className={secondaryBtn} disabled={!sharedBrand.trim()} onClick={() => {
                for (const line of unmatched) propose(line);
                setExceptions(false);
              }}>{tr("Use all unmatched items")} ({unmatched.length})</button>
            </div>
          </div>}
        </>}
        {printed != null && printed !== count && (
          <p className="mb-3 rounded-lg bg-amber-50 p-3 font-medium text-amber-900">
            The bill shows {printed} units. The rows add up to {count}. Check for missing or extra items.
          </p>
        )}
        <div className="mb-3 flex flex-wrap gap-2">
          <button
            aria-pressed={!exceptions}
            className={!exceptions ? primaryBtn : secondaryBtn}
            onClick={() => setExceptions(false)}
          >
            All items
          </button>
          <button
            aria-pressed={exceptions}
            className={exceptions ? primaryBtn : secondaryBtn}
            onClick={() => setExceptions(true)}
          >
            Needs attention ({missing.length})
          </button>
          {suggestions.length > 0 && (
            <button
              className={secondaryBtn}
              onClick={() => {
                if (
                  window.confirm(
                    "Have you checked all " + suggestions.length + " suggested matches against the bill?",
                  )
                ) {
                  for (const line of suggestions) rowChange(line.id, { matchClass: "EXACT" });
                }
              }}
            >
              Verify all suggested matches ({suggestions.length})
            </button>
          )}
        </div>
        {exceptions && !missing.length && (
          <p className="text-green-700">All items have a product and quantity.</p>
        )}
        <div className="divide-y divide-gray-200">
          {(exceptions ? missing : batch.lines).map((line) => {
            const charge = line.lineType === "CHARGE";
            const skip = line.reviewedData?.skipped;
            const item = line.variant;
            const model = line.reviewedData?.newModel;
            const changeRow = (patch: Partial<ImportLine>) => rowChange(line.id, patch);
            return (
              <div key={line.id} className={"p-3 " + (missing.includes(line) ? "bg-amber-50" : "")}>
                <div className="grid items-center gap-3 lg:grid-cols-[minmax(0,1fr)_6rem_8rem_auto]">
                  <div className="min-w-0">
                    <p className="break-words font-medium">
                      {line.description || line.supplierProductCode || "Item " + line.rowNumber}
                    </p>
                    {item && !charge && !skip && (
                      <p className="text-sm text-gray-600">
                        {item.product.name} · {item.sku}
                      </p>
                    )}
                    {!skip && !charge && (
                      <div className="mt-1 flex flex-wrap items-center gap-3">
                        {line.matchClass === "POSSIBLE" && (
                          <button className={primaryBtn} onClick={() => changeRow({ matchClass: "EXACT" })}>
                            {tr("Confirm match")}
                          </button>
                        )}
                        <button
                          className={
                            line.variantId ? "text-sm font-medium text-green-700 underline" : secondaryBtn
                          }
                          onClick={() => setPicker(line)}
                        >
                          {line.variantId || model ? tr("Choose another product") : tr("Choose product")}
                        </button>
                        {can("catalogue.manage") && (!model ? (
                          <button className={secondaryBtn} onClick={() => { propose(line); setExceptions(false); }}>{tr("Use as new model")}</button>
                        ) : (
                          <button className="text-sm underline" onClick={() => changeRow({ reviewedData: { newModel: null } })}>Undo new model</button>
                        ))}
                      </div>
                    )}
                  </div>
                  {!skip && !charge && (
                    <Field label="Quantity">
                      <input
                        type="number"
                        min="1"
                        step="1"
                        inputMode="numeric"
                        className={inputClass}
                        value={line.quantity ?? ""}
                        onChange={(e) =>
                          changeRow({ quantity: e.target.value ? Number(e.target.value) : null })
                        }
                      />
                    </Field>
                  )}
                  {!skip && (
                    <Field label={charge ? "Charge (₹)" : "Rate (₹)"}>
                      <input
                        inputMode="decimal"
                        className={inputClass}
                        value={line.unitCost ?? ""}
                        onChange={(e) => changeRow({ unitCost: e.target.value || null })}
                      />
                    </Field>
                  )}
                  <button
                    className="justify-self-start text-sm font-medium text-gray-600 underline"
                    onClick={() => changeRow({ reviewedData: { ...line.reviewedData, skipped: !skip } })}
                  >
                    {skip ? "Restore item" : "Skip row"}
                  </button>
                </div>
                {model && !skip && !charge && (
                  <div className="my-2 rounded-lg border border-green-200 p-3">
                    <p className="mb-2 text-sm font-medium">New model · checked for duplicates at count approval</p>
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {(Object.keys(modelFields) as (keyof InvoiceModel)[]).map((key) => (
                        <Field key={key} label={modelFields[key]}>
                          <input className={inputClass} maxLength={key === "name" ? 120 : key === "brand" || key === "category" ? 100 : 60}
                            list={key === "brand" ? "bill-brands" : key === "category" ? "bill-categories" : undefined}
                            value={model[key]} onChange={(e) => changeRow({ reviewedData: { newModel: { ...model, [key]: e.target.value } } })} />
                        </Field>
                      ))}
                    </div>
                  </div>
                )}
                {!skip && (
                  <details className="mt-2 text-sm">
                    <summary>{tr("More details")}</summary>
                    <p className="mt-2 break-words text-gray-500">{line.rawText}</p>
                    <div className="my-3 grid gap-2 sm:grid-cols-3">
                      {(
                        [
                          "description",
                          "supplierProductCode",
                          "lineSubtotal",
                          "taxRate",
                          "taxAmount",
                          "discountAmount",
                          "lineTotal",
                        ] as const
                      ).map((k, i) => (
                        <Field
                          key={k}
                          label={
                            [
                              "Description",
                              "Supplier code",
                              "Subtotal",
                              "Tax %",
                              "Tax amount",
                              "Discount",
                              "Line total",
                            ][i]
                          }
                        >
                          <input
                            className={inputClass}
                            value={line[k] ?? ""}
                            onChange={(e) => changeRow({ [k]: e.target.value || null })}
                          />
                        </Field>
                      ))}
                    </div>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={charge}
                        onChange={(e) =>
                          changeRow({
                            lineType: e.target.checked ? "CHARGE" : "STOCK",
                            matchClass: e.target.checked ? "NON_STOCK_CHARGE" : "UNMATCHED",
                            reviewedData: { newModel: null },
                            variantId: null,
                            variant: null,
                          })
                        }
                      />
                      This is a charge, such as delivery
                    </label>
                  </details>
                )}
              </div>
            );
          })}
        </div>
        <button
          className={secondaryBtn + " mt-4"}
          onClick={() => {
            setVerified(false);
            setExceptions(false);
            add();
          }}
        >
          <Plus size={17} />
          {tr("Add item")}
        </button>
      </Card>
      <Card>
        <h2 className="mb-3 text-lg font-semibold">{tr("3. Send for counting")}</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {(["invoiceTotal", "subtotal", "taxTotal", "discountTotal"] as const).map((key, i) => (
            <Field key={key} label={["Invoice total (₹)", "Taxable value (₹)", "Tax (₹)", "Discount (₹)"][i]}>
              <input
                className={inputClass}
                inputMode="decimal"
                value={batch[key] ?? ""}
                onChange={(e) => update({ [key]: e.target.value || null })}
              />
            </Field>
          ))}
        </div>
        {billWarning(batch) && (
          <p role="alert" className="mt-3 rounded-lg bg-amber-50 p-3 text-amber-950">
            {billWarning(batch)}
          </p>
        )}
        {issue ? (
          <p role="status" className="mt-4 text-amber-900">
            {issue}
          </p>
        ) : (
          <label className="mt-4 flex items-center gap-3 font-medium">
            <input type="checkbox" checked={verified} onChange={(e) => setVerified(e.target.checked)} />I
            checked the items, quantities and totals against the original bill.
          </label>
        )}
        <p className="my-3 text-sm text-gray-600">
          {tr("Stock stays the same until you approve the physical count.")}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button className={primaryBtn} disabled={!verified || !!issue} onClick={approve}>
            <Check size={18} />
            {busy ? tr("Saving…") : tr("Approve for receiving")}
          </button>
          <button
            className="text-sm text-red-700 underline"
            onClick={() => {
              if (window.confirm("Cancel this import? The original will stay in history.")) reject();
            }}
          >
            Cancel import
          </button>
        </div>
      </Card>
      <Modal open={!!picker} title="Choose the matching product" onClose={() => setPicker(null)}>
        {picker && (
          <VariantPicker
            value={null}
            initialSearch={picker.description ?? ""}
            onChange={(id, option) => {
              if (id && option) {
                rowChange(picker.id, {
                  variantId: id,
                  reviewedData: { newModel: null },
                  matchClass: "EXACT",
                  variant: { product: { name: option.product }, sku: option.sku },
                });
                setPicker(null);
              }
            }}
          />
        )}
        <div className="mt-4 flex items-center justify-between">
          {can("catalogue.manage") && (
            <button className="text-green-700 underline" onClick={() => {
              if (picker) propose(picker);
              setPicker(null);
              setExceptions(false);
            }}>{tr("Use as new model")}</button>
          )}
          <button className={secondaryBtn} onClick={() => setPicker(null)}>
            {tr("Close")}
          </button>
        </div>
      </Modal>
    </fieldset>
  );
}

function billWarning(batch: InvoiceImport) {
  const paise = (value: string | null) =>
    value && /^\d{1,10}(\.\d\d?)?$/.test(value)
      ? BigInt(value.split(".")[0]) * 100n + BigInt((value.split(".")[1] ?? "").padEnd(2, "0"))
      : null;
  const total = paise(batch.invoiceTotal),
    subtotal = paise(batch.subtotal),
    tax = paise(batch.taxTotal);
  if (total !== null && subtotal !== null && tax !== null) {
    const diff = total - subtotal - tax;
    if (diff > 100n || diff < -100n)
      return "The taxable value plus tax differs from the bill total. Check charges and rounding.";
  }
  for (const line of batch.lines) {
    if (line.reviewedData?.skipped || !line.quantity || !Number.isInteger(line.quantity)) continue;
    const amount = paise(line.lineSubtotal),
      price = paise(line.unitCost);
    if (amount !== null && price !== null) {
      const diff = BigInt(line.quantity) * price - (paise(line.discountAmount) ?? 0n) - amount;
      if (diff > 100n || diff < -100n)
        return "Check the price, quantity and discount for item " + line.rowNumber + ".";
    }
  }
  return null;
}
