// Shared model for drawn, typed, and uploaded signatures.
//
// A signature is stored in the PDF as a regular Stamp annotation with an
// appearance stream (image XObject for drawn/uploaded, embedded Caveat text for
// typed). A hidden marker annotation keeps the source so NookEdit can reopen
// the signature as an editable annotation, just like text-edit markers do.
// Exports can flatten annotations into the page content on request.

import type { PageViewport } from 'pdfjs-dist';

import caveatFontUrl from '../assets/fonts/Caveat-Regular.ttf?url';

export type PdfRect = [x: number, y: number, width: number, height: number];

export type ImageSignatureSource = {
  type: 'image';
  /** PNG or JPEG data URL, normalised by the signature dialog. */
  dataUrl: string;
  width: number;
  height: number;
};

export type TypedSignatureSource = {
  type: 'typed';
  text: string;
  font: 'caveat';
  fontSize: number;
};

export type SignatureSource = ImageSignatureSource | TypedSignatureSource;

/** Marker written into the hidden Stamp that accompanies a signature. */
export type SignatureMarker = {
  nookedit: 'signature';
  id: string;
  source: SignatureSource;
  color: string;
  /** Optional date stamp printed under the signature (YYYY-MM-DD). */
  date?: string;
};

/** A reusable signature kept in the app config directory, not the library. */
export type SavedSignature = {
  id: string;
  name: string;
  source: SignatureSource;
  color: string;
  savedAt: string;
};

/** Annotation title for the visible signature. */
export const SIGNATURE_TITLE = 'NookEdit Signature';
/** Annotation title for the hidden source marker. */
export const SIGNATURE_MARKER_TITLE = 'NookEdit Signature Source';
export const DEFAULT_SIGNATURE_COLOR = '#1f2227';
export const SIGNATURE_COLORS = ['#1f2227', '#1c3f94', '#0f172a'] as const;
export const TYPED_SIGNATURE_FONT_SIZE = 36;
export const TYPED_SIGNATURE_FONT = 'caveat';
export const SIGNATURE_FONT_FAMILY = 'NookEdit Signature';
export const SIGNATURE_FONT_URL = caveatFontUrl;

/** Height in PDF points reserved for the date line under a signature. */
export const SIGNATURE_DATE_HEIGHT = 13;
export const SIGNATURE_DATE_FONT_SIZE = 9;
export const SIGNATURE_DATE_COLOR = '#4b5563';

const IMAGE_SIGNATURE_WIDTH = 144;
const IMAGE_SIGNATURE_MAX_HEIGHT = 90;
const MAX_IMAGE_DATA_URL_LENGTH = 4_500_000;

export function signatureNm(id: string): string {
  return `nookedit-signature-${id}`;
}

export function signatureMarkerNm(id: string): string {
  return `nookedit-signature-marker-${id}`;
}

/** Clean up a typed name before it becomes a signature. */
export function normalizeSignatureText(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, 120);
}

/** Today in local time as YYYY-MM-DD. */
export function todayIsoDate(now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function validSignatureDate(value: unknown): string | undefined {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? value
    : undefined;
}

function isImageDataUrl(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^data:image\/(png|jpeg|jpg);base64,[A-Za-z0-9+/=\s]+$/i.test(value) &&
    value.length <= MAX_IMAGE_DATA_URL_LENGTH
  );
}

export function isValidSignatureSource(value: unknown): value is SignatureSource {
  if (!value || typeof value !== 'object') return false;
  const source = value as Record<string, unknown>;
  if (source.type === 'image') {
    return (
      isImageDataUrl(source.dataUrl) &&
      typeof source.width === 'number' &&
      Number.isFinite(source.width) &&
      source.width > 0 &&
      source.width <= 4000 &&
      typeof source.height === 'number' &&
      Number.isFinite(source.height) &&
      source.height > 0 &&
      source.height <= 4000
    );
  }
  if (source.type === 'typed') {
    return (
      typeof source.text === 'string' &&
      normalizeSignatureText(source.text).length > 0 &&
      source.font === TYPED_SIGNATURE_FONT &&
      typeof source.fontSize === 'number' &&
      Number.isFinite(source.fontSize) &&
      source.fontSize >= 10 &&
      source.fontSize <= 96
    );
  }
  return false;
}

/** Keep only fields that belong in a signature source. */
export function cloneSignatureSource(source: SignatureSource): SignatureSource {
  if (source.type === 'image') {
    return {
      type: 'image',
      dataUrl: source.dataUrl,
      width: source.width,
      height: source.height,
    };
  }
  return {
    type: 'typed',
    text: normalizeSignatureText(source.text),
    font: TYPED_SIGNATURE_FONT,
    fontSize: Math.min(96, Math.max(10, Math.round(source.fontSize))),
  };
}

export function validSignatureColor(value: unknown): string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
    ? value
    : DEFAULT_SIGNATURE_COLOR;
}

export function signatureLabel(source: SignatureSource): string {
  if (source.type === 'typed') return normalizeSignatureText(source.text);
  return 'Signature image';
}

export function encodeSignatureMarker(marker: SignatureMarker): string {
  return JSON.stringify(marker);
}

/** Parse a hidden signature marker, rejecting anything malformed. */
export function parseSignatureMarker(text: string | undefined): SignatureMarker | null {
  if (!text || !text.startsWith('{')) return null;
  try {
    const value = JSON.parse(text) as Partial<SignatureMarker>;
    if (value.nookedit !== 'signature') return null;
    if (typeof value.id !== 'string' || value.id.length === 0 || value.id.length > 120) {
      return null;
    }
    if (!isValidSignatureSource(value.source)) return null;
    const date = validSignatureDate(value.date);
    return {
      nookedit: 'signature',
      id: value.id,
      source: cloneSignatureSource(value.source),
      color: validSignatureColor(value.color),
      ...(date ? { date } : {}),
    };
  } catch {
    return null;
  }
}

function decodeBase64(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',');
  if (comma === -1) throw new Error('The signature image is not a data URL.');
  const binary = atob(dataUrl.slice(comma + 1).replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/** Decode a signature image data URL into bytes for pdf-lib. */
export function signatureImageBytes(dataUrl: string): Uint8Array {
  return decodeBase64(dataUrl);
}

export function signatureImageKind(dataUrl: string): 'png' | 'jpg' {
  return /^data:image\/jpe?g/i.test(dataUrl) ? 'jpg' : 'png';
}

/**
 * Measure typed text at `fontSize` points.
 *
 * Falls back to a character-width estimate when there is no DOM canvas (for
 * example in a unit test), so placement sizes always stay finite.
 */
export function measureSignatureTextWidth(text: string, fontSize: number): number {
  const clean = normalizeSignatureText(text);
  if (!clean) return fontSize * 2;
  if (typeof document !== 'undefined') {
    try {
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      if (context) {
        context.font = `${fontSize}px "${SIGNATURE_FONT_FAMILY}", cursive`;
        const width = context.measureText(clean).width;
        if (Number.isFinite(width) && width > 0) return width;
      }
    } catch {
      // Fall through to the estimate.
    }
  }
  return clean.length * fontSize * 0.48;
}

/** The part of a signature rect that holds the image or typed name. */
export function signatureContentRect(rect: PdfRect, hasDate: boolean): PdfRect {
  if (!hasDate) return rect;
  const band = Math.min(SIGNATURE_DATE_HEIGHT + 2, rect[3] * 0.4);
  return [rect[0], rect[1] + band, rect[2], Math.max(1, rect[3] - band)];
}

/** The baseline position for the date line in PDF space. */
export function signatureDateBaseline(rect: PdfRect): number {
  const band = Math.min(SIGNATURE_DATE_HEIGHT + 2, rect[3] * 0.4);
  return rect[1] + Math.max(2, (band - SIGNATURE_DATE_FONT_SIZE) / 2 + 1);
}

/** Natural PDF-space size for a newly placed signature. */
export function signaturePlacementSize(
  source: SignatureSource,
  date?: string,
): { width: number; height: number } {
  let width: number;
  let height: number;

  if (source.type === 'image') {
    const aspect =
      source.width > 0 && source.height > 0
        ? source.width / source.height
        : 3;
    width = IMAGE_SIGNATURE_WIDTH;
    height = width / aspect;
    if (height > IMAGE_SIGNATURE_MAX_HEIGHT) {
      height = IMAGE_SIGNATURE_MAX_HEIGHT;
      width = height * aspect;
    }
    if (height < 18) {
      height = 18;
      width = Math.max(36, height * aspect);
    }
  } else {
    const size = Math.min(72, Math.max(18, Math.round(source.fontSize)));
    width = Math.max(48, Math.round(measureSignatureTextWidth(source.text, size)));
    height = Math.round(size * 1.3);
  }

  if (date) height += SIGNATURE_DATE_HEIGHT + 2;
  return {
    width: Math.round(width * 10) / 10,
    height: Math.round(height * 10) / 10,
  };
}

/** Convert a signature rect into a CSS box for a viewer viewport. */
export function signatureBox(
  viewport: PageViewport,
  rect: PdfRect,
): { left: number; top: number; width: number; height: number } {
  const [x1, y1] = viewport.convertToViewportPoint(rect[0], rect[1]);
  const [x2, y2] = viewport.convertToViewportPoint(
    rect[0] + rect[2],
    rect[1] + rect[3],
  );
  return {
    left: Math.min(x1, x2),
    top: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}
