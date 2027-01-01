"use client";

import { useEffect, useState } from "react";

/* One idempotency key per form instance (#347). Generated once when
   the form mounts and held in state, so every retry of THIS submit —
   a repeated click that slips past the pending button, a resubmit
   after a lost response — carries the same key and the server
   records it once. A fresh form (after a successful save navigates
   away, or a validation error reloads the page) gets a fresh key;
   that is safe because the server only records a key on a successful
   create, so correcting a rejected submit can never false-conflict.
   Generated in an effect, not during render, so server and first
   client render agree (empty) and hydration never mismatches; a
   no-JS submit simply sends no key and keeps the old behavior. */
export function IdempotencyKeyField() {
  const [key, setKey] = useState("");
  useEffect(() => {
    setKey(crypto.randomUUID());
  }, []);
  return <input type="hidden" name="idempotencyKey" value={key} />;
}
