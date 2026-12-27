import { newItems, withBrand } from "../invoiceBrand";
import { validRupees } from "../format";
import { InvoiceAmounts } from "./InvoiceAmounts";
import { useText } from "../language";
import { useState } from "react";
import { ExternalLink, Plus, Check } from "lucide-react";
import { useBrands, useCategories } from "../hooks";
import { useAuth } from "../auth";
import { Card, Field, Badge, inputClass, primaryBtn, secondaryBtn } from "./ui";
import Modal from "./Modal";
import VariantPicker from "./VariantPicker";
import GodownSelect from "./GodownSelect";
import type { InvoiceImport, ImportLine, Supplier } from "../pages/PurchasesPage";

const modelFields = {
  name: "Model name",
  brand: "Brand",
  category: "Category (optional)",
  modelCode: "Model code (optional)",
  colour: "Colour (optional)",
  size: "Size (optional)",
};
export default function InvoiceReview({
  batch,
  suppliers,
  change,
  edit,
  editMany,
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
  editMany: (changes: Map<number, Partial<ImportLine>>) => void;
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
  const { can, canPrice } = useAuth();
  const unmatched = newItems(batch.lines);
  const brandsOnBill = new Set(unmatched.map(l => l.reviewedData?.newModel?.brand.trim()).filter(Boolean));
  const [sharedBrand, setBrand] = useState(() => brandsOnBill.size === 1 ? [...brandsOnBill][0]! : "");
  const [applied, setApplied] = useState(false);
  const otherBrands = [...brandsOnBill].some(b => b?.toLowerCase() !== sharedBrand.trim().toLowerCase());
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
  function propose(line: ImportLine) {
    rowChange(line.id, withBrand(line, sharedBrand, sharedCategory));
  }
  function applyBrand(replace = false) {
    if (replace && !window.confirm(tr("Replace the brands you entered on all new models?"))) return;
    setVerified(false);
    setExceptions(false);
    editMany(new Map(unmatched.map(line => [line.id, withBrand(line, sharedBrand, sharedCategory, replace)])));
    setApplied(true);
  }
  const missing = stock.filter(
    (l) =>
      (l.reviewedData?.newModel
        ? !l.reviewedData.newModel.name.trim() || !l.reviewedData.newModel.brand.trim()
        : !l.variantId || l.matchClass !== "EXACT") ||
      !Number.isInteger(l.quantity) ||
      Number(l.quantity) < 1 ||
      Number(l.quantity) > 2147483647,
  );
  const suggestions = missing.filter((l) => l.variantId && l.matchClass === "POSSIBLE");
  const count = stock.reduce((n, l) => n + (l.quantity ?? 0), 0);
  const scanned = batch.extractedHeader?.extracted?.ocrUsed;
  const printed =
    batch.extractedHeader?.reviewedQuantity === undefined
      ? batch.extractedHeader?.extracted?.printedQuantity
      : batch.extractedHeader.reviewedQuantity;
  const validCount =
    printed == null
      ? !batch.extractedHeader?.extracted?.printedQuantity
      : Number.isInteger(printed) && printed > 0 && printed <= 2147483647;
  const mismatch = printed != null && printed !== count;
  const rateMissing = batch.extractedHeader?.extracted?.checkRates && stock.some((line) => !line.unitCost);
  const attention = batch.lines.filter(
    (l) =>
      missing.includes(l) ||
      (!l.reviewedData?.skipped &&
        l.lineType === "STOCK" &&
        ((batch.extractedHeader?.extracted?.checkRates && !l.unitCost) ||
          (l.unitCost && !validRupees(l.unitCost)))),
  );
  const duplicate =
    new Set(stock.map((l) => l.variantId).filter(Boolean)).size !== stock.filter((l) => l.variantId).length;
  const badPrice = batch.lines.find(
    (l) =>
      !l.reviewedData?.skipped &&
      ((l.unitCost && !validRupees(l.unitCost)) ||
        (l.reviewedData?.sellingPrice &&
          (!validRupees(l.reviewedData.sellingPrice) || Number(l.reviewedData.sellingPrice) <= 0))),
  );
  const priced = stock.filter((l) => l.reviewedData?.sellingPrice).length;
  const issue = mismatch
    ? tr("Check the quantities against the bill.")
    : !validCount
      ? tr("Enter the total pieces on the bill.")
      : rateMissing
        ? tr("Enter the missing purchase rates from the bill.")
        : scanned && rowWarning(batch)
          ? rowWarning(batch)
          : badPrice
            ? tr("Check the price on row") + " " + badPrice.rowNumber
            : !batch.supplierId
              ? tr("Choose the supplier.")
              : !batch.invoiceNumber?.trim()
                ? tr("Enter the invoice number.")
                : !batch.destinationGodownId
                  ? tr("Choose the destination.")
                  : !stock.length
                    ? tr("Add a product.")
                    : missing.length
                      ? tr("Check the product and quantity on each marked row.")
                      : duplicate
                        ? "Combine rows for the same product and colour before continuing."
                        : "";
  function update(patch: Partial<InvoiceImport>) {
    setVerified(false);
    change(patch);
  }
  function rowChange(id: number, patch: Partial<ImportLine>) {
    setVerified(false);
    if (patch.reviewedData) {
      setApplied(false);
      const previous = batch.lines.find((l) => l.id === id)?.reviewedData;
      patch.reviewedData = { ...previous, ...patch.reviewedData };
    }
    edit(id, patch);
  }
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="min-w-0 w-full truncate text-sm font-medium text-gray-600 sm:w-auto sm:flex-1">
          {batch.sourceName}
        </h2>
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
          <summary>{tr("See invoice and text")}</summary>
          <div className="mt-2 space-y-3">
            {batch.sourceType === "application/pdf" ? (
              <iframe
                loading="lazy"
                src={original}
                title={tr("Supplier invoice")}
                className="h-[32rem] w-full rounded-lg"
              />
            ) : (
              <img
                loading="lazy"
                src={original}
                alt="Supplier invoice"
                className="max-h-[32rem] w-full object-contain"
              />
            )}
            <details>
              <summary>{tr("Original text")}</summary>
              <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-white p-4 text-sm">
                {batch.rawText || "No readable text"}
              </pre>
            </details>
          </div>
        </details>
      )}
      {batch.extractedHeader?.extracted?.ocrUsed && (
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-950">
          {tr("Check the date, names and prices against the photo.")}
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
          <Field label={scanned && !batch.invoiceDate ? "Check the bill date" : "Invoice date"}>
            <input
              className={inputClass + (scanned && !batch.invoiceDate ? " border-amber-600" : "")}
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
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{tr("2. Check the items")}</h2>
          <Badge tone="green">
            {stock.length} {tr("Products")} · {count.toLocaleString("en-IN")} {tr("units")}
          </Badge>
        </div>
        {(printed != null || scanned) && (
          <div
            className={
              "mb-4 flex flex-wrap items-center gap-3 rounded-lg px-3 py-2 " +
              (mismatch ? "bg-amber-50 text-amber-950" : "bg-gray-50")
            }
          >
            <label className="flex items-center gap-3 text-sm font-medium">
              {tr("Total pieces on bill")}
              <input
                className={inputClass + " !mt-0 !w-24 shrink-0"}
                type="number"
                min="1"
                max="2147483647"
                step="1"
                inputMode="numeric"
                value={printed ?? ""}
                onChange={(e) =>
                  update({
                    extractedHeader: {
                      ...batch.extractedHeader,
                      reviewedQuantity: e.target.value ? Number(e.target.value) : null,
                    },
                  })
                }
              />
            </label>
            {mismatch ? (
              <p role="alert" className="min-w-40 flex-1 text-sm font-semibold">
                {tr("Items add up to")} {count.toLocaleString("en-IN")}.{" "}
                {tr("Check the quantities against the bill.")}
              </p>
            ) : (
              printed != null && (
                <span className="flex items-center gap-1 text-sm font-semibold text-green-800">
                  <Check size={17} />
                  {tr("Quantities match")}
                </span>
              )
            )}
          </div>
        )}
        {can("catalogue.manage") && (
          <>
            <datalist id="bill-brands">
              {brands.data?.map((b) => (
                <option key={b.id} value={b.name} />
              ))}
            </datalist>
            <datalist id="bill-categories">
              {categories.data?.map((c) => (
                <option key={c.id} value={c.name} />
              ))}
            </datalist>
            {unmatched.length > 0 && (
              <div className="mb-3 rounded-lg border border-green-200 bg-green-50 p-3">
                <h3 className="mb-1 font-semibold text-green-800">
                  {tr("One brand for new items")} ({unmatched.length})
                </h3>
                <p className="mt-1 text-sm text-gray-600">
                  {tr("Check the names first. Models are created after count approval.")}
                </p>
                <div className="grid gap-3 py-3 sm:grid-cols-2 xl:grid-cols-3">
                  <Field label="Brand for new models">
                    <input
                      list="bill-brands"
                      className={inputClass}
                      maxLength={100}
                      value={sharedBrand}
                      onChange={(e) => {setBrand(e.target.value); setApplied(false);}}
                    />
                  </Field>
                  <Field label="Category (optional)">
                    <input
                      list="bill-categories"
                      className={inputClass}
                      maxLength={100}
                      value={sharedCategory}
                      onChange={(e) => {setCategory(e.target.value); setApplied(false);}}
                    />
                  </Field>
                  <button
                    className={primaryBtn + " self-end"}
                    disabled={!sharedBrand.trim()}
                    onClick={() => applyBrand()}
                  >
                    {tr(otherBrands ? "Fill missing brands" : "Apply to all new items")}
                  </button>
                </div>
                {otherBrands && sharedBrand.trim() && <button className="min-h-11 text-sm font-medium underline"
                  onClick={() => applyBrand(true)}>{tr("Replace all new item brands")}</button>}
                {applied && <p role="status" className="text-sm text-green-800">
                  {tr("Brand applied. You can still edit individual items.")}
                </p>}
              </div>
            )}
          </>
        )}
        {canPrice && (
          <p className="mb-3 text-sm text-gray-600">
            {tr("Buy is the supplier rate per piece. Leave Sell blank to keep the current price.")}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button
            aria-pressed={!exceptions}
            className={!exceptions ? primaryBtn : secondaryBtn}
            onClick={() => setExceptions(false)}
          >
            {tr("All items")}
          </button>
          <button
            aria-pressed={exceptions}
            className={exceptions ? primaryBtn : secondaryBtn}
            onClick={() => setExceptions(true)}
          >
            {tr("Needs attention")} ({attention.length})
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
        {exceptions && !attention.length && (
          <p className="text-green-700">All items have a product and quantity.</p>
        )}
        <div className="divide-y divide-gray-200">
          {(exceptions ? attention : batch.lines).map((line) => {
            const charge = line.lineType === "CHARGE";
            const skip = line.reviewedData?.skipped;
            const item = line.variant;
            const model = line.reviewedData?.newModel;
            const changeRow = (patch: Partial<ImportLine>) => rowChange(line.id, patch);
            return (
              <div key={line.id} className="py-2">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="flex min-w-0 items-center gap-2 font-semibold">
                    <span className="inline-grid h-7 min-w-7 place-items-center rounded-full bg-gray-100 text-gray-700">
                      {line.rowNumber}
                    </span>
                    {skip ? (
                      tr("Skipped")
                    ) : charge ? (
                      tr("Charge")
                    ) : model ? (
                      tr("New model")
                    ) : line.matchClass === "EXACT" && item ? (
                      <span className="flex gap-1 text-green-800">
                        <Check size={17} />
                        {tr("Matched")}
                      </span>
                    ) : (
                      <span className="text-amber-800">{tr(item ? "Check match" : "Not matched")}</span>
                    )}
                  </span>
                  <button
                    className="min-h-10 shrink-0 px-1 text-sm font-medium text-gray-600 underline"
                    onClick={() => changeRow({ reviewedData: { ...line.reviewedData, skipped: !skip } })}
                  >
                    {tr(skip ? "Restore item" : "Skip row")}
                  </button>
                </div>
                <div className="grid min-w-0 items-start gap-3 lg:grid-cols-[minmax(0,1.1fr)_minmax(18rem,1fr)] lg:gap-5">
                  <div className="min-w-0">
                    {model && !skip && !charge ? (
                      <div className="grid gap-2 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
                        {(["name", "brand"] as const).map((key) => (
                          <Field key={key} label={modelFields[key]}>
                            <input
                              className={inputClass}
                              maxLength={key === "name" ? 120 : 100}
                              list={key === "brand" ? "bill-brands" : undefined}
                              value={model[key]}
                              onChange={(e) =>
                                changeRow({
                                  ...(key === "name" && { description: e.target.value }),
                                  reviewedData: { newModel: { ...model, [key]: e.target.value } },
                                })
                              }
                            />
                          </Field>
                        ))}
                      </div>
                    ) : scanned && !skip && !charge && !line.variantId ? (
                      <Field label="Name on bill">
                        <input
                          className={inputClass}
                          maxLength={120}
                          value={line.description ?? ""}
                          onChange={(e) => changeRow({ description: e.target.value || null })}
                        />
                      </Field>
                    ) : (
                      <p className="break-words text-base font-semibold">
                        {line.description || line.supplierProductCode || tr("Item") + " " + line.rowNumber}
                      </p>
                    )}
                    {item && !charge && !skip && (
                      <p className="mt-1 text-sm text-gray-600">
                        {item.product.name} · {item.sku}
                      </p>
                    )}
                  </div>

                  {!skip &&
                    (charge ? (
                      <Field label="Charge (₹)">
                        <input
                          inputMode="decimal"
                          className={inputClass}
                          value={line.unitCost ?? ""}
                          onChange={(e) => changeRow({ unitCost: e.target.value || null })}
                        />
                      </Field>
                    ) : (
                      <InvoiceAmounts
                        compact
                        current={item?.listPrice}
                        values={{
                          quantity: String(line.quantity ?? ""),
                          unitCost: line.unitCost ?? "",
                          sellingPrice: line.reviewedData?.sellingPrice ?? "",
                        }}
                        change={(patch) =>
                          changeRow({
                            ...(patch.quantity !== undefined && {
                              quantity: patch.quantity ? Number(patch.quantity) : null,
                            }),
                            ...(patch.unitCost !== undefined && { unitCost: patch.unitCost || null }),
                            ...(patch.sellingPrice !== undefined && {
                              reviewedData: { sellingPrice: patch.sellingPrice || null },
                            }),
                          })
                        }
                      />
                    ))}
                </div>
                {!skip && !charge && (
                  <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                    {line.matchClass === "POSSIBLE" && (
                      <button className={primaryBtn} onClick={() => changeRow({ matchClass: "EXACT" })}>
                        {tr("Confirm match")}
                      </button>
                    )}
                    <button
                      className={
                        line.variantId || model
                          ? "min-h-11 text-sm font-semibold text-green-700 underline"
                          : secondaryBtn + " !px-2"
                      }
                      onClick={() => setPicker(line)}
                    >
                      {tr(line.variantId || model ? "Change product" : "Choose product")}
                    </button>
                    {can("catalogue.manage") &&
                      !line.variantId &&
                      (!model ? (
                        <button
                          className={secondaryBtn + " !px-2"}
                          onClick={() => {
                            propose(line);
                            setExceptions(false);
                          }}
                        >
                          <Plus size={16} />
                          {tr("New model")}
                        </button>
                      ) : (
                        <button
                          className="min-h-11 text-sm underline"
                          onClick={() =>
                            changeRow({ reviewedData: { newModel: null }, description: model.name })
                          }
                        >
                          {tr("Undo new model")}
                        </button>
                      ))}
                  </div>
                )}
                {scanned &&
                  !charge &&
                  !skip &&
                  !line.unitCost &&
                  batch.extractedHeader?.extracted?.checkRates && (
                    <p className="mt-2 text-sm font-semibold text-amber-900">
                      {tr("Enter the purchase rate from the bill.")}
                    </p>
                  )}
                {!skip && (
                  <details className="mt-1 text-sm">
                    <summary className="cursor-pointer py-2 font-medium text-gray-600">
                      {tr(model ? "Colour, size and tax" : "More details")}
                    </summary>
                    {model && !charge && (
                      <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        {(["category", "modelCode", "colour", "size"] as const).map((key) => (
                          <Field key={key} label={modelFields[key]}>
                            <input
                              className={inputClass}
                              maxLength={key === "category" ? 100 : 60}
                              list={key === "category" ? "bill-categories" : undefined}
                              value={model[key]}
                              onChange={(e) =>
                                changeRow({ reviewedData: { newModel: { ...model, [key]: e.target.value } } })
                              }
                            />
                          </Field>
                        ))}
                      </div>
                    )}
                    {line.rawText && (
                      <details className="mt-2 text-gray-500">
                        <summary>{tr("Original text")}</summary>
                        <p className="break-words">{line.rawText}</p>
                      </details>
                    )}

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
                      ).map((k, i) =>
                        k === "description" && (model || (scanned && !line.variantId && !charge)) ? null : (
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
                        ),
                      )}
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
        <details open={!!billWarning(batch)}>
          <summary>
            {tr("Bill total and tax")} {batch.invoiceTotal && " · ₹" + batch.invoiceTotal}
          </summary>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {(["invoiceTotal", "subtotal", "taxTotal", "discountTotal"] as const).map((key, i) => (
              <Field
                key={key}
                label={["Invoice total (₹)", "Taxable value (₹)", "Tax (₹)", "Discount (₹)"][i]}
              >
                <input
                  className={inputClass}
                  inputMode="decimal"
                  value={batch[key] ?? ""}
                  onChange={(e) => update({ [key]: e.target.value || null })}
                />
              </Field>
            ))}
          </div>
        </details>
        {priced > 0 && (
          <p className="mt-3 text-green-800">
            {tr("Selling prices entered")} · {priced}
          </p>
        )}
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
            <input type="checkbox" checked={verified} onChange={(e) => setVerified(e.target.checked)} />
            {tr("I checked the items, quantities and prices.")}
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
                  variant: {
                    product: { name: option.product },
                    sku: option.sku,
                    listPrice: option.listPrice,
                  },
                });
                setPicker(null);
              }
            }}
          />
        )}
        <div className="mt-4 flex items-center justify-between">
          {can("catalogue.manage") && (
            <button
              className="text-green-700 underline"
              onClick={() => {
                if (picker) propose(picker);
                setPicker(null);
                setExceptions(false);
              }}
            >
              {tr("Use as new model")}
            </button>
          )}
          <button className={secondaryBtn} onClick={() => setPicker(null)}>
            {tr("Close")}
          </button>
        </div>
      </Modal>
    </fieldset>
  );
}

const paise = (value: string | null) =>
  value && /^\d{1,10}(\.\d\d?)?$/.test(value)
    ? BigInt(value.split(".")[0]) * 100n + BigInt((value.split(".")[1] ?? "").padEnd(2, "0"))
    : null;
function billWarning(batch: InvoiceImport) {
  const total = paise(batch.invoiceTotal),
    subtotal = paise(batch.subtotal),
    tax = paise(batch.taxTotal);
  if (total !== null && subtotal !== null && tax !== null) {
    const diff = total - subtotal - tax;
    if (diff > 100n || diff < -100n)
      return "The taxable value plus tax differs from the bill total. Check charges and rounding.";
  }
  return rowWarning(batch);
}
function rowWarning(batch: InvoiceImport) {
  for (const line of batch.lines) {
    if (
      line.lineType !== "STOCK" ||
      line.reviewedData?.skipped ||
      !line.quantity ||
      !Number.isInteger(line.quantity)
    )
      continue;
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
