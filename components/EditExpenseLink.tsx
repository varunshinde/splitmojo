import Link from "next/link";

/* One-click edit: a pencil button on every expense row, straight to the
   edit form — no intermediate receipt/group page. Rendered as a sibling
   of the row's main link (never nested inside another anchor), with a
   44px touch target on mobile. Hidden by callers on voided expenses. */
export function EditExpenseLink({ expenseId, label, className = "" }: { expenseId: string; label?: string; className?: string }) {
  // #280: a page of identical "Edit expense" links is unusable with a
  // screen reader; callers pass description + amount.
  const ariaLabel = label ? `Edit expense: ${label}` : "Edit expense";
  return (
    <Link
      href={`/expenses/${expenseId}/edit`}
      aria-label={ariaLabel}
      title={ariaLabel}
      className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-neutral-400 transition duration-150 hover:bg-brand-light hover:text-brand-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand active:scale-95 md:h-9 md:w-9 ${className}`}
    >
      <svg
        fill="none"
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        viewBox="0 0 24 24"
        aria-hidden="true"
        className="h-5 w-5"
      >
        <path d="M16.9 4.1a2.1 2.1 0 0 1 3 3L8.5 18.5 4 20l1.5-4.5L16.9 4.1Z" />
        <path d="m14.5 6.5 3 3" />
      </svg>
    </Link>
  );
}
