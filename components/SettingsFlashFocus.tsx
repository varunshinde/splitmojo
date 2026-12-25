"use client";

import { useEffect } from "react";

/* #278: fragment scrolling after a server-action redirect is not
   reliable, so land the user on the in-card flash explicitly and
   focus it for screen readers. Runs once on mount when a card flash
   is present. */
export function SettingsFlashFocus() {
  useEffect(() => {
    const el = document.querySelector<HTMLElement>("[data-settings-flash]");
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.focus({ preventScroll: true });
  }, []);
  return null;
}
