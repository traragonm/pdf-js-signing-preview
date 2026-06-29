/**
 * SignatureLayer — owns the DraggableSignature views for ONE page overlay and
 * keeps them in sync with the store. Created when a page mounts, destroyed when
 * it unmounts. Because the store is the source of truth, mounting simply
 * rebuilds views from `store.byPage(page)`.
 */

import type { CssRect, SignatureRecord } from '../types';
import type { CoordinateMapper } from '../core/CoordinateMapper';
import type { SignatureStore } from '../core/SignatureStore';
import { DraggableSignature } from './DraggableSignature';

export interface LayerCallbacks {
  onSelect(id: string | null): void;
}

export class SignatureLayer {
  private views = new Map<string, DraggableSignature>();
  private placeholders = new Map<string, HTMLElement>();
  private unsubs: Array<() => void> = [];

  constructor(
    private overlay: HTMLElement,
    private page: number,
    private store: SignatureStore,
    private mapper: CoordinateMapper,
    private callbacks: LayerCallbacks,
  ) {
    // Rebuild existing records for this page.
    for (const record of this.store.byPage(this.page)) this.mount(record);

    // Deselect when clicking empty overlay space.
    const onOverlayDown = (e: PointerEvent) => {
      if (e.target === this.overlay) this.callbacks.onSelect(null);
    };
    this.overlay.addEventListener('pointerdown', onOverlayDown);
    this.unsubs.push(() => this.overlay.removeEventListener('pointerdown', onOverlayDown));

    // Subscribe to store changes scoped to this page.
    this.unsubs.push(
      this.store.on('add', (r) => {
        if (r.page === this.page) this.mount(r);
      }),
    );
    this.unsubs.push(
      this.store.on('update', (r) => {
        if (r.page === this.page) this.sync(r);
      }),
    );
    this.unsubs.push(
      this.store.on('remove', ({ id }) => this.unmountById(id)),
    );
    this.unsubs.push(
      this.store.on('clear', () => {
        for (const id of [...this.views.keys()]) this.unmountById(id);
        for (const id of [...this.placeholders.keys()]) this.unmountById(id);
      }),
    );
  }

  /** Re-position all views after a scale / viewport change. */
  rescale(mapper: CoordinateMapper): void {
    this.mapper = mapper;
    const vp = { width: mapper.viewportWidth, height: mapper.viewportHeight };
    for (const [id, view] of this.views) {
      const record = this.store.get(id);
      if (record?.rect) view.setCssRect(this.mapper.normalizedToCss(record.rect), vp);
    }
  }

  private mount(record: SignatureRecord): void {
    if (record.displayMode === 'invisible' || !record.rect) {
      this.mountPlaceholder(record);
      return;
    }
    const css = this.mapper.normalizedToCss(record.rect);
    const vp = { width: this.mapper.viewportWidth, height: this.mapper.viewportHeight };
    const view = new DraggableSignature(record, css, vp, {
      onChange: (id, rect) => this.commit(id, rect),
      onSelect: (id) => this.callbacks.onSelect(id),
      onDelete: (id) => this.store.remove(id),
    });
    this.views.set(record.id, view);
    this.overlay.appendChild(view.el);
  }

  private mountPlaceholder(record: SignatureRecord): void {
    const el = document.createElement('div');
    el.className = 'psw-invisible-placeholder';
    el.dataset.id = record.id;
    el.textContent = `Ký vô hình — trang ${record.page}`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'psw-delete';
    btn.textContent = '✕';
    btn.setAttribute('aria-label', 'Delete invisible signature');
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.store.remove(record.id);
    });
    el.appendChild(btn);
    this.placeholders.set(record.id, el);
    this.overlay.appendChild(el);
  }

  private sync(record: SignatureRecord): void {
    const view = this.views.get(record.id);
    const placeholder = this.placeholders.get(record.id);
    const shouldBeInvisible = record.displayMode === 'invisible' || !record.rect;

    if (shouldBeInvisible) {
      if (view) {
        view.destroy();
        this.views.delete(record.id);
      }
      if (!placeholder) this.mountPlaceholder(record);
      return;
    }

    // Visible record: drop a stale placeholder, ensure a view exists.
    if (placeholder) {
      placeholder.remove();
      this.placeholders.delete(record.id);
    }
    if (!view) {
      this.mount(record);
      return;
    }
    view.updateRecord(record);
    if (record.rect) {
      const vp = { width: this.mapper.viewportWidth, height: this.mapper.viewportHeight };
      view.setCssRect(this.mapper.normalizedToCss(record.rect), vp);
    }
  }

  private unmountById(id: string): void {
    const view = this.views.get(id);
    if (view) {
      view.destroy();
      this.views.delete(id);
    }
    const placeholder = this.placeholders.get(id);
    if (placeholder) {
      placeholder.remove();
      this.placeholders.delete(id);
    }
  }

  private commit(id: string, css: CssRect): void {
    this.store.update(id, { rect: this.mapper.cssToNormalized(css) });
  }

  setSelectedId(id: string | null): void {
    for (const [vid, view] of this.views) view.setSelected(vid === id);
  }

  destroy(): void {
    this.unsubs.forEach((fn) => fn());
    this.unsubs = [];
    for (const view of this.views.values()) view.destroy();
    this.views.clear();
    for (const el of this.placeholders.values()) el.remove();
    this.placeholders.clear();
  }
}
