import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  PDFPageProxy,
} from 'pdfjs-dist';
import type {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFFont,
  PDFName,
  PDFRef,
} from 'pdf-lib';
import type {
  AnnotationDraft,
  AnnotationKind,
  PdfGeometry,
  PdfInkPath,
  PdfQuad,
  PdfRect,
} from './pdf-annotations';
import {
  annotationSubtype,
  colorToRgb,
  normalizeTextFontSize,
  TEXT_FONT_SIZE,
  translateInkLists,
  translateQuads,
  translateRects,
} from './pdf-annotations';
import {
  encodeTextEditMarker,
  parseTextEditMarker,
  TEXT_EDIT_MARKER_TITLE,
  type PdfTextEdit,
  type TextEditMarker,
} from './pdf-text';
import { pdfjs } from './pdf';

/**
 * One page in the edited document. `source` points at the page in the PDF the
 * plan was built from, so duplicated pages share a source index.
 */
export type PageEntry = {
  /** Stable React key; never compared when deciding whether the plan is dirty. */
  key: string;
  /** Zero-based page index in the source PDF. */
  source: number;
  /** Extra clockwise rotation in degrees: 0, 90, 180, or 270. */
  rotation: number;
};

export type PagePlan = PageEntry[];

/**
 * A pending edit or deletion for an annotation already stored in the PDF.
 *
 * id, geometry, and the original contents/title are used to find the matching
 * annotation after the PDF has been rewritten, because pdf.js exposes annotation
 * references that do not survive saveDocument() or extractPages().
 */
export type SavedAnnotationChange = {
  id: string;
  /** Zero-based page index in the source PDF. */
  page: number;
  kind: AnnotationKind;
  rects: PdfRect[];
  quads: PdfQuad[];
  /** Contents before the change. */
  contents: string;
  title: string;
  deleted: boolean;
  /** Contents to write when the annotation is not being deleted. */
  nextContents: string;
  /** PDF-space offset when the annotation has been moved. */
  move?: { dx: number; dy: number };
  /** Final geometry when the annotation has been resized. */
  geometry?: PdfGeometry;
  /** New point size when a free-text box has been resized typographically. */
  fontSize?: number;
};

export type PlanState = {
  plan: PagePlan;
  history: PagePlan[];
};

export type PlanAction =
  | { type: 'reset'; pageCount: number }
  | { type: 'rotate'; index: number; delta: number }
  | { type: 'move'; index: number; delta: number }
  | { type: 'duplicate'; index: number }
  | { type: 'remove'; index: number }
  | { type: 'undo' };

const MAX_HISTORY = 50;
let keyCounter = 0;

function nextKey(): string {
  keyCounter += 1;
  return `page-${keyCounter}`;
}

function normalizeRotation(value: number): number {
  return ((value % 360) + 360) % 360;
}

/** The untouched page order for a PDF with `pageCount` pages. */
export function identityPlan(pageCount: number): PagePlan {
  return Array.from({ length: pageCount }, (_, source) => ({
    key: nextKey(),
    source,
    rotation: 0,
  }));
}

/** True when the plan matches the source PDF exactly, so nothing needs saving. */
export function isIdentityPlan(
  plan: PagePlan,
  sourcePageCount: number,
): boolean {
  return (
    plan.length === sourcePageCount &&
    plan.every((entry, index) => entry.source === index && entry.rotation === 0)
  );
}

/** The absolute rotation pdf.js should render for a plan entry. */
export function pageRotation(
  page: Pick<PDFPageProxy, 'rotate'>,
  entry: PageEntry,
): number {
  return normalizeRotation(normalizeRotation(page.rotate) + entry.rotation);
}

export function planReducer(state: PlanState, action: PlanAction): PlanState {
  const commit = (plan: PagePlan): PlanState => ({
    plan,
    history: [...state.history, state.plan].slice(-MAX_HISTORY),
  });

  switch (action.type) {
    case 'reset':
      return { plan: identityPlan(action.pageCount), history: [] };

    case 'undo': {
      const previous = state.history[state.history.length - 1];
      if (!previous) return state;
      return { plan: previous, history: state.history.slice(0, -1) };
    }

    case 'rotate': {
      if (!state.plan[action.index]) return state;
      const plan = state.plan.map((entry, index) =>
        index === action.index
          ? {
              ...entry,
              rotation: normalizeRotation(entry.rotation + action.delta),
            }
          : entry,
      );
      return commit(plan);
    }

    case 'move': {
      const target = action.index + action.delta;
      if (
        action.index < 0 ||
        action.index >= state.plan.length ||
        target < 0 ||
        target >= state.plan.length
      ) {
        return state;
      }

      const plan = [...state.plan];
      const [entry] = plan.splice(action.index, 1);
      plan.splice(target, 0, entry);
      return commit(plan);
    }

    case 'duplicate': {
      const entry = state.plan[action.index];
      if (!entry) return state;

      const plan = [...state.plan];
      plan.splice(action.index + 1, 0, { ...entry, key: nextKey() });
      return commit(plan);
    }

    case 'remove': {
      if (state.plan.length <= 1 || !state.plan[action.index]) return state;
      return commit(state.plan.filter((_, index) => index !== action.index));
    }
  }
}

/**
 * Build the bytes for a page plan, carrying form fields and outlines along.
 *
 * An unchanged plan is saved through pdf.js, which writes an incremental update
 * and keeps every catalog entry intact. A changed plan uses pdf.js
 * `extractPages()` to rebuild the page tree; unlike pdf-lib's `copyPages()` it
 * keeps acroforms and outlines.
 *
 * `extractPages()` has two limitations this function works around:
 *
 * - It reads field values from the page tree, not from `AnnotationStorage`, so
 *   pending form edits must be baked with `saveDocument()` first and the result
 *   reopened before extracting.
 * - It drops the `Parent` links between form fields and their widgets, which
 *   turns `applicant.name` into `name`. pdf-lib restores those links after the
 *   extraction, and also bakes extra page rotations, because `extractPages()`
 *   cannot rotate.
 *
 * `hasFormFields` lets callers skip the pdf-lib pass for form-free documents.
 */
export async function buildEditedPdfBytes(
  pdf: PDFDocumentProxy,
  plan: PagePlan,
  sourcePageCount: number,
  hasFormFields = false,
  annotations: AnnotationDraft[] = [],
  savedChanges: SavedAnnotationChange[] = [],
  textEdits: PdfTextEdit[] = [],
): Promise<Uint8Array> {
  if (plan.length === 0) {
    throw new Error('A PDF must keep at least one page.');
  }

  if (isIdentityPlan(plan, sourcePageCount)) {
    const bytes = await pdf.saveDocument();
    if (
      annotations.length === 0 &&
      savedChanges.length === 0 &&
      textEdits.length === 0
    ) {
      return bytes;
    }
    return finalizeExtractedBytes(
      bytes,
      plan,
      false,
      annotations,
      savedChanges,
      textEdits,
    );
  }

  let source = pdf;
  let baked: PDFDocumentLoadingTask | null = null;

  if (pdf.annotationStorage.size > 0) {
    // Persist widget values into the document first: extractPages() rebuilds
    // pages from the document tree and would otherwise drop pending edits.
    const formBytes = await pdf.saveDocument();
    baked = pdfjs.getDocument({ data: formBytes.slice() });
    try {
      source = await baked.promise;
    } catch (cause) {
      await baked.destroy();
      throw cause;
    }
  }

  try {
    const bytes = await source.extractPages(
      plan.map((entry, index) => ({
        document: null,
        includePages: [entry.source],
        pageIndices: [index],
      })),
    );

    if (!bytes) {
      throw new Error('Could not rebuild the PDF with the edited pages.');
    }

    return finalizeExtractedBytes(
      bytes,
      plan,
      hasFormFields,
      annotations,
      savedChanges,
      textEdits,
    );
  } finally {
    await baked?.destroy();
  }
}

async function finalizeExtractedBytes(
  bytes: Uint8Array,
  plan: PagePlan,
  hasFormFields: boolean,
  annotations: AnnotationDraft[],
  savedChanges: SavedAnnotationChange[],
  textEdits: PdfTextEdit[],
): Promise<Uint8Array> {
  const needsRotation = plan.some((entry) => entry.rotation !== 0);
  const needsAnnotations = annotations.length > 0;
  const needsSavedChanges = savedChanges.length > 0;
  const needsTextEdits = textEdits.length > 0;
  if (
    !needsRotation &&
    !hasFormFields &&
    !needsAnnotations &&
    !needsSavedChanges &&
    !needsTextEdits
  ) {
    return bytes;
  }

  // pdf-lib is only needed for page edits that rotate pages, touch a form, or
  // change annotations, so keep it out of the viewer's initial chunk.
  const pdfLib = await import('pdf-lib');
  const document = await pdfLib.PDFDocument.load(bytes);

  // Free-text boxes need a real font for their appearance streams. Embed it
  // once and reuse the reference for every annotation in this document.
  const needsFreeText =
    annotations.some((draft) => draft.kind === 'text') ||
    savedChanges.some(
      (change) => change.kind === 'text' && !change.deleted,
    );
  const freeTextFont =
    needsFreeText || needsTextEdits
      ? await document.embedFont(pdfLib.StandardFonts.Helvetica)
      : null;

  if (hasFormFields) restoreFieldParents(document, pdfLib);

  if (needsSavedChanges) {
    applySavedAnnotationChanges(
      document,
      plan,
      savedChanges,
      pdfLib,
      freeTextFont,
    );
  }

  if (needsRotation) {
    document.getPages().forEach((page, index) => {
      const extra = plan[index]?.rotation ?? 0;
      if (!extra) return;
      page.setRotation(
        pdfLib.degrees(
          normalizeRotation(page.getRotation().angle + extra),
        ),
      );
    });
  }

  if (needsAnnotations) {
    addAnnotationDrafts(document, plan, annotations, pdfLib, freeTextFont);
  }

  if (needsTextEdits && freeTextFont) {
    addTextEdits(document, plan, textEdits, pdfLib, freeTextFont);
  }

  return document.save();
}

/**
 * `extractPages()` clones widget dictionaries without their `Parent` field.
 * Re-link each `Kids` entry to its field so pdf.js and pdf-lib can still build
 * fully qualified names such as `applicant.name`.
 */
function restoreFieldParents(
  document: PDFDocument,
  pdfLib: typeof import('pdf-lib'),
): void {
  const { PDFArray, PDFDict, PDFName, PDFRef } = pdfLib;
  const acroForm = document.catalog.lookupMaybe(
    PDFName.of('AcroForm'),
    PDFDict,
  );
  const fields = acroForm?.lookupMaybe(PDFName.of('Fields'), PDFArray);
  if (!fields) return;

  const attach = (array: PDFArray, parent: PDFRef | null) => {
    for (let index = 0; index < array.size(); index += 1) {
      const ref = array.get(index);
      if (!(ref instanceof PDFRef)) continue;

      const dict = document.context.lookupMaybe(ref, PDFDict);
      if (!dict) continue;

      if (parent) dict.set(PDFName.of('Parent'), parent);

      const kids = dict.lookupMaybe(PDFName.of('Kids'), PDFArray);
      if (kids) attach(kids, ref);
    }
  };

  attach(fields, null);
}

function pdfDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return (
    `D:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}` +
    `${pad(date.getUTCDate())}${pad(date.getUTCHours())}` +
    `${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

function sameNumber(a: number, b: number): boolean {
  return Math.abs(a - b) <= 0.5;
}

function sameRect(a: PdfRect, b: PdfRect, tolerance = 0.5): boolean {
  return (
    Math.abs(a[0] - b[0]) <= tolerance &&
    Math.abs(a[1] - b[1]) <= tolerance &&
    Math.abs(a[2] - b[2]) <= tolerance &&
    Math.abs(a[3] - b[3]) <= tolerance
  );
}

function quadCorners(quad: PdfQuad): Array<[number, number]> {
  const corners: Array<[number, number]> = [];
  for (let index = 0; index < 8; index += 2) {
    corners.push([quad[index], quad[index + 1]]);
  }
  return corners.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

function sameQuad(a: PdfQuad, b: PdfQuad): boolean {
  const left = quadCorners(a);
  const right = quadCorners(b);
  return left.every(
    ([x, y], index) =>
      sameNumber(x, right[index][0]) && sameNumber(y, right[index][1]),
  );
}

function textValue(
  dict: PDFDict,
  key: PDFName,
  pdfLib: typeof import('pdf-lib'),
): string {
  const value = dict.lookupMaybe(
    key,
    pdfLib.PDFString,
    pdfLib.PDFHexString,
  );
  return value?.decodeText() ?? '';
}

function numbersOf(
  array: PDFArray,
  start: number,
  count: number,
  pdfLib: typeof import('pdf-lib'),
): number[] | null {
  const values: number[] = [];
  for (let offset = 0; offset < count; offset += 1) {
    const value = array.lookupMaybe(start + offset, pdfLib.PDFNumber);
    if (!value) return null;
    values.push(value.asNumber());
  }
  return values;
}

function quadPointsOf(
  dict: PDFDict,
  pdfLib: typeof import('pdf-lib'),
): PdfQuad[] {
  const array = dict.lookupMaybe(
    pdfLib.PDFName.of('QuadPoints'),
    pdfLib.PDFArray,
  );
  if (!array) return [];

  const quads: PdfQuad[] = [];
  for (let index = 0; index + 7 < array.size(); index += 8) {
    const values = numbersOf(array, index, 8, pdfLib);
    if (!values) break;
    quads.push(values as PdfQuad);
  }
  return quads;
}

function inkListsOf(
  dict: PDFDict,
  pdfLib: typeof import('pdf-lib'),
): PdfInkPath[] {
  const array = dict.lookupMaybe(
    pdfLib.PDFName.of('InkList'),
    pdfLib.PDFArray,
  );
  if (!array) return [];

  const lists: PdfInkPath[] = [];
  for (let index = 0; index < array.size(); index += 1) {
    const list = array.lookupMaybe(index, pdfLib.PDFArray);
    if (!list) continue;
    const values = numbersOf(list, 0, list.size(), pdfLib);
    if (values && values.length >= 4) lists.push(values);
  }
  return lists;
}

function rectOf(
  dict: PDFDict,
  pdfLib: typeof import('pdf-lib'),
): PdfRect | null {
  const array = dict.lookupMaybe(pdfLib.PDFName.of('Rect'), pdfLib.PDFArray);
  if (!array) return null;

  const values = numbersOf(array, 0, 4, pdfLib);
  if (!values) return null;

  const x = Math.min(values[0], values[2]);
  const y = Math.min(values[1], values[3]);
  return [
    x,
    y,
    Math.abs(values[2] - values[0]),
    Math.abs(values[3] - values[1]),
  ];
}

/**
 * Compare a dictionary with the annotation that was read from the source.
 *
 * Subtype is checked by the caller. Text is skipped in the fallback pass
 * because different PDF string encodings can decode the same text differently.
 */
function annotationMatches(
  dict: PDFDict,
  change: SavedAnnotationChange,
  pdfLib: typeof import('pdf-lib'),
  ignoreText: boolean,
): boolean {
  const { PDFName } = pdfLib;

  if (!ignoreText) {
    if (textValue(dict, PDFName.of('Contents'), pdfLib) !== change.contents) {
      return false;
    }
    if (textValue(dict, PDFName.of('T'), pdfLib) !== change.title) {
      return false;
    }
  }

  if (change.quads.length > 0) {
    const quads = quadPointsOf(dict, pdfLib);
    if (quads.length !== change.quads.length) return false;
    return change.quads.every((quad, index) => sameQuad(quad, quads[index]));
  }

  const rect = rectOf(dict, pdfLib);
  if (!rect) return false;
  // pdf.js expands a note's Rect by its border and padding, so notes never
  // match their stored rectangle exactly. Allow a few points for that.
  const tolerance = change.kind === 'note' ? 4 : 0.5;
  return change.rects.some((candidate) =>
    sameRect(candidate, rect, tolerance),
  );
}

/**
 * Apply content edits and deletions to annotations already in the PDF.
 *
 * The source page is mapped through the plan, so changes follow reordered or
 * duplicated pages. Matching uses the annotation subtype and geometry first,
 * then original contents and title, then geometry alone as a fallback.
 */
function applySavedAnnotationChanges(
  document: PDFDocument,
  plan: PagePlan,
  changes: SavedAnnotationChange[],
  pdfLib: typeof import('pdf-lib'),
  freeTextFont: PDFFont | null,
): void {
  const { PDFArray, PDFDict, PDFHexString, PDFName, PDFRef } = pdfLib;
  const modified = PDFHexString.fromText(pdfDate(new Date()));

  for (const change of changes) {
    const subtype = annotationSubtype(change.kind);

    for (let pageIndex = 0; pageIndex < plan.length; pageIndex += 1) {
      if (plan[pageIndex].source !== change.page) continue;

      const annots = document
        .getPage(pageIndex)
        .node.lookupMaybe(PDFName.of('Annots'), PDFArray);
      if (!annots) continue;

      let targetIndex = -1;
      let targetDict: PDFDict | null = null;

      for (const ignoreText of [false, true]) {
        for (let index = 0; index < annots.size(); index += 1) {
          const entry = annots.get(index);
          const dict =
            entry instanceof PDFRef
              ? document.context.lookupMaybe(entry, PDFDict)
              : entry instanceof PDFDict
                ? entry
                : undefined;
          if (!dict) continue;

          const entrySubtype = dict
            .lookupMaybe(PDFName.of('Subtype'), PDFName)
            ?.decodeText();
          if (entrySubtype !== subtype) continue;
          if (!annotationMatches(dict, change, pdfLib, ignoreText)) continue;

          targetIndex = index;
          targetDict = dict;
          break;
        }
        if (targetDict) break;
      }

      if (!targetDict || targetIndex < 0) continue;

      const dict = targetDict;

      if (!change.deleted) {
        if (change.nextContents !== change.contents) {
          if (change.nextContents) {
            dict.set(
              PDFName.of('Contents'),
              PDFHexString.fromText(change.nextContents),
            );
          } else {
            dict.delete(PDFName.of('Contents'));
          }
        }

        const writeQuads = (quads: PdfQuad[]) => {
          const xs = quads.flatMap((quad) => [
            quad[0],
            quad[2],
            quad[4],
            quad[6],
          ]);
          const ys = quads.flatMap((quad) => [
            quad[1],
            quad[3],
            quad[5],
            quad[7],
          ]);
          dict.set(
            PDFName.of('QuadPoints'),
            document.context.obj(quads.flat()),
          );
          dict.set(
            PDFName.of('Rect'),
            document.context.obj([
              Math.min(...xs),
              Math.min(...ys),
              Math.max(...xs),
              Math.max(...ys),
            ]),
          );
        };

        const writeRect = (rect: PdfRect) => {
          const [x, y, width, height] = rect;
          dict.set(
            PDFName.of('Rect'),
            document.context.obj([x, y, x + width, y + height]),
          );
        };

        let finalRect: PdfRect | null = null;
        if (change.geometry) {
          if (change.geometry.quads.length > 0) {
            writeQuads(change.geometry.quads);
          } else if (change.geometry.rects.length > 0) {
            writeRect(change.geometry.rects[0]);
            finalRect = change.geometry.rects[0];
          }
        } else if (change.move) {
          if (change.kind === 'ink') {
            const paths = inkListsOf(dict, pdfLib);
            if (paths.length > 0) {
              dict.set(
                PDFName.of('InkList'),
                document.context.obj(
                  translateInkLists(paths, change.move.dx, change.move.dy),
                ),
              );
            }
          }

          const quads = quadPointsOf(dict, pdfLib);
          if (quads.length > 0) {
            writeQuads(
              translateQuads(quads, change.move.dx, change.move.dy),
            );
          } else {
            const rect = rectOf(dict, pdfLib);
            if (rect) {
              const [moved] = translateRects(
                [rect],
                change.move.dx,
                change.move.dy,
              );
              writeRect(moved);
              finalRect = moved;
            }
          }
        }

        if (change.kind === 'text' && freeTextFont) {
          const rect = finalRect ?? rectOf(dict, pdfLib);
          if (rect) {
            writeFreeTextAppearance(
              document,
              dict,
              change.nextContents,
              rect,
              freeTextFont,
              change.fontSize ?? freeTextFontSize(dict, pdfLib),
              pdfLib,
            );
          }
        }

        dict.set(PDFName.of('M'), modified);
        continue;
      }

      const targetEntry = annots.get(targetIndex);
      const popup = targetDict.lookupMaybe(PDFName.of('Popup'), PDFRef);
      if (popup) {
        const popupIndex = annots.indexOf(popup);
        if (popupIndex !== undefined) annots.remove(popupIndex);
      }

      const currentIndex = annots.indexOf(targetEntry);
      if (currentIndex !== undefined) annots.remove(currentIndex);
    }
  }
}

/**
 * Appearance stream for an ink annotation.
 *
 * The form's BBox equals the annotation Rect and the paths use page
 * coordinates, so other viewers paint the strokes in the right place. Moving
 * the annotation later only moves its Rect; the existing appearance follows.
 */
function inkAppearance(
  document: PDFDocument,
  paths: PdfInkPath[],
  rect: PdfRect,
  color: string,
  pdfLib: typeof import('pdf-lib'),
) {
  const { PDFName } = pdfLib;
  const [x, y, width, height] = rect;
  const [red, green, blue] = colorToRgb(color);
  const commands = [
    'q',
    '2 w',
    `${red.toFixed(3)} ${green.toFixed(3)} ${blue.toFixed(3)} RG`,
    '1 J',
    '1 j',
  ];

  for (const path of paths) {
    for (let index = 0; index + 1 < path.length; index += 2) {
      commands.push(
        `${path[index].toFixed(2)} ${path[index + 1].toFixed(2)} ${
          index === 0 ? 'm' : 'l'
        }`,
      );
    }
    commands.push('S');
  }
  commands.push('Q');

  return document.context.stream(commands.join('\n'), {
    Type: PDFName.of('XObject'),
    Subtype: PDFName.of('Form'),
    BBox: [x, y, x + width, y + height],
    Resources: document.context.obj({}),
  });
}

/**
 * Replace characters the standard font cannot encode.
 *
 * The comment and the PDF text string keep the original characters; only the
 * appearance stream falls back to `?` for unsupported code points.
 */
function encodableText(font: PDFFont, text: string): string {
  let result = '';
  for (const char of text) {
    // Keep line breaks; wrapping splits on them before drawing.
    if (char === '\n' || char === '\r') {
      result += char;
      continue;
    }

    try {
      font.encodeText(char);
      result += char;
    } catch {
      result += '?';
    }
  }
  return result;
}

/** Wrap free text to the box width, preserving explicit newlines. */
function wrapFreeText(
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    if (paragraph === '') {
      lines.push('');
      continue;
    }

    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (!line || font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        line = candidate;
      } else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  return lines;
}

/**
 * Draw free text into an appearance stream and point the annotation at it.
 *
 * The form BBox equals the annotation Rect and the text uses page coordinates,
 * so viewers that paint the appearance show it in the right place.
 */
function writeFreeTextAppearance(
  document: PDFDocument,
  dict: PDFDict,
  text: string,
  rect: PdfRect,
  font: PDFFont,
  fontSize: number,
  pdfLib: typeof import('pdf-lib'),
): void {
  const { PDFName, PDFNumber, PDFString } = pdfLib;
  const [x, y, width, height] = rect;
  const size = normalizeTextFontSize(fontSize);
  const leading = size * 1.25;
  const padding = 3;
  const lines = wrapFreeText(
    encodableText(font, text.replace(/\r\n?/g, '\n')),
    font,
    size,
    Math.max(size, width - padding * 2),
  );

  const commands = [
    'q',
    `${x.toFixed(2)} ${y.toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re W n`,
    'BT',
    `/F1 ${size} Tf`,
    '0 0 0 rg',
  ];
  lines.forEach((line, index) => {
    if (index === 0) {
      commands.push(
        `1 0 0 1 ${(x + padding).toFixed(2)} ${(
          y +
          height -
          padding -
          size
        ).toFixed(2)} Tm`,
      );
    } else {
      commands.push(`0 -${leading} Td`);
    }
    commands.push(`${font.encodeText(line).toString()} Tj`);
  });
  commands.push('ET', 'Q');

  const appearance = document.context.stream(commands.join('\n'), {
    Type: PDFName.of('XObject'),
    Subtype: PDFName.of('Form'),
    BBox: [x, y, x + width, y + height],
    Resources: document.context.obj({
      Font: { F1: font.ref },
    }),
  });

  dict.set(PDFName.of('DA'), PDFString.of(`/F1 ${size} Tf 0 g`));
  dict.set(PDFName.of('Q'), PDFNumber.of(0));
  dict.set(
    PDFName.of('AP'),
    document.context.obj({
      N: document.context.register(appearance),
    }),
  );
}

/**
 * Read the point size from a FreeText `/DA` string.
 *
 * Older boxes written by this app and other tools may not include a size, so
 * fall back to the default instead of failing the whole save.
 */
function freeTextFontSize(
  dict: PDFDict,
  pdfLib: typeof import('pdf-lib'),
): number {
  const { PDFHexString, PDFName, PDFString } = pdfLib;
  const value = dict.lookup(PDFName.of('DA'));
  const text =
    value instanceof PDFString || value instanceof PDFHexString
      ? value.decodeText()
      : '';
  const match = /(?:^|\s)(\d+(?:\.\d+)?)\s+Tf\b/.exec(text);
  return match
    ? normalizeTextFontSize(Number.parseFloat(match[1]))
    : TEXT_FONT_SIZE;
}

/**
 * Find hidden Stamp annotations that record earlier text edits.
 *
 * The marker id lives in the JSON payload, not the annotation reference, so it
 * still matches after extractPages() or a page rebuild.
 */
function findTextEditMarkers(
  document: PDFDocument,
  pageIndex: number,
  pdfLib: typeof import('pdf-lib'),
): Map<string, PDFDict> {
  const { PDFArray, PDFDict, PDFHexString, PDFName, PDFRef, PDFString } =
    pdfLib;
  const markers = new Map<string, PDFDict>();
  const annots = document
    .getPage(pageIndex)
    .node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  if (!annots) return markers;

  for (let index = 0; index < annots.size(); index += 1) {
    const entry = annots.get(index);
    const dict =
      entry instanceof PDFRef
        ? document.context.lookupMaybe(entry, PDFDict)
        : entry instanceof PDFDict
          ? entry
          : undefined;
    if (!dict) continue;

    const subtype = dict
      .lookupMaybe(PDFName.of('Subtype'), PDFName)
      ?.decodeText();
    if (subtype !== 'Stamp') continue;

    const contents = dict
      .lookupMaybe(PDFName.of('Contents'), PDFString, PDFHexString)
      ?.decodeText();
    const marker = parseTextEditMarker(contents);
    if (marker && !markers.has(marker.id)) {
      markers.set(marker.id, dict);
    }
  }

  return markers;
}

/**
 * Cover the old line and draw the replacement as real page content.
 *
 * A hidden Stamp annotation carries the edit's geometry and text so reopening
 * the PDF can hide the covered source line and offer the new line for editing
 * again. The page content keeps the original line underneath the cover.
 */
function addTextEdits(
  document: PDFDocument,
  plan: PagePlan,
  edits: PdfTextEdit[],
  pdfLib: typeof import('pdf-lib'),
  font: PDFFont,
): void {
  const { PDFHexString, PDFName, rgb } = pdfLib;
  const pageIndexByKey = new Map(
    plan.map((entry, index) => [entry.key, index]),
  );
  const markersByPage = new Map<number, Map<string, PDFDict>>();

  for (const edit of edits) {
    const pageIndex = pageIndexByKey.get(edit.entryKey);
    if (pageIndex === undefined) continue;

    let markers = markersByPage.get(pageIndex);
    if (!markers) {
      markers = findTextEditMarkers(document, pageIndex, pdfLib);
      markersByPage.set(pageIndex, markers);
    }

    const page = document.getPage(pageIndex);
    // Line edits are single-line; fold pasted line breaks into spaces.
    const text = encodableText(font, edit.text.replace(/\r\n|\r|\n/g, ' '));
    const size = Math.max(1, edit.size);
    let textWidth = 0;
    if (text) {
      try {
        textWidth = font.widthOfTextAtSize(text, size);
      } catch {
        textWidth = 0;
      }
    }

    const [x, y, width, height] = edit.rect;
    const coverX = x - 0.5;
    const coverY = y - 0.5;
    const coverWidth = Math.max(width, textWidth) + 1;
    const coverHeight = height + 1;

    page.drawRectangle({
      x: coverX,
      y: coverY,
      width: coverWidth,
      height: coverHeight,
      color: rgb(...colorToRgb(edit.background)),
    });

    if (text) {
      page.drawText(text, {
        x,
        y: edit.baseline,
        size,
        font,
        color: rgb(...colorToRgb(edit.color)),
      });
    }

    const marker: TextEditMarker = {
      nookedit: 'text-edit',
      id: edit.id,
      // Keep the true text width so a later edit covers the earlier redraw.
      rect: [x, y, Math.max(width, textWidth), height],
      baseline: edit.baseline,
      size,
      width: edit.width,
      before: edit.before,
      // Keep the text as drawn, so reopening shows what the page contains.
      text,
      color: edit.color,
      background: edit.background,
    };
    const contents = PDFHexString.fromText(encodeTextEditMarker(marker));
    const rect = [
      coverX,
      coverY,
      coverX + coverWidth,
      coverY + coverHeight,
    ];
    const existing = markers.get(edit.id);

    if (existing) {
      existing.set(PDFName.of('Rect'), document.context.obj(rect));
      existing.set(PDFName.of('Contents'), contents);
      existing.set(
        PDFName.of('NM'),
        PDFHexString.fromText(`nookedit-text-${edit.id}`),
      );
      continue;
    }

    const dict = document.context.obj({
      Type: PDFName.of('Annot'),
      Subtype: PDFName.of('Stamp'),
      Rect: rect,
      // Hidden: other viewers keep the metadata without showing a stamp.
      F: 2,
      NM: PDFHexString.fromText(`nookedit-text-${edit.id}`),
      T: PDFHexString.fromText(TEXT_EDIT_MARKER_TITLE),
      Contents: contents,
    });
    page.node.addAnnot(document.context.register(dict));
    markers.set(edit.id, dict);
  }
}

/**
 * Add notes, text markup, ink, and free text to the rebuilt document.
 *
 * Drafts carry a plan entry key instead of a page number, so annotations stay
 * with their page when pages are reordered or duplicated. Coordinates are in
 * PDF user space and therefore unaffected by page rotation.
 */
function addAnnotationDrafts(
  document: PDFDocument,
  plan: PagePlan,
  drafts: AnnotationDraft[],
  pdfLib: typeof import('pdf-lib'),
  freeTextFont: PDFFont | null,
): void {
  const { PDFHexString, PDFName, PDFNumber } = pdfLib;
  const pageIndexByKey = new Map(
    plan.map((entry, index) => [entry.key, index]),
  );
  const modified = PDFHexString.fromText(pdfDate(new Date()));

  for (const draft of drafts) {
    const pageIndex = pageIndexByKey.get(draft.entryKey);
    const rect = draft.rects[0];
    if (pageIndex === undefined || !rect) continue;

    const page = document.getPage(pageIndex);
    const [x, y, width, height] = rect;
    const right = x + width;
    const top = y + height;

    const dict = document.context.obj({
      Type: PDFName.of('Annot'),
      Subtype: PDFName.of(annotationSubtype(draft.kind)),
      Rect: [x, y, right, top],
      C: colorToRgb(draft.color),
      F: 4,
      P: page.ref,
      NM: PDFHexString.fromText(draft.id),
      T: PDFHexString.fromText('NookEdit'),
      M: modified,
    });

    if (draft.contents) {
      dict.set(PDFName.of('Contents'), PDFHexString.fromText(draft.contents));
    }

    if (draft.kind === 'note') {
      dict.set(PDFName.of('Name'), PDFName.of('Comment'));
    } else if (draft.kind === 'text') {
      dict.set(PDFName.of('Border'), document.context.obj([0, 0, 0]));
      if (freeTextFont) {
        writeFreeTextAppearance(
          document,
          dict,
          draft.contents,
          rect,
          freeTextFont,
          draft.fontSize ?? TEXT_FONT_SIZE,
          pdfLib,
        );
      }
    } else if (draft.kind === 'ink') {
      dict.set(PDFName.of('InkList'), document.context.obj(draft.inkLists));
      dict.set(PDFName.of('Border'), document.context.obj([0, 0, 2]));
      const appearance = inkAppearance(
        document,
        draft.inkLists,
        rect,
        draft.color,
        pdfLib,
      );
      dict.set(
        PDFName.of('AP'),
        document.context.obj({
          N: document.context.register(appearance),
        }),
      );
    } else {
      const quad = draft.quads[0] ?? [x, top, right, top, x, y, right, y];
      dict.set(PDFName.of('QuadPoints'), document.context.obj(quad));
      dict.set(PDFName.of('Border'), document.context.obj([0, 0, 0]));
      if (draft.kind === 'highlight') {
        dict.set(PDFName.of('CA'), PDFNumber.of(0.45));
      }
    }

    page.node.addAnnot(document.context.register(dict));
  }
}
