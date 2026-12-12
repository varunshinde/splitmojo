import type { ParsedReceipt } from "./ocr-parse";

/* In-memory handoff for the scan-first flow: the camera/OCR step runs on
   whatever page the user tapped "Scan receipt" (dashboard banner, tab bar,
   header), then the app navigates to /expenses/new where the form picks
   the result up. The photo File itself must survive that client-side
   navigation without being uploaded before save, so it lives in this
   module singleton (survives route changes, intentionally not reloads —
   a reload mid-scan just means scanning again). */

export interface PendingScan {
  /** Downscaled receipt photo, attached on save. */
  file: File;
  /** Object URL for the thumbnail preview (revoke when consumed/removed). */
  previewUrl: string;
  parsed: ParsedReceipt;
  /** True when OCR itself failed (photo still attaches; fields stay blank). */
  ocrFailed: boolean;
}

let pending: PendingScan | null = null;

export function setPendingScan(scan: PendingScan): void {
  if (pending && pending.previewUrl !== scan.previewUrl) {
    try {
      URL.revokeObjectURL(pending.previewUrl);
    } catch {
      /* already gone */
    }
  }
  pending = scan;
}

export function peekPendingScan(): PendingScan | null {
  return pending;
}

/** Consume the pending scan (form mount). Ownership of the preview URL
 *  passes to the caller, who revokes it when the photo is removed/saved. */
export function takePendingScan(): PendingScan | null {
  const scan = pending;
  pending = null;
  return scan;
}

export function clearPendingScan(): void {
  if (pending) {
    try {
      URL.revokeObjectURL(pending.previewUrl);
    } catch {
      /* already gone */
    }
  }
  pending = null;
}
