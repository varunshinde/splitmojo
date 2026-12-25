import { clsx } from "clsx";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";
import { formatMoney } from "@/lib/format";
// shadcn/ui-style primitives (Tailwind + clsx) styled with the SplitMojo
// design tokens: brand teal primary, owe orange, ink text, white cards.

type Variant = "primary" | "owe" | "secondary" | "ghost" | "danger";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-brand text-onbrand hover:bg-brand-dark",
  owe: "bg-owe text-onbrand hover:bg-owe-dark",
  secondary: "bg-white text-ink border border-neutral-300 hover:bg-neutral-50",
  ghost: "bg-transparent text-ink hover:bg-neutral-100",
  danger: "bg-white text-red-700 border border-red-200 hover:bg-red-50",
};

/**
 * Button styling as a class string, so navigation can render ONE
 * styled link instead of a <button> nested inside an <a> (invalid
 * HTML, two tab stops, announced twice — ux-audit #68). Button and
 * button-styled links share this so they can never drift apart.
 */
export function buttonClass(variant: Variant = "primary", className?: string) {
  return clsx(
    "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold transition duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand active:scale-[0.98] disabled:opacity-50 md:min-h-0",
    VARIANTS[variant],
    className,
  );
}

export function Button({ className, variant = "primary", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return <button className={buttonClass(variant, className)} {...props} />;
}

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  // An explicit width in className (w-24, w-28, ...) must win over the
  // default w-full: both classes on one element is a coin flip decided
  // by stylesheet order, and when w-full won, split-row amount inputs
  // expanded and squeezed participant names out of view entirely
  // (owner-reported: names vanish in non-Equal split modes).
  const hasExplicitWidth = /(^|\s)w-(?!full(\s|$))/.test(className ?? "");
  return (
    <input
      className={clsx(
        "flex h-11 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-base text-ink placeholder:text-neutral-400 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30 md:h-10 md:text-sm",
        !hasExplicitWidth && "w-full",
        className,
      )}
      {...props}
    />
  );
}

export const selectClass =
  "h-11 max-w-full rounded-lg border border-neutral-300 bg-white px-2 text-base text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30 md:h-10 md:text-sm";
export const textareaClass =
  "w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-base text-ink placeholder:text-neutral-400 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30 md:text-sm";

export function Card({ children, className, id }: { children: ReactNode; className?: string; id?: string }) {
  return <div id={id} className={clsx("scroll-mt-24 rounded-2xl border border-neutral-200/80 bg-white p-4", className)}>{children}</div>;
}

export function Label({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1 block text-sm font-medium text-neutral-700">
      {children}
    </label>
  );
}

/** Colored amount: teal when you're owed, orange when you owe, gray at zero. */
export function BalanceText({ cents, currency = "USD", className }: { cents: number; currency?: string; className?: string }) {
  const text = cents === 0 ? "settled up" : formatMoney(Math.abs(cents), currency);
  return (
    <span className={clsx("font-semibold tabular-nums", cents > 0 ? "text-brand" : cents < 0 ? "text-owe" : "text-neutral-400", className)}>
      {cents > 0 ? `owes you ${text}` : cents < 0 ? `you owe ${text}` : text}
    </span>
  );
}
