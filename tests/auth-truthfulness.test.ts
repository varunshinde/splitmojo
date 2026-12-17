import { describe, it, expect, beforeEach, vi } from "vitest";

// #143: auth errors must be truthful. A user-lookup infrastructure
// failure is a service error (reported internally, flow tag only),
// never masked as invalid credentials and never recorded as a failed
// attempt. Forgot-password stays outwardly generic while internal
// lookup/send failures are reported instead of swallowed.

type State = {
  lookup: () => Promise<unknown>;
  sendOk: boolean;
  reports: { flow: string; message: string }[];
  recorded: unknown[][];
};
const state = (): State => (globalThis as Record<string, unknown>).__authTruth as State;
(globalThis as Record<string, unknown>).__authTruth = {
  lookup: async () => null,
  sendOk: true,
  reports: [],
  recorded: [],
} satisfies State;

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers({ "x-forwarded-for": "198.51.100.9" }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`NEXT_REDIRECT ${url}`); },
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
}));
vi.mock("../lib/db", () => ({
  prisma: {
    user: { findUnique: () => state().lookup() },
    passwordResetToken: { updateMany: async () => ({ count: 0 }), create: async () => ({}) },
  },
}));
vi.mock("../lib/auth", () => ({
  createSession: async () => {},
  destroySession: async () => {},
  getCurrentUser: async () => null,
  requireUser: async () => { throw new Error("no user"); },
  SESSION_COOKIE: "session",
}));
vi.mock("../lib/ratelimit", () => ({
  checkEmailSendIpThrottle: async () => false,
  checkEmailSendThrottle: async () => false,
  checkLoginEmailBackstop: async () => false,
  checkLoginIpThrottle: async () => false,
  checkLoginLockout: async () => false,
  checkSettingsPwLockout: async () => false,
  checkSignupThrottle: async () => false,
  clientIp: () => "198.51.100.9",
  recordAttempt: async (...args: unknown[]) => { state().recorded.push(args); },
}));
vi.mock("../lib/mail", () => ({
  sendEmail: async () => ({ ok: state().sendOk }),
  getAppUrl: () => "http://localhost:3000",
  deviceCodeEmailHtml: () => "",
  existingAccountEmailHtml: () => "",
  newSigninAlertEmailHtml: () => "",
  resetEmailHtml: (link: string) => link,
  verificationEmailHtml: (link: string) => link,
}));
vi.mock("../lib/email-tokens", () => ({ issueVerificationToken: async () => "raw-token" }));
vi.mock("../lib/report-error", () => ({
  reportAuthFailure: (flow: string, error: unknown) => {
    state().reports.push({ flow, message: error instanceof Error ? error.message : String(error) });
  },
}));

const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};

describe("#143 auth truthfulness (unit, DB mocked)", () => {
  beforeEach(() => {
    state().lookup = async () => null;
    state().sendOk = true;
    state().reports = [];
    state().recorded = [];
  });

  it("login user-lookup DB failure -> service_unavailable, reported, no attempt recorded", async () => {
    state().lookup = async () => { throw new Error("column does not exist"); };
    const { loginAction } = await import("../app/auth-actions");
    await expect(loginAction(form({ email: "a@example.com", password: "whatever-123" })))
      .rejects.toThrow(/NEXT_REDIRECT \/login\?error=service_unavailable/);
    expect(state().reports).toEqual([{ flow: "login_lookup", message: "column does not exist" }]);
    expect(state().recorded).toEqual([]);
  });

  it("login unknown email still answers invalid_credentials (dummy compare path)", async () => {
    const { loginAction } = await import("../app/auth-actions");
    await expect(loginAction(form({ email: "ghost@example.com", password: "whatever-123" })))
      .rejects.toThrow(/NEXT_REDIRECT \/login\?error=invalid_credentials/);
    expect(state().reports).toEqual([]);
    expect(state().recorded).toHaveLength(1);
  });

  it("forgot-password lookup failure: generic outward, reported internally", async () => {
    state().lookup = async () => { throw new Error("db down"); };
    const { forgotPasswordAction } = await import("../app/auth-actions");
    await expect(forgotPasswordAction(form({ email: "a@example.com" })))
      .rejects.toThrow(/NEXT_REDIRECT \/forgot-password\?notice=reset_generic/);
    expect(state().reports).toEqual([{ flow: "forgot_password", message: "db down" }]);
  });

  it("forgot-password send failure: generic outward, reported internally", async () => {
    state().lookup = async () => ({ id: "u1", email: "a@example.com", isPlaceholder: false });
    state().sendOk = false;
    const { forgotPasswordAction } = await import("../app/auth-actions");
    await expect(forgotPasswordAction(form({ email: "a@example.com" })))
      .rejects.toThrow(/NEXT_REDIRECT \/forgot-password\?notice=reset_generic/);
    expect(state().reports).toEqual([{ flow: "forgot_password", message: "password reset email failed" }]);
  });

  it("api login user-lookup DB failure -> 503 service_unavailable, reported", async () => {
    state().lookup = async () => { throw new Error("column does not exist"); };
    const { POST } = await import("../app/api/v1/auth/login/route");
    const res = await POST(new Request("http://localhost/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "a@example.com", password: "whatever-123" }),
    }));
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("service_unavailable");
    expect(state().reports).toEqual([{ flow: "login_lookup", message: "column does not exist" }]);
    expect(state().recorded).toEqual([]);
  });
});
