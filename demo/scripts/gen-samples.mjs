/**
 * Generate sample PDFs for the playground using pdf-lib.
 * Run once: `npm run demo:gen` -> writes to demo/assets/.
 *
 *  - sample-2page.pdf   : short doc (like Phụ lục 9B)
 *  - sample-120page.pdf : large doc to exercise virtualization (§11.1)
 *  - sample-rotated.pdf  : pages with /Rotate 90 to test coordinate rotation
 */
import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'assets');
mkdirSync(outDir, { recursive: true });

const A4 = { w: 595.28, h: 841.89 };

async function buildPaged(pageCount, name, { rotate = false } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let i = 1; i <= pageCount; i += 1) {
    const page = doc.addPage([A4.w, A4.h]);
    if (rotate && i % 2 === 0) page.setRotation(degrees(90));
    page.drawText(`Page ${i} / ${pageCount}`, {
      x: 60,
      y: A4.h - 90,
      size: 28,
      font,
      color: rgb(0.1, 0.1, 0.1),
    });
    // Big centered number for easy visual location while demoing.
    page.drawText(String(i), {
      x: A4.w / 2 - 60,
      y: A4.h / 2 - 60,
      size: 160,
      font,
      color: rgb(0.85, 0.85, 0.9),
    });
    // Corner markers to verify coordinate accuracy.
    page.drawRectangle({ x: 20, y: 20, width: 12, height: 12, color: rgb(0.9, 0.2, 0.2) });
    page.drawRectangle({
      x: A4.w - 32,
      y: A4.h - 32,
      width: 12,
      height: 12,
      color: rgb(0.2, 0.4, 0.9),
    });
  }
  const bytes = await doc.save();
  writeFileSync(join(outDir, name), bytes);
  console.log(`wrote ${name} (${pageCount} pages)`);
}

await buildPaged(2, 'sample-2page.pdf');
await buildPaged(120, 'sample-120page.pdf');
await buildPaged(4, 'sample-rotated.pdf', { rotate: true });
console.log('Samples generated in demo/assets/');
