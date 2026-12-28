import { clsx } from "clsx";
import { avatarColor } from "@/lib/format";
import { initialsFor } from "@/lib/avatar";

/** Round avatar with the user's initials on a deterministic palette color. */
export function Avatar({ name, seed, size = "md", glyph }: { name: string; seed?: string; size?: "sm" | "balance" | "md" | "lg" | "xl"; glyph?: string }) {
  const sz = size === "sm" ? "h-8 w-8 text-xs" : size === "balance" ? "h-9 w-9 text-xs" : size === "xl" ? "h-16 w-16 text-xl" : size === "lg" ? "h-12 w-12 text-base" : "h-10 w-10 text-sm";
  return (
    <span
      className={clsx("inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold leading-none tracking-[0.01em] text-onbrand", sz, avatarColor(seed ?? name))}
      aria-hidden
    >
      {/* glyph overrides initials for email-only people (#307): an
          address must not invent a person's initials. */}
      {glyph ?? initialsFor(name)}
    </span>
  );
}
