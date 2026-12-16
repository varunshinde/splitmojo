/** Today as YYYY-MM-DD in the viewer's local timezone. The UTC date
 *  (toISOString) is already tomorrow every US evening, which silently
 *  pre-dated new expenses a day ahead (ux-audit #101). */
export function localToday(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}
