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
 * Concatenate PDFs in the given order. Metadata is left alone so merging does
 * not rewrite source modification dates.
 */
export async function mergePdfBytes(
  sources: Uint8Array[],
): Promise<Uint8Array> {
  if (sources.length < 2) {
    throw new Error('Merging needs at least two PDFs.');
  }

  // pdf-lib is large, so it only loads when a merge or split actually runs.
  const pdfLib = await import('pdf-lib');
  const merged = await pdfLib.PDFDocument.create();

  for (const bytes of sources) {
    const source = await pdfLib.PDFDocument.load(bytes, {
      updateMetadata: false,
    });
    const pages = await merged.copyPages(source, source.getPageIndices());
    for (const page of pages) merged.addPage(page);
  }

  return merged.save();
}

/**
 * Extract each range into its own document. This uses pdf-lib's page copy, so
 * document-level data such as outlines and AcroForm definitions is not carried
 * into the parts; page content, annotations, and rotations are.
 */
export async function splitPdfBytes(
  sourceBytes: Uint8Array,
  ranges: PageRange[],
): Promise<PdfPart[]> {
  if (ranges.length === 0) throw new Error('Choose at least one page range.');

  const pdfLib = await import('pdf-lib');
  const source = await pdfLib.PDFDocument.load(sourceBytes, {
    updateMetadata: false,
  });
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

    parts.push({ range, bytes: await part.save() });
  }

  return parts;
}
