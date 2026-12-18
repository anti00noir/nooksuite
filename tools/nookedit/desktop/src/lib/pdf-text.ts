import type { PDFPageProxy, PageViewport } from 'pdfjs-dist';

import type { PdfRect } from './pdf-annotations';

/**
 * A line of text the viewer can edit in place.
 *
 * Coordinates are PDF user space, so they stay correct on rotated pages. The
 * rect is the line's text area; the viewer covers it and redraws the
 * replacement at the same baseline and size.
 */
export type PdfTextLine = {
  /** Stable within one page load. */
  key: string;
  text: string;
  rect: PdfRect;
  /** Baseline origin, in PDF user space. */
  baseline: number;
  size: number;
  /** Width available before the replacement text starts shrinking. */
  width: number;
  color: string;
  background: string;
  /** Set when this line was already edited and redrawn in the PDF. */
  editId?: string;
  /** Text before the saved edit, when `editId` is set. */
  before?: string;
};

/**
 * A pending in-place text change.
 *
 * `rect` is the area to cover. It can grow wider than the source line when the
 * replacement text is longer, so a later edit covers the earlier redraw too.
 */
export type PdfTextEdit = {
  /** Marker id; matches the hidden Stamp written into the PDF. */
  id: string;
  /** Key of the line this edit came from, so the panel can find it again. */
  lineKey: string;
  /** Page-plan entry key, so the edit follows its page. */
  entryKey: string;
  /** Zero-based page index in the source PDF. */
  page: number;
  rect: PdfRect;
  baseline: number;
  size: number;
  width: number;
  before: string;
  text: string;
  color: string;
  background: string;
};

/**
 * Data carried in a hidden Stamp annotation.
 *
 * Stamp is used because pdf.js preserves its rect, exposes its contents, and
 * ignores it unless asked, while other viewers keep it hidden. It lets the
 * viewer recognise its own redraws after the PDF is reopened.
 */
export type TextEditMarker = {
  nookedit: 'text-edit';
  id: string;
  rect: PdfRect;
  baseline: number;
  size: number;
  width: number;
  before: string;
  text: string;
  color: string;
  background: string;
};

export const TEXT_EDIT_MARKER_TITLE = 'NookEdit';

const DEFAULT_TEXT_COLOR = '#111111';
const DEFAULT_BACKGROUND = '#ffffff';
const MIN_FONT_SIZE = 4;
const LINE_HEIGHT_FACTOR = 1.2;
const DESCENT_FACTOR = 0.25;

type AnnotationData = {
  subtype?: string;
  contents?: string;
  contentsObj?: { str?: string };
};

type TextRun = {
  text: string;
  x: number;
  baseline: number;
  width: number;
  size: number;
  endsLine: boolean;
};

type TextContentItem = {
  str: string;
  dir: string;
  transform: number[];
  width: number;
  hasEOL: boolean;
};

function textOf(value: string | undefined): string {
  return typeof value === 'string' ? value : '';
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function validRect(value: unknown): value is PdfRect {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every(isFiniteNumber) &&
    value[2] > 0 &&
    value[3] > 0
  );
}

function validColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

/** Serialize an edit marker for an annotation's `/Contents`. */
export function encodeTextEditMarker(marker: TextEditMarker): string {
  return JSON.stringify(marker);
}

/** Read a marker written by an earlier save, or null for unrelated stamps. */
export function parseTextEditMarker(
  contents: string | undefined,
): TextEditMarker | null {
  if (!contents) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  const value = parsed as Record<string, unknown>;
  if (value.nookedit !== 'text-edit') return null;
  if (typeof value.id !== 'string' || value.id.length === 0) return null;
  if (!validRect(value.rect)) return null;
  if (!isFiniteNumber(value.baseline) || !isFiniteNumber(value.size)) {
    return null;
  }
  if (!isFiniteNumber(value.width) || value.width <= 0) return null;
  if (typeof value.before !== 'string' || typeof value.text !== 'string') {
    return null;
  }

  return {
    nookedit: 'text-edit',
    id: value.id,
    rect: value.rect,
    baseline: value.baseline,
    size: Math.max(1, value.size),
    width: value.width,
    before: value.before,
    text: value.text,
    color: validColor(value.color) ? value.color : DEFAULT_TEXT_COLOR,
    background: validColor(value.background)
      ? value.background
      : DEFAULT_BACKGROUND,
  };
}

function markersOf(annotations: AnnotationData[]): TextEditMarker[] {
  const markers: TextEditMarker[] = [];
  for (const annotation of annotations) {
    if (annotation.subtype !== 'Stamp') continue;
    const marker = parseTextEditMarker(
      textOf(annotation.contentsObj?.str) || textOf(annotation.contents),
    );
    if (marker) markers.push(marker);
  }
  return markers;
}

function baselineMatches(a: number, b: number, size: number): boolean {
  return Math.abs(a - b) <= Math.max(0.75, size * 0.3);
}

function horizontalOverlap(a: PdfRect, b: PdfRect): boolean {
  return a[0] + a[2] > b[0] + 0.5 && a[0] < b[0] + b[2] - 0.5;
}

/** True when a saved edit's cover replaces this line of source text. */
function markerCoversLine(marker: TextEditMarker, line: PdfTextLine): boolean {
  return (
    baselineMatches(marker.baseline, line.baseline, marker.size) &&
    horizontalOverlap(marker.rect, line.rect)
  );
}

function runsOf(
  items: Array<TextContentItem | { type: string }>,
): TextRun[] {
  const runs: TextRun[] = [];

  for (const item of items) {
    if (!('str' in item) || !item.str.trim()) continue;
    if (item.dir !== 'ltr') continue;

    const [a, b, c, d, e, f] = item.transform.map(Number);
    if (![a, b, c, d, e, f].every(Number.isFinite)) continue;
    // Lines and columns are edited as horizontal runs. Rotated, mirrored, and
    // vertical text stays view-only so the redraw never lands sideways.
    if (a <= 0 || Math.abs(b) > 0.01 || Math.abs(c) > 0.01) continue;
    if (Math.abs(d - Math.hypot(a, b)) > 0.01) continue;

    runs.push({
      text: item.str,
      x: e,
      baseline: f,
      width: item.width,
      size: Math.hypot(a, b),
      endsLine: item.hasEOL,
    });
  }

  return runs;
}

function needsSpace(before: TextRun, after: TextRun): boolean {
  if (/\s$/.test(before.text) || /^\s/.test(after.text)) return false;
  return after.x - (before.x + before.width) > Math.min(before.size, after.size) * 0.15;
}

function lineFromRuns(runs: TextRun[], index: number): PdfTextLine {
  const first = runs[0];
  const size = Math.max(...runs.map((run) => run.size));
  const left = Math.min(...runs.map((run) => run.x));
  const right = Math.max(...runs.map((run) => run.x + run.width));
  const text = runs.reduce(
    (value, run, runIndex) =>
      `${value}${runIndex > 0 && needsSpace(runs[runIndex - 1], run) ? ' ' : ''}${run.text}`,
    '',
  );

  return {
    key: `text-${index}`,
    text,
    rect: [
      left,
      first.baseline - size * DESCENT_FACTOR,
      right - left,
      size * LINE_HEIGHT_FACTOR,
    ],
    baseline: first.baseline,
    size,
    width: right - left,
    color: DEFAULT_TEXT_COLOR,
    background: DEFAULT_BACKGROUND,
  };
}

function groupRuns(runs: TextRun[]): PdfTextLine[] {
  const lines: PdfTextLine[] = [];
  let current: TextRun[] = [];

  const flush = () => {
    if (current.length === 0) return;
    lines.push(lineFromRuns(current, lines.length));
    current = [];
  };

  for (const run of runs) {
    const last = current[current.length - 1];
    if (last && !baselineMatches(last.baseline, run.baseline, last.size)) {
      flush();
    } else if (
      last &&
      run.x - (last.x + last.width) >
        Math.max(last.size, run.size) * 1.6
    ) {
      // Keep separate columns or table cells as separate editable lines even
      // when they share a baseline.
      flush();
    }

    current.push(run);
    if (run.endsLine) flush();
  }
  flush();

  return lines;
}

/**
 * Read the editable text of one page, applying any edits saved earlier.
 *
 * Source lines hidden by a saved cover are dropped, then replaced by a single
 * editable line built from the marker. This keeps reopening a saved PDF from
 * showing both the covered original and the redraw.
 */
export async function readPageText(page: PDFPageProxy): Promise<PdfTextLine[]> {
  const [content, rawAnnotations] = await Promise.all([
    page.getTextContent(),
    page.getAnnotations(),
  ]);
  const annotations = rawAnnotations as unknown as AnnotationData[];
  const markers = markersOf(annotations);
  const lines = groupRuns(runsOf(content.items)).filter(
    (line) => !markers.some((marker) => markerCoversLine(marker, line)),
  );

  for (const marker of markers) {
    lines.push({
      key: `edit-${marker.id}`,
      text: marker.text,
      rect: marker.rect,
      baseline: marker.baseline,
      size: marker.size,
      width: marker.width,
      color: marker.color,
      background: marker.background,
      editId: marker.id,
      before: marker.before,
    });
  }

  return lines.sort(
    (a, b) => b.baseline - a.baseline || a.rect[0] - b.rect[0],
  );
}

/**
 * Overlay pending text edits on lines read from the page.
 *
 * Source lines a replacement covers are dropped and the replacement takes
 * their place, widening its cover when the new text is longer so a later edit
 * hides the earlier redraw too.
 */
export function applyTextEdits(
  lines: PdfTextLine[],
  edits: PdfTextEdit[],
): PdfTextLine[] {
  if (edits.length === 0) return lines;

  const hidden = new Set<string>();
  for (const line of lines) {
    if (line.editId && edits.some((edit) => edit.id === line.editId)) {
      hidden.add(line.key);
    }
    if (edits.some((edit) => edit.lineKey === line.key)) hidden.add(line.key);
  }

  const merged = lines.filter((line) => !hidden.has(line.key));
  for (const edit of edits) {
    merged.push({
      key: edit.lineKey,
      text: edit.text,
      rect: [
        edit.rect[0],
        edit.rect[1],
        Math.max(edit.rect[2], measureTextWidth(edit.text, edit.size)),
        edit.rect[3],
      ],
      baseline: edit.baseline,
      size: edit.size,
      width: edit.width,
      color: edit.color,
      background: edit.background,
      editId: edit.id,
      before: edit.before,
    });
  }
  return merged;
}

let measureContext: CanvasRenderingContext2D | null = null;

/** Approximate the width of Helvetica text at a given PDF size. */
export function measureTextWidth(text: string, size: number): number {
  if (typeof document === 'undefined') return text.length * size * 0.52;
  if (!measureContext) {
    measureContext = document.createElement('canvas').getContext('2d');
  }
  if (!measureContext) return text.length * size * 0.52;

  measureContext.font = `${size}px Helvetica, Arial, sans-serif`;
  return measureContext.measureText(text).width;
}

/** Keep a replacement line at its original size when it fits, else shrink it. */
export function fitTextSize(text: string, size: number, width: number): number {
  if (!text) return size;
  const measured = measureTextWidth(text, size);
  if (measured <= width || measured <= 0) return size;
  return Math.max(
    MIN_FONT_SIZE,
    Math.round(((size * width) / measured) * 10) / 10,
  );
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function viewportBox(viewport: PageViewport, rect: PdfRect) {
  const points = [
    viewport.convertToViewportPoint(rect[0], rect[1]),
    viewport.convertToViewportPoint(rect[0] + rect[2], rect[1]),
    viewport.convertToViewportPoint(rect[0], rect[1] + rect[3]),
    viewport.convertToViewportPoint(rect[0] + rect[2], rect[1] + rect[3]),
  ];
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return {
    left: Math.min(...xs),
    top: Math.min(...ys),
    right: Math.max(...xs),
    bottom: Math.max(...ys),
  };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function hexChannel(value: number): string {
  return clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0');
}

function rgbHex(red: number, green: number, blue: number): string {
  return `#${hexChannel(red)}${hexChannel(green)}${hexChannel(blue)}`;
}

function distanceFrom(
  data: Uint8ClampedArray,
  index: number,
  background: [number, number, number],
): number {
  return (
    Math.abs(channelOnWhite(data, index, 0) - background[0]) +
    Math.abs(channelOnWhite(data, index, 1) - background[1]) +
    Math.abs(channelOnWhite(data, index, 2) - background[2])
  );
}

/** Composite one canvas channel over white, so transparency reads as paper. */
function channelOnWhite(
  data: Uint8ClampedArray,
  index: number,
  offset: number,
): number {
  const alpha = data[index + 3] / 255;
  return data[index + offset] * alpha + 255 * (1 - alpha);
}

/**
 * Sample the page behind a line so the cover blends with its background.
 *
 * The border ring gives the background; pixels inside that differ from it give
 * the text colour. Anything unexpected falls back to black on white.
 */
export function sampleTextColors(
  canvas: HTMLCanvasElement,
  viewport: PageViewport,
  rect: PdfRect,
): { background: string; color: string } {
  const fallback = {
    background: DEFAULT_BACKGROUND,
    color: DEFAULT_TEXT_COLOR,
  };

  try {
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return fallback;

    const ratio = canvas.width / Math.max(1, viewport.width);
    const box = viewportBox(viewport, rect);
    const pad = Math.max(2, Math.round(2 * ratio));
    const left = clamp(Math.floor(box.left * ratio) - pad, 0, canvas.width - 1);
    const top = clamp(Math.floor(box.top * ratio) - pad, 0, canvas.height - 1);
    const right = clamp(Math.ceil(box.right * ratio) + pad, 0, canvas.width - 1);
    const bottom = clamp(Math.ceil(box.bottom * ratio) + pad, 0, canvas.height - 1);
    const width = right - left + 1;
    const height = bottom - top + 1;
    if (width <= 0 || height <= 0) return fallback;

    const image = context.getImageData(left, top, width, height);
    const data = image.data;

    const reds: number[] = [];
    const greens: number[] = [];
    const blues: number[] = [];
    for (let x = 0; x < width; x += 1) {
      for (const y of [0, height - 1]) {
        const index = (y * width + x) * 4;
        reds.push(channelOnWhite(data, index, 0));
        greens.push(channelOnWhite(data, index, 1));
        blues.push(channelOnWhite(data, index, 2));
      }
    }
    for (let y = 1; y < height - 1; y += 1) {
      for (const x of [0, width - 1]) {
        const index = (y * width + x) * 4;
        reds.push(channelOnWhite(data, index, 0));
        greens.push(channelOnWhite(data, index, 1));
        blues.push(channelOnWhite(data, index, 2));
      }
    }

    const background: [number, number, number] = [
      median(reds),
      median(greens),
      median(blues),
    ];

    // Skip the sampled border so background-coloured anti-aliasing at the edge
    // does not count as text.
    const innerLeft = Math.min(width - 1, pad);
    const innerTop = Math.min(height - 1, pad);
    const inkReds: number[] = [];
    const inkGreens: number[] = [];
    const inkBlues: number[] = [];
    for (let y = innerTop; y < height - innerTop; y += 2) {
      for (let x = innerLeft; x < width - innerLeft; x += 2) {
        const index = (y * width + x) * 4;
        if (distanceFrom(data, index, background) < 90) continue;
        inkReds.push(channelOnWhite(data, index, 0));
        inkGreens.push(channelOnWhite(data, index, 1));
        inkBlues.push(channelOnWhite(data, index, 2));
      }
    }

    return {
      background: rgbHex(background[0], background[1], background[2]),
      color:
        inkReds.length > 0
          ? rgbHex(
              median(inkReds),
              median(inkGreens),
              median(inkBlues),
            )
          : fallback.color,
    };
  } catch {
    return fallback;
  }
}

/** Geometry for drawing a line in an HTML overlay. */
export type TextLineGeometry = {
  left: number;
  top: number;
  width: number;
  height: number;
  angle: number;
  fontSize: number;
};

/**
 * Place a line in viewport space.
 *
 * `left`/`top` is the baseline origin and the angle follows page rotation, so
 * a rotated page still gets horizontal text in PDF space drawn along its
 * on-screen direction.
 */
export function textLineGeometry(
  viewport: PageViewport,
  line: Pick<PdfTextLine, 'rect' | 'baseline' | 'size'>,
): TextLineGeometry {
  const [left, top] = viewport.convertToViewportPoint(
    line.rect[0],
    line.baseline,
  );
  const [nextX, nextY] = viewport.convertToViewportPoint(
    line.rect[0] + 1,
    line.baseline,
  );

  return {
    left,
    top,
    width: line.rect[2] * viewport.scale,
    height: line.rect[3] * viewport.scale,
    angle: Math.atan2(nextY - top, nextX - left),
    fontSize: line.size * viewport.scale,
  };
}
