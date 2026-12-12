"use client";

/* Shared on-device receipt OCR (Tesseract.js WASM, assets same-origin
   from /ocr/). Used by the receipt page scanner and the scan-first flow.
   The image never leaves the browser for scanning.
   Pipeline (measured on a synthetic receipt harness — clean, low-res,
   rotated/faded, noisy, faded-thermal): preprocess on canvas (upscale
   small images, grayscale, contrast stretch, Otsu binarize, white
   border) and read with PSM 6 (uniform block — receipts are one
   column). That took item recall 86% -> 96% before parser fixes. If
   the preprocessed read finds no price-like lines at all (e.g. a dark
   table background binarized badly), retry once on the raw image with
   automatic page segmentation. */

import { preprocessPixels } from "./ocr-preprocess";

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
  setParameters: (params: Record<string, string>) => Promise<unknown>;
  terminate: () => Promise<unknown>;
};

/** Canvas preprocessing for OCR: scale into the 1600-2200px width band
 *  Tesseract reads best (small downloaded receipts get upscaled, huge
 *  phone photos come down), grayscale + contrast stretch + Otsu
 *  binarize, then a white quiet-zone border. Returns the original blob
 *  untouched when decode/canvas fails — OCR still gets its chance. */
export async function preprocessReceiptImage(image: Blob): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(image);
    const targetWidth = bitmap.width < 1600
      ? Math.min(1600, bitmap.width * 3)
      : Math.min(bitmap.width, 2200);
    const scale = targetWidth / bitmap.width;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const border = Math.max(16, Math.round(width * 0.02));
    const canvas = document.createElement("canvas");
    canvas.width = width + border * 2;
    canvas.height = height + border * 2;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      bitmap.close();
      return image;
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, border, border, width, height);
    bitmap.close();
    const pixels = ctx.getImageData(border, border, width, height);
    const binary = preprocessPixels(pixels.data);
    const out = ctx.createImageData(width, height);
    for (let i = 0, j = 0; i < binary.length; i++, j += 4) {
      out.data[j] = binary[i];
      out.data[j + 1] = binary[i];
      out.data[j + 2] = binary[i];
      out.data[j + 3] = 255;
    }
    ctx.putImageData(out, border, border);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    return blob && blob.size > 0 ? blob : image;
  } catch {
    return image;
  }
}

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
    onProgress({ label: "Preparing the photo", pct: 0 });
    const prepared = await preprocessReceiptImage(image);
    if (cancelled) throw new Error("cancelled");
    // PSM 6: receipts are one uniform block of text. Preserve spacing so
    // item/price columns stay on one line for the parser.
    await worker.setParameters({
      tessedit_pageseg_mode: "6",
      preserve_interword_spaces: "1",
    }).catch(() => {});
    const { data } = await worker.recognize(prepared);
    if (cancelled) throw new Error("cancelled");
    if (/\d+[.,]\d{2}/.test(data.text) || prepared === image) return data.text;
    // Preprocessing found nothing price-like (dark background, heavy
    // shadow): one retry on the raw image with automatic segmentation.
    onProgress({ label: "Trying a second read", pct: 0 });
    await worker.setParameters({ tessedit_pageseg_mode: "3" }).catch(() => {});
    const retry = await worker.recognize(image);
    if (cancelled) throw new Error("cancelled");
    return retry.data.text;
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
