import { deleteExpenseForm } from "@/app/actions";
import { ConfirmButton } from "./ConfirmButton";
import { formatMoney } from "@/lib/format";

/** Clear, consistent Delete expense action (#352). Deletion is a soft
 *  delete internally (voidedAt): the expense disappears from normal
 *  views and stops counting, while payer/deleter can restore it from
 *  the direct link or activity record. Receipt files are removed. */
export function DeleteExpenseButton({
  expenseId, description, amountInCents, currency, paidByMe, hasReceipt, variant = "row",
}: {
  expenseId: string; description: string; amountInCents: number; currency: string;
  paidByMe: boolean; hasReceipt?: boolean; variant?: "row" | "card";
}) {
  const message = `Delete "${description}" (${formatMoney(amountInCents, currency)})? It will disappear from expense lists and search and stop counting toward everyone's balances.${hasReceipt ? " Its receipt photos are removed for good and do not come back if restored." : ""} ${paidByMe ? "You" : "You or the payer"} can restore it later from Activity.`;
  return (
    <form action={deleteExpenseForm}>
      <input type="hidden" name="expenseId" value={expenseId} />
      <ConfirmButton
        variant={variant === "card" ? "secondary" : "ghost"}
        className={variant === "card" ? "text-red-700" : "min-h-11 px-2 font-medium text-red-700 hover:underline md:min-h-9"}
        confirmMessage={message}
        ariaLabel={`Delete expense ${description}, ${formatMoney(amountInCents, currency)}`}
      >
        {variant === "card" ? "Delete expense" : "Delete"}
      </ConfirmButton>
    </form>
  );
}
