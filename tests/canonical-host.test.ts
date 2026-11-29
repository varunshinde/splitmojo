import { describe, it, expect } from "vitest";
import { canonicalRedirectUrl, CANONICAL_HOST } from "../lib/canonical-host";

// Canonical-host redirects: legacy hosts must land on splitmojo.com with
// path + query intact; everything else serves as-is.
describe("canonical host redirects", () => {
  it("redirects both vercel.app hosts and www to the apex, preserving path + query", () => {
    for (const host of ["splittabio.vercel.app", "oss-splitwise.vercel.app", "www.splitmojo.com"]) {
      const out = canonicalRedirectUrl(host, new URL(`https://${host}/logged-out?from=test`));
      expect(out?.hostname).toBe(CANONICAL_HOST);
      expect(out?.pathname).toBe("/logged-out");
      expect(out?.search).toBe("?from=test");
      expect(out?.protocol).toBe("https:");
    }
  });

  it("serves the canonical host as-is", () => {
    expect(canonicalRedirectUrl("splitmojo.com", new URL("https://splitmojo.com/dashboard"))).toBeNull();
  });

  it("leaves preview deployments and localhost untouched", () => {
    expect(canonicalRedirectUrl("oss-splitwise-1bb0qmcfg-varun-s-team9.vercel.app", new URL("https://oss-splitwise-1bb0qmcfg-varun-s-team9.vercel.app/"))).toBeNull();
    expect(canonicalRedirectUrl("localhost", new URL("http://localhost:3000/login"))).toBeNull();
  });
});
