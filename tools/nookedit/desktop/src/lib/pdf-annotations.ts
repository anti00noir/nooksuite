import type { PDFDocumentProxy, PageViewport } from 'pdfjs-dist';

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

export type AnnotationKind = 'note' | 'highlight';

/** The active pointer tool in the viewer. */
export type AnnotationTool = 'select' | 'note' | 'highlight';

/** An annotation read from the PDF, in PDF user space. */
export type PageAnnotation = {
  id: string;
  kind: AnnotationKind;
  /** Zero-based page index in the source PDF. */
  page: number;
  rects: PdfRect[];
  quads: PdfQuad[];
  contents: string;
  title: string;
  /** CSS color for the overlay. */
  color: string;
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
  contents: string;
  color: string;
};

/** An annotation after its source page has been mapped into the page plan. */
export type DisplayAnnotation = PageAnnotation & {
  /** Zero-based page index in the current plan. */
  page: number;
  entryKey?: string;
};

/** A note draft and the CSS box where its icon should appear. */
export type NoteDraftBox = {
  left: number;
  top: number;
  width: number;
  height: number;
};

const NOTE_COLOR = '#f2c14e';
const HIGHLIGHT_COLOR = '#ffd54a';

const MARKUP_TYPES = new Set([
  'Highlight',
  'Underline',
  'Squiggly',
  'StrikeOut',
]);

type AnnotationData = {
  id?: string;
  subtype?: string;
  rect?: number[];
  quadPoints?: ArrayLike<number>;
  contents?: string;
  contentsObj?: { str?: string };
  titleObj?: { str?: string };
  color?: ArrayLike<number> | null;
};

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

function cssColor(color: ArrayLike<number> | null | undefined): string {
  if (!color || color.length < 3) return NOTE_COLOR;
  const [red, green, blue] = Array.from(color);
  return `rgb(${Math.round(red)} ${Math.round(green)} ${Math.round(blue)})`;
}

function textOf(value: string | undefined): string {
  return typeof value === 'string' ? value : '';
}

/**
 * Collect notes and text-markup annotations from every page.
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
    for (const data of pageAnnotations) {
      const subtype = data.subtype;
      const isNote = subtype === 'Text';
      const isMarkup = !!subtype && MARKUP_TYPES.has(subtype);
      if (!isNote && !isMarkup) continue;

      const quads = isMarkup ? quadsFromData(data) : [];
      const rect = rectFromPdf(data.rect);
      const rects = quads.length > 0
        ? quads.map(quadToRect)
        : rect
          ? [rect]
          : [];

      if (rects.length === 0) continue;

      annotations.push({
        id: data.id ?? `${subtype}-${pageIndex}-${annotations.length}`,
        kind: isNote ? 'note' : 'highlight',
        page: pageIndex,
        rects,
        quads,
        contents: textOf(data.contentsObj?.str) || textOf(data.contents),
        title: textOf(data.titleObj?.str),
        color: isNote ? NOTE_COLOR : cssColor(data.color),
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
    contents: '',
    color: NOTE_COLOR,
  };
}

/**
 * Build a highlight draft from a drag in viewport space.
 *
 * Converting each corner separately keeps the quad correct on rotated pages.
 */
export function createHighlightDraft(
  id: string,
  entryKey: string,
  page: number,
  viewport: PageViewport,
  start: { x: number; y: number },
  end: { x: number; y: number },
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
    kind: 'highlight',
    rects: [quadToRect(quad)],
    quads: [quad],
    contents: '',
    color: HIGHLIGHT_COLOR,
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
