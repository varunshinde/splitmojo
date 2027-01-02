// Flash messages (F8): redirects carry a short CODE, never free text, and
// pages render only the fixed message mapped to that code. Before this, any
// text in ?error= / ?notice= was rendered verbatim, so a crafted link could
// put arbitrary "official-looking" messages on the app's own pages (content
// spoofing / phishing). Unknown codes render a generic fallback.

export const FLASH_MESSAGES = {
  // --- errors ---
  invalid_credentials: "Invalid email or password.",
  account_suspended: "This account has been suspended. If you believe this is a mistake, please contact the site administrator.",
  too_many_attempts: "Too many attempts. Please wait a while and try again.",
  // #143: login throttling is truthful and distinct from a wrong
  // password. One code for IP throttle, pair lockout, and the email
  // backstop, so it never reveals which limit tripped or whether the
  // account exists; no countdown, never "account locked".
  login_too_many_attempts: "Too many sign-in attempts. Please wait a while and try again. Your password wasn't checked.",
  // #143: infrastructure failure during sign-in is our problem, not
  // the user's credentials.
  service_unavailable: "Sign-in hit a problem on our side, so your password wasn't checked. Please try again in a few minutes.",
  name_required: "Please enter your name.",
  payment_handle_invalid: "One of those payment handles doesn't look right — check it and try again. Nothing was saved.",
  name_too_long: "That name is too long (maximum 100 characters).",
  invalid_email: "Please enter a valid email address.",
  disposable_email: "That email provider is a temporary/disposable service, so it can't be used to sign up. Please use a regular email address.",
  feedback_empty: "Please write a few words before sending your feedback.",
  feedback_too_long: "Feedback is limited to 1,000 characters — please trim it a little.",
  feedback_throttled: "You've sent several feedback messages today — thank you! Please try again tomorrow.",
  signup_send_failed: "We couldn't send the setup email right now. Please try the resend option on the login page in a few minutes.",
  code_send_failed: "We couldn't email your sign-in code right now. Please try again in a few minutes.",
  code_throttled: "Your password is correct, but we've already sent several sign-in codes today, so we can't send another one right now. Try again later, or log in from a device you've used before.",
  setup_link_invalid: "That setup link is invalid or has expired. Log in to request a new one.",
  reset_link_invalid: "That reset link is invalid or has expired. Request a new one.",
  signin_code_invalid: "That sign-in code is invalid or has expired. Please log in again.",
  code_mismatch: "That code doesn't match. Check the email and try again.",
  unverified: "Your email address isn't verified yet. We emailed you a verification link — click it, then log in. You can request a new link below.",
  current_password_wrong: "Current password is incorrect. Your password is unchanged.",
  // #278: Delete account gets its own copy so its error can never be
  // mistaken for Change password's (same field name, same page).
  delete_password_wrong: "Delete account: current password is incorrect. Your account was not deleted.",
  delete_too_many_attempts: "Delete account: too many attempts. Please wait a while and try again. Your account was not deleted.",
  pw_too_short: "Password must be at least 10 characters.",
  pw_too_long: "Password is too long (maximum 72 bytes).",
  new_pw_too_short: "New password must be at least 10 characters.",
  new_pw_too_long: "New password is too long (maximum 72 bytes).",
  friend_add_throttled: "You're adding friends too quickly. Please wait a while and try again.",
  own_email: "That's your own email address.",
  member_email_invalid: "Enter someone else's valid email.",
  pick_participant: "Pick at least one person to split with.",
  expense_invalid: "That split doesn't work — check the amounts and try again.",
  // #347: the same form instance was already saved with different
  // details (its idempotency key was reused). Nothing new was saved;
  // a fresh form records a genuinely new entry.
  duplicate_submit_conflict: "That submit was already saved with different details, so nothing new was recorded. Open a fresh form to add a new entry.",
  amount_invalid: "Enter a valid amount greater than zero, with no more decimal places than the currency allows.",
  invalid_currency: "Pick a supported currency and try again.",
  items_exceed_total: "Your items add up to more than the expense total. Fix the item amounts first.",
  // #360: optimistic-concurrency guard on composition edits.
  move_not_in_group: "Someone on this expense isn't in that group, so it wasn't moved. Invite them first, or take them off the expense.",
  move_not_joined: "Someone on this expense hasn't joined that group yet, so it wasn't moved. Move it once they accept.",
  move_failed: "That expense can't be moved there. Check who is on it and try again.",
  expense_version_conflict: "This expense changed since you opened it, so your edit wasn't saved. Reload to see the current amounts, then try again.",
  payer_not_accepted: "The person who paid has not accepted their invitation yet, so they also need to be in the split.",
  tip_already_present: "This expense already has a tip, so nothing was added. Choose “Add more tip” or “Replace tip” if that is really what you meant.",
  receipt_missing: "Choose a receipt photo or file first.",
  receipt_upload_failed: "The receipt couldn't be saved — storage rejected the upload. The expense itself is unchanged; please try again in a few minutes.",
  ocr_no_items: "The scan didn't produce any items to add. Check the amounts and try again, or add items manually.",
  // --- notices ---
  signup_check_email: "Check your email — we sent you a link to finish setting up your account. If you already have an account, you can just log in.",
  account_ready: "Your account is ready — log in with your new password.",
  password_updated: "Password updated. Please log in with your new password.",
  password_changed: "Password changed. Your other sessions were signed out, and every device will need a sign-in code at its next login.",
  resend_generic: "If an unverified account exists for that email, a new verification link is on its way.",
  reset_generic: "If an account exists for that email, a password reset link is on its way.",
  device_removed: "Device removed. It will need a sign-in code next time it logs in.",
  account_deleted: "Your account has been deleted. Your shared expense history now shows 'Deleted user'.",
  profile_updated: "Profile updated.",
  payment_handles_updated: "Payment handles updated. People who owe you will see them on the settle screen.",
  default_split_saved: "Default split saved. Saving the same scope again replaces it.",
  default_split_removed: "Default split removed.",
  already_friends: "You are already friends with this person.",
  friend_request_accepted: "Friend request accepted — you are now friends.",
  friend_request_sent: "Friend request sent. You can split expenses with them right away — no need to wait for them to accept.",
  feedback_sent: "Thanks — your feedback was sent. We read every message.",
  member_added: "Invitation sent. They'll become a member when they accept.",
  member_already_member: "That person is already a member of this group. No invitation was sent.",
  already_settled: "You are already settled up.",
  settlement_recorded: "Settlement recorded — it counts once the other person confirms it.",
  settlements_recorded: "Settlements recorded — each one counts once the other person confirms it.",
  settlement_confirmed: "Settlement confirmed — it now counts toward your balances.",
  settlement_voided: "Settlement voided — it no longer counts toward your balances.",
  settlement_rejected: "Settlement rejected — it never counted toward your balances, so nothing changed.",
  settlement_void_requested: "Void requested — the settlement keeps counting until the other person agrees to void it.",
  member_previously_declined: "That person has already declined an invitation to this group.",
  settlement_void_declined: "Void request declined — the settlement stays confirmed and keeps counting.",
  itemization_applied: "Itemized split applied — everyone's share now follows the receipt items.",
  tip_added: "Tip added — the total and everyone\'s share were updated.",
  receipt_uploaded: "Receipt saved. You can itemize it below.",
  default_split_scope: "Pick a group or a friend for the default split — not both. Leave both blank for a global default.",
  default_split_invalid: "That default split doesn't work — check the percentage, group, and friend, then try again.",
  ocr_items_added: "Scan items added — check the amounts, assign them, then apply the itemization when ready.",
  scan_items_saved: "Expense saved with its scanned items.",
  expense_voided: "Expense deleted — it no longer counts toward anyone's balances. You can restore it from Activity.",
  expense_deleted: "Expense deleted — it no longer counts toward anyone's balances. You can restore it from Activity.",
  expense_moved: "Expense moved. Nobody's share changed.",
  expense_restored: "Expense restored — it counts toward balances again.",
  group_left: "You left the group. Your past expenses and balance stay as history; rejoining needs a new invitation.",
  receipt_attach_failed: "Expense saved, but the receipt photo couldn't be attached — you can add it from the receipt page.",
  solo_expense_saved: "Expense saved. Only you are in this split, so no balances changed. You can find it in your activity.",
} as const;

export type FlashCode = keyof typeof FLASH_MESSAGES;

/** Render a flash param: known code -> its fixed message; anything else ->
 *  a generic fallback (attacker-supplied text is NEVER rendered). */
export function flashText(code: string | undefined | null, kind: "error" | "notice"): string | null {
  if (!code) return null;
  const msg = (FLASH_MESSAGES as Record<string, string>)[code];
  if (msg) return msg;
  return kind === "error" ? "Something went wrong. Please try again." : "Done.";
}

/** Build a redirect URL carrying a flash code. `extra` appends raw params
 *  (e.g. "&unverified=1" or a token) that are not user-visible text. */
export function flashUrl(path: string, kind: "error" | "notice", code: FlashCode, extra = ""): string {
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}${kind}=${code}${extra}`;
}

/** Map a validateNewPassword() error message to its flash code. */
export function passwordFlashCode(error: string, variant: "pw" | "new_pw" = "pw"): FlashCode {
  const long = error.includes("too long");
  if (variant === "new_pw") return long ? "new_pw_too_long" : "new_pw_too_short";
  return long ? "pw_too_long" : "pw_too_short";
}

/** #278: Settings cards that can own a flash banner. The card key in
 *  the URL is whitelisted here; anything else falls back to the top
 *  banner, so a crafted link cannot move or invent feedback. */
export const SETTINGS_CARD_IDS = [
  "profile",
  "payment-handles",
  "change-password",
  "trusted-devices",
  "default-split",
  "delete-account",
] as const;
export type SettingsCardId = (typeof SETTINGS_CARD_IDS)[number];

export function isSettingsCard(value: string | undefined | null): value is SettingsCardId {
  return !!value && (SETTINGS_CARD_IDS as readonly string[]).includes(value);
}

/** Redirect back to the Settings card that was submitted, flash inside it. */
export function settingsFlashUrl(card: SettingsCardId, kind: "error" | "notice", code: FlashCode): string {
  return `/settings?${kind}=${code}&card=${card}#${card}`;
}
