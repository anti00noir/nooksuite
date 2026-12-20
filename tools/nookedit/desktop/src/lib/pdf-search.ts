import type { PDFDocumentProxy } from 'pdfjs-dist';

import type { PdfRect } from './pdf-annotations';
import type { PagePlan } from './pdf-pages';
import {
  applyTextEdits,
  readPageText,
  type PdfTextEdit,
  type PdfTextLine,
} from './pdf-text';

/** One text match on a page, in the coordinates the viewer already uses. */
export type PdfSearchHit = {
  /** Zero-based index in the page plan the search ran against. */
  planIndex: number;
  /** Zero-based source page index. */
  page: number;
  entryKey: string;
  lineKey: string;
  text: string;
  matchStart: number;
  matchLength: number;
  /** PDF-space rectangle covering the matched text. */
  rect: PdfRect;
};

/** Maximum matches kept for one query so a common word cannot freeze the UI. */
export const MAX_SEARCH_HITS = 500;

/**
 * Approximate the rectangle a substring occupies in a line.
 *
 * Text runs are not split into per-glyph positions by pdf.js here, so the
 * match is proportioned across the line's box. That is enough to scroll and
 * highlight the right area.
 */
export function matchRect(
  line: Pick<PdfTextLine, 'rect' | 'text'>,
  start: number,
  length: number,
): PdfRect {
  const total = Math.max(1, line.text.length);
  const left = Math.min(start, total);
  const width = Math.max(1, Math.min(length, total - left));
  const x = line.rect[0] + (line.rect[2] * left) / total;
  return [
    x,
    line.rect[1],
    Math.max(2, (line.rect[2] * width) / total),
    line.rect[3],
  ];
}

/** All occurrences of `query` in `text`, case-insensitively, without overlap. */
export function findTextMatches(text: string, query: string): number[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const haystack = text.toLowerCase();
  const starts: number[] = [];
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const start = haystack.indexOf(needle, from);
    if (start === -1) break;
    starts.push(start);
    from = start + needle.length;
  }
  return starts;
}

/**
 * Search one set of lines and build hits for a page-plan entry.
 *
 * Exported separately from the PDF pass so callers can search the current
 * page's unsaved lines without reopening it.
 */
export function searchLines(
  lines: PdfTextLine[],
  query: string,
  target: {
    planIndex: number;
    page: number;
    entryKey: string;
  },
  limit = MAX_SEARCH_HITS,
): PdfSearchHit[] {
  const needle = query.trim();
  if (!needle) return [];

  const hits: PdfSearchHit[] = [];
  for (const line of lines) {
    for (const start of findTextMatches(line.text, needle)) {
      hits.push({
        planIndex: target.planIndex,
        page: target.page,
        entryKey: target.entryKey,
        lineKey: line.key,
        text: line.text,
        matchStart: start,
        matchLength: needle.length,
        rect: matchRect(line, start, needle.length),
      });
      if (hits.length >= limit) return hits;
    }
  }
  return hits;
}

/**
 * Search every page in the current plan, including unsaved text edits.
 *
 * Reads pages one at a time so a large document does not pull all of its text
 * into memory at once. The plan is read as passed; callers re-run the search
 * if the plan changes.
 */
export async function searchPdfText(
  pdf: PDFDocumentProxy,
  plan: PagePlan,
  edits: PdfTextEdit[],
  query: string,
  limit = MAX_SEARCH_HITS,
): Promise<PdfSearchHit[]> {
  const needle = query.trim();
  if (!needle) return [];

  const hits: PdfSearchHit[] = [];
  const cache = new Map<number, PdfTextLine[]>();

  for (let planIndex = 0; planIndex < plan.length; planIndex += 1) {
    const entry = plan[planIndex];
    // Inserted pages have no text in the source PDF to search.
    if (entry.insert) continue;
    let sourceLines = cache.get(entry.source);
    if (!sourceLines) {
      const page = await pdf.getPage(entry.source + 1);
      sourceLines = await readPageText(page);
      cache.set(entry.source, sourceLines);
    }

    const pageEdits = edits.filter((edit) => edit.entryKey === entry.key);
    const lines = applyTextEdits(sourceLines, pageEdits);
    hits.push(
      ...searchLines(
        lines,
        needle,
        { planIndex, page: entry.source, entryKey: entry.key },
        limit - hits.length,
      ),
    );
    if (hits.length >= limit) break;
  }

  return hits;
}
