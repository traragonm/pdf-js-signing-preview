import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';

// Library build config (Vite lib mode).
// `pdfjs-dist` is a peer dependency and is kept external so the host app
// controls its version (and the matching worker build).
export default defineConfig({
  build: {
    lib: {
      entry: 'src/index.ts',
      name: 'PdfSignWidget',
      formats: ['es', 'umd'],
      fileName: (f) => `pdf-sign-widget.${f}.js`,
    },
    rollupOptions: {
      // Externalize pdfjs and all its subpaths (worker, cmaps, fonts) so the
      // host bundler resolves them — never inline the 1.6MB worker.
      external: [/^pdfjs-dist(\/.*)?$/],
      output: {
        globals: { 'pdfjs-dist': 'pdfjsLib' },
        assetFileNames: 'pdf-sign-widget.[ext]',
      },
    },
    sourcemap: true,
  },
  plugins: [
    dts({
      include: ['src'],
      rollupTypes: true,
    }),
  ],
});
