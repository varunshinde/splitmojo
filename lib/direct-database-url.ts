/**
 * Prisma CLI (migrate deploy) takes a session-level advisory lock.
 * Through Neon's pooled (-pooler) host that lock can stay held by a
 * pooled backend after the CLI disconnects, so the next migrate run
 * times out with P1002. Migrations therefore run over the direct
 * host; the app and tests keep using the pooled DATABASE_URL as-is.
 *
 * Pure string transform: only the host segment changes, and only
 * when it is a Neon host whose first label ends in "-pooler".
 * Credentials, database name, port, and query string are preserved
 * byte for byte. Non-Neon and already-direct URLs are unchanged.
 */
export function directDatabaseUrl(url: string): string {
  const schemeEnd = url.indexOf("://");
  if (schemeEnd === -1) return url;
  const authorityStart = schemeEnd + 3;
  const authorityEnd = url.slice(authorityStart).search(/[/?#]/);
  const authority =
    authorityEnd === -1
      ? url.slice(authorityStart)
      : url.slice(authorityStart, authorityStart + authorityEnd);
  const hostStart = authority.lastIndexOf("@") + 1;
  const hostPort = authority.slice(hostStart);
  const portStart = hostPort.indexOf(":");
  const host = portStart === -1 ? hostPort : hostPort.slice(0, portStart);
  if (!/\.neon\.tech$/i.test(host)) return url;
  const firstDot = host.indexOf(".");
  const firstLabel = host.slice(0, firstDot);
  if (!firstLabel.endsWith("-pooler")) return url;
  const directHost = firstLabel.slice(0, -"-pooler".length) + host.slice(firstDot);
  const directAuthority =
    authority.slice(0, hostStart) +
    directHost +
    (portStart === -1 ? "" : hostPort.slice(portStart));
  return (
    url.slice(0, authorityStart) +
    directAuthority +
    url.slice(authorityStart + authority.length)
  );
}
