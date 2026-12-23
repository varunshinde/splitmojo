import { describe, expect, it } from "vitest";
import { directDatabaseUrl } from "@/lib/direct-database-url";

describe("directDatabaseUrl", () => {
  it("strips -pooler from a Neon pooled host", () => {
    expect(
      directDatabaseUrl(
        "postgresql://user:pass@ep-cool-name-123456-pooler.us-west-2.aws.neon.tech/neondb",
      ),
    ).toBe(
      "postgresql://user:pass@ep-cool-name-123456.us-west-2.aws.neon.tech/neondb",
    );
  });

  it("leaves an already-direct Neon host unchanged", () => {
    const url =
      "postgresql://user:pass@ep-cool-name-123456.us-west-2.aws.neon.tech/neondb";
    expect(directDatabaseUrl(url)).toBe(url);
  });

  it("leaves localhost unchanged", () => {
    const url = "postgresql://user:pass@localhost:5432/splitmojo_test";
    expect(directDatabaseUrl(url)).toBe(url);
  });

  it("preserves port and query params exactly", () => {
    expect(
      directDatabaseUrl(
        "postgresql://user:pass@ep-x-pooler.eu-central-1.aws.neon.tech:5432/db?sslmode=require&connect_timeout=10",
      ),
    ).toBe(
      "postgresql://user:pass@ep-x.eu-central-1.aws.neon.tech:5432/db?sslmode=require&connect_timeout=10",
    );
  });

  it("does not strip -pooler from password or database name", () => {
    expect(
      directDatabaseUrl(
        "postgresql://user:s3cret-pooler@ep-x-pooler.us-west-2.aws.neon.tech/db-pooler",
      ),
    ).toBe(
      "postgresql://user:s3cret-pooler@ep-x.us-west-2.aws.neon.tech/db-pooler",
    );
    const direct =
      "postgresql://user:s3cret-pooler@ep-x.us-west-2.aws.neon.tech/db-pooler";
    expect(directDatabaseUrl(direct)).toBe(direct);
  });

  it("leaves non-Neon hosts unchanged even with -pooler", () => {
    const url = "postgresql://user:pass@db-pooler.example.com:5432/db";
    expect(directDatabaseUrl(url)).toBe(url);
  });
});
