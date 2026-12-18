import type { PDFDocumentProxy, PageViewport } from 'pdfjs-dist';

import {
  DEFAULT_SIGNATURE_COLOR,
  parseSignatureMarker,
  signatureLabel,
  signaturePlacementSize,
  SIGNATURE_MARKER_TITLE,
  SIGNATURE_TITLE,
  type SignatureMarker,
  type SignatureSource,
} from './pdf-signatures';

export type PdfRect = [x: number, y: number, width: number, height: number];
export type PdfQuad = [
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  x4: number,
  y4: number,
];

/** Text markup annotations the viewer can create and display. */
export type MarkupKind = 'highlight' | 'underline' | 'strikeout' | 'squiggly';

export type AnnotationKind =
  | 'note'
  | MarkupKind
  | 'ink'
  | 'text'
  | 'signature';

/** A flat list of PDF-space x/y pairs for one ink stroke. */
export type PdfInkPath = number[];

/** The active pointer tool in the viewer. */
export type AnnotationTool = 'select' | AnnotationKind;

/** Default and allowed point sizes for free-text boxes. */
export const TEXT_FONT_SIZE = 12;
export const TEXT_FONT_SIZES = [8, 10, 12, 14, 18, 24, 36] as const;

/** Clamp a stored or typed size to something Helvetica can render legibly. */
export function normalizeTextFontSize(value: unknown): number {
  const size = Number(value);
  if (!Number.isFinite(size) || size <= 0) return TEXT_FONT_SIZE;
  return Math.min(72, Math.max(6, Math.round(size * 10) / 10));
}

/** An annotation read from the PDF, in PDF user space. */
export type PageAnnotation = {
  id: string;
  kind: AnnotationKind;
  /** Zero-based page index in the source PDF. */
  page: number;
  rects: PdfRect[];
  quads: PdfQuad[];
  inkLists: PdfInkPath[];
  contents: string;
  title: string;
  /** CSS color for the overlay. */
  color: string;
  /** Point size for free-text boxes; other kinds keep the default. */
  fontSize?: number;
  /** Source for a signature annotation (drawn image or typed name). */
  signature?: SignatureSource;
  /** Optional date stamp printed under a signature (YYYY-MM-DD). */
  signatureDate?: string;
  draft: boolean;
};

/** A new annotation that has not been written to the PDF yet. */
export type AnnotationDraft = {
  id: string;
  /** Plan entry key, so the annotation follows its page through reordering. */
  entryKey: string;
  /** Zero-based page index in the source PDF. */
  page: number;
  kind: AnnotationKind;
  rects: PdfRect[];
  quads: PdfQuad[];
  inkLists: PdfInkPath[];
  contents: string;
  color: string;
  /** Point size for free-text boxes. */
  fontSize?: number;
  /** Source for a signature draft. */
  signature?: SignatureSource;
  /** Optional date stamp for a signature draft. */
  signatureDate?: string;
};

/** An annotation after its source page has been mapped into the page plan. */
export type DisplayAnnotation = PageAnnotation & {
  /** Zero-based page index in the current plan. */
  page: number;
  entryKey?: string;
  /** True when the saved annotation has unsaved content changes. */
  edited?: boolean;
};

/** A note draft and the CSS box where its icon should appear. */
export type NoteDraftBox = {
  left: number;
  top: number;
  width: number;
  height: number;
};

const NOTE_COLOR = '#f2c14e';

/** Overlay color for ink strokes. */
export const INK_COLOR = '#c792ea';

/** Overlay text color for free-text boxes, matching PDF text on a white page. */
export const TEXT_COLOR = '#1f2227';

/** Overlay colors, one per text-markup kind. */
export const MARKUP_COLORS: Record<MarkupKind, string> = {
  highlight: '#ffd54a',
  underline: '#4a9eff',
  strikeout: '#ff6b6b',
  squiggly: '#3fcf8e',
};

export const ANNOTATION_LABELS: Record<AnnotationKind, string> = {
  note: 'Note',
  highlight: 'Highlight',
  underline: 'Underline',
  strikeout: 'Strikeout',
  squiggly: 'Squiggly',
  ink: 'Ink',
  text: 'Text box',
  signature: 'Signature',
};

/** PDF annotation subtype names, keyed by viewer kind. */
const KIND_TO_SUBTYPE: Record<AnnotationKind, string> = {
  note: 'Text',
  highlight: 'Highlight',
  underline: 'Underline',
  strikeout: 'StrikeOut',
  squiggly: 'Squiggly',
  ink: 'Ink',
  text: 'FreeText',
  signature: 'Stamp',
};

const SUBTYPE_TO_KIND: Record<string, AnnotationKind> = {
  Text: 'note',
  Highlight: 'highlight',
  Underline: 'underline',
  StrikeOut: 'strikeout',
  Squiggly: 'squiggly',
  Ink: 'ink',
  FreeText: 'text',
};

/**
 * True when the viewer paints this annotation subtype in its own overlay.
 *
 * The page canvas must skip these appearances, or a saved text box would draw
 * its text twice: once from the PDF appearance stream and once from the
 * overlay. Signatures are Stamp annotations and are handled separately because
 * other tools' stamps should keep rendering on the canvas.
 */
export function isOverlaySubtype(subtype: string | undefined): boolean {
  return !!subtype && SUBTYPE_TO_KIND[subtype] !== undefined;
}

export type AnnotationLike = {
  id?: string;
  subtype?: string;
  rect?: number[];
  quadPoints?: ArrayLike<number>;
  inkLists?: ArrayLike<ArrayLike<number>>;
  contents?: string;
  contentsObj?: { str?: string };
  titleObj?: { str?: string };
  color?: ArrayLike<number> | null;
  defaultAppearanceData?: { fontSize?: number };
};

type AnnotationData = AnnotationLike;

function rectFromPdf(rect: number[] | undefined): PdfRect | null {
  if (!rect || rect.length < 4) return null;
  const x = Math.min(rect[0], rect[2]);
  const y = Math.min(rect[1], rect[3]);
  const width = Math.abs(rect[2] - rect[0]);
  const height = Math.abs(rect[3] - rect[1]);
  if (width <= 0 || height <= 0) return null;
  return [x, y, width, height];
}

function quadToRect(quad: PdfQuad): PdfRect {
  const xs = [quad[0], quad[2], quad[4], quad[6]];
  const ys = [quad[1], quad[3], quad[5], quad[7]];
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return [x, y, Math.max(...xs) - x, Math.max(...ys) - y];
}

/** Axis-aligned bounds for each quad. */
export function quadsToRects(quads: PdfQuad[]): PdfRect[] {
  return quads.map(quadToRect);
}

function quadsFromData(data: AnnotationData): PdfQuad[] {
  const raw = data.quadPoints;
  if (!raw || raw.length < 8) return [];

  const quads: PdfQuad[] = [];
  for (let index = 0; index + 7 < raw.length; index += 8) {
    quads.push([
      Number(raw[index]),
      Number(raw[index + 1]),
      Number(raw[index + 2]),
      Number(raw[index + 3]),
      Number(raw[index + 4]),
      Number(raw[index + 5]),
      Number(raw[index + 6]),
      Number(raw[index + 7]),
    ]);
  }
  return quads;
}

function inkListsFromData(data: AnnotationData): PdfInkPath[] {
  const raw = data.inkLists;
  if (!raw) return [];

  const lists: PdfInkPath[] = [];
  for (const list of Array.from(raw)) {
    const values = Array.from(list, Number).filter(Number.isFinite);
    if (values.length >= 4) lists.push(values);
  }
  return lists;
}

/** Bounds of ink strokes, optionally expanded by stroke padding. */
function inkToRect(paths: PdfInkPath[], pad = 0): PdfRect | null {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const path of paths) {
    for (let index = 0; index + 1 < path.length; index += 2) {
      xs.push(path[index]);
      ys.push(path[index + 1]);
    }
  }
  if (xs.length === 0) return null;

  const left = Math.min(...xs) - pad;
  const top = Math.min(...ys) - pad;
  const right = Math.max(...xs) + pad;
  const bottom = Math.max(...ys) + pad;
  return [left, top, right - left, bottom - top];
}

function cssColor(
  color: ArrayLike<number> | null | undefined,
  fallback: string,
): string {
  if (!color || color.length < 3) return fallback;
  const [red, green, blue] = Array.from(color);
  return `rgb(${Math.round(red)} ${Math.round(green)} ${Math.round(blue)})`;
}

/** The PDF `/Subtype` name for an annotation kind. */
export function annotationSubtype(kind: AnnotationKind): string {
  return KIND_TO_SUBTYPE[kind];
}

/** Display label for an annotation kind. */
export function annotationLabel(kind: AnnotationKind): string {
  return ANNOTATION_LABELS[kind];
}

function textOf(value: string | undefined): string {
  return typeof value === 'string' ? value : '';
}

type SignatureMarkerCandidate = {
  marker: SignatureMarker;
  rect: PdfRect;
  used: boolean;
};

function signatureMarkerCandidates(
  annotations: AnnotationLike[],
): SignatureMarkerCandidate[] {
  const candidates: SignatureMarkerCandidate[] = [];
  for (const data of annotations) {
    if (data.subtype !== 'Stamp') continue;
    if (textOf(data.titleObj?.str) !== SIGNATURE_MARKER_TITLE) continue;
    const contents = textOf(data.contentsObj?.str) || textOf(data.contents);
    const marker = parseSignatureMarker(contents);
    const rect = rectFromPdf(data.rect);
    if (!marker || !rect) continue;
    candidates.push({ marker, rect, used: false });
  }
  return candidates;
}

function rectsClose(a: PdfRect, b: PdfRect, tolerance = 1.5): boolean {
  return a.every(
    (value, index) => Math.abs(value - b[index]) <= tolerance,
  );
}

function takeSignatureMarker(
  candidates: SignatureMarkerCandidate[],
  rect: PdfRect,
): SignatureMarkerCandidate | null {
  const match = candidates.find(
    (candidate) => !candidate.used && rectsClose(candidate.rect, rect),
  );
  if (!match) return null;
  match.used = true;
  return match;
}

/**
 * Pair visible signature stamps with the hidden marker holding their source.
 *
 * The marker's Rect mirrors the visible stamp and is updated with it, so a
 * geometry match survives page rebuilds where pdf.js annotation ids change.
 */
function pairPageSignatures(pageAnnotations: AnnotationLike[]) {
  const paired = new Map<
    AnnotationLike,
    { marker: SignatureMarker; rect: PdfRect }
  >();
  const candidates = signatureMarkerCandidates(pageAnnotations);

  for (const data of pageAnnotations) {
    if (data.subtype !== 'Stamp') continue;
    if (textOf(data.titleObj?.str) !== SIGNATURE_TITLE) continue;
    const rect = rectFromPdf(data.rect);
    if (!rect) continue;
    const candidate = takeSignatureMarker(candidates, rect);
    if (candidate) paired.set(data, { marker: candidate.marker, rect });
  }
  return paired;
}

/**
 * Ids pdf.js must not paint on the canvas because the viewer overlay owns them.
 *
 * Signatures are skipped only when paired with a valid marker, so stamps from
 * other tools stay visible on the canvas.
 */
export function overlayAnnotationIds(
  pageAnnotations: AnnotationLike[],
): Set<string> {
  const ids = new Set<string>();
  const signatures = pairPageSignatures(pageAnnotations);
  for (const data of pageAnnotations) {
    if (!data.id || !data.subtype) continue;
    if (isOverlaySubtype(data.subtype) || signatures.has(data)) {
      ids.add(data.id);
    }
  }
  return ids;
}

/**
 * Collect notes, text markup, ink, text boxes, and signatures from every page.
 *
 * The viewer draws these itself because it renders the page to a bare canvas;
 * pdf.js does not paint the annotation layer in that mode.
 */
export async function readPageAnnotations(
  pdf: PDFDocumentProxy,
): Promise<PageAnnotation[]> {
  const pages = await Promise.all(
    Array.from({ length: pdf.numPages }, (_, index) =>
      pdf.getPage(index + 1),
    ),
  );
  const perPage = await Promise.all(
    pages.map((page) => page.getAnnotations() as Promise<AnnotationData[]>),
  );

  const annotations: PageAnnotation[] = [];

  perPage.forEach((pageAnnotations, pageIndex) => {
    const signatures = pairPageSignatures(pageAnnotations);

    for (const data of pageAnnotations) {
      if (data.subtype === 'Stamp') {
        const paired = signatures.get(data);
        if (!paired) continue;

        annotations.push({
          id: paired.marker.id,
          kind: 'signature',
          page: pageIndex,
          rects: [paired.rect],
          quads: [],
          inkLists: [],
          contents: signatureLabel(paired.marker.source),
          title: '',
          color: paired.marker.color,
          fontSize: TEXT_FONT_SIZE,
          signature: paired.marker.source,
          ...(paired.marker.date
            ? { signatureDate: paired.marker.date }
            : {}),
          draft: false,
        });
        continue;
      }

      const subtype = data.subtype;
      const kind = subtype ? SUBTYPE_TO_KIND[subtype] : undefined;
      if (!kind) continue;

      const isNote = kind === 'note';
      const isInk = kind === 'ink';
      const isText = kind === 'text';
      // Signature stamps were handled above; the remaining kinds are notes,
      // ink, text boxes, and the four text-markup subtypes.
      const markupKind = kind as MarkupKind;
      const quads = isNote || isInk || isText ? [] : quadsFromData(data);
      const inkLists = isInk ? inkListsFromData(data) : [];
      const rect = rectFromPdf(data.rect);
      let rects: PdfRect[];
      if (quads.length > 0) {
        rects = quads.map(quadToRect);
      } else if (rect) {
        rects = [rect];
      } else if (isInk) {
        const fallback = inkToRect(inkLists, 3);
        rects = fallback ? [fallback] : [];
      } else {
        rects = [];
      }

      if (rects.length === 0) continue;

      annotations.push({
        id: data.id ?? `${subtype}-${pageIndex}-${annotations.length}`,
        kind,
        page: pageIndex,
        rects,
        quads,
        inkLists,
        contents: textOf(data.contentsObj?.str) || textOf(data.contents),
        title: textOf(data.titleObj?.str),
        color: isNote
          ? NOTE_COLOR
          : isText
            ? TEXT_COLOR
            : cssColor(
                data.color,
                isInk ? INK_COLOR : MARKUP_COLORS[markupKind],
              ),
        fontSize: isText
          ? normalizeTextFontSize(data.defaultAppearanceData?.fontSize)
          : TEXT_FONT_SIZE,
        draft: false,
      });
    }
  });

  return annotations;
}

/** Build a note draft at a PDF-space point. */
export function createNoteDraft(
  id: string,
  entryKey: string,
  page: number,
  point: [number, number],
): AnnotationDraft {
  const size = 20;
  return {
    id,
    entryKey,
    page,
    kind: 'note',
    rects: [[point[0], point[1], size, size]],
    quads: [],
    inkLists: [],
    contents: '',
    color: NOTE_COLOR,
  };
}

/**
 * Build a text-markup draft from a drag in viewport space.
 *
 * Converting each corner separately keeps the quad correct on rotated pages.
 */
export function createMarkupDraft(
  id: string,
  entryKey: string,
  page: number,
  viewport: PageViewport,
  start: { x: number; y: number },
  end: { x: number; y: number },
  kind: MarkupKind = 'highlight',
): AnnotationDraft {
  const topLeft = viewport.convertToPdfPoint(
    Math.min(start.x, end.x),
    Math.min(start.y, end.y),
  );
  const topRight = viewport.convertToPdfPoint(
    Math.max(start.x, end.x),
    Math.min(start.y, end.y),
  );
  const bottomLeft = viewport.convertToPdfPoint(
    Math.min(start.x, end.x),
    Math.max(start.y, end.y),
  );
  const bottomRight = viewport.convertToPdfPoint(
    Math.max(start.x, end.x),
    Math.max(start.y, end.y),
  );

  const quad: PdfQuad = [
    topLeft[0],
    topLeft[1],
    topRight[0],
    topRight[1],
    bottomLeft[0],
    bottomLeft[1],
    bottomRight[0],
    bottomRight[1],
  ];

  return {
    id,
    entryKey,
    page,
    kind,
    rects: [quadToRect(quad)],
    quads: [quad],
    inkLists: [],
    contents: '',
    color: MARKUP_COLORS[kind],
  };
}

/**
 * Build a free-text box draft from a drag in viewport space.
 *
 * The box is stored as an axis-aligned PDF rect, so a rotated page still gets
 * the rectangle that covers the dragged area.
 */
export function createTextDraft(
  id: string,
  entryKey: string,
  page: number,
  viewport: PageViewport,
  start: { x: number; y: number },
  end: { x: number; y: number },
  fontSize = TEXT_FONT_SIZE,
): AnnotationDraft {
  const topLeft = viewport.convertToPdfPoint(
    Math.min(start.x, end.x),
    Math.min(start.y, end.y),
  );
  const topRight = viewport.convertToPdfPoint(
    Math.max(start.x, end.x),
    Math.min(start.y, end.y),
  );
  const bottomLeft = viewport.convertToPdfPoint(
    Math.min(start.x, end.x),
    Math.max(start.y, end.y),
  );
  const bottomRight = viewport.convertToPdfPoint(
    Math.max(start.x, end.x),
    Math.max(start.y, end.y),
  );

  const rect = quadToRect([
    topLeft[0],
    topLeft[1],
    topRight[0],
    topRight[1],
    bottomLeft[0],
    bottomLeft[1],
    bottomRight[0],
    bottomRight[1],
  ]);

  return {
    id,
    entryKey,
    page,
    kind: 'text',
    rects: [rect],
    quads: [],
    inkLists: [],
    contents: '',
    color: TEXT_COLOR,
    fontSize: normalizeTextFontSize(fontSize),
  };
}

/** Build a signature draft centred on a PDF-space point. */
export function createSignatureDraft(
  id: string,
  entryKey: string,
  page: number,
  point: [number, number],
  source: SignatureSource,
  color = DEFAULT_SIGNATURE_COLOR,
  date?: string,
): AnnotationDraft {
  const size = signaturePlacementSize(source, date);
  return {
    id,
    entryKey,
    page,
    kind: 'signature',
    rects: [
      [
        point[0] - size.width / 2,
        point[1] - size.height / 2,
        size.width,
        size.height,
      ],
    ],
    quads: [],
    inkLists: [],
    contents: signatureLabel(source),
    color,
    signature: source,
    ...(date ? { signatureDate: date } : {}),
  };
}

/** Build an ink draft from a PDF-space flat x/y path. */
export function createInkDraft(
  id: string,
  entryKey: string,
  page: number,
  path: PdfInkPath,
): AnnotationDraft {
  const inkLists = [path];
  const rect = inkToRect(inkLists, 3) ?? [
    path[0] ?? 0,
    path[1] ?? 0,
    1,
    1,
  ];
  return {
    id,
    entryKey,
    page,
    kind: 'ink',
    rects: [rect],
    quads: [],
    inkLists,
    contents: '',
    color: INK_COLOR,
  };
}

/** Build a highlight draft; kept as a named shorthand for existing callers. */
export function createHighlightDraft(
  id: string,
  entryKey: string,
  page: number,
  viewport: PageViewport,
  start: { x: number; y: number },
  end: { x: number; y: number },
): AnnotationDraft {
  return createMarkupDraft(id, entryKey, page, viewport, start, end);
}

/** Move rects by a PDF-space delta. */
export function translateRects(
  rects: PdfRect[],
  dx: number,
  dy: number,
): PdfRect[] {
  return rects.map(([x, y, width, height]) => [x + dx, y + dy, width, height]);
}

/** Move quads by a PDF-space delta. */
export function translateQuads(
  quads: PdfQuad[],
  dx: number,
  dy: number,
): PdfQuad[] {
  return quads.map(
    (quad) =>
      [
        quad[0] + dx,
        quad[1] + dy,
        quad[2] + dx,
        quad[3] + dy,
        quad[4] + dx,
        quad[5] + dy,
        quad[6] + dx,
        quad[7] + dy,
      ] as PdfQuad,
  );
}

/** Move ink strokes by a PDF-space delta. */
export function translateInkLists(
  paths: PdfInkPath[],
  dx: number,
  dy: number,
): PdfInkPath[] {
  return paths.map((path) =>
    path.map((value, index) => value + (index % 2 === 0 ? dx : dy)),
  );
}

/** Convert an ink stroke to SVG points inside a rendered page. */
export function inkToViewportPoints(
  viewport: PageViewport,
  path: PdfInkPath,
): string {
  const points: string[] = [];
  for (let index = 0; index + 1 < path.length; index += 2) {
    const [x, y] = viewport.convertToViewportPoint(path[index], path[index + 1]);
    points.push(`${x},${y}`);
  }
  return points.join(' ');
}

/** Geometry in PDF space for a resized annotation. */
export type PdfGeometry = {
  rects: PdfRect[];
  quads: PdfQuad[];
};

/**
 * Scale quads about a viewport-space anchor.
 *
 * Each corner is converted to viewport space, scaled, and converted back, so
 * the result stays correct when the page is rotated. Text markup carries quads;
 * free-text boxes use `resizeRect` instead.
 */
export function resizeQuads(
  viewport: PageViewport,
  quads: PdfQuad[],
  anchor: { x: number; y: number },
  scaleX: number,
  scaleY: number,
): PdfGeometry {
  const resized = quads.map((quad) => {
    const values: number[] = [];
    for (let index = 0; index < 8; index += 2) {
      const [viewX, viewY] = viewport.convertToViewportPoint(
        quad[index],
        quad[index + 1],
      );
      const [pdfX, pdfY] = viewport.convertToPdfPoint(
        anchor.x + (viewX - anchor.x) * scaleX,
        anchor.y + (viewY - anchor.y) * scaleY,
      );
      values.push(pdfX, pdfY);
    }
    return values as PdfQuad;
  });

  return { rects: quadsToRects(resized), quads: resized };
}

/**
 * Scale an axis-aligned rect about a viewport-space anchor.
 *
 * Used for free-text boxes, which carry a single `Rect`. Page rotation is
 * limited to right angles, so converting the scaled viewport corners back
 * gives the matching PDF rect.
 */
export function resizeRect(
  viewport: PageViewport,
  rects: PdfRect[],
  anchor: { x: number; y: number },
  scaleX: number,
  scaleY: number,
): PdfGeometry {
  const rect = rects[0];
  if (!rect) return { rects, quads: [] };

  const box = rectToViewport(viewport, rect);
  const left = anchor.x + (box.left - anchor.x) * scaleX;
  const top = anchor.y + (box.top - anchor.y) * scaleY;
  const right = anchor.x + (box.left + box.width - anchor.x) * scaleX;
  const bottom = anchor.y + (box.top + box.height - anchor.y) * scaleY;

  const [x1, y1] = viewport.convertToPdfPoint(
    Math.min(left, right),
    Math.min(top, bottom),
  );
  const [x2, y2] = viewport.convertToPdfPoint(
    Math.max(left, right),
    Math.max(top, bottom),
  );

  return {
    rects: [
      [
        Math.min(x1, x2),
        Math.min(y1, y2),
        Math.abs(x2 - x1),
        Math.abs(y2 - y1),
      ],
    ],
    quads: [],
  };
}

/** Convert a PDF-space rect to CSS pixels inside a rendered page. */
export function rectToViewport(
  viewport: PageViewport,
  rect: PdfRect,
): NoteDraftBox {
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

/** Convert a PDF-space quad to SVG points inside a rendered page. */
export function quadToSvgPoints(
  viewport: PageViewport,
  quad: PdfQuad,
): string {
  // PDF quad points are top-left, top-right, bottom-left, bottom-right.
  // Walk the perimeter so the SVG polygon does not cross itself.
  const order = [0, 1, 3, 2];
  const points: string[] = [];
  for (const corner of order) {
    const [x, y] = viewport.convertToViewportPoint(
      quad[corner * 2],
      quad[corner * 2 + 1],
    );
    points.push(`${x},${y}`);
  }
  return points.join(' ');
}

export type ViewportLine = {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
};

function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

/**
 * A line across a quad at `position`, where 0 is the top edge and 1 the bottom.
 *
 * Underlines use the bottom edge and strikeouts use the middle; converting the
 * endpoints through the viewport keeps the line aligned on rotated pages.
 */
export function quadToViewportLine(
  viewport: PageViewport,
  quad: PdfQuad,
  position: number,
): ViewportLine {
  const leftX = lerp(quad[0], quad[4], position);
  const leftY = lerp(quad[1], quad[5], position);
  const rightX = lerp(quad[2], quad[6], position);
  const rightY = lerp(quad[3], quad[7], position);
  const [x1, y1] = viewport.convertToViewportPoint(leftX, leftY);
  const [x2, y2] = viewport.convertToViewportPoint(rightX, rightY);
  return { x1, y1, x2, y2 };
}

/** SVG points for a small wave along a viewport-space line. */
export function squigglyPoints(line: ViewportLine): string {
  const dx = line.x2 - line.x1;
  const dy = line.y2 - line.y1;
  const length = Math.hypot(dx, dy);
  if (length < 1) return `${line.x1},${line.y1} ${line.x2},${line.y2}`;

  const nx = -dy / length;
  const ny = dx / length;
  const amplitude = Math.min(3, Math.max(1.5, length / 40));
  const waves = Math.max(2, Math.round(length / 14));
  const steps = waves * 2;
  const points: string[] = [];

  for (let index = 0; index <= steps; index += 1) {
    const t = index / steps;
    const offset = Math.sin(t * Math.PI * 2 * waves) * amplitude;
    points.push(
      `${line.x1 + dx * t + nx * offset},${line.y1 + dy * t + ny * offset}`,
    );
  }

  return points.join(' ');
}

/** A stable color for a draft, in the PDF `/C` range. */
export function colorToRgb(color: string): [number, number, number] {
  const match = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (!match) return [1, 0.84, 0.31];
  const value = Number.parseInt(match[1], 16);
  return [
    ((value >> 16) & 0xff) / 255,
    ((value >> 8) & 0xff) / 255,
    (value & 0xff) / 255,
  ];
}
