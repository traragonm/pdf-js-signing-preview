/**
 * Public types for pdf-sign-widget.
 *
 * The library separates two coordinate systems and never mixes them:
 *  - CSS pixels: overlay element positions at the current zoom (origin top-left).
 *  - PDF points: 1pt = 1/72 inch, origin bottom-left, y-axis up, zoom-independent.
 *
 * The SignatureStore (source of truth) keeps coordinates as *normalized* values
 * (0..1, origin top-left) so a record is valid regardless of whether its page is
 * currently rendered. See docs/KE_HOACH_PDF_SIGNATURE_LIB.md §3.2 and §11.1.
 */

/** How a signature is rendered / what fields the output carries. */
export type DisplayMode = 'image' | 'text' | 'imageText' | 'invisible';

/** Coordinate origin convention requested by the backend. */
export type Origin = 'pdf' | 'topLeft';

/** A document source accepted by the widget. */
export type DocumentSource = string | ArrayBuffer | Uint8Array;

/** Rectangle in normalized coordinates (0..1), origin top-left. */
export interface NormalizedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Rectangle in CSS pixels at the current scale, origin top-left. */
export interface CssRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Rectangle in PDF points, origin bottom-left (lower-left x/y + size). */
export interface PdfRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The single serializable unit of state. Coordinates are normalized so the
 * record survives virtualization (page unmount) — never store raw CSS pixels.
 */
export interface SignatureRecord {
  id: string;
  /** 1-based page number. */
  page: number;
  displayMode: DisplayMode;
  /** null for text-only / invisible. */
  signatureUrl: string | null;
  /** null for image-only / invisible. */
  textContent: string | null;
  /** null when invisible (no visual box). Normalized 0..1, origin top-left. */
  rect: NormalizedRect | null;
  /** Lock aspect ratio while resizing (default true for images). */
  lockAspect?: boolean;
}

/** Palette entry — a signature image the user can drag onto a page. */
export interface PaletteItem {
  id: string;
  url: string;
  label?: string;
}

/** One exported signature placement. */
export interface SignatureOutput {
  id: string;
  page: number;
  displayMode: DisplayMode;
  visible: boolean;
  signatureUrl: string | null;
  textContent: string | null;
  rotation: number;
  /** Page size in PDF points. */
  pageSize: { width: number; height: number };
  /** Lower-left origin (iText / PDFBox / VNPT). null when invisible. */
  pdfRect: PdfRect | null;
  /** Normalized 0..1, origin top-left. null when invisible. */
  normalized: NormalizedRect | null;
}

/** The full result returned by `getResult()` / emitted on events. */
export interface ExportResult {
  documentUrl: string | null;
  scaleAtCapture: number;
  /** Which origin the consumer asked for (echoed for clarity). */
  origin: Origin;
  signatures: SignatureOutput[];
}

/** Options for constructing the widget. */
export interface PdfSignWidgetOptions {
  /** Element to mount the viewer into. */
  container: HTMLElement;
  /** PDF source: URL string, ArrayBuffer or Uint8Array. */
  document: DocumentSource;
  /** Override PDF.js worker URL (recommended to control version). */
  workerSrc?: string;
  /** PDF.js cMap directory (CID/CJK fonts). */
  cMapUrl?: string;
  cMapPacked?: boolean;
  /** PDF.js standard font directory (non-embedded Helvetica, etc.). */
  standardFontDataUrl?: string;
  /** Initial zoom (CSS scale, before DPR). Default 1.25. */
  scale?: number;
  /** Vertical gap between pages in CSS px. Default 16. */
  pageGap?: number;
  /** Number of pages kept mounted around the viewport. Default 4. */
  virtualizationBuffer?: number;
  /** Total page count above which virtualization activates. Default 30. */
  virtualizationThreshold?: number;
  /** Optional palette of signature images. */
  signatures?: PaletteItem[];
  /** Output coordinate preference. */
  output?: { origin?: Origin };
}

/** Spec for `addSignature`. */
export interface AddSignatureSpec {
  page: number;
  displayMode?: DisplayMode;
  imageUrl?: string;
  textContent?: string;
  /** Initial position in CSS px at current scale. Omit to center on the page. */
  rect?: CssRect;
  lockAspect?: boolean;
  id?: string;
}

/** Event map for the typed emitter. */
export type WidgetEventMap = {
  ready: void;
  change: ExportResult;
  sign: ExportResult;
  select: { id: string | null };
  error: Error;
  'page-rendered': { page: number };
  'scale-changed': { scale: number };
};

export type WidgetEvent = keyof WidgetEventMap;
