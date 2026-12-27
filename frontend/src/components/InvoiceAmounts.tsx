import { validRupees } from "../format";
import { useText } from "../language";
import { useAuth } from "../auth";
import { Field, inputClass } from "./ui";

export type Amounts = { quantity: string; unitCost: string; sellingPrice: string };

export function InvoiceAmounts({
  values,
  current,
  change,
  compact,
}: {
  compact?: boolean;
  values: Amounts;
  current?: string | null;
  change: (patch: Partial<Amounts>) => void;
}) {
  const tr = useText();
  const { canPrice } = useAuth();
  return (
    <div>
      <div className={canPrice ? "grid grid-cols-3 gap-2" : "grid grid-cols-2 gap-2"}>
        <Field label="Quantity">
          <input
            type="number"
            min="1"
            step="1"
            inputMode="numeric"
            className={inputClass}
            value={values.quantity}
            onChange={(e) => change({ quantity: e.target.value })}
          />
        </Field>
        <Field label="Buy ₹">
          <input
            inputMode="decimal"
            className={inputClass}
            value={values.unitCost}
            placeholder={tr("Rate")}
            onChange={(e) => change({ unitCost: e.target.value })}
          />
        </Field>
        {canPrice && (
          <Field label="Sell ₹">
            <input
              inputMode="decimal"
              className={inputClass}
              value={values.sellingPrice}
              placeholder={current || "—"}
              onChange={(e) => change({ sellingPrice: e.target.value })}
            />
          </Field>
        )}
      </div>
      {!compact && (
        <div className="mt-1 flex flex-wrap justify-between gap-x-3 text-sm text-gray-600">
          {!values.unitCost ? (
            <span className="text-amber-800">{tr("Check purchase rate")}</span>
          ) : (
            validRupees(values.unitCost) &&
            Number.isSafeInteger(Number(values.quantity)) &&
            Number(values.quantity) > 0 && (
              <span>
                {tr("Before discount and tax")} ₹
                {((Math.round(Number(values.unitCost) * 100) * Number(values.quantity)) / 100).toLocaleString(
                  "en-IN",
                  { maximumFractionDigits: 2 },
                )}
              </span>
            )
          )}
          {canPrice && current && (
            <span>
              {tr("Current selling price")} ₹{current}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
