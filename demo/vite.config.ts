import { defineConfig } from 'vite';
import { viteStaticCopy } from 'vite-plugin-static-copy';

// Playground dev/build config. Imports the library straight from ../src so the
// demo runs without building dist first.
export default defineConfig({
  // Deploying to a sub-path (e.g. GitHub Pages)? set base: '/pdf-sign-widget/'.
  base: './',
  plugins: [
    viteStaticCopy({
      targets: [
        { src: '../node_modules/pdfjs-dist/cmaps/*', dest: 'cmaps' },
        { src: '../node_modules/pdfjs-dist/standard_fonts/*', dest: 'standard_fonts' },
      ],
    }),
  ],
  server: { open: true },
  build: { outDir: 'dist' },
});
