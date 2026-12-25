import type { PdfEffectiveEncryption } from './pdf-security';

/**
 * Page ranges are zero-based and inclusive, matching pdf-lib's page indices.
 */
export type PageRange = {
  from: number;
  to: number;
};

export type PdfPart = {
  range: PageRange;
  bytes: Uint8Array;
};

/**
 * Options for copying pages out of the source PDF. When either field is set
 * the source is read through the sanitized encrypted loader, and each new part
 * is protected with `encryption` before it is written.
 */
export type PdfComposeOptions = {
  password?: string;
  encryption?: PdfEffectiveEncryption | null;
};

async function loadComposeSource(
  bytes: Uint8Array,
  options?: PdfComposeOptions,
) {
  const pdfLib = await import('pdf-lib');
  if (options?.encryption || options?.password) {
    const { loadSanitizedPdfDocument } = await import('./pdf-security');
    return loadSanitizedPdfDocument(bytes, options.password ?? '');
  }
  return pdfLib.PDFDocument.load(bytes, { updateMetadata: false });
}

async function saveComposePart(
  part: import('pdf-lib').PDFDocument,
  options?: PdfComposeOptions,
): Promise<Uint8Array> {
  if (options?.encryption) {
    const { applyPdfEncryption } = await import('./pdf-security');
    applyPdfEncryption(part, options.encryption);
  }
  return part.save();
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Clamp a user-entered range to the document and put its ends in order. */
export function normalizeRange(
  from: number,
  to: number,
  pageCount: number,
): PageRange {
  if (pageCount <= 0) throw new Error('A PDF must have at least one page.');

  const first = clamp(Math.min(from, to), 0, pageCount - 1);
  const last = clamp(Math.max(from, to), 0, pageCount - 1);
  return { from: first, to: last };
}

/** One range per page, used by "split into single pages". */
export function eachPageRange(pageCount: number): PageRange[] {
  return Array.from({ length: Math.max(0, pageCount) }, (_, index) => ({
    from: index,
    to: index,
  }));
}

export function rangePageCount(range: PageRange): number {
  return range.to - range.from + 1;
}

/**
 * Parse a human page selection such as `1-3, 5, 8-9` into zero-based page
 * indices. An empty string means every page. Repeated pages are kept in the
 * order they were written, so the caller can build a custom page order.
 */
export function parsePageRangeList(text: string, pageCount: number): number[] {
  if (pageCount <= 0) throw new Error('A PDF must have at least one page.');

  const trimmed = text.trim();
  if (trimmed === '') {
    return Array.from({ length: pageCount }, (_, index) => index);
  }

  const indices: number[] = [];
  for (const token of trimmed.split(',')) {
    const part = token.trim();
    if (part === '') continue;

    const match = /^(\d+)\s*(?:-\s*(\d+))?$/.exec(part);
    if (!match) {
      throw new Error(`"${part}" is not a page number or range.`);
    }

    const first = Number.parseInt(match[1], 10);
    const last = match[2] ? Number.parseInt(match[2], 10) : first;
    if (first < 1 || last < 1) {
      throw new Error('Page numbers start at 1.');
    }

    const range = normalizeRange(first - 1, last - 1, pageCount);
    for (let page = range.from; page <= range.to; page += 1) {
      indices.push(page);
    }
  }

  if (indices.length === 0) {
    throw new Error('Choose at least one page.');
  }

  return indices;
}

/** Count pages in a PDF without keeping the document open. */
export async function pdfPageCount(bytes: Uint8Array): Promise<number> {
  const pdfLib = await import('pdf-lib');
  const document = await pdfLib.PDFDocument.load(bytes, {
    updateMetadata: false,
  });
  return document.getPageCount();
}

/** Copy a selected set of pages, in the given order, into a new PDF. */
export async function extractPdfPages(
  sourceBytes: Uint8Array,
  indices: number[],
  options?: PdfComposeOptions,
): Promise<Uint8Array> {
  if (indices.length === 0) {
    throw new Error('Choose at least one page to extract.');
  }

  const pdfLib = await import('pdf-lib');
  const source = await loadComposeSource(sourceBytes, options);
  const pageCount = source.getPageCount();
  const safe = indices.map((index) => clamp(index, 0, pageCount - 1));

  const part = await pdfLib.PDFDocument.create();
  const pages = await part.copyPages(source, safe);
  for (const page of pages) part.addPage(page);
  return saveComposePart(part, options);
}

export type PdfMergePart = {
  bytes: Uint8Array;
  /** Zero-based page indices to copy. Omit for every page. */
  indices?: number[];
};

/**
 * Concatenate PDFs, optionally keeping only selected pages from each source.
 * Metadata is left alone so merging does not rewrite source modification dates.
 */
export async function mergePdfParts(
  parts: PdfMergePart[],
): Promise<Uint8Array> {
  if (parts.length < 2) {
    throw new Error('Merging needs at least two PDFs.');
  }

  // pdf-lib is large, so it only loads when a merge or split actually runs.
  const pdfLib = await import('pdf-lib');
  const merged = await pdfLib.PDFDocument.create();

  for (const part of parts) {
    const source = await pdfLib.PDFDocument.load(part.bytes, {
      updateMetadata: false,
    });
    const pageCount = source.getPageCount();
    const indices = part.indices ?? source.getPageIndices();
    if (indices.length === 0) {
      throw new Error('A merge source has no pages selected.');
    }
    const safe = indices.map((index) => clamp(index, 0, pageCount - 1));
    const pages = await merged.copyPages(source, safe);
    for (const page of pages) merged.addPage(page);
  }

  return merged.save();
}

/**
 * Concatenate PDFs in the given order. Metadata is left alone so merging does
 * not rewrite source modification dates.
 */
export async function mergePdfBytes(
  sources: Uint8Array[],
): Promise<Uint8Array> {
  return mergePdfParts(sources.map((bytes) => ({ bytes })));
}

/**
 * Extract each range into its own document. This uses pdf-lib's page copy, so
 * document-level data such as outlines and AcroForm definitions is not carried
 * into the parts; page content, annotations, and rotations are.
 */
export async function splitPdfBytes(
  sourceBytes: Uint8Array,
  ranges: PageRange[],
  options?: PdfComposeOptions,
): Promise<PdfPart[]> {
  if (ranges.length === 0) throw new Error('Choose at least one page range.');

  const pdfLib = await import('pdf-lib');
  const source = await loadComposeSource(sourceBytes, options);
  const pageCount = source.getPageCount();
  const parts: PdfPart[] = [];

  for (const requested of ranges) {
    const range = normalizeRange(requested.from, requested.to, pageCount);
    const indices = Array.from(
      { length: rangePageCount(range) },
      (_, offset) => range.from + offset,
    );

    const part = await pdfLib.PDFDocument.create();
    const pages = await part.copyPages(source, indices);
    for (const page of pages) part.addPage(page);

    parts.push({ range, bytes: await saveComposePart(part, options) });
  }

  return parts;
}
