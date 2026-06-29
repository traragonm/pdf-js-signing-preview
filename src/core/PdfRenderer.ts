/**
 * PdfRenderer — wraps PDF.js: load a document and render pages to canvas.
 *
 * pdfjs-dist is a peer dependency (kept external in the build). The host must
 * provide a worker; we set it from options when given, otherwise we attempt the
 * bundler-friendly `new URL(..., import.meta.url)` form.
 *
 * DPR handling (docs §4.3): the canvas backing store is scaled by
 * devicePixelRatio for sharpness, but its CSS size equals the *CSS viewport*
 * size so all signature math stays in CSS pixels.
 */

import * as pdfjsLib from 'pdfjs-dist';
import type {
  PDFDocumentProxy,
  PDFPageProxy,
  PageViewport,
  RenderTask,
} from 'pdfjs-dist';
import type { DocumentSource } from '../types';

export interface RendererOptions {
  workerSrc?: string;
  cMapUrl?: string;
  cMapPacked?: boolean;
  standardFontDataUrl?: string;
}

function configureWorker(workerSrc?: string): void {
  // Precedence: explicit option > whatever the host already set on
  // GlobalWorkerOptions. We deliberately do NOT embed a static
  // `new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url)` here —
  // that would inline the ~1.6MB worker into the library bundle. The host owns
  // worker configuration (docs §2.1, §10); see README for the one-liner.
  if (workerSrc) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;
    return;
  }
  if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
    console.warn(
      '[pdf-sign-widget] No PDF.js worker configured. Pass `workerSrc` in options ' +
        'or set pdfjsLib.GlobalWorkerOptions.workerSrc before loading. See README §Worker.',
    );
  }
}

export class PdfRenderer {
  private doc: PDFDocumentProxy | null = null;
  private pageCache = new Map<number, PDFPageProxy>();

  constructor(private options: RendererOptions = {}) {
    configureWorker(options.workerSrc);
  }

  async load(source: DocumentSource): Promise<number> {
    const params: Record<string, unknown> = {};
    if (typeof source === 'string') params.url = source;
    else if (source instanceof Uint8Array) params.data = source;
    else params.data = new Uint8Array(source);

    if (this.options.cMapUrl) {
      params.cMapUrl = this.options.cMapUrl;
      params.cMapPacked = this.options.cMapPacked ?? true;
    }
    if (this.options.standardFontDataUrl) {
      params.standardFontDataUrl = this.options.standardFontDataUrl;
    }

    const task = pdfjsLib.getDocument(params as never);
    this.doc = await task.promise;
    return this.doc.numPages;
  }

  get numPages(): number {
    return this.doc?.numPages ?? 0;
  }

  async getPage(pageNumber: number): Promise<PDFPageProxy> {
    if (!this.doc) throw new Error('PdfRenderer: document not loaded');
    const cached = this.pageCache.get(pageNumber);
    if (cached) return cached;
    const page = await this.doc.getPage(pageNumber);
    this.pageCache.set(pageNumber, page);
    return page;
  }

  /** Viewport at the given CSS scale (rotation already applied by PDF.js). */
  async getViewport(pageNumber: number, scale: number): Promise<PageViewport> {
    const page = await this.getPage(pageNumber);
    return page.getViewport({ scale });
  }

  /**
   * Render a page into `canvas`. Returns the RenderTask so the caller can
   * cancel it during fast scrolling.
   */
  async renderPage(
    pageNumber: number,
    canvas: HTMLCanvasElement,
    scale: number,
  ): Promise<{ task: RenderTask; viewport: PageViewport }> {
    const page = await this.getPage(pageNumber);
    const viewport = page.getViewport({ scale });
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;

    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('PdfRenderer: failed to get 2d context');

    const task = page.render({
      canvasContext: ctx,
      viewport,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
    } as never);

    return { task, viewport };
  }

  async destroy(): Promise<void> {
    this.pageCache.clear();
    if (this.doc) {
      const doc = this.doc;
      this.doc = null;
      await doc.destroy();
    }
  }
}
