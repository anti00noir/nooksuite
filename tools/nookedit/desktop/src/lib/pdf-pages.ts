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
  PDFPage,
  PDFRef,
} from 'pdf-lib';
import fontkit from '@cantoo/fontkit';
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
  DEFAULT_SIGNATURE_COLOR,
  encodeSignatureMarker,
  normalizeSignatureText,
  parseSignatureMarker,
  SIGNATURE_DATE_COLOR,
  SIGNATURE_DATE_FONT_SIZE,
  SIGNATURE_FONT_URL,
  SIGNATURE_MARKER_TITLE,
  SIGNATURE_TITLE,
  signatureContentRect,
  signatureDateBaseline,
  signatureImageBytes,
  signatureImageKind,
  signatureLabel,
  signatureMarkerNm,
  signatureNm,
  type SignatureMarker,
  type SignatureSource,
} from './pdf-signatures';
import {
  encodeTextEditMarker,
  parseTextEditMarker,
  TEXT_EDIT_MARKER_TITLE,
  type PdfTextEdit,
  type TextEditMarker,
} from './pdf-text';
import { pdfjs } from './pdf';
import { applyRedactions, type PdfRedactionMark } from './pdf-redaction';
import type { PdfMetadata } from './pdf-metadata';
import type { PdfSecuritySettings } from './pdf-security';
import type { PdfCertificateSignatureRequest } from './pdf-cert-signatures';

/**
 * Optional save/export pipeline features. All fields are optional so existing
 * positional callers keep working; the defaults leave the document's metadata,
 * encryption, and stream layout unchanged unless an edit requires a rewrite.
 */
export type PdfBuildOptions = {
  metadata?: PdfMetadata | null;
  security?: PdfSecuritySettings | null;
  /** Password that opened the source PDF; needed to rewrite encrypted files. */
  sourcePassword?: string;
  /** Resolved by buildEditedPdfBytes() from pdf.js when omitted. */
  sourceEncrypted?: boolean;
  compression?: boolean;
  certificateSignatures?: PdfCertificateSignatureRequest[];
};

function hasPdfBuildOptions(options: PdfBuildOptions | undefined): boolean {
  if (!options) return false;
  return (
    options.metadata != null ||
    options.security != null ||
    options.compression === true ||
    (options.certificateSignatures?.length ?? 0) > 0
  );
}

/**
 * A page that does not come from the document being edited.
 *
 * Inserted pages keep their own bytes until the plan is saved. Blank pages only
 * need a size; PDF pages reference one page index in an external document;
 * image pages carry the encoded image and the page box to draw it into.
 */
export type PageInsert =
  | {
      kind: 'blank';
      width: number;
      height: number;
    }
  | {
      kind: 'pdf';
      /** Bytes of the external PDF. Entries from one file share this array. */
      data: Uint8Array;
      /** Zero-based page index in the external PDF. */
      pageIndex: number;
      /** Page box at the page's own rotation, used for previews and layout. */
      width: number;
      height: number;
    }
  | {
      kind: 'image';
      data: Uint8Array;
      format: 'png' | 'jpg';
      /** Page box the image is fitted into. */
      width: number;
      height: number;
    };

/**
 * One page in the edited document. `source` points at the page in the PDF the
 * plan was built from, so duplicated pages share a source index. Inserted
 * pages use `source: -1` and carry a `PageInsert` instead.
 */
export type PageEntry = {
  /** Stable React key; never compared when deciding whether the plan is dirty. */
  key: string;
  /** Zero-based page index in the source PDF, or -1 for an inserted page. */
  source: number;
  /** Extra clockwise rotation in degrees: 0, 90, 180, or 270. */
  rotation: number;
  /** Present only for pages inserted from outside the source document. */
  insert?: PageInsert;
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
  /** New stroke/fill color when a signature's color was changed. */
  color?: string;
  /** New date stamp for a signature; `null` removes the date line. */
  signatureDate?: string | null;
};

export type PlanState = {
  plan: PagePlan;
  history: PagePlan[];
};

export type PlanAction =
  | { type: 'reset'; pageCount: number }
  | { type: 'replace'; plan: PagePlan }
  | { type: 'insert'; index: number; entries: PageEntry[] }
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

/** Build a plan entry for a page that does not exist in the source PDF. */
export function insertedEntry(insert: PageInsert): PageEntry {
  return {
    key: nextKey(),
    source: -1,
    rotation: 0,
    insert,
  };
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

    case 'replace':
      return { plan: action.plan, history: state.history };

    case 'insert': {
      if (action.entries.length === 0) return state;
      const index = Math.min(Math.max(0, action.index), state.plan.length);
      const plan = [...state.plan];
      plan.splice(index, 0, ...action.entries);
      return commit(plan);
    }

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
 * keeps acroforms and outlines. Pages inserted from another PDF or an image are
 * added afterwards with pdf-lib, because `extractPages()` can only read from
 * the document it belongs to.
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
  flatten = false,
  redactions: PdfRedactionMark[] = [],
  options?: PdfBuildOptions,
): Promise<Uint8Array> {
  if (plan.length === 0) {
    throw new Error('A PDF must keep at least one page.');
  }

  const sourceEncrypted =
    options?.sourceEncrypted ?? ((await pdf.getPermissions()) !== null);
  const resolvedOptions: PdfBuildOptions | undefined = options
    ? { ...options, sourceEncrypted }
    : sourceEncrypted
      ? { sourceEncrypted }
      : undefined;

  if (isIdentityPlan(plan, sourcePageCount)) {
    const bytes = await pdf.saveDocument();
    if (
      annotations.length === 0 &&
      savedChanges.length === 0 &&
      textEdits.length === 0 &&
      !flatten &&
      redactions.length === 0 &&
      !hasPdfBuildOptions(options)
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
      flatten,
      redactions,
      resolvedOptions,
    );
  }

  let source = pdf;
  let baked: PDFDocumentLoadingTask | null = null;

  if (pdf.annotationStorage.size > 0) {
    // Persist widget values into the document first: extractPages() rebuilds
    // pages from the document tree and would otherwise drop pending edits.
    const formBytes = await pdf.saveDocument();
    baked = pdfjs.getDocument({
      data: formBytes.slice(),
      password: options?.sourcePassword,
    });
    try {
      source = await baked.promise;
    } catch (cause) {
      await baked.destroy();
      throw cause;
    }
  }

  try {
    // Inserted pages are not part of the source PDF. Extract only the pages
    // that came from it, in plan order, then interleave the inserts with
    // pdf-lib once the extracted document is loaded.
    const sourceEntries = plan.filter((entry) => !entry.insert);
    let bytes: Uint8Array = new Uint8Array(0);

    if (sourceEntries.length > 0) {
      const extracted = await source.extractPages(
        sourceEntries.map((entry, index) => ({
          document: null,
          includePages: [entry.source],
          pageIndices: [index],
        })),
      );

      if (!extracted) {
        throw new Error('Could not rebuild the PDF with the edited pages.');
      }
      bytes = extracted;
    }

    return finalizeExtractedBytes(
      bytes,
      plan,
      hasFormFields,
      annotations,
      savedChanges,
      textEdits,
      flatten,
      redactions,
      resolvedOptions,
    );
  } finally {
    await baked?.destroy();
  }
}

/**
 * Insert blank, external PDF, and image pages into a document whose pages are
 * already in source-plan order.
 *
 * Source pages are consumed in order. When an inserted page is placed, it is
 * inserted at the current document index and the cursor advances, so the next
 * source page stays in the right place.
 */
async function insertPlannedPages(
  document: PDFDocument,
  plan: PagePlan,
  pdfLib: typeof import('pdf-lib'),
): Promise<void> {
  const external = new Map<Uint8Array, PDFDocument>();
  let docIndex = 0;

  for (const entry of plan) {
    const insert = entry.insert;
    if (!insert) {
      docIndex += 1;
      continue;
    }

    if (insert.kind === 'blank') {
      document.insertPage(docIndex, [insert.width, insert.height]);
    } else if (insert.kind === 'pdf') {
      let source = external.get(insert.data);
      if (!source) {
        source = await pdfLib.PDFDocument.load(insert.data, {
          updateMetadata: false,
        });
        external.set(insert.data, source);
      }
      const [page] = await document.copyPages(source, [insert.pageIndex]);
      document.insertPage(docIndex, page);
    } else {
      const image =
        insert.format === 'jpg'
          ? await document.embedJpg(insert.data)
          : await document.embedPng(insert.data);
      const page = document.insertPage(docIndex, [
        insert.width,
        insert.height,
      ]);
      const scale = Math.min(
        insert.width / Math.max(1, image.width),
        insert.height / Math.max(1, image.height),
      );
      const width = image.width * scale;
      const height = image.height * scale;
      page.drawImage(image, {
        x: (insert.width - width) / 2,
        y: (insert.height - height) / 2,
        width,
        height,
      });
    }

    docIndex += 1;
  }
}

async function finalizeExtractedBytes(
  bytes: Uint8Array,
  plan: PagePlan,
  hasFormFields: boolean,
  annotations: AnnotationDraft[],
  savedChanges: SavedAnnotationChange[],
  textEdits: PdfTextEdit[],
  flatten = false,
  redactions: PdfRedactionMark[] = [],
  options?: PdfBuildOptions,
): Promise<Uint8Array> {
  const needsRotation = plan.some((entry) => entry.rotation !== 0);
  const needsInserts = plan.some((entry) => entry.insert !== undefined);
  const needsAnnotations = annotations.length > 0;
  const needsSavedChanges = savedChanges.length > 0;
  const needsTextEdits = textEdits.length > 0;
  const needsRedactions = redactions.length > 0;
  const needsMetadata = options?.metadata != null;
  const needsSecurity = options?.security != null;
  const needsCompression = options?.compression === true;
  const certificateSignatures = options?.certificateSignatures ?? [];
  const needsCertificateSignature = certificateSignatures.length > 0;
  const sourceEncrypted = options?.sourceEncrypted === true;
  if (certificateSignatures.length > 1) {
    throw new Error('Only one certificate signature can be applied per save.');
  }
  if (
    !needsRotation &&
    !needsInserts &&
    !hasFormFields &&
    !needsAnnotations &&
    !needsSavedChanges &&
    !needsTextEdits &&
    !flatten &&
    !needsRedactions &&
    !needsMetadata &&
    !needsSecurity &&
    !needsCompression &&
    !needsCertificateSignature &&
    !sourceEncrypted
  ) {
    return bytes;
  }

  // pdf-lib is only needed for page edits that rotate pages, insert pages,
  // touch a form, or change annotations, so keep it out of the viewer's
  // initial chunk.
  const pdfLib = await import('pdf-lib');
  let document: PDFDocument;
  if (sourceEncrypted) {
    const { loadSanitizedPdfDocument } = await import('./pdf-security');
    document = await loadSanitizedPdfDocument(
      bytes,
      options?.sourcePassword ?? '',
    );
  } else if (bytes.byteLength > 0) {
    document = await pdfLib.PDFDocument.load(bytes, { updateMetadata: false });
  } else {
    document = await pdfLib.PDFDocument.create();
  }

  if (needsInserts) {
    await insertPlannedPages(document, plan, pdfLib);
  }

  // Free-text boxes need a real font for their appearance streams. Embed it
  // once and reuse the reference for every annotation in this document.
  const needsFreeText =
    annotations.some((draft) => draft.kind === 'text') ||
    savedChanges.some(
      (change) => change.kind === 'text' && !change.deleted,
    );
  const needsSignature =
    annotations.some((draft) => draft.kind === 'signature') ||
    savedChanges.some((change) => change.kind === 'signature');
  const freeTextFont =
    needsFreeText || needsTextEdits || needsSignature
      ? await document.embedFont(pdfLib.StandardFonts.Helvetica)
      : null;

  // Typed signatures use the bundled OFL Caveat font, subset into the PDF.
  const signatureFonts: SignatureFonts = {
    helvetica: freeTextFont,
    caveat: null,
  };
  if (needsSignature) {
    try {
      registerSignatureFontkit(document, pdfLib);
      const fontBytes = await loadSignatureFontBytes();
      signatureFonts.caveat = await document.embedFont(fontBytes, {
        subset: true,
      });
    } catch (cause) {
      console.warn('Could not embed the signature font', cause);
    }
  }

  if (hasFormFields) restoreFieldParents(document, pdfLib);

  if (needsSavedChanges) {
    await applySavedAnnotationChanges(
      document,
      plan,
      savedChanges,
      pdfLib,
      freeTextFont,
      signatureFonts,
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
    await addAnnotationDrafts(
      document,
      plan,
      annotations,
      pdfLib,
      freeTextFont,
      signatureFonts,
    );
  }

  if (needsTextEdits && freeTextFont) {
    addTextEdits(document, plan, textEdits, pdfLib, freeTextFont);
  }

  if (flatten) {
    await flattenDocument(document, pdfLib);
  }

  if (needsRedactions) {
    await applyRedactions(document, plan, redactions, pdfLib);
  }

  // Resolve encryption before writing so a certificate signature and
  // encryption can be rejected before the document is signed.
  const securityModule = await import('./pdf-security');
  const securitySettings =
    options?.security ?? securityModule.EMPTY_PDF_SECURITY_SETTINGS;
  const encryption = securityModule.effectivePdfEncryption(securitySettings, {
    sourceEncrypted,
    sourcePassword: options?.sourcePassword ?? '',
  });
  if (options?.security?.mode === 'protect') {
    const error = securityModule.validatePdfSecurity(options.security);
    if (error) throw new Error(error);
  }
  if (needsCertificateSignature && encryption) {
    throw new Error(
      'Certificate signing cannot be combined with PDF encryption in one save. Remove protection or save without signing first.',
    );
  }

  if (needsMetadata) {
    const { applyPdfMetadata } = await import('./pdf-metadata');
    await applyPdfMetadata(document, options!.metadata!);
  }

  if (needsCertificateSignature) {
    const { addCertificateSignatureField } = await import(
      './pdf-cert-signatures'
    );
    await addCertificateSignatureField(
      document,
      plan,
      certificateSignatures[0],
      pdfLib,
    );
  }

  if (needsCompression) {
    const { compressPdfDocument } = await import('./pdf-compression');
    await compressPdfDocument(document);
  }

  if (encryption) {
    securityModule.applyPdfEncryption(document, encryption);
  }

  const saved = await document.save(
    needsCompression ? { useObjectStreams: true, rewrite: true } : undefined,
  );
  // Re-serializing an already compressed PDF with a different writer can grow
  // it even when no stream was smaller, so a compression-only save keeps the
  // original bytes instead of producing a larger file.
  const compressionOnly =
    needsCompression &&
    !needsRotation &&
    !needsInserts &&
    !hasFormFields &&
    !needsAnnotations &&
    !needsSavedChanges &&
    !needsTextEdits &&
    !flatten &&
    !needsRedactions &&
    !needsMetadata &&
    !needsSecurity &&
    !needsCertificateSignature &&
    !sourceEncrypted;
  if (compressionOnly && saved.length >= bytes.byteLength) {
    return bytes;
  }
  if (needsCertificateSignature) {
    const { patchCertificateSignature } = await import(
      './pdf-cert-signatures'
    );
    return patchCertificateSignature(saved, certificateSignatures[0]);
  }
  return saved;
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

type SignatureFonts = {
  helvetica: PDFFont | null;
  caveat: PDFFont | null;
};

let signatureFontBytes: Promise<Uint8Array> | null = null;

/** Fetch the bundled Caveat TTF once per session for typed signatures. */
function loadSignatureFontBytes(): Promise<Uint8Array> {
  if (!signatureFontBytes) {
    signatureFontBytes = fetch(SIGNATURE_FONT_URL)
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(
            `Could not load the signature font (${response.status}).`,
          );
        }
        return new Uint8Array(await response.arrayBuffer());
      })
      .catch((cause) => {
        signatureFontBytes = null;
        throw cause;
      });
  }
  return signatureFontBytes;
}

function registerSignatureFontkit(
  document: PDFDocument,
  _pdfLib: typeof import('pdf-lib'),
): void {
  document.registerFontkit(
    fontkit as unknown as Parameters<PDFDocument['registerFontkit']>[0],
  );
}

function signatureMarkerContent(
  id: string,
  source: SignatureSource,
  color: string,
  date?: string,
): string {
  const marker: SignatureMarker = {
    nookedit: 'signature',
    id,
    source,
    color,
    ...(date ? { date } : {}),
  };
  return encodeSignatureMarker(marker);
}

/**
 * Draw a signature into a Stamp appearance stream and attach it to `dict`.
 *
 * The form BBox equals the annotation Rect and commands use page coordinates,
 * matching free-text and ink appearances, so moving the annotation never
 * needs more than a fresh Rect/AP rewrite. Image signatures embed the decoded
 * PNG/JPEG as an XObject; typed signatures draw subset Caveat text.
 */
async function writeSignatureAppearance(
  document: PDFDocument,
  dict: PDFDict,
  rect: PdfRect,
  source: SignatureSource,
  color: string,
  date: string | undefined,
  fonts: SignatureFonts,
  pdfLib: typeof import('pdf-lib'),
): Promise<void> {
  const { PDFName, PDFNumber } = pdfLib;
  const [x, y, width, height] = rect;
  const [red, green, blue] = colorToRgb(color);
  const [cx, cy, cw, ch] = signatureContentRect(rect, !!date);
  const commands = [
    'q',
    `${x.toFixed(2)} ${y.toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re W n`,
  ];
  const xObjects: Record<string, PDFRef> = {};
  const resourceFonts: Record<string, PDFRef> = {};

  if (source.type === 'image') {
    const bytes = signatureImageBytes(source.dataUrl);
    const image =
      signatureImageKind(source.dataUrl) === 'jpg'
        ? await document.embedJpg(bytes)
        : await document.embedPng(bytes);
    const imageWidth = Math.max(1, image.width || source.width);
    const imageHeight = Math.max(1, image.height || source.height);
    const scale = Math.min(cw / imageWidth, ch / imageHeight);
    const drawWidth = Math.max(0.1, imageWidth * scale);
    const drawHeight = Math.max(0.1, imageHeight * scale);
    const dx = cx + (cw - drawWidth) / 2;
    const dy = cy + (ch - drawHeight) / 2;
    commands.push(
      'q',
      `${drawWidth.toFixed(2)} 0 0 ${drawHeight.toFixed(2)} ${dx.toFixed(
        2,
      )} ${dy.toFixed(2)} cm`,
      '/SigIm0 Do',
      'Q',
    );
    xObjects.SigIm0 = image.ref;
  } else if (fonts.caveat) {
    const font = fonts.caveat;
    const size = Math.min(96, Math.max(10, Math.round(source.fontSize)));
    const text = encodableText(font, normalizeSignatureText(source.text));
    let textWidth = 0;
    try {
      textWidth = font.widthOfTextAtSize(text, size);
    } catch {
      textWidth = Math.max(1, text.length * size * 0.48);
    }
    const naturalHeight = size * 1.25;
    const fit = Math.min(
      cw / Math.max(1, textWidth),
      ch / Math.max(1, naturalHeight),
    );
    const drawSize = Math.max(4, size * fit);
    const drawWidth = textWidth * fit;
    const dx = cx + (cw - drawWidth) / 2;
    const baseline = cy + (ch - drawSize * 1.05) / 2 + drawSize * 0.18;
    commands.push(
      'BT',
      `/SigFont ${drawSize.toFixed(2)} Tf`,
      `${red.toFixed(3)} ${green.toFixed(3)} ${blue.toFixed(3)} rg`,
      `1 0 0 1 ${dx.toFixed(2)} ${baseline.toFixed(2)} Tm`,
      `${font.encodeText(text).toString()} Tj`,
      'ET',
    );
    resourceFonts.SigFont = font.ref;
  }

  if (date && fonts.helvetica) {
    const font = fonts.helvetica;
    const size = SIGNATURE_DATE_FONT_SIZE;
    const text = encodableText(font, date);
    let dateWidth = 0;
    try {
      dateWidth = font.widthOfTextAtSize(text, size);
    } catch {
      dateWidth = date.length * size * 0.5;
    }
    const [dr, dg, db] = colorToRgb(SIGNATURE_DATE_COLOR);
    const dx = x + Math.max(0, (width - dateWidth) / 2);
    const baseline = signatureDateBaseline(rect);
    commands.push(
      'BT',
      `/SigDate ${size} Tf`,
      `${dr.toFixed(3)} ${dg.toFixed(3)} ${db.toFixed(3)} rg`,
      `1 0 0 1 ${dx.toFixed(2)} ${baseline.toFixed(2)} Tm`,
      `${font.encodeText(text).toString()} Tj`,
      'ET',
    );
    resourceFonts.SigDate = font.ref;
  }

  commands.push('Q');
  const resources: {
    XObject?: Record<string, PDFRef>;
    Font?: Record<string, PDFRef>;
  } = {};
  if (Object.keys(xObjects).length > 0) resources.XObject = xObjects;
  if (Object.keys(resourceFonts).length > 0) resources.Font = resourceFonts;

  const appearance = document.context.stream(commands.join('\n'), {
    Type: PDFName.of('XObject'),
    Subtype: PDFName.of('Form'),
    BBox: [x, y, x + width, y + height],
    Resources: document.context.obj(resources),
  });

  dict.set(
    PDFName.of('Rect'),
    document.context.obj([x, y, x + width, y + height]),
  );
  dict.set(PDFName.of('C'), document.context.obj(colorToRgb(color)));
  dict.set(
    PDFName.of('Contents'),
    pdfLib.PDFHexString.fromText(signatureLabel(source)),
  );
  dict.set(PDFName.of('F'), PDFNumber.of(4));
  dict.set(
    PDFName.of('AP'),
    document.context.obj({ N: document.context.register(appearance) }),
  );
}

function addSignatureMarker(
  document: PDFDocument,
  page: PDFPage,
  id: string,
  rect: PdfRect,
  source: SignatureSource,
  color: string,
  date: string | undefined,
  pdfLib: typeof import('pdf-lib'),
): PDFDict {
  const { PDFHexString, PDFName } = pdfLib;
  const [x, y, width, height] = rect;
  const dict = document.context.obj({
    Type: PDFName.of('Annot'),
    Subtype: PDFName.of('Stamp'),
    Rect: [x, y, x + width, y + height],
    // Hidden: other viewers keep the source metadata without drawing a stamp.
    F: 2,
    NM: PDFHexString.fromText(signatureMarkerNm(id)),
    T: PDFHexString.fromText(SIGNATURE_MARKER_TITLE),
    Contents: PDFHexString.fromText(
      signatureMarkerContent(id, source, color, date),
    ),
    P: page.ref,
    M: PDFHexString.fromText(pdfDate(new Date())),
  });
  page.node.addAnnot(document.context.register(dict));
  return dict;
}

async function addSignatureDraft(
  document: PDFDocument,
  page: PDFPage,
  draft: AnnotationDraft,
  rect: PdfRect,
  fonts: SignatureFonts,
  pdfLib: typeof import('pdf-lib'),
): Promise<void> {
  const source = draft.signature;
  if (!source) return;
  const { PDFHexString, PDFName } = pdfLib;
  const modified = PDFHexString.fromText(pdfDate(new Date()));
  const visible = document.context.obj({
    Type: PDFName.of('Annot'),
    Subtype: PDFName.of('Stamp'),
    F: 4,
    P: page.ref,
    NM: PDFHexString.fromText(signatureNm(draft.id)),
    T: PDFHexString.fromText(SIGNATURE_TITLE),
    M: modified,
  });
  await writeSignatureAppearance(
    document,
    visible,
    rect,
    source,
    draft.color,
    draft.signatureDate,
    fonts,
    pdfLib,
  );
  page.node.addAnnot(document.context.register(visible));
  addSignatureMarker(
    document,
    page,
    draft.id,
    rect,
    source,
    draft.color,
    draft.signatureDate,
    pdfLib,
  );
}

type SignatureAnnotRefs = {
  visibleEntry: unknown;
  visibleDict: PDFDict | null;
  markerEntry: unknown;
  markerDict: PDFDict | null;
};

function lookupAnnotDict(
  document: PDFDocument,
  entry: unknown,
  pdfLib: typeof import('pdf-lib'),
): PDFDict | undefined {
  const { PDFDict, PDFRef } = pdfLib;
  return entry instanceof PDFRef
    ? document.context.lookupMaybe(entry, PDFDict)
    : entry instanceof PDFDict
      ? entry
      : undefined;
}

function findSignatureAnnotRefs(
  document: PDFDocument,
  annots: PDFArray,
  change: SavedAnnotationChange,
  pdfLib: typeof import('pdf-lib'),
): SignatureAnnotRefs {
  const { PDFName } = pdfLib;
  const refs: SignatureAnnotRefs = {
    visibleEntry: null,
    visibleDict: null,
    markerEntry: null,
    markerDict: null,
  };
  const visibleNm = signatureNm(change.id);
  const markerNm = signatureMarkerNm(change.id);
  const expectedRect = change.rects[0];

  for (let index = 0; index < annots.size(); index += 1) {
    const entry = annots.get(index);
    const dict = lookupAnnotDict(document, entry, pdfLib);
    if (!dict) continue;
    const subtype = dict
      .lookupMaybe(PDFName.of('Subtype'), PDFName)
      ?.decodeText();
    if (subtype !== 'Stamp') continue;
    const nm = textValue(dict, PDFName.of('NM'), pdfLib);
    const title = textValue(dict, PDFName.of('T'), pdfLib);

    if (!refs.visibleDict) {
      const byNm = nm === visibleNm;
      let byFallback = false;
      if (!byNm && title === SIGNATURE_TITLE && expectedRect) {
        const rect = rectOf(dict, pdfLib);
        byFallback = !!rect && sameRect(rect, expectedRect);
      }
      if (byNm || byFallback) {
        refs.visibleEntry = entry;
        refs.visibleDict = dict;
        continue;
      }
    }

    if (!refs.markerDict) {
      const byNm = nm === markerNm;
      let byFallback = false;
      if (!byNm && title === SIGNATURE_MARKER_TITLE) {
        const marker = parseSignatureMarker(
          textValue(dict, PDFName.of('Contents'), pdfLib),
        );
        byFallback = marker?.id === change.id;
      }
      if (byNm || byFallback) {
        refs.markerEntry = entry;
        refs.markerDict = dict;
      }
    }
  }
  return refs;
}

async function applySignatureSavedChange(
  document: PDFDocument,
  annots: PDFArray,
  change: SavedAnnotationChange,
  pdfLib: typeof import('pdf-lib'),
  fonts: SignatureFonts,
): Promise<void> {
  const { PDFHexString, PDFName } = pdfLib;
  const refs = findSignatureAnnotRefs(document, annots, change, pdfLib);
  const visible = refs.visibleDict;
  if (!visible) return;

  if (change.deleted) {
    const removeEntries = [refs.visibleEntry, refs.markerEntry].filter(
      (entry): entry is NonNullable<typeof entry> => entry !== null,
    );
    for (const entry of removeEntries) {
      const index = annots.indexOf(entry as never);
      if (index !== undefined) annots.remove(index);
    }
    return;
  }

  const modified = PDFHexString.fromText(pdfDate(new Date()));
  const oldRect = rectOf(visible, pdfLib) ?? change.rects[0];
  let nextRect = oldRect;
  if (change.geometry?.rects[0]) {
    nextRect = change.geometry.rects[0];
  } else if (change.move && oldRect) {
    nextRect = translateRects([oldRect], change.move.dx, change.move.dy)[0];
  }

  const marker = refs.markerDict
    ? parseSignatureMarker(
        textValue(refs.markerDict, PDFName.of('Contents'), pdfLib),
      )
    : null;

  if (marker) {
    const color = change.color ?? marker.color;
    const date =
      change.signatureDate === null
        ? undefined
        : change.signatureDate ?? marker.date;
    await writeSignatureAppearance(
      document,
      visible,
      nextRect,
      marker.source,
      color,
      date,
      fonts,
      pdfLib,
    );
    if (refs.markerDict) {
      const [x, y, width, height] = nextRect;
      refs.markerDict.set(
        PDFName.of('Rect'),
        document.context.obj([x, y, x + width, y + height]),
      );
      refs.markerDict.set(
        PDFName.of('Contents'),
        PDFHexString.fromText(
          signatureMarkerContent(marker.id, marker.source, color, date),
        ),
      );
      refs.markerDict.set(PDFName.of('M'), modified);
    }
  } else {
    const [x, y, width, height] = nextRect;
    visible.set(
      PDFName.of('Rect'),
      document.context.obj([x, y, x + width, y + height]),
    );
    if (change.color) {
      visible.set(
        PDFName.of('C'),
        document.context.obj(colorToRgb(change.color)),
      );
    }
  }

  visible.set(PDFName.of('M'), modified);
}

/**
 * Apply content edits and deletions to annotations already in the PDF.
 *
 * The source page is mapped through the plan, so changes follow reordered or
 * duplicated pages. Matching uses the annotation subtype and geometry first,
 * then original contents and title, then geometry alone as a fallback.
 * Signatures are matched by the stable ids stored in their NM entries.
 */
async function applySavedAnnotationChanges(
  document: PDFDocument,
  plan: PagePlan,
  changes: SavedAnnotationChange[],
  pdfLib: typeof import('pdf-lib'),
  freeTextFont: PDFFont | null,
  signatureFonts: SignatureFonts,
): Promise<void> {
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

      if (change.kind === 'signature') {
        await applySignatureSavedChange(
          document,
          annots,
          change,
          pdfLib,
          signatureFonts,
        );
        continue;
      }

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
async function addAnnotationDrafts(
  document: PDFDocument,
  plan: PagePlan,
  drafts: AnnotationDraft[],
  pdfLib: typeof import('pdf-lib'),
  freeTextFont: PDFFont | null,
  signatureFonts: SignatureFonts,
): Promise<void> {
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

    if (draft.kind === 'signature') {
      if (draft.signature) {
        await addSignatureDraft(
          document,
          page,
          draft,
          rect,
          signatureFonts,
          pdfLib,
        );
      }
      continue;
    }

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

type ResolvedAppearance = {
  stream: import('pdf-lib').PDFStream;
  ref: PDFRef;
};

/** Resolve an annotation's normal appearance, including widget state dicts. */
function resolveNormalAppearance(
  document: PDFDocument,
  dict: PDFDict,
  pdfLib: typeof import('pdf-lib'),
): ResolvedAppearance | null {
  const { PDFDict, PDFName, PDFRef, PDFStream } = pdfLib;
  const ap = dict.lookupMaybe(PDFName.of('AP'), PDFDict);
  if (!ap) return null;
  const n = ap.get(PDFName.of('N'));

  const asStream = (value: unknown): ResolvedAppearance | null => {
    if (value instanceof PDFRef) {
      const stream = document.context.lookupMaybe(value, PDFStream);
      return stream ? { stream, ref: value } : null;
    }
    if (value instanceof PDFStream) {
      return { stream: value, ref: document.context.register(value) };
    }
    return null;
  };

  const direct = asStream(n);
  if (direct) return direct;

  if (n instanceof PDFDict) {
    const keys = n.keys().map((key) => key.decodeText());
    const ordered = ['Yes', 'On', ...keys.filter((key) => key !== 'Yes' && key !== 'On')];
    for (const key of ordered) {
      const entry = asStream(n.get(PDFName.of(key)));
      if (entry) return entry;
    }
  }
  return null;
}

function pdfColor(
  dict: PDFDict,
  pdfLib: typeof import('pdf-lib'),
  fallback: [number, number, number],
): [number, number, number] {
  const { PDFArray, PDFName } = pdfLib;
  const array = dict.lookupMaybe(PDFName.of('C'), PDFArray);
  if (!array) return fallback;
  const values = numbersOf(array, 0, array.size(), pdfLib);
  if (!values || values.length === 0) return fallback;
  if (values.length === 1) {
    const [gray] = values;
    return [gray, gray, gray];
  }
  if (values.length >= 4) {
    const [c, m, y, k] = values;
    return [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];
  }
  if (values.length >= 3) {
    return [values[0], values[1], values[2]];
  }
  return fallback;
}

function fixed(value: number): string {
  return value.toFixed(2);
}

/**
 * Redraw markup, ink, and note annotations that have no appearance stream.
 *
 * NookEdit writes /AP for ink, text, and signatures only; highlights and
 * notes are normally painted by the viewer overlay. Flattening must still
 * leave their marks on the page once their annotation dictionaries are gone.
 */
function flattenFallbackCommands(
  document: PDFDocument,
  page: PDFPage,
  dict: PDFDict,
  subtype: string,
  rect: PdfRect,
  pdfLib: typeof import('pdf-lib'),
): string[] | null {
  const { PDFName, PDFNumber } = pdfLib;
  const [x, y, width, height] = rect;
  const commands: string[] = [];

  if (subtype === 'Text') {
    const [r, g, b] = pdfColor(dict, pdfLib, [0.95, 0.76, 0.31]);
    commands.push(
      'q',
      `${fixed(r)} ${fixed(g)} ${fixed(b)} rg`,
      `${fixed(Math.max(0.5, r * 0.55))} ${fixed(Math.max(0.5, g * 0.55))} ${fixed(
        Math.max(0.5, b * 0.45),
      )} RG`,
      '1 w',
      `${fixed(x)} ${fixed(y)} ${fixed(width)} ${fixed(height)} re`,
      'B',
      'Q',
    );
    return commands;
  }

  if (subtype === 'Ink') {
    const paths = inkListsOf(dict, pdfLib);
    if (paths.length === 0) return null;
    const [r, g, b] = pdfColor(dict, pdfLib, [0.78, 0.57, 0.91]);
    commands.push(
      'q',
      `${fixed(r)} ${fixed(g)} ${fixed(b)} RG`,
      '2 w',
      '1 J',
      '1 j',
    );
    for (const path of paths) {
      for (let index = 0; index + 1 < path.length; index += 2) {
        commands.push(
          `${fixed(path[index])} ${fixed(path[index + 1])} ${
            index === 0 ? 'm' : 'l'
          }`,
        );
      }
      commands.push('S');
    }
    commands.push('Q');
    return commands;
  }

  if (
    subtype !== 'Highlight' &&
    subtype !== 'Underline' &&
    subtype !== 'StrikeOut' &&
    subtype !== 'Squiggly'
  ) {
    return null;
  }

  const [r, g, b] = pdfColor(dict, pdfLib, [1, 0.84, 0.31]);
  const quads = quadPointsOf(dict, pdfLib);
  const boxes: PdfQuad[] =
    quads.length > 0
      ? quads
      : [[x, y + height, x + width, y + height, x, y, x + width, y]];

  if (subtype === 'Highlight') {
    const ca = dict.lookupMaybe(PDFName.of('CA'), PDFNumber)?.asNumber();
    const alpha = ca !== undefined && Number.isFinite(ca) ? ca : 0.45;
    commands.push('q');
    if (alpha < 0.999) {
      const key = page.node.newExtGState(
        'FlatAlpha',
        document.context.obj({ ca: alpha, CA: alpha }),
      );
      commands.push(`/${key} gs`);
    }
    commands.push(`${fixed(r)} ${fixed(g)} ${fixed(b)} rg`);
    for (const quad of boxes) {
      const order = [0, 1, 3, 2];
      const points = order.map((corner) => [
        quad[corner * 2],
        quad[corner * 2 + 1],
      ]);
      commands.push(
        `${fixed(points[0][0])} ${fixed(points[0][1])} m`,
        ...points
          .slice(1)
          .map(([px, py]) => `${fixed(px)} ${fixed(py)} l`),
        'h',
      );
    }
    commands.push('f', 'Q');
    return commands;
  }

  commands.push('q', `${fixed(r)} ${fixed(g)} ${fixed(b)} RG`, '1 w', '1 J');
  for (const quad of boxes) {
    // Quad order is top-left, top-right, bottom-left, bottom-right.
    const topLeft = [quad[0], quad[1]];
    const topRight = [quad[2], quad[3]];
    const bottomLeft = [quad[4], quad[5]];
    const bottomRight = [quad[6], quad[7]];
    if (subtype === 'Squiggly') {
      const length = Math.hypot(
        bottomRight[0] - bottomLeft[0],
        bottomRight[1] - bottomLeft[1],
      );
      const steps = Math.max(2, Math.min(200, Math.round(length / 3)));
      for (let step = 0; step <= steps; step += 1) {
        const t = step / steps;
        const px = bottomLeft[0] + (bottomRight[0] - bottomLeft[0]) * t;
        const py =
          bottomLeft[1] +
          (bottomRight[1] - bottomLeft[1]) * t +
          (step % 2 === 0 ? 0.8 : -0.8);
        commands.push(`${fixed(px)} ${fixed(py)} ${step === 0 ? 'm' : 'l'}`);
      }
      commands.push('S');
      continue;
    }
    if (subtype === 'StrikeOut') {
      const yMid = (topLeft[1] + bottomLeft[1]) / 2;
      const yMidRight = (topRight[1] + bottomRight[1]) / 2;
      commands.push(
        `${fixed(topLeft[0])} ${fixed(yMid)} m`,
        `${fixed(topRight[0])} ${fixed(yMidRight)} l`,
        'S',
      );
      continue;
    }
    commands.push(
      `${fixed(bottomLeft[0])} ${fixed(bottomLeft[1])} m`,
      `${fixed(bottomRight[0])} ${fixed(bottomRight[1])} l`,
      'S',
    );
  }
  commands.push('Q');
  return commands;
}

/**
 * Bake annotations and form fields into page content and drop annotation
 * dictionaries.
 *
 * Used only for explicit "flatten on export" exports; the library copy keeps
 * its annotations so it stays editable. Appearance streams are painted with
 * their BBox mapped into the annotation Rect, matching how viewers draw them.
 * Hidden NookEdit markers (text-edit and signature source) are silently
 * removed instead of painted.
 */
async function flattenDocument(
  document: PDFDocument,
  pdfLib: typeof import('pdf-lib'),
): Promise<void> {
  const { PDFArray, PDFDict, PDFName, PDFNumber } = pdfLib;

  const acroForm = document.catalog.lookupMaybe(
    PDFName.of('AcroForm'),
    PDFDict,
  );
  let flattenedForm = false;
  if (acroForm) {
    const fields = acroForm.lookupMaybe(PDFName.of('Fields'), PDFArray);
    if (fields && fields.size() > 0) {
      try {
        document.getForm().flatten();
        flattenedForm = true;
      } catch (cause) {
        console.warn('Could not flatten PDF form fields', cause);
      }
    }
  }

  for (const page of document.getPages()) {
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (!annots || annots.size() === 0) continue;

    const entries: unknown[] = [];
    for (let index = 0; index < annots.size(); index += 1) {
      entries.push(annots.get(index));
    }

    const commands: string[] = [];
    for (const entry of entries) {
      const dict = lookupAnnotDict(document, entry, pdfLib);
      if (!dict) continue;

      const subtype =
        dict.lookupMaybe(PDFName.of('Subtype'), PDFName)?.decodeText() ?? '';
      const flags =
        dict.lookupMaybe(PDFName.of('F'), PDFNumber)?.asNumber() ?? 0;
      // Hidden markers (and hidden annotations generally) are metadata only.
      if ((flags & 2) !== 0) continue;
      if (subtype === 'Popup' || subtype === 'Link') continue;

      const rect = rectOf(dict, pdfLib);
      const appearance = resolveNormalAppearance(document, dict, pdfLib);
      const bbox =
        appearance?.stream.dict.lookupMaybe(PDFName.of('BBox'), PDFArray) ??
        null;
      const bounds = bbox ? numbersOf(bbox, 0, 4, pdfLib) : null;

      if (rect && appearance && bounds) {
        const bx = Math.min(bounds[0], bounds[2]);
        const by = Math.min(bounds[1], bounds[3]);
        const bw = Math.abs(bounds[2] - bounds[0]);
        const bh = Math.abs(bounds[3] - bounds[1]);
        if (bw > 0 && bh > 0) {
          const scaleX = rect[2] / bw;
          const scaleY = rect[3] / bh;
          const tx = rect[0] - bx * scaleX;
          const ty = rect[1] - by * scaleY;
          const key = page.node.newXObject('FlatAnnot', appearance.ref);
          commands.push(
            'q',
            `${scaleX.toFixed(5)} 0 0 ${scaleY.toFixed(5)} ${tx.toFixed(2)} ${ty.toFixed(2)} cm`,
            `/${key} Do`,
            'Q',
          );
          continue;
        }
      }

      if (rect) {
        const fallback = flattenFallbackCommands(
          document,
          page,
          dict,
          subtype,
          rect,
          pdfLib,
        );
        if (fallback) commands.push(...fallback);
      }
    }

    if (commands.length > 0) {
      const content = document.context.stream(
        ['q', ...commands, 'Q'].join('\n'),
      );
      page.node.addContentStream(document.context.register(content));
    }
    page.node.delete(PDFName.of('Annots'));
  }

  if (flattenedForm) {
    const currentForm = document.catalog.lookupMaybe(
      PDFName.of('AcroForm'),
      PDFDict,
    );
    const fields = currentForm?.lookupMaybe(PDFName.of('Fields'), PDFArray);
    if (!fields || fields.size() === 0) {
      document.catalog.delete(PDFName.of('AcroForm'));
    }
  }
}
