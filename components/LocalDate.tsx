"use client";

import { useEffect, useState } from "react";

/* Viewer-local calendar date (#215). Server renders the UTC ISO date
   (hydration-safe, same width), then after mount swaps to the
   viewer's local YYYY-MM-DD so an evening join in the US no longer
   reads as tomorrow. Date-only values (expense dates) must NOT use
   this: they are calendar dates already. */
export function LocalDate({ iso }: { iso: string }) {
  const [text, setText] = useState(() => iso.slice(0, 10));
  useEffect(() => {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, "0");
    setText(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
  }, [iso]);
  return <time dateTime={iso}>{text}</time>;
}
