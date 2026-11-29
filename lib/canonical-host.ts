/**
 * Canonical host rules. The app is served on several hosts (the custom
 * domain, its www subdomain, and the project's two *.vercel.app domains),
 * and cookies/sessions are per-host — so a visit that starts on a legacy
 * host stays there, which is how logging out could "go to the Vercel URL"
 * instead of splitmojo.com. The proxy redirects every legacy host to the
 * canonical one (308, path + query preserved).
 *
 * Exact-hostname matching only: preview deployments
 * (oss-splitwise-<hash>-….vercel.app), localhost, and any future host are
 * deliberately untouched.
 */
export const CANONICAL_HOST = "splitmojo.com";

const LEGACY_HOSTS = new Set([
  "splittabio.vercel.app",
  "oss-splitwise.vercel.app",
  "www.splitmojo.com",
]);

/** The canonical URL for a request on a legacy host, or null to serve as-is. */
export function canonicalRedirectUrl(hostname: string, url: URL): URL | null {
  if (!LEGACY_HOSTS.has(hostname.toLowerCase())) return null;
  const target = new URL(url.toString());
  target.protocol = "https:";
  target.hostname = CANONICAL_HOST;
  target.port = "";
  return target;
}
