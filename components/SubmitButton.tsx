"use client";

import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/ui";

/* Submit button that shows its work: while the server action runs it
   disables itself, swaps in a spinner and a "what's happening" label.
   Auth actions can take a second or two (an email has to be sent), and a
   static page during that pause reads as "broken" — this closes that gap.
   Must be rendered inside the <form> it submits. */
export function SubmitButton({
  children,
  pendingLabel,
  className,
  variant,
}: {
  children: React.ReactNode;
  pendingLabel: string;
  className?: string;
  variant?: React.ComponentProps<typeof Button>["variant"];
}) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending} className={className} variant={variant} aria-live="polite">
      {pending ? (
        <span className="inline-flex items-center justify-center gap-2">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
          {pendingLabel}
        </span>
      ) : (
        children
      )}
    </Button>
  );
}
