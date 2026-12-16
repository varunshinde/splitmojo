import { SUPPORTED_CURRENCIES, isSupportedCurrency } from "@/lib/currency";
import { selectClass } from "./ui/ui";

/** Currency picker limited to currencies balances can convert between
 *  (ux-audit #100). A legacy unsupported current value stays visible as
 *  its own option so opening a form never silently rewrites it; the
 *  server rejects it with a form error until a supported one is picked. */
export function CurrencySelect({
  id,
  name,
  value,
  defaultValue,
  onChange,
  disabled,
  className = "",
}: {
  id: string;
  name: string;
  value?: string;
  defaultValue?: string;
  onChange?: (code: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const current = value ?? defaultValue ?? "USD";
  return (
    <select
      id={id}
      name={name}
      value={value}
      defaultValue={value === undefined ? current : undefined}
      onChange={onChange ? (event) => onChange(event.target.value) : undefined}
      disabled={disabled}
      className={`${selectClass} w-full ${className}`}
    >
      {!isSupportedCurrency(current) && (
        <option value={current}>{current} (unsupported)</option>
      )}
      {SUPPORTED_CURRENCIES.map((currency) => (
        <option key={currency.code} value={currency.code}>
          {currency.code} — {currency.name}
        </option>
      ))}
    </select>
  );
}
