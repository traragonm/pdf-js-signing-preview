import { describe, it, expect } from 'vitest';
import { SignatureStore } from '../src/core/SignatureStore';
import { SignatureExporter } from '../src/core/SignatureExporter';
import type { ViewportLike } from '../src/core/CoordinateMapper';
import type { SignatureRecord } from '../src/types';

function vp(scale = 1): ViewportLike {
  const W = 595.32;
  const H = 841.92;
  const s = scale;
  const m: [number, number, number, number, number, number] = [s, 0, 0, -s, 0, H * s];
  return {
    width: W * s,
    height: H * s,
    convertToPdfPoint: (x, y) => {
      const d = m[0] * m[3] - m[1] * m[2];
      return [
        (x * m[3] - y * m[2] + m[2] * m[5] - m[4] * m[3]) / d,
        (-x * m[1] + y * m[0] + m[4] * m[1] - m[5] * m[0]) / d,
      ];
    },
    convertToViewportPoint: (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]],
  };
}

function rec(over: Partial<SignatureRecord>): SignatureRecord {
  return {
    id: 'x',
    page: 1,
    displayMode: 'image',
    signatureUrl: 'https://e/chuky.png',
    textContent: null,
    rect: { x: 0.2, y: 0.2, width: 0.25, height: 0.07 },
    ...over,
  };
}

describe('SignatureExporter — store-driven (virtualization-safe)', () => {
  // Provider returns a viewport for ANY page (cached at load), even unmounted.
  const provider = { getViewport: () => vp(1), getRotation: () => 0 };
  const exporter = new SignatureExporter(provider);

  it('exports signatures on far-apart pages even when none are mounted', () => {
    const store = new SignatureStore();
    store.add(rec({ id: 's1', page: 1 }));
    store.add(rec({ id: 's2', page: 100 }));

    const out = exporter.export(store.all(), {
      documentUrl: 'doc.pdf',
      scaleAtCapture: 1,
      origin: 'pdf',
    });

    expect(out.signatures).toHaveLength(2);
    expect(out.signatures.map((s) => s.page).sort((a, b) => a - b)).toEqual([1, 100]);
    for (const s of out.signatures) {
      expect(s.pdfRect).not.toBeNull();
      expect(s.normalized).not.toBeNull();
    }
  });

  it('invisible records carry null rect but still appear in output', () => {
    const store = new SignatureStore();
    store.add(
      rec({
        id: 'inv',
        page: 100,
        displayMode: 'invisible',
        signatureUrl: null,
        textContent: null,
        rect: null,
      }),
    );
    const out = exporter.export(store.all(), {
      documentUrl: 'doc.pdf',
      scaleAtCapture: 1,
      origin: 'pdf',
    });
    expect(out.signatures).toHaveLength(1);
    const s = out.signatures[0];
    expect(s.visible).toBe(false);
    expect(s.displayMode).toBe('invisible');
    expect(s.pdfRect).toBeNull();
    expect(s.normalized).toBeNull();
    expect(s.signatureUrl).toBeNull();
  });

  it('imageText keeps both url and text', () => {
    const store = new SignatureStore();
    store.add(
      rec({ id: 'it', displayMode: 'imageText', textContent: 'Nguyễn Thị Thu Thùy\n10/10/2024' }),
    );
    const out = exporter.export(store.all(), {
      documentUrl: 'doc.pdf',
      scaleAtCapture: 1,
      origin: 'pdf',
    });
    const s = out.signatures[0];
    expect(s.displayMode).toBe('imageText');
    expect(s.signatureUrl).toBeTruthy();
    expect(s.textContent).toContain('Thùy');
  });

  it('pdfRect.x+width and y+height stay within page size', () => {
    const store = new SignatureStore();
    store.add(rec({ rect: { x: 0.7, y: 0.85, width: 0.25, height: 0.1 } }));
    const out = exporter.export(store.all(), {
      documentUrl: null,
      scaleAtCapture: 1,
      origin: 'pdf',
    });
    const s = out.signatures[0];
    expect(s.pdfRect!.x + s.pdfRect!.width).toBeLessThanOrEqual(s.pageSize.width + 0.01);
    expect(s.pdfRect!.y + s.pdfRect!.height).toBeLessThanOrEqual(s.pageSize.height + 0.01);
  });
});
