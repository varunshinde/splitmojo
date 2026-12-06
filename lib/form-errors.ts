/** A user-correctable validation failure. Form actions convert it into a
 *  flash-error redirect (carrying `code`) instead of letting it escape as
 *  a 500 — a raw throw in a server action renders as "This page couldn't
 *  load", which tells the user nothing (bug report Dec 5, 2026: the R11
 *  mutual-friends rule crashed the Add expense form that way).
 *  Lives in lib because "use server" files may only export async
 *  functions. */
import type { FlashCode } from "./flash";

export class FormValidationError extends Error {
  code: FlashCode;
  constructor(code: FlashCode, message: string) {
    super(message);
    this.code = code;
  }
}
