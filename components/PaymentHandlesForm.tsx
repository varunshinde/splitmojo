"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { updatePaymentHandlesAction } from "@/app/actions";
import {
  displayPaymentHandle,
  normalizePaymentHandle,
  PAYMENT_HANDLE_HINT,
  type PaymentHandlesFormState,
  type PaymentProvider,
} from "@/lib/payment-handoff";
import { Button, Input, Label } from "@/components/ui/ui";

/* #277: payment handles move real money, so this form keeps typed
   values on error, names every invalid field inline, and previews the
   exact stored form ("Will save as ...") before saving. Action state,
   not redirect-flash: handles never ride in a URL. */

const FIELDS: { provider: PaymentProvider; id: string; name: string; label: string; placeholder: string; maxLength: number }[] = [
  { provider: "venmo", id: "venmoHandle", name: "venmoHandle", label: "Venmo username", placeholder: "@your-name", maxLength: 60 },
  { provider: "cashApp", id: "cashAppHandle", name: "cashAppHandle", label: "Cash App $Cashtag", placeholder: "$yourname", maxLength: 60 },
  { provider: "paypal", id: "paypalHandle", name: "paypalHandle", label: "PayPal.me name", placeholder: "paypal.me/yourname", maxLength: 60 },
  { provider: "zelle", id: "zelleHandle", name: "zelleHandle", label: "Zelle email or US phone", placeholder: "you@example.com", maxLength: 254 },
];

export function PaymentHandlesForm({ initial }: { initial: Record<PaymentProvider, string> }) {
  const [state, formAction, pending] = useActionState<PaymentHandlesFormState, FormData>(updatePaymentHandlesAction, {
    status: "idle",
    values: initial,
    errors: {},
    saved: [],
  });
  const [values, setValues] = useState(initial);
  const [cleared, setCleared] = useState<Set<PaymentProvider>>(new Set());
  const formRef = useRef<HTMLFormElement>(null);

  // On a failed save, move focus to the first invalid field.
  useEffect(() => {
    if (state.status === "error") {
      formRef.current?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
    }
    if (state.status === "saved") setValues(state.values);
  }, [state]);

  return (
    <form ref={formRef} action={formAction} onSubmit={() => setCleared(new Set())} className="grid gap-3 sm:grid-cols-2" noValidate>
      {state.status === "error" && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2">
          Nothing was saved. Fix the highlighted {Object.keys(state.errors).length === 1 ? "field" : "fields"} below and save again — your typed values are still here.
        </div>
      )}
      {state.status === "saved" && (
        <div role="status" className="rounded-xl border border-brand/30 bg-brand-light px-3 py-2 text-sm text-brand-dark sm:col-span-2">
          Payment handles updated{state.saved.length ? `: ${state.saved.join(" · ")}` : " — all handles removed"}. People who owe you will see them on the settle screen.
        </div>
      )}
      {FIELDS.map((field) => {
        const error = cleared.has(field.provider) ? undefined : state.errors[field.provider];
        const normalized = normalizePaymentHandle(field.provider, values[field.provider]);
        const preview =
          normalized && displayPaymentHandle(field.provider, normalized) !== values[field.provider].trim()
            ? displayPaymentHandle(field.provider, normalized)
            : null;
        return (
          <div key={field.provider} className="min-w-0">
            <Label htmlFor={field.id}>{field.label}</Label>
            <Input
              id={field.id}
              name={field.name}
              value={values[field.provider]}
              onChange={(e) => {
                setValues((v) => ({ ...v, [field.provider]: e.target.value }));
                setCleared((c) => new Set(c).add(field.provider));
              }}
              placeholder={field.placeholder}
              autoComplete="off"
              maxLength={field.maxLength}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${field.id}-error` : preview ? `${field.id}-preview` : undefined}
              className={error ? "border-red-400" : undefined}
            />
            {error ? (
              <p id={`${field.id}-error`} className="mt-1 text-[13px] font-medium text-red-700">{error}</p>
            ) : preview ? (
              <p id={`${field.id}-preview`} className="mt-1 text-[13px] text-neutral-500">
                Will save as <span className="font-semibold text-ink">{preview}</span>
              </p>
            ) : (
              <p className="mt-1 text-[13px] text-neutral-400">{PAYMENT_HANDLE_HINT[field.provider]}</p>
            )}
          </div>
        );
      })}
      <div className="sm:col-span-2">
        <Button type="submit" variant="secondary" disabled={pending}>{pending ? "Saving…" : "Save payment handles"}</Button>
      </div>
    </form>
  );
}
