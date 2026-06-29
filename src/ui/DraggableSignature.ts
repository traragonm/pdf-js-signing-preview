/**
 * DraggableSignature — a VIEW of one SignatureRecord (docs §3.2).
 *
 * It lives inside a page overlay and works entirely in CSS pixels relative to
 * that overlay. On drag/resize it reports the new CSS rect via `onChange`; the
 * owner converts to normalized and writes it back to the store. The element is
 * disposable: when the page unmounts it is destroyed, but the record persists.
 */

import type { CssRect, SignatureRecord } from '../types';
import { clamp } from '../core/util';

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
type HandleDir = (typeof HANDLES)[number];

const MIN_SIZE = 24; // px, so a signature can't vanish

export interface DraggableCallbacks {
  onChange(id: string, rect: CssRect): void;
  onSelect(id: string): void;
  onDelete(id: string): void;
}

export class DraggableSignature {
  readonly el: HTMLElement;
  private rect: CssRect;
  private selected = false;
  private cleanupFns: Array<() => void> = [];

  constructor(
    private record: SignatureRecord,
    initialCss: CssRect,
    private viewport: { width: number; height: number },
    private callbacks: DraggableCallbacks,
  ) {
    this.rect = { ...initialCss };
    this.el = document.createElement('div');
    this.el.className = 'psw-signature';
    this.el.dataset.id = record.id;
    this.el.tabIndex = 0;
    this.buildContent();
    this.buildHandles();
    this.buildDeleteButton();
    this.applyRect();
    this.bindDrag();
    this.bindKeyboard();
  }

  // ---- content ----

  private buildContent(): void {
    const { displayMode, signatureUrl, textContent } = this.record;
    if ((displayMode === 'image' || displayMode === 'imageText') && signatureUrl) {
      const img = document.createElement('img');
      img.className = 'psw-signature-img';
      img.src = signatureUrl;
      img.draggable = false;
      img.alt = 'signature';
      this.el.appendChild(img);
    }
    if ((displayMode === 'text' || displayMode === 'imageText') && textContent != null) {
      const text = document.createElement('div');
      text.className = 'psw-signature-text';
      text.textContent = textContent;
      this.el.appendChild(text);
    }
  }

  /** Re-render content after a record field changed (text/url/mode). */
  updateRecord(record: SignatureRecord): void {
    this.record = record;
    // Remove existing content nodes (keep handles + delete button).
    this.el
      .querySelectorAll('.psw-signature-img, .psw-signature-text')
      .forEach((n) => n.remove());
    this.buildContent();
  }

  private buildHandles(): void {
    for (const dir of HANDLES) {
      const h = document.createElement('div');
      h.className = `psw-handle psw-handle-${dir}`;
      h.dataset.dir = dir;
      this.el.appendChild(h);
      this.bindResize(h, dir);
    }
  }

  private buildDeleteButton(): void {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'psw-delete';
    btn.setAttribute('aria-label', 'Delete signature');
    btn.textContent = '✕';
    btn.addEventListener('pointerdown', (e) => e.stopPropagation());
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onDelete(this.record.id);
    });
    this.el.appendChild(btn);
  }

  // ---- geometry ----

  private applyRect(): void {
    this.el.style.left = `${this.rect.x}px`;
    this.el.style.top = `${this.rect.y}px`;
    this.el.style.width = `${this.rect.width}px`;
    this.el.style.height = `${this.rect.height}px`;
  }

  /** Update from store (e.g. after rescale) without re-emitting change. */
  setCssRect(rect: CssRect, viewport: { width: number; height: number }): void {
    this.viewport = viewport;
    this.rect = { ...rect };
    this.applyRect();
  }

  setSelected(selected: boolean): void {
    this.selected = selected;
    this.el.classList.toggle('psw-selected', selected);
    if (selected) this.el.focus({ preventScroll: true });
  }

  // ---- drag to move ----

  private bindDrag(): void {
    const onPointerDown = (e: PointerEvent) => {
      if ((e.target as HTMLElement).classList.contains('psw-handle')) return;
      if ((e.target as HTMLElement).classList.contains('psw-delete')) return;
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onSelect(this.record.id);

      const startX = e.clientX;
      const startY = e.clientY;
      const orig = { ...this.rect };
      this.el.setPointerCapture(e.pointerId);

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        this.rect.x = clamp(orig.x + dx, 0, this.viewport.width - this.rect.width);
        this.rect.y = clamp(orig.y + dy, 0, this.viewport.height - this.rect.height);
        this.applyRect();
      };
      const onUp = (ev: PointerEvent) => {
        this.el.releasePointerCapture(ev.pointerId);
        this.el.removeEventListener('pointermove', onMove);
        this.el.removeEventListener('pointerup', onUp);
        this.callbacks.onChange(this.record.id, { ...this.rect });
      };
      this.el.addEventListener('pointermove', onMove);
      this.el.addEventListener('pointerup', onUp);
    };
    this.el.addEventListener('pointerdown', onPointerDown);
    this.cleanupFns.push(() => this.el.removeEventListener('pointerdown', onPointerDown));
  }

  // ---- resize via 8 handles ----

  private bindResize(handle: HTMLElement, dir: HandleDir): void {
    const onPointerDown = (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onSelect(this.record.id);

      const startX = e.clientX;
      const startY = e.clientY;
      const orig = { ...this.rect };
      const aspect = orig.width / orig.height || 1;
      const lockAspect = this.record.lockAspect ?? this.record.displayMode === 'image';
      handle.setPointerCapture(e.pointerId);

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        // Shift toggles the configured aspect behavior.
        const keepAspect = lockAspect !== ev.shiftKey;
        this.rect = this.resizeFrom(orig, dir, dx, dy, keepAspect, aspect);
        this.applyRect();
      };
      const onUp = (ev: PointerEvent) => {
        handle.releasePointerCapture(ev.pointerId);
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onUp);
        this.callbacks.onChange(this.record.id, { ...this.rect });
      };
      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', onUp);
    };
    handle.addEventListener('pointerdown', onPointerDown);
    this.cleanupFns.push(() => handle.removeEventListener('pointerdown', onPointerDown));
  }

  private resizeFrom(
    orig: CssRect,
    dir: HandleDir,
    dx: number,
    dy: number,
    keepAspect: boolean,
    aspect: number,
  ): CssRect {
    let { x, y, width, height } = orig;
    const right = orig.x + orig.width;
    const bottom = orig.y + orig.height;

    const west = dir.includes('w');
    const east = dir.includes('e');
    const north = dir.includes('n');
    const south = dir.includes('s');

    if (east) width = orig.width + dx;
    if (west) {
      width = orig.width - dx;
      x = right - width;
    }
    if (south) height = orig.height + dy;
    if (north) {
      height = orig.height - dy;
      y = bottom - height;
    }

    width = Math.max(MIN_SIZE, width);
    height = Math.max(MIN_SIZE, height);

    if (keepAspect && (east || west) && (north || south)) {
      // Corner resize: derive height from width via aspect.
      height = width / aspect;
      if (north) y = bottom - height;
    } else if (keepAspect && (east || west)) {
      height = width / aspect;
      if (north) y = bottom - height;
    } else if (keepAspect && (north || south)) {
      width = height * aspect;
      if (west) x = right - width;
    }

    // Clamp inside the page.
    x = clamp(x, 0, this.viewport.width - width);
    y = clamp(y, 0, this.viewport.height - height);
    width = Math.min(width, this.viewport.width - x);
    height = Math.min(height, this.viewport.height - y);

    return { x, y, width, height };
  }

  // ---- keyboard ----

  private bindKeyboard(): void {
    const onKey = (e: KeyboardEvent) => {
      if (!this.selected) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        this.callbacks.onDelete(this.record.id);
        return;
      }
      const step = e.shiftKey ? 10 : 1;
      let moved = true;
      if (e.key === 'ArrowLeft') this.rect.x = clamp(this.rect.x - step, 0, this.viewport.width - this.rect.width);
      else if (e.key === 'ArrowRight') this.rect.x = clamp(this.rect.x + step, 0, this.viewport.width - this.rect.width);
      else if (e.key === 'ArrowUp') this.rect.y = clamp(this.rect.y - step, 0, this.viewport.height - this.rect.height);
      else if (e.key === 'ArrowDown') this.rect.y = clamp(this.rect.y + step, 0, this.viewport.height - this.rect.height);
      else moved = false;
      if (moved) {
        e.preventDefault();
        this.applyRect();
        this.callbacks.onChange(this.record.id, { ...this.rect });
      }
    };
    this.el.addEventListener('keydown', onKey);
    this.cleanupFns.push(() => this.el.removeEventListener('keydown', onKey));
  }

  destroy(): void {
    this.cleanupFns.forEach((fn) => fn());
    this.cleanupFns = [];
    this.el.remove();
  }
}
