/**
 * PageLayerManager — multi-page layout, lazy rendering and virtualization.
 *
 * Each page gets a persistent `.psw-page` element sized to its CSS viewport, so
 * the scroll height is always correct even before a page renders. Only the
 * heavy children (canvas bitmap + signature overlay) are mounted/unmounted as
 * the page enters/leaves the viewport buffer.
 *
 * Critically (docs §11.1): unmounting a page only removes DOM — the store keeps
 * every record. A full PageViewport is cached for EVERY page so the exporter can
 * convert coordinates for pages that are not currently mounted.
 */

import type { PageViewport, RenderTask } from 'pdfjs-dist';
import type { PaletteItem } from '../types';
import { CoordinateMapper } from './CoordinateMapper';
import type { PdfRenderer } from './PdfRenderer';
import type { SignatureStore } from './SignatureStore';
import { SignatureLayer } from '../ui/SignatureLayer';
import { PALETTE_MIME } from '../ui/SignaturePalette';

interface MountedPage {
  canvas: HTMLCanvasElement;
  overlay: HTMLElement;
  layer: SignatureLayer;
  mapper: CoordinateMapper;
  renderTask: RenderTask | null;
}

export interface LayerManagerOptions {
  scale: number;
  pageGap: number;
  virtualizationBuffer: number;
  virtualizationThreshold: number;
}

export interface LayerManagerCallbacks {
  onSelect(id: string | null): void;
  onPageRendered(page: number): void;
  onPaletteDrop(item: PaletteItem, page: number, css: { x: number; y: number }): void;
}

export class PageLayerManager {
  private scrollEl: HTMLElement;
  private pageEls = new Map<number, HTMLElement>();
  private viewports = new Map<number, PageViewport>();
  private mounted = new Map<number, MountedPage>();
  private observer: IntersectionObserver | null = null;
  private visiblePages = new Set<number>();
  private numPages = 0;
  private selectedId: string | null = null;

  constructor(
    private container: HTMLElement,
    private renderer: PdfRenderer,
    private store: SignatureStore,
    private options: LayerManagerOptions,
    private callbacks: LayerManagerCallbacks,
  ) {
    this.scrollEl = document.createElement('div');
    this.scrollEl.className = 'psw-scroll';
    this.container.appendChild(this.scrollEl);
  }

  get scale(): number {
    return this.options.scale;
  }

  private get virtualized(): boolean {
    return this.numPages > this.options.virtualizationThreshold;
  }

  async setup(): Promise<void> {
    this.numPages = this.renderer.numPages;
    await this.computeViewports();
    this.buildPageElements();
    this.setupObserver();
  }

  /** Cache a full viewport for every page at the current scale. */
  private async computeViewports(): Promise<void> {
    this.viewports.clear();
    for (let n = 1; n <= this.numPages; n += 1) {
      this.viewports.set(n, await this.renderer.getViewport(n, this.options.scale));
    }
  }

  private buildPageElements(): void {
    this.scrollEl.replaceChildren();
    this.pageEls.clear();
    for (let n = 1; n <= this.numPages; n += 1) {
      const vp = this.viewports.get(n)!;
      const pageEl = document.createElement('div');
      pageEl.className = 'psw-page';
      pageEl.dataset.page = String(n);
      pageEl.style.width = `${vp.width}px`;
      pageEl.style.height = `${vp.height}px`;
      pageEl.style.marginBottom = `${this.options.pageGap}px`;
      this.scrollEl.appendChild(pageEl);
      this.pageEls.set(n, pageEl);
    }
  }

  private setupObserver(): void {
    this.observer?.disconnect();
    if (!this.virtualized) {
      // Small docs: mount everything once.
      for (let n = 1; n <= this.numPages; n += 1) void this.mountPage(n);
      return;
    }
    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const page = Number((entry.target as HTMLElement).dataset.page);
          if (entry.isIntersecting) this.visiblePages.add(page);
          else this.visiblePages.delete(page);
        }
        this.reconcileMounted();
      },
      { root: this.container, rootMargin: '200px 0px' },
    );
    for (const el of this.pageEls.values()) this.observer.observe(el);
  }

  /** Mount visible pages ± buffer; unmount the rest. */
  private reconcileMounted(): void {
    const buffer = this.options.virtualizationBuffer;
    const desired = new Set<number>();
    for (const p of this.visiblePages) {
      for (let n = p - buffer; n <= p + buffer; n += 1) {
        if (n >= 1 && n <= this.numPages) desired.add(n);
      }
    }
    // Fallback: if nothing visible yet, mount first page.
    if (desired.size === 0) desired.add(1);

    for (const n of desired) if (!this.mounted.has(n)) void this.mountPage(n);
    for (const n of [...this.mounted.keys()]) if (!desired.has(n)) this.unmountPage(n);
  }

  private async mountPage(n: number): Promise<void> {
    if (this.mounted.has(n)) return;
    const pageEl = this.pageEls.get(n);
    if (!pageEl) return;

    const canvas = document.createElement('canvas');
    canvas.className = 'psw-canvas';
    const overlay = document.createElement('div');
    overlay.className = 'psw-overlay';

    const vp = this.viewports.get(n)!;
    const mapper = new CoordinateMapper(vp);
    const layer = new SignatureLayer(overlay, n, this.store, mapper, {
      onSelect: (id) => this.callbacks.onSelect(id),
    });
    layer.setSelectedId(this.selectedId);

    this.bindDrop(overlay, n);

    pageEl.appendChild(canvas);
    pageEl.appendChild(overlay);

    const entry: MountedPage = { canvas, overlay, layer, mapper, renderTask: null };
    this.mounted.set(n, entry);

    try {
      const { task, viewport } = await this.renderer.renderPage(n, canvas, this.options.scale);
      entry.renderTask = task;
      this.viewports.set(n, viewport);
      mapper.setViewport(viewport);
      await task.promise;
      this.callbacks.onPageRendered(n);
    } catch (err) {
      // RenderingCancelledException is expected during fast scroll.
      if ((err as { name?: string })?.name !== 'RenderingCancelledException') throw err;
    }
  }

  private unmountPage(n: number): void {
    const entry = this.mounted.get(n);
    if (!entry) return;
    entry.renderTask?.cancel();
    entry.layer.destroy();
    entry.canvas.remove();
    entry.overlay.remove();
    this.mounted.delete(n);
  }

  private bindDrop(overlay: HTMLElement, page: number): void {
    overlay.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types.includes(PALETTE_MIME)) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
    });
    overlay.addEventListener('drop', (e) => {
      const raw = e.dataTransfer?.getData(PALETTE_MIME);
      if (!raw) return;
      e.preventDefault();
      let item: PaletteItem;
      try {
        item = JSON.parse(raw) as PaletteItem;
      } catch {
        return;
      }
      const rect = overlay.getBoundingClientRect();
      const css = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      this.callbacks.onPaletteDrop(item, page, css);
    });
  }

  // ---- public helpers used by the facade ----

  getViewport(page: number): PageViewport | undefined {
    return this.viewports.get(page);
  }

  getRotation(page: number): number {
    return this.viewports.get(page)?.rotation ?? 0;
  }

  getMapper(page: number): CoordinateMapper | undefined {
    return this.mounted.get(page)?.mapper ?? this.viewportMapper(page);
  }

  private viewportMapper(page: number): CoordinateMapper | undefined {
    const vp = this.viewports.get(page);
    return vp ? new CoordinateMapper(vp) : undefined;
  }

  setSelectedId(id: string | null): void {
    this.selectedId = id;
    for (const entry of this.mounted.values()) entry.layer.setSelectedId(id);
  }

  scrollToPage(page: number): void {
    this.pageEls.get(page)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async setScale(scale: number): Promise<void> {
    this.options.scale = scale;
    await this.computeViewports();
    // Resize placeholders.
    for (const [n, el] of this.pageEls) {
      const vp = this.viewports.get(n)!;
      el.style.width = `${vp.width}px`;
      el.style.height = `${vp.height}px`;
    }
    // Re-render mounted pages and rescale their overlays.
    const tasks: Array<Promise<void>> = [];
    for (const [n, entry] of this.mounted) {
      const vp = this.viewports.get(n)!;
      entry.mapper.setViewport(vp);
      entry.layer.rescale(entry.mapper);
      entry.renderTask?.cancel();
      tasks.push(
        (async () => {
          try {
            const { task, viewport } = await this.renderer.renderPage(n, entry.canvas, scale);
            entry.renderTask = task;
            this.viewports.set(n, viewport);
            entry.mapper.setViewport(viewport);
            entry.layer.rescale(entry.mapper);
            await task.promise;
            this.callbacks.onPageRendered(n);
          } catch (err) {
            if ((err as { name?: string })?.name !== 'RenderingCancelledException') throw err;
          }
        })(),
      );
    }
    await Promise.all(tasks);
  }

  destroy(): void {
    this.observer?.disconnect();
    this.observer = null;
    for (const n of [...this.mounted.keys()]) this.unmountPage(n);
    this.viewports.clear();
    this.pageEls.clear();
    this.scrollEl.remove();
  }
}
