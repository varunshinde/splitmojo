"use client";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * "A new version is available" banner. The page renders with the build id
 * of the deployment that served it; a lightweight poll of /api/version
 * (every 5 minutes and whenever the tab regains focus) compares it with
 * the deployment that's live NOW. On a mismatch the user gets a reload
 * prompt instead of silently running stale code. Dismissing hides the
 * banner for that build only — the next deploy re-shows it.
 */
export function VersionCheck({ buildId }: { buildId: string }) {
  const [liveId, setLiveId] = useState<string | null>(null);
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const check = useCallback(async () => {
    try {
      const res = await fetch("/api/version", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { buildId?: string };
      if (data.buildId && data.buildId !== "dev") setLiveId(data.buildId);
    } catch {
      // Offline or transient — the next tick retries.
    }
  }, []);

  useEffect(() => {
    if (buildId === "dev") return;
    check();
    timer.current = setInterval(check, 5 * 60 * 1000);
    const onFocus = () => check();
    window.addEventListener("focus", onFocus);
    return () => {
      if (timer.current) clearInterval(timer.current);
      window.removeEventListener("focus", onFocus);
    };
  }, [buildId, check]);

  if (!liveId || liveId === buildId || dismissedId === liveId) return null;

  return (
    <div className="fixed inset-x-0 bottom-0 z-50 flex justify-center p-3 sm:bottom-4">
      <div className="flex w-full max-w-md items-center gap-3 rounded-2xl bg-panel px-4 py-3 text-onbrand shadow-2xl">
        <span className="min-w-0 flex-1 text-sm">
          <strong className="font-semibold">A new version of SplitMojo is available.</strong>{" "}
          <span className="text-onbrand/70">Reload to get the latest.</span>
        </span>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="shrink-0 rounded-lg bg-brand px-3.5 py-2 text-sm font-semibold text-onbrand hover:bg-brand-dark"
        >
          Reload
        </button>
        <button
          type="button"
          onClick={() => setDismissedId(liveId)}
          aria-label="Dismiss"
          className="shrink-0 rounded-lg px-2 py-2 text-onbrand/70 hover:bg-onbrand/10 hover:text-onbrand"
        >
          ✕
        </button>
      </div>
    </div>
  );
}
