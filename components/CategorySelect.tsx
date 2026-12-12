import { EXPENSE_CATEGORIES, categoryIcon } from "@/lib/categories";
import { selectClass } from "@/components/ui/ui";

/* Category picker for expense forms: the curated list with icons. A
   current value that isn't in the list (legacy free-text category) is
   preserved as its own option so editing never silently changes it. */
export function CategorySelect({ defaultValue = "General", id }: { defaultValue?: string; id?: string }) {
  const known = EXPENSE_CATEGORIES.some((c) => c.value === defaultValue);
  return (
    <select id={id} name="category" defaultValue={defaultValue} className={`${selectClass} w-full`}>
      {!known && <option value={defaultValue}>{categoryIcon(defaultValue)} {defaultValue}</option>}
      {EXPENSE_CATEGORIES.map((c) => (
        <option key={c.value} value={c.value}>{c.icon} {c.value}</option>
      ))}
    </select>
  );
}
