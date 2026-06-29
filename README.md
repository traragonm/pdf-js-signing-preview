# pdf-sign-widget

Framework-agnostic widget for placing signature images/text on a PDF preview
(PDF.js) and exporting precise **signing coordinates** for a backend to apply
the real PKI signature. The library handles preview, drag/resize, multi-page,
display modes, and coordinate export — it does **not** perform cryptographic
signing (that is the backend's job).

> Plan & design rationale: [docs/KE_HOACH_PDF_SIGNATURE_LIB.md](docs/KE_HOACH_PDF_SIGNATURE_LIB.md)

## Features

- Render multi-page PDFs (zoom, scroll, page navigation) via PDF.js.
- Add signatures by **drag-and-drop from a palette** or **programmatically**.
- Move (drag), **resize (8 handles)**, select and delete placed signatures.
- **Multiple display modes**: `image`, `text`, `imageText`, and **invisible** signing.
- Sign **many positions** across one or more pages → output is a **list**.
- Exact screen→PDF coordinate mapping, **invariant under zoom / DPR / page rotation**.
- **Virtualization-safe**: signatures on off-screen pages are never lost (see below).
- Export JSON with both `pdfRect` (lower-left, iText/VNPT) and `normalized` (0..1, top-left).

## Install

```bash
npm i pdf-sign-widget pdfjs-dist   # pdfjs-dist is a peer dependency (>=5 <7)
```

```ts
import { PdfSignWidget } from 'pdf-sign-widget';
import 'pdf-sign-widget/style.css';
```

## Worker configuration (required)

PDF.js needs a worker. The library does **not** bundle one (that would inline
~1.6MB). Configure it in your **host app** — either pass `workerSrc`, or set
`GlobalWorkerOptions` once at startup.

**Vite (recommended — works in dev *and* build):** import the worker with the
`?worker` suffix and use `workerPort`. The `new URL(..., import.meta.url)` form
loads the ESM worker as a module script, which fails to fetch in production
(`Setting up fake worker failed`); a real `Worker` + `workerPort` avoids it.

```ts
import * as pdfjsLib from 'pdfjs-dist';
import PdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker';
pdfjsLib.GlobalWorkerOptions.workerPort = new PdfjsWorker();
```

**Other bundlers / served file:** point `workerSrc` at a copied worker file:

```ts
import * as pdfjsLib from 'pdfjs-dist';
pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs'; // from your static dir
```

For CJK/Vietnamese documents also configure `cMapUrl` + `cMapPacked` and
`standardFontDataUrl` (copy `pdfjs-dist/cmaps` and `pdfjs-dist/standard_fonts`
into your static assets). See [docs §10](docs/KE_HOACH_PDF_SIGNATURE_LIB.md) for
per-bundler recipes (Vite, Webpack, Next, Nuxt, Angular).

## Usage

```ts
const widget = new PdfSignWidget({
  container: document.getElementById('viewer')!,
  document: '/phu-luc-9b.pdf',          // url | ArrayBuffer | Uint8Array
  workerSrc: '/pdf.worker.min.mjs',     // optional if set globally
  cMapUrl: '/cmaps/', cMapPacked: true,
  standardFontDataUrl: '/standard_fonts/',
  scale: 1.25,
  signatures: [{ id: 'sig-1', url: '/chuky.png', label: 'Chữ ký 1' }],
  output: { origin: 'pdf' },            // 'pdf' (lower-left) | 'topLeft'
});

await widget.load();

widget.addSignature({ imageUrl: '/chuky.png', page: 1 });
widget.on('change', (result) => console.log(result));

btnSign.onclick = () => api.signDocument(widget.sign());

widget.destroy();   // ⭐ always clean up (terminates worker, destroys document)
```

### Output schema (excerpt)

```jsonc
{
  "documentUrl": "/phu-luc-9b.pdf",
  "scaleAtCapture": 1.25,
  "origin": "pdf",
  "signatures": [
    {
      "id": "sig-1", "page": 1, "displayMode": "image", "visible": true,
      "signatureUrl": "/chuky.png", "textContent": null, "rotation": 0,
      "pageSize": { "width": 595.32, "height": 841.92 },
      "pdfRect":    { "x": 120.5, "y": 180.2, "width": 150, "height": 60 },
      "normalized": { "x": 0.2025, "y": 0.2392, "width": 0.252, "height": 0.0713 }
    }
  ]
}
```

`pdfRect` is lower-left origin → `urx = x + width`, `ury = y + height`.

## Why off-screen signatures aren't lost

The `SignatureStore` is the single source of truth. DOM signature elements are
just **views** rebuilt from the store when a page mounts. Virtualization
unmounts far-away pages, but their records remain in the store, and
`SignatureExporter` reads **only the store** — never the DOM. So a 120-page
document with signatures on page 1 and page 100 always exports both, regardless
of which page is visible. (docs §11.1)

## Develop

```bash
npm install
npm test            # coordinate + exporter unit tests
npm run build       # build the library (dist/)
npm run demo:gen    # generate sample PDFs (once)
npm run demo        # run the playground with a live-JSON inspector
```

## Demo / Playground

`npm run demo` opens an interactive playground: pick a sample document (2-page,
120-page for virtualization, or rotated), add signatures in every display mode,
zoom, and watch the **live JSON output** in the Inspector. The "Ký số" button
prints the payload a backend would receive.

## License

MIT
