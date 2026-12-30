// Auth form echo (#178): a login/signup error must not wipe the
// non-secret fields the user just typed. The typed name/email ride back
// to the same form in a short-lived httpOnly cookie — never in the URL,
// where they would land in browser history and server logs — and the
// pages only prefill when an error is being shown. The password is
// never echoed on any path. Values are length-capped and stripped of
// control characters on both write and read, so a crafted cookie can
// only ever prefill a capped plain-text field (React escapes it).

export const AUTH_FORM_ECHO_COOKIE = "auth_form_echo";
/** Same echo pattern for the add-a-friend form (#309), scoped to
 *  /friends so a friend address never prefills a login form. */
export const FRIEND_ADD_ECHO_COOKIE = "friend_add_echo";
/** Same echo pattern for the group invite-by-email field (#323),
 *  path-scoped to the one group so it never prefills another. */
export const GROUP_INVITE_ECHO_COOKIE = "group_invite_echo";
export const AUTH_FORM_ECHO_MAX_AGE_S = 300;

const MAX_NAME_LEN = 100;
const MAX_EMAIL_LEN = 254;

function clean(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, maxLen);
}

export interface AuthFormEcho {
  name: string;
  email: string;
}

export function serializeAuthFormEcho(echo: Partial<AuthFormEcho>): string {
  return JSON.stringify({
    name: clean(echo.name, MAX_NAME_LEN),
    email: clean(echo.email, MAX_EMAIL_LEN),
  });
}

export function parseAuthFormEcho(raw: string | undefined | null): AuthFormEcho {
  if (!raw) return { name: "", email: "" };
  try {
    const parsed = JSON.parse(raw) as Partial<AuthFormEcho>;
    return {
      name: clean(parsed.name, MAX_NAME_LEN),
      email: clean(parsed.email, MAX_EMAIL_LEN),
    };
  } catch {
    return { name: "", email: "" };
  }
}
