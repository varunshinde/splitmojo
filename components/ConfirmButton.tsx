"use client";

import { Button } from "@/components/ui/ui";

/* Submit button that asks first (ux-audit #67/#72): destructive,
   hard-to-undo actions — remove/block a friend, reject a settlement —
   must never fire on a single mistap next to a primary action. The
   confirm copy is built server-side (names, amounts, consequences) and
   passed in as a plain string. Without JavaScript the form still
   submits exactly as before: progressive enhancement, never worse. */
export function ConfirmButton({
  children,
  confirmMessage,
  className,
  variant,
  ariaLabel,
}: {
  children: React.ReactNode;
  confirmMessage: string;
  className?: string;
  variant?: React.ComponentProps<typeof Button>["variant"];
  /** Contextual accessible name when the visible label alone is
   *  ambiguous out of context (#298: several Block buttons). */
  ariaLabel?: string;
}) {
  return (
    <Button
      type="submit"
      className={className}
      variant={variant}
      aria-label={ariaLabel}
      onClick={(e) => {
        if (!window.confirm(confirmMessage)) e.preventDefault();
      }}
    >
      {children}
    </Button>
  );
}
