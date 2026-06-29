/**
 * SignatureExporter — builds the JSON output. Reads 100% from SignatureStore,
 * NEVER from the DOM (docs §11.1). This is what makes export correct for
 * signatures on off-screen / unmounted pages.
 *
 * It needs a viewport per page to convert normalized -> PDF points. Viewports
 * are supplied by a provider (the widget keeps a warm cache keyed by page). For
 * invisible records, no rect is produced at all.
 */

import { CoordinateMapper, type ViewportLike } from './CoordinateMapper';
import type {
  ExportResult,
  Origin,
  SignatureOutput,
  SignatureRecord,
} from '../types';

export interface PageInfoProvider {
  /** A viewport for the page at any scale, or undefined if not yet known. */
  getViewport(page: number): ViewportLike | undefined;
  /** Page rotation in degrees (0/90/180/270). */
  getRotation(page: number): number;
}

export interface ExporterContext {
  documentUrl: string | null;
  scaleAtCapture: number;
  origin: Origin;
}

/** Compute the page size in PDF points from a viewport (rotation-aware). */
function pageSizeFromViewport(vp: ViewportLike): { width: number; height: number } {
  const [ax, ay] = vp.convertToPdfPoint(0, 0);
  const [bx, by] = vp.convertToPdfPoint(vp.width, vp.height);
  return { width: Math.abs(bx - ax), height: Math.abs(by - ay) };
}

export class SignatureExporter {
  constructor(private provider: PageInfoProvider) {}

  exportRecord(record: SignatureRecord): SignatureOutput {
    const visible = record.displayMode !== 'invisible';
    const vp = this.provider.getViewport(record.page);

    const base: SignatureOutput = {
      id: record.id,
      page: record.page,
      displayMode: record.displayMode,
      visible,
      signatureUrl: record.signatureUrl,
      textContent: record.textContent,
      rotation: this.provider.getRotation(record.page),
      pageSize: vp ? pageSizeFromViewport(vp) : { width: 0, height: 0 },
      pdfRect: null,
      normalized: null,
    };

    // Invisible records intentionally carry no rect.
    if (!visible || !record.rect) return base;

    base.normalized = { ...record.rect };
    if (vp) {
      const mapper = new CoordinateMapper(vp);
      base.pdfRect = mapper.normalizedToPdfRect(record.rect);
    }
    return base;
  }

  export(records: SignatureRecord[], ctx: ExporterContext): ExportResult {
    return {
      documentUrl: ctx.documentUrl,
      scaleAtCapture: ctx.scaleAtCapture,
      origin: ctx.origin,
      signatures: records.map((r) => this.exportRecord(r)),
    };
  }
}
