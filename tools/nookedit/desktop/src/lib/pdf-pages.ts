import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  PDFPageProxy,
} from 'pdfjs-dist';
import type {
  PDFArray,
  PDFDocument,
  PDFRef,
} from 'pdf-lib';
import type { AnnotationDraft } from './pdf-annotations';
import { annotationSubtype, colorToRgb } from './pdf-annotations';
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
): Promise<Uint8Array> {
  if (plan.length === 0) {
    throw new Error('A PDF must keep at least one page.');
  }

  if (isIdentityPlan(plan, sourcePageCount)) {
    const bytes = await pdf.saveDocument();
    if (annotations.length === 0) return bytes;
    return finalizeExtractedBytes(bytes, plan, false, annotations);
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

    return finalizeExtractedBytes(bytes, plan, hasFormFields, annotations);
  } finally {
    await baked?.destroy();
  }
}

async function finalizeExtractedBytes(
  bytes: Uint8Array,
  plan: PagePlan,
  hasFormFields: boolean,
  annotations: AnnotationDraft[],
): Promise<Uint8Array> {
  const needsRotation = plan.some((entry) => entry.rotation !== 0);
  const needsAnnotations = annotations.length > 0;
  if (!needsRotation && !hasFormFields && !needsAnnotations) return bytes;

  // pdf-lib is only needed for page edits that rotate pages, touch a form, or
  // add annotations, so keep it out of the viewer's initial chunk.
  const pdfLib = await import('pdf-lib');
  const document = await pdfLib.PDFDocument.load(bytes);

  if (hasFormFields) restoreFieldParents(document, pdfLib);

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

  if (needsAnnotations) addAnnotationDrafts(document, plan, annotations, pdfLib);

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

/**
 * Add notes and highlights to the rebuilt document.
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
