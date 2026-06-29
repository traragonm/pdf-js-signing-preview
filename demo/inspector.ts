import type { ExportResult } from '../src/index';

/** Renders the live JSON + counts panel. */
export class Inspector {
  private json = document.getElementById('json') as HTMLPreElement;
  private count = document.getElementById('count') as HTMLElement;
  private pages = document.getElementById('pages') as HTMLElement;
  private last: ExportResult | null = null;

  update(result: ExportResult): void {
    this.last = result;
    this.json.textContent = JSON.stringify(result, null, 2);
    this.count.textContent = String(result.signatures.length);
    const uniquePages = [...new Set(result.signatures.map((s) => s.page))].sort((a, b) => a - b);
    this.pages.textContent = uniquePages.length ? uniquePages.join(', ') : '—';
  }

  get current(): ExportResult | null {
    return this.last;
  }
}
