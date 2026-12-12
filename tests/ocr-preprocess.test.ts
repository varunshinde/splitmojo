import { describe, it, expect } from "vitest";
import {
  binarize,
  contrastStretch,
  otsuThreshold,
  preprocessPixels,
  toGrayscale,
} from "../lib/ocr-preprocess";

describe("ocr preprocessing pixel math", () => {
  it("converts RGBA to grayscale luma", () => {
    const rgba = new Uint8ClampedArray([
      255, 255, 255, 255, // white
      0, 0, 0, 255, // black
      255, 0, 0, 255, // red
    ]);
    expect([...toGrayscale(rgba)]).toEqual([255, 0, 76]);
  });

  it("contrast-stretches faded print toward black on white", () => {
    // Faded thermal: paper ~230, ink ~150.
    const gray = new Uint8Array(1000).fill(230);
    gray.fill(150, 0, 200);
    const out = contrastStretch(gray);
    expect(Math.min(...out)).toBeLessThanOrEqual(10);
    expect(Math.max(...out)).toBe(255);
  });

  it("otsu threshold separates ink from paper", () => {
    const gray = new Uint8Array(1000).fill(235);
    gray.fill(60, 0, 250);
    const t = otsuThreshold(gray);
    expect(t).toBeGreaterThanOrEqual(60);
    expect(t).toBeLessThan(235);
    const binary = binarize(gray);
    expect(binary[0]).toBe(0);
    expect(binary[999]).toBe(255);
  });

  it("full pipeline binarizes faded text", () => {
    const rgba = new Uint8ClampedArray(400 * 4);
    for (let i = 0; i < 400; i++) {
      const ink = i < 80;
      const v = ink ? 150 : 238;
      rgba.set([v, v, v, 255], i * 4);
    }
    const out = preprocessPixels(rgba);
    expect(out[0]).toBe(0);
    expect(out[399]).toBe(255);
    expect(new Set(out).size).toBeLessThanOrEqual(2);
  });
});
