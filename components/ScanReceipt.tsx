"use client";

import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { parseReceiptText, type ParsedReceipt } from "@/lib/ocr-parse";
import { downscaleReceiptPhoto, startReceiptOcr, type OcrProgress } from "@/lib/ocr-client";
import { setPendingScan, type PendingScan } from "@/lib/scan-handoff";

/* Scan-first entry point: tap -> phone camera opens directly
   (capture="environment" on a file input clicked synchronously inside
   the tap handler, keeping the user-gesture chain; desktop falls back
   to a file picker) -> on-device OCR with progress + cancel -> the
   new-expense form, prefilled, photo attached. Cancelling the camera
   leaves no state behind; an unreadable receipt still lands in the
   form with the photo attached and a gentle note.
 *
 * The hidden file input and progress overlay live in ScanProvider,
 * mounted once in the logged-in layout. They must NOT live inside the
 * Add menu/sheet: closing the menu unmounts it, and an unmounted input
 * never delivers its change event — the owner-reported "Scan receipt
 * does nothing" defect. Menu items only trigger the provider. */

export function CameraIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={className}
    >
      <path d="M4 8h2.5l1.8-2.5h7.4L17.5 8H20a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z" />
      <circle cx="12" cy="13.5" r="3.5" />
    </svg>
  );
}

const EMPTY_PARSED: ParsedReceipt = { items: [], totalInCents: null, merchant: null, date: null };

export interface ScanTriggerOptions {
  /** When set (already on the new-expense form), receives the scan
   *  directly instead of navigating. */
  onScanned?: (scan: PendingScan) => void;
  /** Where to land after OCR when no onScanned handler is set.
   *  Defaults to the plain new-expense form; contextual entry points
   *  pass e.g. "/expenses/new?scan=1&group=<id>" so the form opens
   *  with that group/friend preselected. */
  destination?: string;
}

type ScanTrigger = (options?: ScanTriggerOptions) => void;

const ScanContext = createContext<ScanTrigger | null>(null);

/** Trigger the layout-level scan flow from any client component (e.g.
 *  the global search overlay's "Scan receipt" action). Null outside
 *  the provider. Call synchronously inside the tap/key handler so the
 *  camera keeps its user-gesture chain. */
export function useScanTrigger(): ScanTrigger | null {
  return useContext(ScanContext);
}

/** Persistent scan host: owns the file input, OCR run, and progress
 *  overlay for every entry point (header menu, mobile sheet, dashboard
 *  action cluster, in-form button). Mount once in the logged-in layout. */
export function ScanProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<(() => void) | null>(null);
  const onScannedRef = useRef<((scan: PendingScan) => void) | undefined>(undefined);
  const destinationRef = useRef<string | undefined>(undefined);
  const [progress, setProgress] = useState<OcrProgress | null>(null);

  const trigger = useCallback<ScanTrigger>((options) => {
    if (cancelRef.current) return; // a scan is already running
    onScannedRef.current = options?.onScanned;
    destinationRef.current = options?.destination;
    inputRef.current?.click();
  }, []);

  async function handleFile(file: File) {
    setProgress({ label: "Preparing the photo", pct: 0 });
    const photo = await downscaleReceiptPhoto(file);
    const run = startReceiptOcr(photo, setProgress);
    cancelRef.current = run.cancel;
    let parsed = EMPTY_PARSED;
    let ocrFailed = false;
    try {
      const text = await run.promise;
      parsed = parseReceiptText(text);
    } catch (e) {
      if (e instanceof Error && e.message === "cancelled") {
        setProgress(null);
        cancelRef.current = null;
        return; // user cancelled — back where they were, nothing stored
      }
      ocrFailed = true; // still land in the form with the photo attached
    }
    cancelRef.current = null;
    setProgress(null);
    const scan: PendingScan = { file: photo, parsed, ocrFailed };
    const onScanned = onScannedRef.current;
    const destination = destinationRef.current;
    onScannedRef.current = undefined;
    destinationRef.current = undefined;
    if (onScanned) {
      onScanned(scan);
    } else {
      setPendingScan(scan);
      router.push(destination ?? "/expenses/new?scan=1");
    }
  }

  return (
    <ScanContext.Provider value={trigger}>
      {children}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        data-testid="scan-receipt-input"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // allow re-picking the same photo
          if (file) void handleFile(file);
        }}
      />
      {progress && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="status" aria-live="polite">
          <div className="w-full max-w-xs rounded-2xl bg-white p-5 text-center shadow-xl">
            <div className="mx-auto h-10 w-10 animate-spin rounded-full border-[3px] border-brand-light border-t-brand" aria-hidden="true" />
            <p className="mt-3 font-semibold text-ink">Reading receipt…</p>
            <p className="mt-0.5 text-sm text-neutral-500">
              {progress.label}
              {progress.pct > 0 ? ` · ${progress.pct}%` : ""}
            </p>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-neutral-100" aria-hidden="true">
              <div className="h-full rounded-full bg-brand transition-all duration-300" style={{ width: `${Math.max(4, progress.pct)}%` }} />
            </div>
            <p className="mt-2 text-xs text-neutral-400">On-device OCR — the photo never leaves your browser for scanning.</p>
            <button
              type="button"
              onClick={() => cancelRef.current?.()}
              className="mt-4 inline-flex min-h-11 items-center rounded-lg px-4 py-2 text-sm font-semibold text-neutral-600 ring-1 ring-neutral-300 transition duration-150 hover:bg-app active:scale-[0.98] md:min-h-0"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </ScanContext.Provider>
  );
}

export function ScanReceiptButton({
  className,
  children,
  onScanned,
  onBeforeOpen,
  destination,
  ariaLabel,
}: {
  className?: string;
  children: ReactNode;
  /** When set (already on the new-expense form), receives the scan
   *  directly instead of navigating. */
  onScanned?: (scan: PendingScan) => void;
  /** Post-OCR landing URL for contextual entry points (group/friend
   *  preselected). Ignored when onScanned is set. */
  destination?: string;
  ariaLabel?: string;
  /** Called synchronously in the tap handler before the camera opens
   *  (e.g. to close a menu/sheet). Safe now: the input lives in the
   *  provider, so closing the menu cannot unmount it. */
  onBeforeOpen?: () => void;
}) {
  const trigger = useContext(ScanContext);
  // Fallback host for any usage outside the provider (keeps the button
  // self-contained; the logged-in layout always provides one).
  if (!trigger) {
    return (
      <ScanProvider>
        <ScanReceiptButton className={className} onScanned={onScanned} onBeforeOpen={onBeforeOpen} destination={destination} ariaLabel={ariaLabel}>
          {children}
        </ScanReceiptButton>
      </ScanProvider>
    );
  }
  return (
    <button
      type="button"
      className={className}
      aria-label={ariaLabel}
      onClick={() => {
        onBeforeOpen?.();
        trigger({ onScanned, destination });
      }}
    >
      {children}
    </button>
  );
}
