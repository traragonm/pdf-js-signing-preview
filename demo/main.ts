import * as pdfjsLib from 'pdfjs-dist';
// Import the worker via Vite's `?worker` so it is bundled correctly and works in
// BOTH dev and production build. The `new URL(..., import.meta.url)` form loads
// the ESM worker as a module script, which fails to fetch in `vite preview`
// ("Setting up fake worker failed"). A real Worker + `workerPort` avoids that.
import PdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker';
import { PdfSignWidget } from '../src/index';
import { Inspector } from './inspector';

pdfjsLib.GlobalWorkerOptions.workerPort = new PdfjsWorker();

// A transparent-background signature drawn as an inline SVG data URL, so the
// demo needs no binary assets.
function sigDataUrl(text: string, color = '#1d4ed8'): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="120">
    <text x="20" y="78" font-family="Segoe Script, cursive" font-size="56" fill="${color}">${text}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const CHUKY = sigDataUrl('Thu Thùy');
const CHUKY2 = sigDataUrl('A. Nguyễn', '#047857');

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const modal = $('sign-modal');
const viewer = $('viewer');
const docUrlInput = $<HTMLInputElement>('doc-url');
const sigUrlInput = $<HTMLInputElement>('sig-url');
const gotoInput = $<HTMLInputElement>('goto');
const zoomLabel = $('zoom-label');
const paletteHost = $('palette-host');
const modalTitle = $('modal-title');
const inspector = new Inspector();

let widget: PdfSignWidget | null = null;
let paletteSeq = 0;

function targetPage(): number {
  return Math.max(1, Math.min(widget?.pageCount ?? 1, Number(gotoInput.value) || 1));
}

/** The widget appends its palette into the viewer container — move it into the
 * dedicated footer bar so it is visible and droppable. */
function relocatePalette(): void {
  const palette = viewer.querySelector('.psw-palette');
  if (palette) paletteHost.appendChild(palette);
}

// ---- modal lifecycle ----

async function openModal(url: string): Promise<void> {
  modalTitle.textContent = `Đặt vị trí ký — ${url}`;
  modal.classList.add('open');
  paletteHost.replaceChildren();

  widget = new PdfSignWidget({
    container: viewer,
    document: url,
    scale: 1.25,
    signatures: [
      { id: 'p1', url: CHUKY, label: 'Thu Thùy' },
      { id: 'p2', url: CHUKY2, label: 'A. Nguyễn' },
    ],
    cMapUrl: 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: 'standard_fonts/',
    output: { origin: 'pdf' },
  });
  widget.on('change', (r) => inspector.update(r));
  widget.on('sign', (r) => {
    console.log('Ký số payload:', r);
    alert(`Gửi backend ${r.signatures.length} vị trí ký.\nXem payload đầy đủ ở console / Inspector.`);
  });
  widget.on('error', (e) => {
    console.error(e);
    alert(`Lỗi tải tài liệu:\n${(e as Error).message}`);
    void closeModal();
  });

  try {
    await widget.load();
  } catch {
    return; // error surfaced + modal closed by the 'error' handler
  }
  relocatePalette();
  zoomLabel.textContent = `${Math.round(widget.getScale() * 100)}%`;
  inspector.update(widget.getResult());
}

async function closeModal(): Promise<void> {
  modal.classList.remove('open');
  if (widget) {
    await widget.destroy();
    widget = null;
  }
  paletteHost.replaceChildren();
}

// ---- landing ----

function startSigning(): void {
  const url = docUrlInput.value.trim();
  if (!url) {
    alert('Nhập URL tài liệu PDF trước.');
    docUrlInput.focus();
    return;
  }
  void openModal(url);
}

$('open-sign').onclick = startSigning;
docUrlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') startSigning();
});
document.querySelectorAll<HTMLAnchorElement>('.samples a').forEach((a) => {
  a.onclick = () => {
    const sample = a.dataset.sample!;
    docUrlInput.value = sample;
    void openModal(sample);
  };
});

// ---- modal close ----

$('modal-close').onclick = () => void closeModal();
$('btn-exit').onclick = () => void closeModal();
modal.addEventListener('pointerdown', (e) => {
  if (e.target === modal) void closeModal(); // click backdrop to close
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modal.classList.contains('open')) void closeModal();
});

// ---- sign ----

$('btn-sign').onclick = () => widget?.sign();

// ---- custom signature URL ----

$('sig-add-palette').onclick = () => {
  const url = sigUrlInput.value.trim();
  if (!url) return alert('Nhập URL ảnh chữ ký trước.');
  paletteSeq += 1;
  widget?.addPaletteItem({ id: `user-${paletteSeq}`, url, label: `Chữ ký ${paletteSeq}` });
  relocatePalette();
};

$('sig-add-page').onclick = () => {
  const url = sigUrlInput.value.trim();
  if (!url) return alert('Nhập URL ảnh chữ ký trước.');
  widget?.addSignature({ page: targetPage(), imageUrl: url, displayMode: 'image' });
};

// ---- sample-signature add buttons ----

$('add-image').onclick = () =>
  widget?.addSignature({ page: targetPage(), imageUrl: CHUKY, displayMode: 'image' });

$('add-text').onclick = () =>
  widget?.addSignature({
    page: targetPage(),
    displayMode: 'text',
    textContent: 'Nguyễn Thị Thu Thùy\n10/10/2024',
  });

$('add-imagetext').onclick = () =>
  widget?.addSignature({
    page: targetPage(),
    displayMode: 'imageText',
    imageUrl: CHUKY,
    textContent: 'Nguyễn Thị Thu Thùy\n10/10/2024',
  });

$('add-invisible').onclick = () =>
  widget?.addSignature({ page: targetPage(), displayMode: 'invisible' });

// ---- zoom / navigation ----

$('zoom-in').onclick = async () => {
  if (!widget) return;
  await widget.setScale(Math.min(3, widget.getScale() + 0.25));
  zoomLabel.textContent = `${Math.round(widget.getScale() * 100)}%`;
};
$('zoom-out').onclick = async () => {
  if (!widget) return;
  await widget.setScale(Math.max(0.25, widget.getScale() - 0.25));
  zoomLabel.textContent = `${Math.round(widget.getScale() * 100)}%`;
};

$('goto-btn').onclick = () => widget?.goToPage(targetPage());
$('clear').onclick = () => widget?.clear();

$('copy').onclick = () => {
  if (inspector.current) navigator.clipboard.writeText(JSON.stringify(inspector.current, null, 2));
};
$('copy-sign').onclick = () => {
  const r = widget?.getResult();
  if (r) navigator.clipboard.writeText(JSON.stringify(r, null, 2));
};
