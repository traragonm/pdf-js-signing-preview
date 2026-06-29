/**
 * CoordinateMapper — the ONLY place coordinate conversion happens.
 *
 * Three coordinate systems exist (see docs §4):
 *  1. CSS pixel   — overlay element position, origin top-left, depends on zoom.
 *  2. Device pixel — canvas backing store (× DPR). Render only, never for math.
 *  3. PDF point   — 1pt = 1/72 inch, origin bottom-left, y up, zoom-independent.
 *
 * We rely on PDF.js `viewport.convertToPdfPoint` / `convertToViewportPoint`,
 * which already account for page rotation — so we never add/subtract rotation
 * by hand.
 *
 * The store keeps *normalized* (0..1, origin top-left) rectangles. Normalized
 * is independent of the render scale, so a record stays valid even when its
 * page is unmounted by virtualization.
 */

import type { CssRect, NormalizedRect, PdfRect } from '../types';

/** Minimal viewport surface this module needs (subset of PDF.js PageViewport). */
export interface ViewportLike {
  /** CSS-pixel width at the current scale (already accounts for rotation). */
  width: number;
  /** CSS-pixel height at the current scale. */
  height: number;
  /** [CSS px, top-left] -> [PDF pt, bottom-left]. */
  convertToPdfPoint(x: number, y: number): number[];
  /** [PDF pt, bottom-left] -> [CSS px, top-left]. */
  convertToViewportPoint(x: number, y: number): number[];
}

export class CoordinateMapper {
  constructor(private viewport: ViewportLike) {}

  /** Replace the viewport (e.g. after a zoom / rotation re-render). */
  setViewport(viewport: ViewportLike): void {
    this.viewport = viewport;
  }

  get viewportWidth(): number {
    return this.viewport.width;
  }

  get viewportHeight(): number {
    return this.viewport.height;
  }

  // ---- CSS <-> normalized (pure ratios, scale-independent) ----

  cssToNormalized(rect: CssRect): NormalizedRect {
    const { width: vw, height: vh } = this.viewport;
    return {
      x: rect.x / vw,
      y: rect.y / vh,
      width: rect.width / vw,
      height: rect.height / vh,
    };
  }

  normalizedToCss(rect: NormalizedRect): CssRect {
    const { width: vw, height: vh } = this.viewport;
    return {
      x: rect.x * vw,
      y: rect.y * vh,
      width: rect.width * vw,
      height: rect.height * vh,
    };
  }

  // ---- CSS -> PDF point (origin bottom-left, normalized min/max) ----

  /**
   * Convert a CSS-pixel box (top-left origin) into a PDF-point rect
   * (lower-left origin). Because both opposite corners are converted through
   * `convertToPdfPoint`, the result is zoom- AND rotation-correct.
   */
  cssToPdfRect(rect: CssRect): PdfRect {
    const { x, y, width, height } = rect;
    const [ax, ay] = this.viewport.convertToPdfPoint(x, y);
    const [bx, by] = this.viewport.convertToPdfPoint(x + width, y + height);

    // PDF y-axis is flipped relative to CSS, so normalize min/max.
    const llx = Math.min(ax, bx);
    const lly = Math.min(ay, by);
    const urx = Math.max(ax, bx);
    const ury = Math.max(ay, by);

    return { x: llx, y: lly, width: urx - llx, height: ury - lly };
  }

  /** Convert a normalized box straight to a PDF-point rect. */
  normalizedToPdfRect(rect: NormalizedRect): PdfRect {
    return this.cssToPdfRect(this.normalizedToCss(rect));
  }
}
