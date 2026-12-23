import { useText } from "../language";
import { useEffect } from "react";
import { useGodowns } from "../hooks";
import { Field, inputClass } from "./ui";

export default function GodownSelect({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const tr = useText();
  const { data = [] } = useGodowns();
  useEffect(() => {
    const active = data.filter((godown) => godown.isActive);
    if (!value && active.length === 1) onChange(String(active[0].id));
  }, [data, onChange, value]);
  return <Field label={label}><select required value={value} onChange={(e) => onChange(e.target.value)} className={inputClass}>
    <option value="">{tr("Choose a godown")}</option>{data.filter((g) => g.isActive).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
  </select></Field>;
}
