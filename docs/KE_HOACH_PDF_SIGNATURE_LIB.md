# Kế hoạch xây dựng thư viện Form Ký Số trên PDF (`pdf-sign-widget`)

> Mục tiêu: Xây dựng một thư viện FE (framework-agnostic) cho phép preview tài liệu PDF bằng PDF.js, kéo–thả / thay đổi kích thước ảnh chữ ký lên đúng vị trí, và **xuất ra metadata vị trí ký** (link tài liệu, link ảnh chữ ký, tọa độ x/y, chiều rộng/chiều cao của vùng ký). Phần ký mật mã (PKI / mobile PKI) do backend xử lý — thư viện này chỉ lo phần đặt vị trí + xuất tọa độ.

---

## 1. Phạm vi & nguyên tắc thiết kế

### 1.1. Trong phạm vi (in-scope)
- Render PDF nhiều trang bằng PDF.js (zoom, scroll, chuyển trang).
- Thêm ảnh chữ ký vào canvas: **kéo–thả từ palette** và/hoặc **add image programmatic**.
- Di chuyển (drag), thay đổi kích thước (resize 8 handle), xóa chữ ký đã đặt.
- **Ký nhiều vị trí** trên một hoặc nhiều trang → output là **danh sách** các bản ghi chữ ký.
- Hỗ trợ **nhiều chế độ hiển thị**: ảnh, chữ (text), ảnh + chữ, và **ký vô hình (không hiển thị gì)**.
- Quy đổi chính xác tọa độ màn hình → tọa độ PDF, **bất chấp zoom / DPR / xoay trang**.
- Xuất JSON là **list**, mỗi phần tử gồm `page`, `x`, `y`, `width`, `height`, `signatureUrl`, `textContent`.
- **An toàn với tài liệu lớn (≥30 trang) dù preview có virtualization** — xem mục 11 (bug quan trọng).
- Đóng gói thành lib (ESM + UMD/IIFE) với core thuần JS + wrapper React/Vue tùy chọn.

### 1.2. Ngoài phạm vi (out-of-scope)
- Ký mật mã thực sự (tạo chữ ký số PKI, gắn certificate) → **backend đảm nhiệm**.
- Lưu trữ tài liệu / quản lý chứng thư số.
- (Tùy chọn) Nhúng ảnh chữ ký trực tiếp vào file PDF phía client — sẽ tách thành module phụ dùng `pdf-lib` nếu cần preview "tài liệu đã ký".

### 1.3. Nguyên tắc
- **Core không phụ thuộc framework** → dễ tích hợp vào bất kỳ web app nào (React, Vue, Angular, vanilla).
- **PDF.js là peer dependency** → app host tự kiểm soát version, tránh đụng bản worker.
- API hướng sự kiện (event-driven) + có phương thức truy vấn trạng thái.
- Tách bạch 2 hệ tọa độ (màn hình ↔ PDF) ở một chỗ duy nhất để tránh sai số.

---

## 2. Công nghệ & phụ thuộc

| Thành phần | Lựa chọn | Ghi chú |
|---|---|---|
| Render PDF | `pdfjs-dist` (v5.x hoặc v6.x) | Từ v5 **chỉ còn build ESM**, đã bỏ UMD. Worker phải đúng version với API. |
| Kéo–thả / resize | Tự viết bằng Pointer Events | Không phụ thuộc lib ngoài cho core; bản React có thể dùng `react-rnd`. |
| Build/bundle | `vite` (lib mode) hoặc `rollup` | Xuất `esm` + `umd`; `pdfjs-dist` để `external`. |
| Ngôn ngữ | TypeScript | Có type cho output data + API. |
| (Tùy chọn) Nhúng chữ ký client | `pdf-lib` | Chỉ dùng cho module preview "đã ký", không bắt buộc. |
| Test | `vitest` + `@vitest/browser` / Playwright | Test logic quy đổi tọa độ là quan trọng nhất. |

### 2.1. Lưu ý cấu hình worker PDF.js (rất hay sai)
```ts
import * as pdfjsLib from 'pdfjs-dist';

// Cách chuẩn cho bundler hỗ trợ import.meta.url (Vite/Webpack 5):
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

// Hoặc dùng CDN (phải đồng bộ version):
// pdfjsLib.GlobalWorkerOptions.workerSrc =
//   `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjsLib.version}/build/pdf.worker.min.mjs`;
```
> Lỗi kinh điển: *"The API version X does not match the Worker version Y"* → version `pdf.worker` **phải trùng** version `pdfjs-dist`. Trong lib ta cho phép host truyền `workerSrc` qua option để chủ động kiểm soát.

---

## 3. Kiến trúc tổng thể

```
PdfSignWidget (facade / class chính)
│
├── PdfRenderer            // bọc PDF.js: load document, render từng trang ra canvas
│     ├── load(url|ArrayBuffer)
│     ├── renderPage(n, scale)
│     └── events: 'page-rendered', 'scale-changed'
│
├── SignatureStore         // ⭐ NGUỒN SỰ THẬT: mảng bản ghi chữ ký (id, page, toạ độ,
│                          //    displayMode, signatureUrl, textContent). TÁCH RỜI DOM.
│
├── PageLayerManager       // mỗi trang = { canvas + overlay div } chồng khít lên nhau
│                          //    + virtualization (mount/unmount trang theo viewport)
│
├── SignatureLayer         // lớp overlay chứa các chữ ký (absolute, trên canvas)
│     └── DraggableSignature[]   // VIEW của 1 bản ghi store: drag + resize + delete
│
├── CoordinateMapper       // ⭐ quy đổi CSS-pixel ↔ PDF-point (lõi chính xác)
│
├── SignaturePalette       // (tùy chọn) danh sách ảnh chữ ký để kéo vào
│
└── SignatureExporter      // đọc TỪ SignatureStore (KHÔNG đọc từ DOM) → JSON output
```

### 3.1. Mô hình DOM cho mỗi trang
```
.psw-page (position: relative; width = viewport.width; height = viewport.height)
 ├── <canvas class="psw-canvas">      // PDF.js render vào đây (backing store nhân DPR)
 └── .psw-overlay (position:absolute; inset:0)   // chứa chữ ký, nhận sự kiện chuột
       └── .psw-signature (position:absolute; left/top/width/height theo CSS px)
             ├── <img src=signatureUrl>
             ├── .psw-handle (8 chấm resize)
             └── .psw-delete (nút xóa)
```
> Quan trọng: **CSS size của `.psw-page` luôn = `viewport.width/height` (ở scale hiện tại)**, còn để nét thì set `canvas.width = viewport.width * DPR` và scale context. Mọi tính toán vị trí chữ ký dùng **CSS pixel**, không dùng pixel backing store.

### 3.2. ⭐ SignatureStore — nguồn sự thật, tách rời DOM (nền tảng để fix bug trang xa nhau)
Đây là quyết định kiến trúc **bắt buộc** để tránh bug mất chữ ký ở tài liệu lớn (mục 11.1):

- Mỗi chữ ký là một **bản ghi trong store**, lưu **toạ độ ở dạng PDF-point hoặc normalized** (KHÔNG lưu cứng CSS px, KHÔNG phụ thuộc element đang render).
- `DraggableSignature` (DOM) chỉ là **"view"** dựng lại từ bản ghi store khi trang được mount; khi trang bị virtualization gỡ khỏi DOM thì **element mất nhưng bản ghi vẫn còn**.
- Khi drag/resize → cập nhật ngược lại store (qua `CoordinateMapper`).
- `SignatureExporter` **luôn đọc từ store**, không bao giờ quét DOM → trang nào cũng xuất đủ, kể cả trang đang không hiển thị.

```ts
type SignatureRecord = {
  id: string;
  page: number;                 // 1-based
  displayMode: 'image' | 'text' | 'imageText' | 'invisible';
  signatureUrl: string | null;  // null nếu text-only/invisible
  textContent: string | null;   // null nếu image-only/invisible
  // toạ độ lưu độc lập với render (chuẩn hoá 0..1, gốc trên-trái)
  rect: { x: number; y: number; width: number; height: number } | null; // null nếu invisible
};
// SignatureStore = Map<id, SignatureRecord> — đây là state duy nhất cần serialize.
```

---

## 4. ⭐ Hệ tọa độ — phần lõi & dễ sai nhất

Đây là phần quyết định độ chính xác của output. Có 3 hệ tọa độ:

1. **Screen/CSS pixel** — vị trí element overlay (`left/top/width/height`), gốc trên-trái, đơn vị px, **phụ thuộc scale zoom**.
2. **Device pixel** — pixel thật của canvas (nhân `devicePixelRatio`). Chỉ để render cho nét, **không** dùng để tính tọa độ.
3. **PDF point** — đơn vị PDF (1pt = 1/72 inch), **gốc dưới-trái**, trục y hướng lên, **không phụ thuộc zoom**. Đây là hệ backend cần.

### 4.1. Công cụ PDF.js cung cấp
```ts
const viewport = page.getViewport({ scale }); // scale ở mức CSS (chưa nhân DPR)
viewport.width / viewport.height              // kích thước trang ở CSS px
viewport.convertToPdfPoint(x, y)              // [CSS px, gốc trên-trái] → [PDF pt, gốc dưới-trái]
viewport.convertToViewportPoint(x, y)         // chiều ngược lại
```
`convertToPdfPoint` đã bao gồm cả phép **xoay trang (rotation)**, nên dùng nó là an toàn nhất.

### 4.2. Thuật toán xuất tọa độ một chữ ký
Cho box chữ ký trên overlay: góc trên-trái `(cssX, cssY)`, kích thước `(cssW, cssH)` (đều là CSS px ở scale hiện tại).

```ts
function exportRect(viewport, cssX, cssY, cssW, cssH) {
  // 2 góc đối của box trong toạ độ CSS (gốc trên-trái)
  const [ax, ay] = viewport.convertToPdfPoint(cssX, cssY);           // → góc PDF "phía trên"
  const [bx, by] = viewport.convertToPdfPoint(cssX + cssW, cssY + cssH); // → góc PDF "phía dưới"

  // PDF gốc dưới-trái nên y bị lật → chuẩn hoá min/max
  const llx = Math.min(ax, bx);
  const lly = Math.min(ay, by);
  const urx = Math.max(ax, bx);
  const ury = Math.max(ay, by);

  return {
    x: llx,                 // lower-left X (chuẩn PDF / iText / PDFBox)
    y: lly,                 // lower-left Y
    width:  urx - llx,
    height: ury - lly,
  };
}
```

> **Vì đã chia ở `convertToPdfPoint` theo `scale`, kết quả `x/y/width/height` KHÔNG đổi dù người dùng zoom to/nhỏ.** Đó là điều ta muốn.

### 4.3. Xử lý DPR khi render (để chữ ký không lệch)
```ts
const dpr = window.devicePixelRatio || 1;
const viewport = page.getViewport({ scale });        // viewport "CSS"

canvas.width  = Math.floor(viewport.width  * dpr);   // backing store nét
canvas.height = Math.floor(viewport.height * dpr);
canvas.style.width  = `${viewport.width}px`;          // CSS size = viewport CSS
canvas.style.height = `${viewport.height}px`;

const ctx = canvas.getContext('2d');
await page.render({
  canvasContext: ctx,
  viewport,
  transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined, // scale context theo DPR
}).promise;
```
Overlay (`.psw-page`) đặt `width/height = viewport.width/height` (CSS) → trùng khít canvas. Tính tọa độ chữ ký dùng `viewport` CSS này.

### 4.4. Đề xuất output đa định dạng (an toàn cho mọi backend)
Ngoài `pdfRect` (gốc dưới-trái, chuẩn PDF), nên kèm **toạ độ chuẩn hoá 0..1** (gốc trên-trái) để backend nào cũng đặt lại được bất kể scale render của họ:
```ts
normalized = {
  x: cssX / viewport.width,                 // gốc trên-trái
  y: cssY / viewport.height,
  width:  cssW / viewport.width,
  height: cssH / viewport.height,
};
```
> Làm rõ với team backend (VNPT thường theo kiểu iText): **dùng `pdfRect` (lower-left) hay `normalized` (top-left)?** Để tránh ký lệch trang, cung cấp cả hai và 1 cờ `origin` trong config.

---

## 5. Thiết kế API public

### 5.1. Khởi tạo
```ts
import { PdfSignWidget } from 'pdf-sign-widget';

const widget = new PdfSignWidget({
  container: document.getElementById('viewer'),  // phần tử mount
  document: 'https://.../phu-luc-9b.pdf',         // url | ArrayBuffer | Uint8Array
  workerSrc: '/pdf.worker.min.mjs',               // tùy chọn, để chủ động version
  scale: 1.25,                                     // zoom mặc định
  pageGap: 16,                                     // khoảng cách giữa các trang
  signatures: [                                    // (tùy chọn) palette ảnh chữ ký
    { id: 'sig-1', url: 'https://.../chuky.png', label: 'Chữ ký 1' },
  ],
  output: { origin: 'pdf' },                       // 'pdf' (lower-left) | 'topLeft'
});

await widget.load();
```

### 5.2. Thao tác
```ts
// Thêm chữ ký programmatic (vd: sau khi chọn "Add image")
const item = widget.addSignature({
  imageUrl: 'https://.../chuky.png',
  page: 1,
  // vị trí ban đầu (CSS px hoặc bỏ trống → giữa màn hình)
  rect: { x: 80, y: 520, width: 150, height: 60 },
});

widget.removeSignature(item.id);
widget.setScale(1.5);             // zoom; chữ ký tự giữ đúng vị trí PDF
widget.goToPage(2);
widget.clear();                   // xóa hết chữ ký
```

### 5.3. Lấy kết quả & sự kiện
```ts
// Lấy dữ liệu bất kỳ lúc nào
const result = widget.getResult();

// Hoặc lắng nghe
widget.on('change',  (result) => { /* mỗi khi drag/resize/add/remove */ });
widget.on('sign',    (result) => { /* khi bấm nút "Ký số" */ });
widget.on('ready',   () => {});
widget.on('error',   (err) => {});

// Hủy & dọn dẹp (rất quan trọng với PDF.js: destroy worker + document)
widget.destroy();
```

### 5.4. Tích hợp nút "Ký số" / "Thoát"
Lib **không** vẽ sẵn 2 nút này (để host tự đặt theo UI). Host gọi:
```ts
btnSign.onclick = () => {
  const payload = widget.getResult();
  api.signDocument(payload);   // gửi backend ký PKI
};
```

---

## 6. Định dạng dữ liệu đầu ra (Output Schema)

Output là một **list** — mỗi phần tử là một vị trí ký. Mỗi phần tử có đủ `page`, `x`, `y`, `width`, `height`, `signatureUrl`, `textContent`, kèm `displayMode` để phân biệt chế độ hiển thị.

```jsonc
{
  "documentUrl": "https://.../phu-luc-9b.pdf",
  "scaleAtCapture": 1.25,
  "signatures": [
    // (1) Chữ ký ẢNH bình thường — trang 1
    {
      "id": "sig-1",
      "page": 1,                                   // 1-based
      "displayMode": "image",                      // 'image'|'text'|'imageText'|'invisible'
      "visible": true,
      "signatureUrl": "https://.../chuky.png",     // null nếu text-only / invisible
      "textContent": null,                         // null nếu image-only / invisible
      "rotation": 0,
      "pageSize": { "width": 595.32, "height": 841.92 },   // PDF point
      "pdfRect":    { "x": 120.5, "y": 180.2, "width": 150, "height": 60 }, // gốc dưới-trái (iText/VNPT)
      "normalized": { "x": 0.2025, "y": 0.2392, "width": 0.252, "height": 0.0713 } // 0..1, gốc trên-trái
    },

    // (2) Chữ ký ẢNH + TEXT (tên người ký + ngày) — trang 1, vị trí khác
    {
      "id": "sig-2",
      "page": 1,
      "displayMode": "imageText",
      "visible": true,
      "signatureUrl": "https://.../chuky.png",
      "textContent": "Nguyễn Thị Thu Thùy\n10/10/2024",
      "rotation": 0,
      "pageSize": { "width": 595.32, "height": 841.92 },
      "pdfRect":    { "x": 360.0, "y": 95.0, "width": 170, "height": 70 },
      "normalized": { "x": 0.6047, "y": 0.8021, "width": 0.2855, "height": 0.0831 }
    },

    // (3) Chữ ký VÔ HÌNH — trang 100: vẫn ký nhưng KHÔNG hiển thị gì
    {
      "id": "sig-3",
      "page": 100,
      "displayMode": "invisible",
      "visible": false,
      "signatureUrl": null,
      "textContent": null,
      "rotation": 0,
      "pageSize": { "width": 595.32, "height": 841.92 },
      "pdfRect": null,        // hoặc rect rỗng [0,0,0,0] tùy yêu cầu backend
      "normalized": null
    }
  ]
}
```

> **Khuyến nghị:** Chốt với backend dùng `pdfRect` hay `normalized` ngay từ đầu. Nếu hệ ký số nhận `llx, lly, urx, ury`, suy ra: `urx = x + width`, `ury = y + height`.

### 6.1. Các chế độ hiển thị (`displayMode`)

| `displayMode` | Hiển thị | `signatureUrl` | `textContent` | `pdfRect` | Trường hợp dùng |
|---|---|---|---|---|---|
| `image` | Ảnh chữ ký | bắt buộc | null | bắt buộc | Như mẫu VNPT |
| `text` | Chỉ chữ (tên/ngày…) | null | bắt buộc | bắt buộc | Ký bằng text, không có ảnh |
| `imageText` | Ảnh + chữ | bắt buộc | bắt buộc | bắt buộc | Ảnh chữ ký kèm tên người ký/ngày |
| `invisible` | **Không hiển thị gì** | null | null | null | **Ký nhưng không muốn hiện hình ảnh** |

**Ký vô hình (`invisible`)** — luồng UX đề xuất:
- Người dùng thêm một "điểm ký vô hình" gắn vào `page` (không vẽ box, chỉ đánh dấu trang trong store), hoặc bật cờ "ẩn hình ảnh" trên một chữ ký đã đặt.
- Trên overlay có thể hiện một **placeholder mờ** ("Ký vô hình – trang N") chỉ để người dùng biết đã đặt, **nhưng placeholder này KHÔNG xuất ra rect**.
- Output: `visible:false`, `displayMode:'invisible'`, `signatureUrl/textContent/pdfRect = null`. Backend tạo signature field không có appearance (Rect rỗng) hoặc đặt cờ Hidden.
- API: `widget.addSignature({ page: 100, displayMode: 'invisible' })` hoặc `widget.setVisible(id, false)`.

---

## 7. Tính năng UI/UX

- **Kéo–thả từ palette**: HTML5 drag-and-drop hoặc Pointer Events; thả vào trang nào → gắn `page` đó, quy `clientX/clientY` về CSS px của trang.
- **Drag di chuyển**: giới hạn trong biên trang (clamp), snap nhẹ vào lề (tùy chọn).
- **Resize 8 handle**: giữ tỉ lệ ảnh chữ ký (Shift để tự do); min size để khỏi mất chữ ký.
- **Chọn / bỏ chọn**: viền xanh + handle như trong ảnh mẫu VNPT.
- **Xóa**: phím Delete hoặc nút ✕ trên chữ ký.
- **Zoom**: nút +/- và Ctrl+scroll; **re-render** và **giữ nguyên vị trí PDF của chữ ký** (lắng nghe `scalechanging`).
- **Multi-page scroll**: render lazy bằng `IntersectionObserver` cho tài liệu nhiều trang.
- **(Tùy chọn) Rotate**: nếu trang xoay, `convertToPdfPoint` tự xử lý — chỉ cần render lại theo `rotationchanging`.

---

## 8. Cấu trúc thư mục đề xuất

```
pdf-sign-widget/
├── src/
│   ├── index.ts                 // export public API
│   ├── PdfSignWidget.ts         // facade
│   ├── core/
│   │   ├── PdfRenderer.ts
│   │   ├── PageLayerManager.ts
│   │   ├── CoordinateMapper.ts  // ⭐ chỉ ở đây mới quy đổi toạ độ
│   │   └── SignatureExporter.ts
│   ├── ui/
│   │   ├── SignatureLayer.ts
│   │   ├── DraggableSignature.ts
│   │   └── SignaturePalette.ts
│   ├── types.ts                 // OutputSchema, Options, Events
│   └── styles.css
├── adapters/                    // wrapper tùy chọn
│   ├── react/PdfSignWidget.tsx
│   └── vue/PdfSignWidget.vue
├── examples/
│   ├── vanilla/index.html
│   └── react/App.tsx
├── tests/
│   └── coordinate-mapper.test.ts
├── package.json
├── tsconfig.json
└── vite.config.ts               // lib mode, external: ['pdfjs-dist']
```

---

## 9. Build & đóng gói thư viện

```ts
// vite.config.ts (lib mode)
export default defineConfig({
  build: {
    lib: {
      entry: 'src/index.ts',
      name: 'PdfSignWidget',
      formats: ['es', 'umd'],
      fileName: (f) => `pdf-sign-widget.${f}.js`,
    },
    rollupOptions: {
      external: ['pdfjs-dist'],            // host tự cài để kiểm soát version
      output: { globals: { 'pdfjs-dist': 'pdfjsLib' } },
    },
  },
});
```
`package.json` chính:
```jsonc
{
  "type": "module",
  "main": "dist/pdf-sign-widget.umd.js",
  "module": "dist/pdf-sign-widget.es.js",
  "types": "dist/index.d.ts",
  "exports": {
    ".": { "import": "./dist/pdf-sign-widget.es.js", "require": "./dist/pdf-sign-widget.umd.js" },
    "./style.css": "./dist/style.css"
  },
  "peerDependencies": { "pdfjs-dist": ">=5 <7" }
}
```

---

## 10. Hướng dẫn cấu hình & tích hợp theo môi trường

> Sau khi build xong lib, đây là tài liệu để team FE tích hợp. `pdfjs-dist` là **peer dependency** nên host phải tự cài và **tự cấu hình 3 thứ**: (1) worker, (2) cMaps, (3) standard fonts. Phần lớn lỗi tích hợp đến từ 3 mục này.

### 10.0. Yêu cầu chung & cài đặt (mọi môi trường đều cần)

**1) Cài package:**
```bash
npm i pdf-sign-widget pdfjs-dist
# pdfjs-dist phải nằm trong khoảng peerDependencies: >=5 <7
```

**2) Ba asset của PDF.js (đường dẫn trong package, bản hiện tại):**
| Asset | Đường dẫn trong `pdfjs-dist` | Option | Khi nào cần |
|---|---|---|---|
| Worker | `pdfjs-dist/build/pdf.worker.min.mjs` | `GlobalWorkerOptions.workerSrc` | **Luôn luôn** |
| cMaps | `pdfjs-dist/cmaps/` | `cMapUrl` + `cMapPacked: true` | PDF có font CID/CJK, mã ký tự đặc biệt |
| Standard fonts | `pdfjs-dist/standard_fonts/` | `standardFontDataUrl` | PDF dùng font chuẩn (Helvetica…) không nhúng |

> ⚠️ Với tài liệu tiếng Việt/hành chính (như mẫu VNPT) **rất nên** cấu hình cả `cMapUrl` và `standardFontDataUrl`, nếu không sẽ gặp cảnh báo *"The CMap baseUrl parameter must be specified"* và chữ có thể hiển thị sai/trắng.

**3) Lib cho phép truyền thẳng các đường dẫn này qua option** (khuyến nghị thiết kế API):
```ts
new PdfSignWidget({
  container, document: url,
  workerSrc: '/pdf.worker.min.mjs',          // (1)
  cMapUrl: '/cmaps/', cMapPacked: true,       // (2)
  standardFontDataUrl: '/standard_fonts/',    // (3)
});
```

**4) Import CSS của lib một lần:**
```ts
import 'pdf-sign-widget/style.css';
```

**5) Bảo mật (CSP):** nếu app bật Content-Security-Policy, cần cho phép worker: thêm `worker-src 'self' blob:` (PDF.js tạo worker từ blob). Nếu dùng CDN cho worker thì thêm domain CDN vào `script-src`/`worker-src`.

---

### 10.1. Vanilla JS / HTML thuần (CDN, không cần build)
```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/pdf-sign-widget/dist/style.css">
<div id="viewer" style="height:80vh"></div>
<button id="sign">Ký số</button>

<script type="module">
  import * as pdfjsLib from 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6/build/pdf.min.mjs';
  import { PdfSignWidget } from 'https://cdn.jsdelivr.net/npm/pdf-sign-widget/dist/pdf-sign-widget.es.js';

  const V = pdfjsLib.version; // luôn đồng bộ version worker/cmaps theo version đang dùng
  const widget = new PdfSignWidget({
    container: document.getElementById('viewer'),
    document: '/phu-luc-9b.pdf',
    workerSrc: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${V}/build/pdf.worker.min.mjs`,
    cMapUrl: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${V}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${V}/standard_fonts/`,
  });
  await widget.load();
  widget.addSignature({ imageUrl: '/chuky.png', page: 1 });

  document.getElementById('sign').onclick = async () => {
    const res = await fetch('/api/sign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(widget.getResult()),
    });
  };
</script>
```

---

### 10.2. Vite (React / Vue / Vanilla)
Vite hiểu `new URL(..., import.meta.url)` nên worker tự được bundle. cMaps/fonts copy vào `public/` hoặc dùng plugin copy.
```ts
// pdfjs.config.ts — chạy 1 lần ở entry
import * as pdfjsLib from 'pdfjs-dist';
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url,
).toString();
```
```ts
// vite.config.ts — copy cmaps & standard_fonts ra public khi build
import { viteStaticCopy } from 'vite-plugin-static-copy';
export default defineConfig({
  plugins: [viteStaticCopy({ targets: [
    { src: 'node_modules/pdfjs-dist/cmaps/*',          dest: 'cmaps' },
    { src: 'node_modules/pdfjs-dist/standard_fonts/*', dest: 'standard_fonts' },
  ]})],
});
// → dùng cMapUrl: '/cmaps/', standardFontDataUrl: '/standard_fonts/'
```

---

### 10.3. Webpack 5 (CRA tùy biến / app webpack)
Webpack 5 hỗ trợ `new URL(import.meta.url)` cho worker. Copy asset bằng `CopyWebpackPlugin`:
```js
// webpack.config.js
const CopyPlugin = require('copy-webpack-plugin');
const pdfjsDist = require('path').dirname(require.resolve('pdfjs-dist/package.json'));
module.exports = {
  plugins: [ new CopyPlugin({ patterns: [
    { from: `${pdfjsDist}/cmaps/`,          to: 'cmaps/' },
    { from: `${pdfjsDist}/standard_fonts/`, to: 'standard_fonts/' },
  ]}) ],
};
```
> Nếu bundler **không** xử lý được `new URL(...)` (webpack cũ), dùng bản `pdfjs-dist/legacy/build/...` và set `workerSrc` trỏ tới file đã copy/CDN.

---

### 10.4. React (CRA / Vite)
Bọc bằng một component, **nhớ `destroy()` khi unmount** để dọn worker:
```tsx
import { useEffect, useRef } from 'react';
import { PdfSignWidget } from 'pdf-sign-widget';
import 'pdf-sign-widget/style.css';

export function PdfSigner({ url, onResult }: { url: string; onResult: (r:any)=>void }) {
  const ref = useRef<HTMLDivElement>(null);
  const widgetRef = useRef<PdfSignWidget>();

  useEffect(() => {
    const w = new PdfSignWidget({
      container: ref.current!, document: url,
      cMapUrl: '/cmaps/', cMapPacked: true, standardFontDataUrl: '/standard_fonts/',
    });
    widgetRef.current = w;
    w.on('change', onResult);
    w.load();
    return () => w.destroy();   // ⭐ tránh rò worker khi React StrictMode mount 2 lần / route change
  }, [url]);

  return <div ref={ref} style={{ height: '80vh' }} />;
}
```
> Nếu dùng **react-rnd** cho phần kéo/resize ở bản adapter React thì cài thêm; bản core không cần.

---

### 10.5. Vue 3
```vue
<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue';
import { PdfSignWidget } from 'pdf-sign-widget';
import 'pdf-sign-widget/style.css';

const el = ref<HTMLDivElement>();
let widget: PdfSignWidget;
const props = defineProps<{ url: string }>();
const emit = defineEmits<{ result: [any] }>();

onMounted(async () => {
  widget = new PdfSignWidget({
    container: el.value!, document: props.url,
    cMapUrl: '/cmaps/', cMapPacked: true, standardFontDataUrl: '/standard_fonts/',
  });
  widget.on('change', (r) => emit('result', r));
  await widget.load();
});
onBeforeUnmount(() => widget?.destroy());
</script>
<template><div ref="el" style="height:80vh"></div></template>
```

---

### 10.6. Angular
1. Cài `pdfjs-dist`. 2. Copy asset qua `angular.json`:
```jsonc
// angular.json → projects > architect > build > options > assets
"assets": [
  { "glob": "**/*", "input": "node_modules/pdfjs-dist/cmaps",          "output": "/cmaps" },
  { "glob": "**/*", "input": "node_modules/pdfjs-dist/standard_fonts", "output": "/standard_fonts" },
  { "glob": "pdf.worker.min.mjs", "input": "node_modules/pdfjs-dist/build", "output": "/" }
]
```
```ts
// component
import { Component, ElementRef, ViewChild, AfterViewInit, OnDestroy } from '@angular/core';
import { PdfSignWidget } from 'pdf-sign-widget';

@Component({ selector: 'app-pdf-signer', template: `<div #host style="height:80vh"></div>` })
export class PdfSignerComponent implements AfterViewInit, OnDestroy {
  @ViewChild('host', { static: true }) host!: ElementRef<HTMLDivElement>;
  private widget!: PdfSignWidget;
  ngAfterViewInit() {
    this.widget = new PdfSignWidget({
      container: this.host.nativeElement, document: this.url,
      workerSrc: '/pdf.worker.min.mjs',
      cMapUrl: '/cmaps/', cMapPacked: true, standardFontDataUrl: '/standard_fonts/',
    });
    this.widget.load();
  }
  ngOnDestroy() { this.widget?.destroy(); }
}
```
> Nhớ `import 'pdf-sign-widget/style.css';` trong `styles` của `angular.json` hoặc global styles.

---

### 10.7. Next.js (⚠️ SSR — phải chạy client-only)
PDF.js cần `window`/DOM nên **không render ở server**. Bắt buộc `ssr: false` + copy asset vào `public/`.
```tsx
// 1) script copy asset (postinstall hoặc prebuild)
//    node ./scripts/copy-pdfjs.mjs  → copy cmaps & standard_fonts vào /public
//    (dùng require.resolve('pdfjs-dist/package.json') để lấy đường dẫn)

// 2) component: tắt SSR
'use client';
import dynamic from 'next/dynamic';
const PdfSigner = dynamic(() => import('@/components/PdfSigner'), { ssr: false });
export default function Page() { return <PdfSigner url="/phu-luc-9b.pdf" />; }
```
```tsx
// components/PdfSigner.tsx  ('use client')
'use client';
import { useEffect, useRef } from 'react';
export default function PdfSigner({ url }: { url: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let widget: any;
    (async () => {
      const { PdfSignWidget } = await import('pdf-sign-widget'); // import động, tránh SSR
      await import('pdf-sign-widget/style.css');
      widget = new PdfSignWidget({
        container: ref.current!, document: url,
        cMapUrl: '/cmaps/', cMapPacked: true, standardFontDataUrl: '/standard_fonts/',
      });
      await widget.load();
    })();
    return () => widget?.destroy();
  }, [url]);
  return <div ref={ref} style={{ height: '80vh' }} />;
}
```
> Lỗi hay gặp: *"Can't resolve 'pdfjs-dist/build/pdf.worker.min.mjs'"* → để lib tự set worker qua `new URL(import.meta.url)` hoặc truyền `workerSrc: '/pdf.worker.min.mjs'` từ `public/`.

---

### 10.8. Nuxt 3 (SSR)
```vue
<!-- pages/sign.vue -->
<template><ClientOnly><PdfSignerClient :url="url" /></ClientOnly></template>
```
Đặt component thật trong `components/PdfSignerClient.client.vue` (hậu tố `.client` → chỉ chạy client). Copy cmaps/standard_fonts vào `public/` qua `nitro.publicAssets` hoặc script prebuild. Cấu hình widget giống mục 10.5.

---

### 10.9. Bảng tổng hợp cấu hình worker theo bundler
| Môi trường | Cách set worker | cMaps / fonts |
|---|---|---|
| Vite | `new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url)` | `vite-plugin-static-copy` → `/cmaps`, `/standard_fonts` |
| Webpack 5 | `new URL(...)` (tự bundle) | `CopyWebpackPlugin` |
| Next.js | `workerSrc` trỏ `/pdf.worker.min.mjs` trong `public/` | copy vào `public/`, dùng `ssr:false` |
| Nuxt 3 | tương tự Next, `.client.vue` | copy vào `public/` |
| Angular | copy `pdf.worker.min.mjs` qua `angular.json`, set `workerSrc` | copy qua `assets` |
| CDN / no-build | `workerSrc` = URL CDN (đồng bộ version) | `cMapUrl`/`standardFontDataUrl` = URL CDN |

---

### 10.10. Checklist tích hợp (giao cho team FE)
- [ ] Đã cài `pdfjs-dist` đúng version (peer dep) và `import 'pdf-sign-widget/style.css'`.
- [ ] `workerSrc` set đúng, version worker **trùng** version `pdfjs-dist` (không lỗi "API version does not match Worker").
- [ ] Đã cấu hình `cMapUrl` + `cMapPacked:true` + `standardFontDataUrl` (kiểm tra tài liệu tiếng Việt hiển thị đủ dấu).
- [ ] Với Next/Nuxt: component chạy **client-only** (`ssr:false` / `.client.vue` / `<ClientOnly>`).
- [ ] Gọi `widget.destroy()` khi unmount / đổi route.
- [ ] CSP (nếu có): cho phép `worker-src 'self' blob:`.
- [ ] Test lại bug trang xa nhau (mục 11.1) sau khi tích hợp trong app thật.

---

## 11. Các edge case & lưu ý

### 11.1. 🐞 BUG QUAN TRỌNG — Mất chữ ký ở tài liệu ≥30 trang (virtualization)

**Hiện tượng:** Để tiết kiệm bộ nhớ, khi tài liệu từ ~30 trang trở lên, preview chỉ **mount nội dung ~10 trang lân cận** quanh viewport; các trang xa bị **unmount khỏi DOM (kể cả overlay + ảnh chữ ký vừa thêm)**. Nếu lúc xuất kết quả mà đi **quét DOM**, các chữ ký ở trang đang không hiển thị sẽ **bị sót**. Ví dụ điển hình: 1 chữ ký ở **trang 1** và 1 chữ ký ở **trang 100** — đứng ở trang 100 thì trang 1 đã bị gỡ → export thiếu chữ ký trang 1.

**Nguyên nhân gốc:** trộn lẫn "state" với "view". DOM element chỉ tồn tại khi trang được render; không thể coi DOM là nguồn dữ liệu.

**Cách xử lý (bắt buộc):**
1. **`SignatureStore` là nguồn sự thật duy nhất** (mục 3.2). Mọi chữ ký nằm trong store, **độc lập với việc trang có đang render hay không**.
2. **`SignatureExporter` đọc 100% từ store**, **TUYỆT ĐỐI không quét DOM** (`querySelectorAll('.psw-signature')` là sai).
3. Toạ độ trong store lưu **normalized (0..1) hoặc PDF-point**, không lưu CSS px → không cần trang phải đang render mới tính được.
4. **Vòng đời mount/unmount theo store:**
   - Trang **mount lại** → đọc các bản ghi store có `page === n`, dựng lại `DraggableSignature` từ `rect` đã lưu (`convertToViewportPoint`).
   - Trang **unmount** → chỉ gỡ DOM, **giữ nguyên bản ghi store**.
   - Khi drag/resize → cập nhật `rect` trong store ngay (không đợi unmount).
5. **Khi bấm "Ký số":** không phụ thuộc trang đang xem; `widget.getResult()` luôn trả **đủ tất cả** chữ ký mọi trang.

**Test bắt buộc:** đặt chữ ký ở trang 1 và trang 100 trong tài liệu 120 trang → cuộn xuống cuối → `getResult()` phải trả về **đủ 2** phần tử với đúng `page`, `pdfRect`. (Xem checklist mục 13.)

> Quy tắc một câu: **"Đặt được là phải xuất được, dù trang đó có đang hiển thị hay không."**

### 11.2. Các lưu ý khác

- **Worker version lệch** → set `workerSrc` qua option, đồng bộ với `pdfjsLib.version`.
- **Ảnh chữ ký nền trong suốt (PNG)** → giữ alpha; nếu backend cần JPG thì xử lý phía backend.
- **Tài liệu có trang xoay (`/Rotate`)** → tin tưởng `convertToPdfPoint`, không tự cộng/trừ thủ công.
- **Zoom sau khi đặt chữ ký** → lưu vị trí dưới dạng **PDF point hoặc normalized**, khi re-render thì `convertToViewportPoint` lại để vẽ — KHÔNG lưu cứng CSS px.
- **DPR khác 1 (màn retina)** → tách "render viewport" và "CSS viewport" như mục 4.3.
- **Tài liệu lớn / nhiều trang** → render lazy, hủy render task khi cuộn nhanh (`renderTask.cancel()`); nhưng **state chữ ký không được phụ thuộc render task** (mục 11.1).
- **Ký vô hình** → bản ghi `invisible` vẫn nằm trong store và xuất ra bình thường dù không có DOM/rect.
- **Bảo mật**: tài liệu/ảnh chữ ký nên qua URL có token; lib chỉ cầm URL, không tự lưu.
- **Cleanup**: luôn gọi `widget.destroy()` để `pdfDocument.destroy()` + terminate worker, tránh rò bộ nhớ.

---

## 12. Lộ trình triển khai (milestones)

| Giai đoạn | Nội dung | Đầu ra |
|---|---|---|
| **M1 — Render** | Bọc PDF.js, render 1 trang ra canvas + DPR, zoom cơ bản | Xem được PDF trong container |
| **M2 — Multi-page** | Render nhiều trang, scroll, lazy load, chuyển trang | Cuộn xem cả tài liệu |
| **M3 — State + Overlay & Drag** | `SignatureStore` (nguồn sự thật), lớp overlay, thêm 1 ảnh chữ ký, kéo di chuyển | Đặt được chữ ký; state tách rời DOM |
| **M4 — Resize & Select** | 8 handle resize, chọn/bỏ chọn, xóa | UI giống mẫu VNPT |
| **M5 — ⭐ Coordinate export** | `CoordinateMapper` + `SignatureExporter` (đọc từ store), test kỹ | Output JSON `pdfRect`+`normalized` chính xác khi zoom/DPR/rotate |
| **M6 — Multi-sig & display modes** | Palette kéo–thả, nhiều chữ ký nhiều trang, `text`/`imageText`/`invisible` (ký vô hình) | Ký nhiều vị trí + ký không hiện ảnh |
| **M6b — ⭐ Virtualization-safe** | Mount/unmount theo store cho tài liệu ≥30 trang, test trang 1 + trang 100 | Không sót chữ ký dù trang ở xa nhau |
| **M7 — API & Events** | Hoàn thiện public API, sự kiện, options | API ổn định |
| **M7b — 🎬 Demo / Playground** | App demo có Inspector hiển thị live JSON + tài liệu mẫu (2/120/trang xoay) + mock backend | Nghiệm thu trực quan, sân test các case khó (xem mục 14) |
| **M8 — Đóng gói** | Build lib (esm+umd), types, examples, wrapper React/Vue | Publish nội bộ / npm |
| **M9 — (tùy chọn)** | Module `pdf-lib` nhúng chữ ký để preview "đã ký" | Xem trước tài liệu sau ký |

**Ưu tiên cao nhất: M5 và M6b.** M5 sai một li là ký lệch chỗ (test zoom 50/100/200%, DPR=2, trang `/Rotate 90`). M6b là chốt chặn cho bug mất chữ ký ở tài liệu ≥30 trang (mục 11.1) — quyết định ngay từ M3 rằng store là nguồn sự thật, không bao giờ đọc DOM khi export.

> 💡 **Nên dựng khung Demo (mục 14) sớm — ngay từ M3** — và phát triển song song. Inspector hiển thị live JSON chính là công cụ nghiệm thu nhanh nhất cho M5/M6b, thay vì đợi đến M7b mới làm.

---

## 13. Checklist kiểm thử (bắt buộc)

**Quy đổi tọa độ:**
- [ ] Đặt chữ ký rồi zoom in/out → `pdfRect` **không đổi**.
- [ ] Đặt ở 4 góc trang → `x,y,width,height` nằm đúng trong `[0, pageSize]`.
- [ ] Màn DPR=2 → tọa độ giống hệt màn DPR=1.
- [ ] Trang xoay 90°/180° → vị trí vẫn đúng khi backend đặt lại.
- [ ] `pdfRect.x + width ≤ pageSize.width`, `pdfRect.y + height ≤ pageSize.height`.
- [ ] `normalized` ∈ [0,1] và khớp khi backend render ở scale khác.

**Nhiều vị trí & chế độ hiển thị:**
- [ ] Đặt 3 chữ ký ở 3 trang khác nhau → output list có **đủ 3** phần tử, đúng `page`.
- [ ] `displayMode: 'imageText'` → output có cả `signatureUrl` và `textContent`.
- [ ] **Ký vô hình** → output có `visible:false`, `displayMode:'invisible'`, `signatureUrl/textContent/pdfRect = null`.

**⭐ Virtualization (tài liệu ≥30 trang) — chống bug sót chữ ký:**
- [ ] Tài liệu 120 trang: đặt chữ ký ở **trang 1** và **trang 100**, cuộn xuống cuối → `getResult()` trả **đủ 2** phần tử.
- [ ] Trang chứa chữ ký bị unmount rồi mount lại → chữ ký **hiện lại đúng vị trí** (dựng từ store).
- [ ] Export khi đang ở trang giữa (không có chữ ký nào hiển thị trên màn) → vẫn **đủ tất cả** chữ ký.
- [ ] Drag chữ ký, scroll cho unmount, scroll lại → vị trí mới được **giữ đúng** (store đã cập nhật).

---

## 14. 🎬 Bước tạo Demo (Playground)

> Demo là deliverable bắt buộc: vừa để **nghiệm thu trực quan**, vừa là **sân test** cho các case khó (tọa độ, virtualization, ký vô hình), vừa là **tài liệu sống** cho team FE tích hợp. Nên dựng khung demo sớm từ M3.

### 14.1. Mục tiêu demo
- Chứng minh tất cả tính năng chạy đúng trên một app thật (không chỉ unit test).
- **Inspector hiển thị live JSON output** — soi tọa độ realtime mỗi lần drag/resize/add → nghiệm thu M5/M6b nhanh.
- Reproduce & chứng minh đã fix **bug trang xa nhau** (mục 11.1) ngay trên UI.
- Có thể deploy public cho stakeholder/QA xem mà không cần dựng môi trường.

### 14.2. Cấu trúc thư mục demo
```
demo/
├── index.html
├── main.ts                 // khởi tạo widget + bind toolbar + inspector
├── inspector.ts            // panel hiển thị live JSON + copy + đếm chữ ký/trang
├── mock-server.ts          // (tùy chọn) giả lập POST /api/sign, echo payload
├── assets/
│   ├── sample-2page.pdf     // tài liệu ngắn (giống Phụ lục 9B)
│   ├── sample-120page.pdf   // ⭐ tài liệu lớn để test virtualization (≥30 trang)
│   ├── sample-rotated.pdf   // có trang /Rotate 90 để test tọa độ khi xoay
│   ├── chuky-1.png          // ảnh chữ ký nền trong suốt
│   └── chuky-2.png
├── scripts/gen-samples.mjs  // sinh sample PDF bằng pdf-lib (xem 14.6)
└── vite.config.ts           // copy cmaps/standard_fonts + worker
```

### 14.3. Bố cục UI demo
```
┌──────────────────────────────────────────────┬───────────────────────┐
│  Toolbar: [Tài liệu ▾] [+Ảnh][+Text][+Vô hình]│  INSPECTOR            │
│           [Zoom -][100%][Zoom +] [Ký số]       │  ─ Live JSON output   │
├──────────────────────────────────────────────┤  (cập nhật realtime)  │
│                                                │  ─ Đếm chữ ký / trang │
│   Khung preview PDF (PdfSignWidget)            │  ─ [Copy JSON]        │
│   + overlay chữ ký kéo–thả                     │  ─ Toggle: hiện viền  │
│                                                │    + tọa độ realtime  │
├──────────────────────────────────────────────┤  ─ pdfRect / normalized│
│  Palette ảnh chữ ký (kéo vào trang)            │  ─ Payload "Ký số"    │
└──────────────────────────────────────────────┴───────────────────────┘
```

### 14.4. Kịch bản demo bắt buộc (gắn với checklist mục 13)
1. **Tọa độ ổn định khi zoom**: đặt 1 chữ ký → zoom 50/100/200% → quan sát `pdfRect` trong Inspector **không đổi**.
2. **⭐ Bug trang xa nhau**: chọn `sample-120page.pdf` → đặt chữ ký **trang 1** + **trang 100** → cuộn xuống cuối → bấm **Ký số** → payload phải có **đủ 2** phần tử. (Đây là demo "đinh" chứng minh kiến trúc store đúng.)
3. **Nhiều chế độ hiển thị**: lần lượt thêm `image`, `text`, `imageText`, `invisible` → Inspector hiện đúng `displayMode`, `signatureUrl`, `textContent`, `visible`.
4. **Ký vô hình**: thêm chữ ký vô hình ở 1 trang → trên overlay chỉ có placeholder mờ → output `visible:false`, `pdfRect:null`.
5. **Trang xoay**: mở `sample-rotated.pdf`, đặt chữ ký trên trang xoay → backend mock vẽ lại đúng vị trí (xác nhận `convertToPdfPoint` xử lý rotation).

### 14.5. Mock backend (`mock-server.ts`)
- Nhận `POST /api/sign` với payload `getResult()`, **echo lại** + log.
- (Nâng cao) Dùng **`pdf-lib`** vẽ ảnh/text chữ ký lên đúng `pdfRect` của từng trang → trả về **"PDF đã ký (preview)"** để **đối chiếu mắt thường** vị trí có khớp không. Đây là cách kiểm chứng tọa độ end-to-end thuyết phục nhất.
- Lưu ý: pdf-lib dùng gốc dưới-trái → đặt ảnh tại `(pdfRect.x, pdfRect.y)` với `width/height` là khớp trực tiếp, không cần lật trục.

### 14.6. Sinh tài liệu mẫu (`scripts/gen-samples.mjs`)
- `sample-120page.pdf`: vòng lặp `pdf-lib` tạo 120 trang A4, in số trang lớn ở giữa để dễ định vị khi demo.
- `sample-rotated.pdf`: tạo vài trang rồi set `page.setRotation(degrees(90))`.
- Chạy: `node demo/scripts/gen-samples.mjs` (chỉ chạy một lần, output vào `demo/assets/`).

### 14.7. Chạy demo
```jsonc
// package.json (root lib)
"scripts": {
  "demo": "vite demo",                 // dev server playground
  "demo:build": "vite build demo",     // build static để deploy
  "demo:gen": "node demo/scripts/gen-samples.mjs"
}
```
```bash
npm run demo:gen     # sinh sample PDF (lần đầu)
npm run demo         # mở playground ở localhost
```

### 14.8. (Tùy chọn) Deploy demo
- Static hosting: **GitHub Pages / Vercel / Netlify** từ `vite build demo`.
- ⚠️ Nhớ copy `cmaps/`, `standard_fonts/`, `pdf.worker.min.mjs` vào output (như mục 10.2) — demo deploy hay trắng trang vì thiếu 3 asset này.
- Đặt `base` đúng trong `vite.config.ts` nếu deploy lên sub-path (vd GitHub Pages: `base: '/pdf-sign-widget/'`).

### 14.9. Definition of Done cho demo
- [ ] Chạy được tất cả 5 kịch bản mục 14.4.
- [ ] Inspector cập nhật JSON realtime, có nút Copy.
- [ ] Demo virtualization (trang 1 + trang 100) cho payload đủ 2 phần tử.
- [ ] Mock backend vẽ lại chữ ký khớp vị trí (đối chiếu mắt thường).
- [ ] Deploy được bản static, mở lên không trắng trang (đủ worker/cmaps/fonts).

---
| Hệ | Gốc | Trục Y | Phụ thuộc zoom? | Dùng để |
|---|---|---|---|---|
| CSS pixel | trên-trái | xuống | Có | Vẽ overlay / drag-resize |
| Device pixel | trên-trái | xuống | Có (×DPR) | Chỉ render canvas cho nét |
| PDF point | dưới-trái | lên | Không | **Xuất cho backend ký** |
