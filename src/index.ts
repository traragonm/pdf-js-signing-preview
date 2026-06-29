import './styles.css';

export { PdfSignWidget } from './PdfSignWidget';
export { SignatureStore } from './core/SignatureStore';
export { CoordinateMapper } from './core/CoordinateMapper';
export { SignatureExporter } from './core/SignatureExporter';
export { PALETTE_MIME } from './ui/SignaturePalette';

export type { ViewportLike } from './core/CoordinateMapper';
export type {
  AddSignatureSpec,
  CssRect,
  DisplayMode,
  DocumentSource,
  ExportResult,
  NormalizedRect,
  Origin,
  PaletteItem,
  PdfRect,
  PdfSignWidgetOptions,
  SignatureOutput,
  SignatureRecord,
  WidgetEvent,
  WidgetEventMap,
} from './types';
