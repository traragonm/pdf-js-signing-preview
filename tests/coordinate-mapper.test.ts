import { describe, it, expect } from 'vitest';
import { CoordinateMapper, type ViewportLike } from '../src/core/CoordinateMapper';

/**
 * Faithful re-implementation of PDF.js PageViewport math so we can test the
 * mapper without a browser. Transform conventions match pdfjs-dist getViewport.
 */
type Mat = [number, number, number, number, number, number];

function applyTransform(p: [number, number], m: Mat): [number, number] {
  return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
}

function applyInverseTransform(p: [number, number], m: Mat): [number, number] {
  const d = m[0] * m[3] - m[1] * m[2];
  const x = (p[0] * m[3] - p[1] * m[2] + m[2] * m[5] - m[4] * m[3]) / d;
  const y = (-p[0] * m[1] + p[1] * m[0] + m[4] * m[1] - m[5] * m[0]) / d;
  return [x, y];
}

function makeViewport(pdfW: number, pdfH: number, scale: number, rotation = 0): ViewportLike {
  let transform: Mat;
  let width: number;
  let height: number;
  const s = scale;
  switch (((rotation % 360) + 360) % 360) {
    case 90:
      transform = [0, s, s, 0, 0, 0];
      width = pdfH * s;
      height = pdfW * s;
      break;
    case 180:
      transform = [-s, 0, 0, s, pdfW * s, 0];
      width = pdfW * s;
      height = pdfH * s;
      break;
    case 270:
      transform = [0, -s, -s, 0, pdfH * s, pdfW * s];
      width = pdfH * s;
      height = pdfW * s;
      break;
    default:
      transform = [s, 0, 0, -s, 0, pdfH * s];
      width = pdfW * s;
      height = pdfH * s;
  }
  return {
    width,
    height,
    convertToPdfPoint: (x, y) => applyInverseTransform([x, y], transform),
    convertToViewportPoint: (x, y) => applyTransform([x, y], transform),
  };
}

const PDF_W = 595.32;
const PDF_H = 841.92;

describe('CoordinateMapper — CSS <-> PDF point', () => {
  it('produces lower-left origin rect', () => {
    const vp = makeViewport(PDF_W, PDF_H, 1);
    const m = new CoordinateMapper(vp);
    // A box near the top-left of the page in CSS.
    const pdf = m.cssToPdfRect({ x: 100, y: 50, width: 150, height: 60 });
    expect(pdf.x).toBeCloseTo(100, 4);
    // top CSS y=50 -> high PDF y; lower-left y = pageH - (50+60)
    expect(pdf.y).toBeCloseTo(PDF_H - 110, 4);
    expect(pdf.width).toBeCloseTo(150, 4);
    expect(pdf.height).toBeCloseTo(60, 4);
  });

  it('pdfRect is INVARIANT under zoom', () => {
    const box100 = { x: 120, y: 200, width: 150, height: 60 };
    const r1 = new CoordinateMapper(makeViewport(PDF_W, PDF_H, 1)).cssToPdfRect(box100);

    // The same logical box at scale 2 occupies double the CSS pixels.
    const box200 = { x: 240, y: 400, width: 300, height: 120 };
    const r2 = new CoordinateMapper(makeViewport(PDF_W, PDF_H, 2)).cssToPdfRect(box200);

    expect(r2.x).toBeCloseTo(r1.x, 4);
    expect(r2.y).toBeCloseTo(r1.y, 4);
    expect(r2.width).toBeCloseTo(r1.width, 4);
    expect(r2.height).toBeCloseTo(r1.height, 4);
  });

  it('round-trips normalized <-> css', () => {
    const m = new CoordinateMapper(makeViewport(PDF_W, PDF_H, 1.37));
    const css = { x: 80, y: 520, width: 150, height: 60 };
    const norm = m.cssToNormalized(css);
    const back = m.normalizedToCss(norm);
    expect(back.x).toBeCloseTo(css.x, 6);
    expect(back.y).toBeCloseTo(css.y, 6);
    expect(back.width).toBeCloseTo(css.width, 6);
    expect(back.height).toBeCloseTo(css.height, 6);
  });

  it('normalized values stay in [0,1] and survive a scale change', () => {
    const m1 = new CoordinateMapper(makeViewport(PDF_W, PDF_H, 1));
    const css = { x: 100, y: 100, width: 200, height: 80 };
    const norm = m1.cssToNormalized(css);
    expect(norm.x).toBeGreaterThanOrEqual(0);
    expect(norm.x).toBeLessThanOrEqual(1);

    // Same normalized rect, rendered at a different scale -> same pdfRect.
    const pdfAt1 = m1.normalizedToPdfRect(norm);
    const m2 = new CoordinateMapper(makeViewport(PDF_W, PDF_H, 2.5));
    const pdfAt2 = m2.normalizedToPdfRect(norm);
    expect(pdfAt2.x).toBeCloseTo(pdfAt1.x, 4);
    expect(pdfAt2.y).toBeCloseTo(pdfAt1.y, 4);
  });

  it('keeps the box inside page bounds (4 corners)', () => {
    const m = new CoordinateMapper(makeViewport(PDF_W, PDF_H, 1));
    const corners = [
      { x: 0, y: 0, width: 50, height: 20 },
      { x: PDF_W - 50, y: 0, width: 50, height: 20 },
      { x: 0, y: PDF_H - 20, width: 50, height: 20 },
      { x: PDF_W - 50, y: PDF_H - 20, width: 50, height: 20 },
    ];
    for (const c of corners) {
      const pdf = m.cssToPdfRect(c);
      expect(pdf.x).toBeGreaterThanOrEqual(-0.001);
      expect(pdf.y).toBeGreaterThanOrEqual(-0.001);
      expect(pdf.x + pdf.width).toBeLessThanOrEqual(PDF_W + 0.001);
      expect(pdf.y + pdf.height).toBeLessThanOrEqual(PDF_H + 0.001);
    }
  });

  it('handles a 90°-rotated page correctly', () => {
    const vp = makeViewport(PDF_W, PDF_H, 1, 90);
    const m = new CoordinateMapper(vp);
    // On a rotated page the CSS viewport swaps width/height.
    expect(m.viewportWidth).toBeCloseTo(PDF_H, 4);
    expect(m.viewportHeight).toBeCloseTo(PDF_W, 4);

    const pdf = m.cssToPdfRect({ x: 100, y: 50, width: 150, height: 60 });
    // Box must still land within the (unrotated) page bounds.
    expect(pdf.x).toBeGreaterThanOrEqual(-0.001);
    expect(pdf.y).toBeGreaterThanOrEqual(-0.001);
    expect(pdf.x + pdf.width).toBeLessThanOrEqual(PDF_W + 0.001);
    expect(pdf.y + pdf.height).toBeLessThanOrEqual(PDF_H + 0.001);
    expect(pdf.width).toBeGreaterThan(0);
    expect(pdf.height).toBeGreaterThan(0);
  });
});
