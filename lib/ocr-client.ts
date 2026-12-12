"use client";

/* Shared on-device receipt OCR (Tesseract.js WASM, assets same-origin
   from /ocr/). Used by the receipt page scanner and the scan-first flow.
   The image never leaves the browser for scanning. */

export interface OcrProgress {
  label: string;
  pct: number;
}

const STATUS_LABELS: Record<string, string> = {
  "loading tesseract core": "Loading the OCR engine",
  "initializing tesseract": "Starting the OCR engine",
  "loading language traineddata": "Loading English language data",
  "initializing api": "Preparing the scan",
  "recognizing text": "Reading the receipt",
};

type OcrWorker = {
  recognize: (img: Blob) => Promise<{ data: { text: string } }>;
  terminate: () => Promise<unknown>;
};

/** Downscale a camera photo to at most `maxDim` px on its long edge and
 *  re-encode as JPEG. Phone photos are far larger than OCR or receipt
 *  storage need; a 2000px receipt stays legible and uploads fast.
 *  Returns the original file untouched when it's already small or when
 *  anything about the decode fails (HEIC on some browsers, etc.). */
export async function downscaleReceiptPhoto(file: File, maxDim = 2000): Promise<File> {
  try {
    if (!file.type.startsWith("image/") || file.type === "image/gif") return file;
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size < 2 * 1024 * 1024) {
      bitmap.close();
      return file;
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      return file;
    }
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob || blob.size === 0) return file;
    const name = file.name.replace(/\.[^.]+$/, "") + ".jpg";
    return new File([blob], name || "receipt.jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

export interface OcrRun {
  /** Resolves with the recognized text; rejects on error or cancel. */
  promise: Promise<string>;
  cancel: () => void;
}

/** Start an OCR run over an image blob. Progress is reported through the
 *  callback; cancel() terminates the worker (the promise then rejects
 *  with an Error whose message is "cancelled"). */
export function startReceiptOcr(image: Blob, onProgress: (p: OcrProgress) => void): OcrRun {
  let worker: OcrWorker | null = null;
  let cancelled = false;
  const promise = (async () => {
    const Tesseract = await import("tesseract.js");
    if (cancelled) throw new Error("cancelled");
    worker = (await Tesseract.createWorker("eng", Tesseract.OEM.LSTM_ONLY, {
      workerPath: "/ocr/worker.min.js",
      corePath: "/ocr/core",
      langPath: "/ocr/lang",
      gzip: true,
      workerBlobURL: false,
      logger: (m: { status: string; progress: number }) => {
        if (!cancelled) {
          onProgress({ label: STATUS_LABELS[m.status] ?? "Scanning", pct: Math.round((m.progress ?? 0) * 100) });
        }
      },
    })) as unknown as OcrWorker;
    if (cancelled) throw new Error("cancelled");
    const { data } = await worker.recognize(image);
    if (cancelled) throw new Error("cancelled");
    return data.text;
  })().finally(async () => {
    await worker?.terminate().catch(() => {});
  });
  return {
    promise,
    cancel: () => {
      cancelled = true;
      void worker?.terminate().catch(() => {});
    },
  };
}
