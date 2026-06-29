/**
 * PdfSignWidget — public facade tying together the renderer, store, page/layer
 * manager and exporter. Framework-agnostic; host wraps it for React/Vue/etc.
 *
 * Design invariants:
 *  - SignatureStore is the single source of truth (docs §3.2).
 *  - Coordinates convert in exactly one place (CoordinateMapper).
 *  - Export reads only the store, so off-screen pages never get dropped.
 */

import type {
  AddSignatureSpec,
  ExportResult,
  Origin,
  PaletteItem,
  PdfSignWidgetOptions,
  SignatureRecord,
  WidgetEventMap,
} from './types';
import { EventEmitter } from './core/EventEmitter';
import { PdfRenderer } from './core/PdfRenderer';
import { SignatureStore } from './core/SignatureStore';
import { PageLayerManager } from './core/PageLayerManager';
import { SignatureExporter } from './core/SignatureExporter';
import { SignaturePalette } from './ui/SignaturePalette';
import { uid } from './core/util';

const DEFAULTS = {
  scale: 1.25,
  pageGap: 16,
  virtualizationBuffer: 4,
  virtualizationThreshold: 30,
  origin: 'pdf' as Origin,
};

const DEFAULT_W = 150;
const DEFAULT_H = 60;

export class PdfSignWidget {
  private emitter = new EventEmitter<WidgetEventMap>();
  private renderer: PdfRenderer;
  private store = new SignatureStore();
  private layerManager: PageLayerManager | null = null;
  private exporter: SignatureExporter;
  private palette: SignaturePalette | null = null;
  private root: HTMLElement;
  private selectedId: string | null = null;
  private origin: Origin;
  private scale: number;
  private destroyed = false;

  readonly on = this.emitter.on.bind(this.emitter);
  readonly off = this.emitter.off.bind(this.emitter);

  constructor(private options: PdfSignWidgetOptions) {
    this.origin = options.output?.origin ?? DEFAULTS.origin;
    this.scale = options.scale ?? DEFAULTS.scale;

    this.renderer = new PdfRenderer({
      workerSrc: options.workerSrc,
      cMapUrl: options.cMapUrl,
      cMapPacked: options.cMapPacked,
      standardFontDataUrl: options.standardFontDataUrl,
    });

    this.root = document.createElement('div');
    this.root.className = 'psw-root';
    options.container.appendChild(this.root);

    this.exporter = new SignatureExporter({
      getViewport: (page) => this.layerManager?.getViewport(page),
      getRotation: (page) => this.layerManager?.getRotation(page) ?? 0,
    });

    // Any store mutation => emit a fresh result.
    this.store.on('add', () => this.emitChange());
    this.store.on('update', () => this.emitChange());
    this.store.on('remove', () => this.emitChange());
    this.store.on('clear', () => this.emitChange());
  }

  async load(): Promise<void> {
    try {
      await this.renderer.load(this.options.document);

      this.layerManager = new PageLayerManager(
        this.root,
        this.renderer,
        this.store,
        {
          scale: this.scale,
          pageGap: this.options.pageGap ?? DEFAULTS.pageGap,
          virtualizationBuffer: this.options.virtualizationBuffer ?? DEFAULTS.virtualizationBuffer,
          virtualizationThreshold:
            this.options.virtualizationThreshold ?? DEFAULTS.virtualizationThreshold,
        },
        {
          onSelect: (id) => this.select(id),
          onPageRendered: (page) => this.emitter.emit('page-rendered', { page }),
          onPaletteDrop: (item, page, css) =>
            this.addSignature({
              page,
              imageUrl: item.url,
              displayMode: 'image',
              rect: { x: css.x - DEFAULT_W / 2, y: css.y - DEFAULT_H / 2, width: DEFAULT_W, height: DEFAULT_H },
            }),
        },
      );
      await this.layerManager.setup();

      if (this.options.signatures?.length) {
        this.palette = new SignaturePalette(this.options.signatures);
        this.options.container.appendChild(this.palette.el);
      }

      this.emitter.emit('ready', undefined);
    } catch (err) {
      this.emitter.emit('error', err as Error);
      throw err;
    }
  }

  /** Number of pages in the loaded document. */
  get pageCount(): number {
    return this.renderer.numPages;
  }

  addSignature(spec: AddSignatureSpec): SignatureRecord {
    const displayMode = spec.displayMode ?? (spec.textContent && !spec.imageUrl ? 'text' : 'image');
    const id = spec.id ?? uid();

    let rect: SignatureRecord['rect'] = null;
    if (displayMode !== 'invisible') {
      const mapper = this.layerManager?.getMapper(spec.page);
      const css =
        spec.rect ??
        this.defaultRect(mapper?.viewportWidth ?? 0, mapper?.viewportHeight ?? 0);
      rect = mapper ? mapper.cssToNormalized(css) : null;
    }

    const record: SignatureRecord = {
      id,
      page: spec.page,
      displayMode,
      signatureUrl: spec.imageUrl ?? null,
      textContent: spec.textContent ?? null,
      rect,
      lockAspect: spec.lockAspect,
    };
    this.store.add(record);
    this.select(id);
    return record;
  }

  private defaultRect(vw: number, vh: number) {
    return {
      x: Math.max(0, vw / 2 - DEFAULT_W / 2),
      y: Math.max(0, vh / 2 - DEFAULT_H / 2),
      width: DEFAULT_W,
      height: DEFAULT_H,
    };
  }

  removeSignature(id: string): void {
    if (this.selectedId === id) this.select(null);
    this.store.remove(id);
  }

  /** Toggle a signature between visible and invisible signing. */
  setVisible(id: string, visible: boolean): void {
    const record = this.store.get(id);
    if (!record) return;
    if (visible) {
      const mode = record.signatureUrl && record.textContent
        ? 'imageText'
        : record.textContent
          ? 'text'
          : 'image';
      let rect = record.rect;
      if (!rect) {
        const mapper = this.layerManager?.getMapper(record.page);
        rect = mapper
          ? mapper.cssToNormalized(this.defaultRect(mapper.viewportWidth, mapper.viewportHeight))
          : null;
      }
      this.store.update(id, { displayMode: mode, rect });
    } else {
      this.store.update(id, { displayMode: 'invisible', rect: null });
    }
  }

  clear(): void {
    this.select(null);
    this.store.clear();
  }

  addPaletteItem(item: PaletteItem): void {
    if (!this.palette) {
      this.palette = new SignaturePalette([item]);
      this.options.container.appendChild(this.palette.el);
    } else {
      this.palette.addItem(item);
    }
  }

  async setScale(scale: number): Promise<void> {
    this.scale = scale;
    await this.layerManager?.setScale(scale);
    this.emitter.emit('scale-changed', { scale });
    this.emitChange();
  }

  getScale(): number {
    return this.scale;
  }

  goToPage(page: number): void {
    this.layerManager?.scrollToPage(page);
  }

  private select(id: string | null): void {
    this.selectedId = id;
    this.layerManager?.setSelectedId(id);
    this.emitter.emit('select', { id });
  }

  getSelectedId(): string | null {
    return this.selectedId;
  }

  /** Build the export result from the store (never the DOM). */
  getResult(): ExportResult {
    return this.exporter.export(this.store.all(), {
      documentUrl: typeof this.options.document === 'string' ? this.options.document : null,
      scaleAtCapture: this.scale,
      origin: this.origin,
    });
  }

  /** Convenience: get the result and emit a `sign` event (for a "Ký số" button). */
  sign(): ExportResult {
    const result = this.getResult();
    this.emitter.emit('sign', result);
    return result;
  }

  private emitChange(): void {
    if (this.destroyed) return;
    this.emitter.emit('change', this.getResult());
  }

  async destroy(): Promise<void> {
    this.destroyed = true;
    this.layerManager?.destroy();
    this.layerManager = null;
    this.palette?.destroy();
    this.palette = null;
    this.emitter.clear();
    this.store.clear();
    await this.renderer.destroy();
    this.root.remove();
  }
}
