"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { TIME_ZONE_COOKIE } from "@/lib/viewer-time";

/* Reports the browser's IANA time zone to the server (#146) so
   "today / this month" in Insights, the dashboard, and group month
   coins follow the viewer's local calendar instead of UTC. The
   cookie is per-device (travel updates it on next load) and holds
   only the zone name — never an offset. Refresh happens only when
   the value actually changed (first visit, travel), and only if the
   cookie write stuck, so cookie-blocked browsers stay on UTC
   instead of refresh-looping. */
export function TimeZoneSync() {
  const router = useRouter();
  useEffect(() => {
    let zone: string | undefined;
    try {
      zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return;
    }
    if (!zone) return;
    const current = document.cookie
      .split("; ")
      .find((entry) => entry.startsWith(`${TIME_ZONE_COOKIE}=`))
      ?.slice(TIME_ZONE_COOKIE.length + 1);
    if (current === zone) return;
    document.cookie = `${TIME_ZONE_COOKIE}=${zone}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
    if (document.cookie.includes(`${TIME_ZONE_COOKIE}=${zone}`)) {
      router.refresh();
    }
  }, [router]);
  return null;
}
