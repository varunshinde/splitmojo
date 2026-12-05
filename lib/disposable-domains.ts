// Disposable / throwaway email domains blocked at signup. A static,
// curated list of the highest-volume temp-mail providers — the goal is
// stopping bulk bogus signups, not perfect coverage (the nightly cleanup
// in lib/cleanup.ts handles whatever gets through). Keep it short and
// high-confidence: a false positive here locks out a real user.
const DISPOSABLE_DOMAINS = new Set([
  "10minutemail.com", "10minutemail.net", "20minutemail.com",
  "33mail.com", "anonbox.net", "burnermail.io", "byom.de",
  "deadaddress.com", "discard.email", "dispostable.com",
  "emailondeck.com", "fakeinbox.com", "fakemail.net",
  "getairmail.com", "getnada.com", "grr.la", "guerrillamail.com",
  "guerrillamail.net", "guerrillamail.org", "guerrillamailblock.com",
  "harakirimail.com", "inboxalias.com", "incognitomail.com",
  "jetable.org", "maildrop.cc", "mailinator.com", "mailinator.net",
  "mailnesia.com", "mailsac.com", "mintemail.com", "mohmal.com",
  "mytemp.email", "nwytg.com", "one-time.email", "owlpic.com",
  "pokemail.net", "rcpt.at", "sharklasers.com", "spam4.me",
  "spambox.us", "spamgourmet.com", "temp-mail.org", "tempail.com",
  "tempemail.com", "tempmail.com", "tempmailo.com", "tempr.email",
  "throwawaymail.com", "trashmail.com", "trashmail.net",
  "wegwerfmail.de", "yopmail.com", "yopmail.net", "zetmail.com",
]);

export function isDisposableEmail(email: string): boolean {
  const domain = email.split("@")[1]?.toLowerCase().trim();
  return !!domain && DISPOSABLE_DOMAINS.has(domain);
}
