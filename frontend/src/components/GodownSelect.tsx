import { useGodowns } from "../hooks";
import { Field, inputClass } from "./ui";

export default function GodownSelect({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const { data = [] } = useGodowns();
  return <Field label={label}><select required value={value} onChange={(e) => onChange(e.target.value)} className={inputClass}>
    <option value="">Choose a godown</option>{data.filter((g) => g.isActive).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
  </select></Field>;
}
