"use client";

import { useEffect } from "react";

/* #276: "Show older entries" anchors at the last previously-visible
   row; fragment landing after navigation is unreliable (verified:
   scroll stayed at top), so scroll to the hash target on mount. */
export function ActivityBoundaryScroll() {
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id.startsWith("activity-")) return;
    document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, []);
  return null;
}
