import { cookies } from "next/headers";
import { TIME_ZONE_COOKIE, validTimeZone, viewerCalendarNow } from "./viewer-time";

// Server side of #146 timezone handling: the browser's IANA zone
// arrives in the sm_tz cookie (components/TimeZoneSync.tsx). It is
// attacker-controlled input, so it is always validated; anything
// invalid or absent means UTC, never an error.

export async function getViewerTimeZone(): Promise<string | null> {
  return validTimeZone((await cookies()).get(TIME_ZONE_COOKIE)?.value);
}

/** Viewer-local "today" as a calendar date (see lib/viewer-time.ts). */
export async function getViewerCalendarNow(): Promise<Date> {
  return viewerCalendarNow(new Date(), (await cookies()).get(TIME_ZONE_COOKIE)?.value);
}
