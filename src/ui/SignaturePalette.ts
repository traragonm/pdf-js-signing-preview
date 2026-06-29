/**
 * SignaturePalette — optional strip of signature images the user can drag onto
 * a page. Uses native HTML5 drag-and-drop; the page overlay (in the widget)
 * handles the drop and calls `addSignature` with the dropped image URL.
 */

import type { PaletteItem } from '../types';

export const PALETTE_MIME = 'application/x-pdf-sign-widget';

export class SignaturePalette {
  readonly el: HTMLElement;

  constructor(items: PaletteItem[]) {
    this.el = document.createElement('div');
    this.el.className = 'psw-palette';
    for (const item of items) this.addItem(item);
  }

  addItem(item: PaletteItem): void {
    const wrap = document.createElement('div');
    wrap.className = 'psw-palette-item';
    wrap.draggable = true;
    wrap.dataset.id = item.id;

    const img = document.createElement('img');
    img.src = item.url;
    img.alt = item.label ?? item.id;
    img.draggable = false;
    wrap.appendChild(img);

    if (item.label) {
      const label = document.createElement('span');
      label.className = 'psw-palette-label';
      label.textContent = item.label;
      wrap.appendChild(label);
    }

    wrap.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData(PALETTE_MIME, JSON.stringify(item));
      // Plain text fallback so the drag isn't rejected by some browsers.
      e.dataTransfer?.setData('text/plain', item.url);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
    });

    this.el.appendChild(wrap);
  }

  destroy(): void {
    this.el.remove();
  }
}
