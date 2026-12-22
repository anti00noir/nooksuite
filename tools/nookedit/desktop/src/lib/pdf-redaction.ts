import type { PageViewport } from 'pdfjs-dist';
import type {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFPage,
  PDFRef,
  PDFStream,
} from 'pdf-lib';

import type { PdfRect } from './pdf-annotations';

/**
 * One area the user marked for redaction.
 *
 * `rect` is in PDF user space on the source page, so it stays attached to the
 * page when the page is rotated or moved in the plan. Redactions are written
 * into the saved PDF: the content under each rectangle is removed, not merely
 * covered.
 */
export type PdfRedactionMark = {
  id: string;
  /** Page-plan entry key, so the mark follows its page through reordering. */
  entryKey: string;
  /** Zero-based page index in the source PDF. */
  page: number;
  /** PDF-space rectangle [x, y, width, height]. */
  rect: PdfRect;
};

export type RedactionResult = {
  pages: number;
  removedTextOps: number;
  removedPaths: number;
  removedXObjects: number;
  removedAnnotations: number;
  boxes: number;
};

type Matrix = [number, number, number, number, number, number];
type BBox = [number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const EPSILON = 0.01;

export function rectFromPoints(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): PdfRect {
  return [
    Math.min(x1, x2),
    Math.min(y1, y2),
    Math.abs(x2 - x1),
    Math.abs(y2 - y1),
  ];
}

/** Convert a drag on the rendered canvas into a PDF user-space rectangle. */
export function viewportRectToPdf(
  viewport: PageViewport,
  start: { x: number; y: number },
  end: { x: number; y: number },
): PdfRect {
  const [x1, y1] = viewport.convertToPdfPoint(start.x, start.y);
  const [x2, y2] = viewport.convertToPdfPoint(end.x, end.y);
  return rectFromPoints(x1, y1, x2, y2);
}

/** True when two PDF-space rectangles overlap with visible area. */
export function rectsOverlap(a: PdfRect, b: PdfRect): boolean {
  return (
    a[0] + EPSILON < b[0] + b[2] &&
    a[0] + a[2] - EPSILON > b[0] &&
    a[1] + EPSILON < b[1] + b[3] &&
    a[1] + a[3] - EPSILON > b[1]
  );
}

/** True when a valid rectangle has positive width and height. */
export function isValidRect(rect: PdfRect): boolean {
  return (
    rect[2] > EPSILON &&
    rect[3] > EPSILON &&
    rect.every((value) => Number.isFinite(value))
  );
}

/**
 * Remove page content covered by redaction rectangles and paint solid black
 * boxes in its place.
 *
 * The page content stream is rewritten without text-showing operators, path
 * segments, images, and form XObjects that intersect a redaction rectangle.
 * Annotations (including hidden edit markers and form widgets) that intersect
 * are removed, and unreachable indirect objects are pruned so the old bytes do
 * not remain in the file. This is intentionally destructive; callers must warn
 * the user before saving or exporting.
 */
export async function applyRedactions(
  document: PDFDocument,
  plan: Array<{ key: string }>,
  redactions: PdfRedactionMark[],
  pdfLib: typeof import('pdf-lib'),
): Promise<RedactionResult> {
  const result: RedactionResult = {
    pages: 0,
    removedTextOps: 0,
    removedPaths: 0,
    removedXObjects: 0,
    removedAnnotations: 0,
    boxes: 0,
  };
  if (redactions.length === 0) return result;

  const marksByPage = new Map<number, PdfRedactionMark[]>();
  const indexByKey = new Map(plan.map((entry, index) => [entry.key, index]));
  for (const mark of redactions) {
    const pageIndex = indexByKey.get(mark.entryKey);
    if (pageIndex === undefined || !isValidRect(mark.rect)) continue;
    const list = marksByPage.get(pageIndex) ?? [];
    list.push(mark);
    marksByPage.set(pageIndex, list);
  }

  for (const [pageIndex, marks] of [...marksByPage.entries()].sort(
    (a, b) => a[0] - b[0],
  )) {
    const page = document.getPage(pageIndex);
    const rects = marks.map((mark) => mark.rect);
    const pageStats = redactPage(document, page, rects, pdfLib);
    result.pages += 1;
    result.removedTextOps += pageStats.removedTextOps;
    result.removedPaths += pageStats.removedPaths;
    result.removedXObjects += pageStats.removedXObjects;
    result.removedAnnotations += pageStats.removedAnnotations;
    // A cached page thumbnail is a picture of the unredacted page.
    page.node.delete(pdfLib.PDFName.of('Thumb'));

    // Paint the visible redaction boxes last so they sit above anything left.
    const commands = ['q', '0 g'];
    for (const [x, y, width, height] of rects) {
      commands.push(
        `${fmt(x)} ${fmt(y)} ${fmt(width)} ${fmt(height)} re f`,
      );
    }
    commands.push('Q');
    const stream = document.context.register(
      document.context.stream(`${commands.join('\n')}\n`),
    );
    page.node.addContentStream(stream);
    result.boxes += rects.length;
  }

  if (result.pages > 0) {
    pruneUnreachableObjects(document, pdfLib);
  }

  return result;
}

/**
 * Delete indirect objects no longer reachable from the trailer. Removing an
 * annotation or content stream only unlinks its direct object; nested
 * appearance streams and resources would otherwise still be serialized and
 * leak the redacted content.
 */
function pruneUnreachableObjects(
  document: PDFDocument,
  pdfLib: typeof import('pdf-lib'),
): number {
  const { PDFArray, PDFDict, PDFRef, PDFStream } = pdfLib;
  const context = document.context;
  const reachable = new Set<PDFRef>();

  const visit = (value: unknown, depth: number): void => {
    if (!value || depth > 200) return;
    if (value instanceof PDFRef) {
      if (reachable.has(value)) return;
      reachable.add(value);
      const target = context.lookup(value);
      if (target) visit(target, depth + 1);
      return;
    }
    if (value instanceof PDFDict) {
      for (const [, child] of value.entries()) visit(child, depth + 1);
      return;
    }
    if (value instanceof PDFArray) {
      for (let index = 0; index < value.size(); index += 1) {
        visit(value.get(index), depth + 1);
      }
      return;
    }
    if (value instanceof PDFStream) {
      visit(value.dict, depth + 1);
    }
  };

  visit(document.catalog, 0);
  for (const value of Object.values(context.trailerInfo)) {
    visit(value, 0);
  }

  let removed = 0;
  for (const [ref] of context.enumerateIndirectObjects()) {
    if (!reachable.has(ref)) {
      if (context.delete(ref)) removed += 1;
    }
  }
  return removed;
}

function fmt(value: number): string {
  return Number(value.toFixed(4)).toString();
}

function redactPage(
  document: PDFDocument,
  page: PDFPage,
  rects: PdfRect[],
  pdfLib: typeof import('pdf-lib'),
): Omit<RedactionResult, 'pages' | 'boxes'> {
  const stats = {
    removedTextOps: 0,
    removedPaths: 0,
    removedXObjects: 0,
    removedAnnotations: 0,
  };

  sanitizePageContent(document, page, rects, pdfLib, stats);
  stats.removedAnnotations += removeRedactedAnnotations(
    document,
    page,
    rects,
    pdfLib,
  );
  return stats;
}

/* -------------------------------------------------------------------------- */
/* Content stream tokenizer                                                   */
/* -------------------------------------------------------------------------- */

type Token =
  | { kind: 'number'; value: number; raw: string; start: number; end: number }
  | { kind: 'name'; value: string; raw: string; start: number; end: number }
  | { kind: 'string'; bytes: number; raw: string; start: number; end: number }
  | { kind: 'array'; items: Token[]; raw: string; start: number; end: number }
  | { kind: 'dict'; raw: string; start: number; end: number }
  | { kind: 'op'; value: string; raw: string; start: number; end: number }
  | { kind: 'delim'; value: string; raw: string; start: number; end: number };

type Operation = {
  op: string;
  operands: Token[];
  raw: string;
  start: number;
  end: number;
};

function isWhitespaceCode(code: number): boolean {
  return (
    code === 0 ||
    code === 9 ||
    code === 10 ||
    code === 12 ||
    code === 13 ||
    code === 32
  );
}

function isDelimiterCode(code: number): boolean {
  return (
    code === 40 || // (
    code === 41 || // )
    code === 60 || // <
    code === 62 || // >
    code === 91 || // [
    code === 93 || // ]
    code === 123 || // {
    code === 125 || // }
    code === 47 || // /
    code === 37 // %
  );
}

class ContentReader {
  pos = 0;

  constructor(private readonly source: string) {}

  private skipSpace(): void {
    const length = this.source.length;
    while (this.pos < length) {
      const code = this.source.charCodeAt(this.pos);
      if (isWhitespaceCode(code)) {
        this.pos += 1;
      } else if (code === 37) {
        // Comment until end of line.
        while (
          this.pos < length &&
          this.source.charCodeAt(this.pos) !== 10 &&
          this.source.charCodeAt(this.pos) !== 13
        ) {
          this.pos += 1;
        }
      } else {
        break;
      }
    }
  }

  next(): Token | null {
    this.skipSpace();
    const length = this.source.length;
    if (this.pos >= length) return null;
    const start = this.pos;
    const code = this.source.charCodeAt(this.pos);

    if (code === 40) return this.readLiteralString(start);
    if (code === 60) {
      if (this.source.charCodeAt(this.pos + 1) === 60) {
        return this.readDictionary(start);
      }
      return this.readHexString(start);
    }
    if (code === 62) {
      if (this.source.charCodeAt(this.pos + 1) === 62) {
        this.pos += 2;
        return {
          kind: 'delim',
          value: '>>',
          raw: '>>',
          start,
          end: this.pos,
        };
      }
      this.pos += 1;
      return {
        kind: 'delim',
        value: '>',
        raw: '>',
        start,
        end: this.pos,
      };
    }
    if (code === 91) {
      this.pos += 1;
      return this.readArray(start);
    }
    if (code === 93) {
      this.pos += 1;
      return {
        kind: 'delim',
        value: ']',
        raw: ']',
        start,
        end: this.pos,
      };
    }
    if (code === 41) {
      this.pos += 1;
      return {
        kind: 'delim',
        value: ')',
        raw: ')',
        start,
        end: this.pos,
      };
    }
    if (code === 47) return this.readName(start);

    // Regular token: number or operator.
    let end = this.pos;
    while (end < length) {
      const next = this.source.charCodeAt(end);
      if (isWhitespaceCode(next) || isDelimiterCode(next)) break;
      end += 1;
    }
    if (end === this.pos) {
      // Stray delimiter such as '{' or '}'.
      this.pos += 1;
      return {
        kind: 'delim',
        value: this.source.slice(start, this.pos),
        raw: this.source.slice(start, this.pos),
        start,
        end: this.pos,
      };
    }
    this.pos = end;
    const raw = this.source.slice(start, end);
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(raw)) {
      const value = Number(raw);
      if (Number.isFinite(value)) {
        return { kind: 'number', value, raw, start, end };
      }
    }

    if (raw === 'BI') {
      return this.readInlineImage(start);
    }

    return { kind: 'op', value: raw, raw, start, end };
  }

  private readLiteralString(start: number): Token {
    const length = this.source.length;
    let index = this.pos + 1;
    let depth = 1;
    let bytes = 0;
    while (index < length && depth > 0) {
      const code = this.source.charCodeAt(index);
      if (code === 92) {
        // Backslash escape.
        index += 1;
        if (index >= length) break;
        const next = this.source.charCodeAt(index);
        if (next === 13) {
          index += 1;
          if (this.source.charCodeAt(index) === 10) index += 1;
        } else if (next === 10) {
          index += 1;
        } else if (next >= 48 && next <= 55) {
          let digits = 0;
          while (
            digits < 3 &&
            index < length &&
            this.source.charCodeAt(index) >= 48 &&
            this.source.charCodeAt(index) <= 55
          ) {
            index += 1;
            digits += 1;
          }
          bytes += 1;
        } else {
          index += 1;
          bytes += 1;
        }
        continue;
      }
      if (code === 40) {
        depth += 1;
        bytes += 1;
        index += 1;
        continue;
      }
      if (code === 41) {
        depth -= 1;
        if (depth === 0) {
          index += 1;
          break;
        }
        bytes += 1;
        index += 1;
        continue;
      }
      bytes += 1;
      index += 1;
    }
    this.pos = index;
    return {
      kind: 'string',
      bytes,
      raw: this.source.slice(start, index),
      start,
      end: index,
    };
  }

  private readHexString(start: number): Token {
    const length = this.source.length;
    let index = this.pos + 1;
    let digits = 0;
    while (index < length) {
      const code = this.source.charCodeAt(index);
      if (code === 62) {
        index += 1;
        break;
      }
      if (
        (code >= 48 && code <= 57) ||
        (code >= 65 && code <= 70) ||
        (code >= 97 && code <= 102)
      ) {
        digits += 1;
      }
      index += 1;
    }
    this.pos = index;
    return {
      kind: 'string',
      bytes: Math.ceil(digits / 2),
      raw: this.source.slice(start, index),
      start,
      end: index,
    };
  }

  private readDictionary(start: number): Token {
    const length = this.source.length;
    let index = this.pos + 2;
    let depth = 1;
    while (index < length && depth > 0) {
      const code = this.source.charCodeAt(index);
      if (code === 37) {
        while (
          index < length &&
          this.source.charCodeAt(index) !== 10 &&
          this.source.charCodeAt(index) !== 13
        ) {
          index += 1;
        }
        continue;
      }
      if (code === 40) {
        // Skip a literal string, including nested parentheses.
        index += 1;
        let stringDepth = 1;
        while (index < length && stringDepth > 0) {
          const inner = this.source.charCodeAt(index);
          if (inner === 92) {
            index += 2;
            continue;
          }
          if (inner === 40) stringDepth += 1;
          else if (inner === 41) stringDepth -= 1;
          index += 1;
        }
        continue;
      }
      if (code === 60 && this.source.charCodeAt(index + 1) === 60) {
        depth += 1;
        index += 2;
        continue;
      }
      if (code === 62 && this.source.charCodeAt(index + 1) === 62) {
        depth -= 1;
        index += 2;
        continue;
      }
      if (code === 60) {
        // Hex string.
        index += 1;
        while (index < length && this.source.charCodeAt(index) !== 62) {
          index += 1;
        }
        if (index < length) index += 1;
        continue;
      }
      index += 1;
    }
    this.pos = index;
    return {
      kind: 'dict',
      raw: this.source.slice(start, index),
      start,
      end: index,
    };
  }

  private readName(start: number): Token {
    const length = this.source.length;
    let index = this.pos + 1;
    const rawStart = this.pos;
    while (index < length) {
      const code = this.source.charCodeAt(index);
      if (isWhitespaceCode(code) || isDelimiterCode(code)) break;
      index += 1;
    }
    this.pos = index;
    const raw = this.source.slice(rawStart, index);
    const value = raw
      .slice(1)
      .replace(/#([0-9a-fA-F]{2})/g, (_, hex: string) =>
        String.fromCharCode(parseInt(hex, 16)),
      );
    return {
      kind: 'name',
      value,
      raw: this.source.slice(start, index),
      start,
      end: index,
    };
  }

  private readArray(start: number): Token {
    const items: Token[] = [];
    while (this.pos < this.source.length) {
      this.skipSpace();
      if (this.pos >= this.source.length) break;
      if (this.source.charCodeAt(this.pos) === 93) {
        this.pos += 1;
        break;
      }
      const token = this.next();
      if (!token) break;
      if (token.kind === 'delim' && token.value === ']') break;
      items.push(token);
    }
    const end = this.pos;
    return {
      kind: 'array',
      items,
      raw: this.source.slice(start, end),
      start,
      end,
    };
  }

  private readInlineImage(start: number): Token {
    const length = this.source.length;
    // Find the ID operator after the image parameters.
    let index = this.pos;
    let idEnd = -1;
    while (index < length - 1) {
      if (
        this.source.charCodeAt(index) === 73 &&
        this.source.charCodeAt(index + 1) === 68 &&
        (index === 0 || isWhitespaceCode(this.source.charCodeAt(index - 1))) &&
        (index + 2 >= length || isWhitespaceCode(this.source.charCodeAt(index + 2)))
      ) {
        idEnd = index + 2;
        break;
      }
      index += 1;
    }
    if (idEnd < 0) {
      this.pos = length;
      return {
        kind: 'op',
        value: 'BI',
        raw: this.source.slice(start, length),
        start,
        end: length,
      };
    }

    let dataStart = idEnd;
    if (this.source.charCodeAt(dataStart) === 13) {
      dataStart += 1;
      if (this.source.charCodeAt(dataStart) === 10) dataStart += 1;
    } else if (this.source.charCodeAt(dataStart) === 10) {
      dataStart += 1;
    } else if (isWhitespaceCode(this.source.charCodeAt(dataStart))) {
      dataStart += 1;
    }

    let end = dataStart;
    while (end < length - 1) {
      if (
        this.source.charCodeAt(end) === 69 &&
        this.source.charCodeAt(end + 1) === 73 &&
        (end === 0 || isWhitespaceCode(this.source.charCodeAt(end - 1))) &&
        (end + 2 >= length ||
          isWhitespaceCode(this.source.charCodeAt(end + 2)) ||
          isDelimiterCode(this.source.charCodeAt(end + 2)))
      ) {
        end += 2;
        break;
      }
      end += 1;
    }
    if (end === dataStart) end = length;
    this.pos = Math.min(end, length);
    return {
      kind: 'op',
      value: 'BI',
      raw: this.source.slice(start, this.pos),
      start,
      end: this.pos,
    };
  }
}

function parseOperations(source: string): Operation[] {
  const reader = new ContentReader(source);
  const operations: Operation[] = [];
  let operands: Token[] = [];

  while (true) {
    const token = reader.next();
    if (!token) break;
    if (token.kind === 'op') {
      if (token.value === 'BI') {
        operations.push({
          op: 'BI',
          operands: [],
          raw: token.raw,
          start: token.start,
          end: token.end,
        });
        operands = [];
        continue;
      }
      const start = operands.length > 0 ? operands[0].start : token.start;
      operations.push({
        op: token.value,
        operands,
        raw: source.slice(start, token.end),
        start,
        end: token.end,
      });
      operands = [];
    } else if (token.kind === 'delim') {
      // Ignore stray delimiters.
    } else {
      operands.push(token);
    }
  }

  return operations;
}

/* -------------------------------------------------------------------------- */
/* Content stream rewriting                                                   */
/* -------------------------------------------------------------------------- */

function multiply(m1: Matrix, m2: Matrix): Matrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function translate(tx: number, ty: number): Matrix {
  return [1, 0, 0, 1, tx, ty];
}

function transformPoint(m: Matrix, x: number, y: number): [number, number] {
  return [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];
}

function bboxFromPoints(points: Array<[number, number]>): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

function bboxIntersectsRect(box: BBox, rect: PdfRect): boolean {
  const [minX, minY, maxX, maxY] = box;
  return (
    minX + EPSILON < rect[0] + rect[2] &&
    maxX - EPSILON > rect[0] &&
    minY + EPSILON < rect[1] + rect[3] &&
    maxY - EPSILON > rect[1]
  );
}

function intersectsAny(box: BBox | null, rects: PdfRect[]): boolean {
  if (!box) return false;
  return rects.some((rect) => bboxIntersectsRect(box, rect));
}

function numberOf(token: Token | undefined): number | null {
  return token?.kind === 'number' ? token.value : null;
}

function numbersOfOperands(operands: Token[], count: number): number[] | null {
  if (operands.length < count) return null;
  const values: number[] = [];
  for (const token of operands.slice(operands.length - count)) {
    if (token.kind !== 'number') return null;
    values.push(token.value);
  }
  return values;
}

function stringLength(token: Token | undefined): number {
  return token?.kind === 'string' ? token.bytes : 0;
}

function textChunkWidth(
  characters: number,
  fontSize: number,
  horizontalScale = 1,
): number {
  // A generous average advance keeps redaction boxes from clipping a text run.
  const scale =
    Number.isFinite(horizontalScale) && horizontalScale !== 0
      ? Math.abs(horizontalScale)
      : 1;
  return Math.max(0, characters) * fontSize * 0.62 * scale;
}

function textBBox(
  charOffset: number,
  charCount: number,
  fontSize: number,
  matrix: Matrix,
  horizontalScale = 1,
): BBox | null {
  if (charCount <= 0) return null;
  const width = textChunkWidth(charCount, fontSize, horizontalScale);
  const pad = Math.max(0.75, fontSize * 0.18);
  const left = charOffset - pad;
  const right = charOffset + width + pad;
  const bottom = -fontSize * 0.35;
  const top = fontSize * 0.95;
  return bboxFromPoints([
    transformPoint(matrix, left, bottom),
    transformPoint(matrix, right, bottom),
    transformPoint(matrix, left, top),
    transformPoint(matrix, right, top),
  ]);
}

function arrayTextBBoxes(
  array: Token,
  fontSize: number,
  matrix: Matrix,
  horizontalScale = 1,
): { boxes: BBox[]; advance: number } {
  const boxes: BBox[] = [];
  let cursor = 0;
  if (array.kind !== 'array') return { boxes, advance: 0 };
  const scale =
    Number.isFinite(horizontalScale) && horizontalScale !== 0
      ? Math.abs(horizontalScale)
      : 1;
  for (const item of array.items) {
    if (item.kind === 'string') {
      const box = textBBox(
        cursor,
        item.bytes,
        fontSize,
        matrix,
        horizontalScale,
      );
      if (box) boxes.push(box);
      cursor += textChunkWidth(item.bytes, fontSize, horizontalScale);
    } else if (item.kind === 'number') {
      cursor += (-item.value / 1000) * fontSize * scale;
    }
  }
  return { boxes, advance: cursor };
}

const PATH_CONSTRUCT = new Set([
  'm',
  'l',
  'c',
  'v',
  'y',
  're',
  'h',
]);
const PATH_PAINT = new Set([
  'S',
  's',
  'f',
  'F',
  'f*',
  'B',
  'B*',
  'b',
  'b*',
  'n',
]);

type XObjectUsage = {
  total: number;
  dropped: number;
};

function pageContentStreams(
  page: PDFPage,
  pdfLib: typeof import('pdf-lib'),
): { refs: PDFRef[]; streams: PDFStream[] } {
  const { PDFArray, PDFRef, PDFStream, PDFName } = pdfLib;
  const refs: PDFRef[] = [];
  const streams: PDFStream[] = [];
  const value = page.node.get(PDFName.of('Contents'));
  if (!value) return { refs, streams };
  if (value instanceof PDFRef && page.node.context.lookup(value) instanceof PDFArray) {
    const array = page.node.context.lookup(value, PDFArray);
    for (let index = 0; index < array.size(); index += 1) {
      const entry = array.get(index);
      if (entry instanceof PDFRef) {
        const stream = page.node.context.lookupMaybe(entry, PDFStream);
        if (stream) {
          refs.push(entry);
          streams.push(stream);
        }
      } else if (entry instanceof PDFStream) {
        streams.push(entry);
      }
    }
    return { refs, streams };
  }
  const direct = page.node.context.lookup(value);
  if (direct instanceof PDFArray) {
    for (let index = 0; index < direct.size(); index += 1) {
      const entry = direct.get(index);
      if (entry instanceof PDFRef) {
        const stream = page.node.context.lookupMaybe(entry, PDFStream);
        if (stream) {
          refs.push(entry);
          streams.push(stream);
        }
      } else if (entry instanceof PDFStream) {
        streams.push(entry);
      }
    }
    return { refs, streams };
  }
  if (direct instanceof PDFStream) {
    if (value instanceof PDFRef) refs.push(value);
    streams.push(direct);
  }
  return { refs, streams };
}

function decodeStream(
  stream: PDFStream,
  pdfLib: typeof import('pdf-lib'),
): Uint8Array {
  const { PDFRawStream, decodePDFRawStream } = pdfLib;
  if (stream instanceof PDFRawStream) {
    return decodePDFRawStream(stream).decode();
  }
  const contentStream = stream as unknown as {
    getUnencodedContents?: () => Uint8Array;
  };
  if (typeof contentStream.getUnencodedContents === 'function') {
    return contentStream.getUnencodedContents();
  }
  return stream.getContents();
}

function latin1(bytes: Uint8Array): string {
  let out = '';
  const chunk = 8192;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    out += String.fromCharCode(
      ...bytes.subarray(offset, Math.min(bytes.length, offset + chunk)),
    );
  }
  return out;
}

function bytesFromLatin1(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) {
    bytes[index] = text.charCodeAt(index) & 0xff;
  }
  return bytes;
}

function arrayNumbers(
  document: PDFDocument,
  array: PDFArray,
  count: number,
  pdfLib: typeof import('pdf-lib'),
): number[] | null {
  const { PDFNumber, PDFRef } = pdfLib;
  if (array.size() < count) return null;
  const values: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const item = array.get(index);
    const number =
      item instanceof PDFNumber
        ? item
        : item instanceof PDFRef
          ? document.context.lookupMaybe(item, PDFNumber)
          : undefined;
    if (!number) return null;
    values.push(number.asNumber());
  }
  return values;
}

function frameNumberBox(
  numbers: number[],
  ctm: Matrix,
): BBox {
  const [x1, y1, x2, y2] = numbers;
  return bboxFromPoints([
    transformPoint(ctm, x1, y1),
    transformPoint(ctm, x2, y1),
    transformPoint(ctm, x1, y2),
    transformPoint(ctm, x2, y2),
  ]);
}

function sanitizePageContent(
  document: PDFDocument,
  page: PDFPage,
  rects: PdfRect[],
  pdfLib: typeof import('pdf-lib'),
  stats: Omit<RedactionResult, 'pages' | 'boxes' | 'removedAnnotations'>,
): void {
  const { PDFArray, PDFDict, PDFName, PDFNumber, PDFRef, PDFStream } = pdfLib;
  const { refs, streams } = pageContentStreams(page, pdfLib);
  if (streams.length === 0) return;

  const source = streams
    .map((stream) => latin1(decodeStream(stream, pdfLib)))
    .join('\n');
  const operations = parseOperations(source);

  const resources = page.node.Resources();
  const xobjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
  const usage = new Map<string, XObjectUsage>();
  const kept: string[] = [];

  let ctm: Matrix = [...IDENTITY] as Matrix;
  let fontSize = 12;
  let leading = 0;
  let horizontalScale = 1;
  let stateStack: Array<{
    ctm: Matrix;
    fontSize: number;
    leading: number;
    horizontalScale: number;
  }> = [];
  let textMatrix: Matrix = [...IDENTITY] as Matrix;
  let lineMatrix: Matrix = [...IDENTITY] as Matrix;

  let pathOps: Operation[] = [];
  let pathBBox: BBox | null = null;

  const addPoint = (x: number, y: number) => {
    const [px, py] = transformPoint(ctm, x, y);
    if (!pathBBox) {
      pathBBox = [px, py, px, py];
    } else {
      pathBBox[0] = Math.min(pathBBox[0], px);
      pathBBox[1] = Math.min(pathBBox[1], py);
      pathBBox[2] = Math.max(pathBBox[2], px);
      pathBBox[3] = Math.max(pathBBox[3], py);
    }
  };

  const advanceText = (delta: number) => {
    if (!Number.isFinite(delta) || delta === 0) return;
    textMatrix = multiply(textMatrix, translate(delta, 0));
  };

  const checkShow = (
    boxes: BBox[],
    advance: number,
  ): boolean => {
    const hit = boxes.some((box) => intersectsAny(box, rects));
    if (hit) stats.removedTextOps += 1;
    advanceText(advance);
    return !hit;
  };

  const keepOperation = (operation: Operation) => {
    kept.push(operation.raw);
  };

  for (const operation of operations) {
    const op = operation.op;

    if (PATH_CONSTRUCT.has(op)) {
      const numbers = operation.operands.filter(
        (token): token is Extract<Token, { kind: 'number' }> =>
          token.kind === 'number',
      );
      if (op === 'm' || op === 'l') {
        if (numbers.length >= 2) {
          addPoint(
            numbers[numbers.length - 2].value,
            numbers[numbers.length - 1].value,
          );
        }
      } else if (op === 'c') {
        if (numbers.length >= 6) {
          const start = numbers.length - 6;
          for (let index = 0; index < 6; index += 2) {
            addPoint(numbers[start + index].value, numbers[start + index + 1].value);
          }
        }
      } else if (op === 'v' || op === 'y') {
        if (numbers.length >= 4) {
          const start = numbers.length - 4;
          for (let index = 0; index < 4; index += 2) {
            addPoint(numbers[start + index].value, numbers[start + index + 1].value);
          }
        }
      } else if (op === 're') {
        if (numbers.length >= 4) {
          const start = numbers.length - 4;
          const x = numbers[start].value;
          const y = numbers[start + 1].value;
          const width = numbers[start + 2].value;
          const height = numbers[start + 3].value;
          addPoint(x, y);
          addPoint(x + width, y);
          addPoint(x, y + height);
          addPoint(x + width, y + height);
        }
      }
      pathOps.push(operation);
      continue;
    }

    if (PATH_PAINT.has(op) || op === 'W' || op === 'W*') {
      if (op === 'W' || op === 'W*') {
        pathOps.push(operation);
        continue;
      }
      pathOps.push(operation);
      const clips = pathOps.some(
        (item) => item.op === 'W' || item.op === 'W*',
      );
      // Clipping-only paths (`n`) do not paint anything; keep them.
      if (op === 'n') {
        for (const item of pathOps) keepOperation(item);
      } else if (intersectsAny(pathBBox, rects)) {
        // Dropping the paint must not drop the clip it established. A path
        // followed by `W`/`W*` still clips when ended with `n`.
        if (clips) {
          for (const item of pathOps) keepOperation(item);
          kept.push('n');
        }
        stats.removedPaths += 1;
      } else {
        for (const item of pathOps) keepOperation(item);
      }
      pathOps = [];
      pathBBox = null;
      continue;
    }

    if (op === 'q') {
      stateStack.push({ ctm: [...ctm] as Matrix, fontSize, leading, horizontalScale });
      keepOperation(operation);
      continue;
    }
    if (op === 'Q') {
      const state = stateStack.pop();
      if (state) {
        ctm = state.ctm;
        fontSize = state.fontSize;
        leading = state.leading;
        horizontalScale = state.horizontalScale;
      }
      keepOperation(operation);
      continue;
    }
    if (op === 'cm') {
      const values = numbersOfOperands(operation.operands, 6);
      if (values) {
        ctm = multiply(ctm, values as Matrix);
      }
      keepOperation(operation);
      continue;
    }
    if (op === 'BT') {
      textMatrix = [...IDENTITY] as Matrix;
      lineMatrix = [...IDENTITY] as Matrix;
      keepOperation(operation);
      continue;
    }
    if (op === 'ET') {
      keepOperation(operation);
      continue;
    }
    if (op === 'Tf') {
      for (let index = operation.operands.length - 1; index >= 0; index -= 1) {
        const value = numberOf(operation.operands[index]);
        if (value !== null) {
          fontSize = Math.abs(value) || 12;
          break;
        }
      }
      keepOperation(operation);
      continue;
    }
    if (op === 'TL') {
      const value = numbersOfOperands(operation.operands, 1);
      if (value) leading = value[0];
      keepOperation(operation);
      continue;
    }
    if (op === 'Tz') {
      const value = numbersOfOperands(operation.operands, 1);
      if (value) {
        horizontalScale =
          Number.isFinite(value[0]) && value[0] !== 0 ? value[0] / 100 : 1;
      }
      keepOperation(operation);
      continue;
    }
    if (op === 'Tm') {
      const values = numbersOfOperands(operation.operands, 6);
      if (values) {
        textMatrix = [...values] as Matrix;
        lineMatrix = [...values] as Matrix;
      }
      keepOperation(operation);
      continue;
    }
    if (op === 'Td' || op === 'TD') {
      const values = numbersOfOperands(operation.operands, 2);
      if (values) {
        if (op === 'TD') leading = -values[1];
        lineMatrix = multiply(lineMatrix, translate(values[0], values[1]));
        textMatrix = [...lineMatrix] as Matrix;
      }
      keepOperation(operation);
      continue;
    }
    if (op === 'T*') {
      lineMatrix = multiply(lineMatrix, translate(0, -leading));
      textMatrix = [...lineMatrix] as Matrix;
      keepOperation(operation);
      continue;
    }
    if (op === 'Tj') {
      const token = operation.operands[operation.operands.length - 1];
      const chars = stringLength(token);
      const combined = multiply(ctm, textMatrix);
      const box = textBBox(0, chars, fontSize, combined, horizontalScale);
      // Keep every Tj advance equal to the real text width when the run is
      // dropped; later lines are positioned by their own Tm, but spacing after
      // an inline advance must not drift.
      const keep = checkShow(
        box ? [box] : [],
        textChunkWidth(chars, fontSize, horizontalScale),
      );
      if (keep) keepOperation(operation);
      continue;
    }
    if (op === 'TJ') {
      const array = operation.operands[operation.operands.length - 1];
      const combined = multiply(ctm, textMatrix);
      if (array?.kind === 'array') {
        const { boxes, advance } = arrayTextBBoxes(
          array,
          fontSize,
          combined,
          horizontalScale,
        );
        const keep = checkShow(boxes, advance);
        if (keep) keepOperation(operation);
      } else {
        keepOperation(operation);
      }
      continue;
    }
    if (op === "'" || op === '"') {
      lineMatrix = multiply(lineMatrix, translate(0, -leading));
      textMatrix = [...lineMatrix] as Matrix;
      const token = operation.operands[operation.operands.length - 1];
      const chars = stringLength(token);
      const combined = multiply(ctm, textMatrix);
      const box = textBBox(0, chars, fontSize, combined, horizontalScale);
      const keep = checkShow(
        box ? [box] : [],
        textChunkWidth(chars, fontSize, horizontalScale),
      );
      if (keep) keepOperation(operation);
      continue;
    }
    if (op === 'Do') {
      const nameToken = operation.operands[operation.operands.length - 1];
      const name = nameToken?.kind === 'name' ? nameToken.value : '';
      const entry = xobjects?.get(PDFName.of(name));
      const stream =
        entry !== undefined
          ? document.context.lookupMaybe(entry, PDFStream)
          : undefined;
      const subtype =
        stream?.dict.lookupMaybe(PDFName.of('Subtype'), PDFName)?.decodeText() ??
        '';
      let box: BBox | null = null;
      if (stream && subtype === 'Form') {
        let formMatrix: Matrix = [...IDENTITY] as Matrix;
        const matrixArray = stream.dict.lookupMaybe(
          PDFName.of('Matrix'),
          PDFArray,
        );
        const matrixValues = matrixArray
          ? arrayNumbers(document, matrixArray, 6, pdfLib)
          : null;
        if (matrixValues) formMatrix = matrixValues as Matrix;
        const formTransform = multiply(ctm, formMatrix);
        const bbox = stream.dict.lookupMaybe(PDFName.of('BBox'), PDFArray);
        const bboxValues = bbox
          ? arrayNumbers(document, bbox, 4, pdfLib)
          : null;
        if (bboxValues) {
          box = frameNumberBox(bboxValues, formTransform);
        } else {
          box = bboxFromPoints([
            transformPoint(formTransform, 0, 0),
            transformPoint(formTransform, 1, 0),
            transformPoint(formTransform, 0, 1),
            transformPoint(formTransform, 1, 1),
          ]);
        }
      } else {
        box = bboxFromPoints([
          transformPoint(ctm, 0, 0),
          transformPoint(ctm, 1, 0),
          transformPoint(ctm, 0, 1),
          transformPoint(ctm, 1, 1),
        ]);
      }

      const usageEntry = usage.get(name) ?? { total: 0, dropped: 0 };
      usageEntry.total += 1;
      const hit = intersectsAny(box, rects);
      if (hit) {
        usageEntry.dropped += 1;
        stats.removedXObjects += 1;
      } else {
        keepOperation(operation);
      }
      usage.set(name, usageEntry);
      continue;
    }
    if (op === 'BI') {
      const box = bboxFromPoints([
        transformPoint(ctm, 0, 0),
        transformPoint(ctm, 1, 0),
        transformPoint(ctm, 0, 1),
        transformPoint(ctm, 1, 1),
      ]);
      if (intersectsAny(box, rects)) {
        stats.removedXObjects += 1;
      } else {
        keepOperation(operation);
      }
      continue;
    }

    // Any other operator is unrelated to drawing geometry and stays.
    keepOperation(operation);
  }

  // A path with no paint operator at end of stream draws nothing; leave out.
  for (const item of pathOps) keepOperation(item);

  // Keep a trailing newline so another stream appended to Contents cannot
  // merge tokens with the end of this stream.
  const sanitized = kept.length > 0 ? `${kept.join('\n')}\n` : '';
  const replacementRef = document.context.register(
    document.context.stream(bytesFromLatin1(sanitized)),
  );
  page.node.set(PDFName.of('Contents'), document.context.obj([replacementRef]));

  // Drop XObject resource entries whose uses on this page were all redacted.
  // Unreferenced streams are removed by the reachability pass afterwards.
  if (xobjects && resources) {
    const shared = document
      .getPages()
      .filter((other) => other !== page && other.node.Resources() === resources)
      .length;
    if (shared === 0) {
      for (const [name, counts] of usage) {
        if (counts.total === 0 || counts.dropped < counts.total) continue;
        xobjects.delete(PDFName.of(name));
      }
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Annotation and form scrubbing                                              */
/* -------------------------------------------------------------------------- */

function lookupAnnotDict(
  document: PDFDocument,
  entry: unknown,
  pdfLib: typeof import('pdf-lib'),
): PDFDict | null {
  const { PDFDict, PDFRef } = pdfLib;
  if (entry instanceof PDFRef) {
    return document.context.lookupMaybe(entry, PDFDict) ?? null;
  }
  if (entry instanceof PDFDict) return entry;
  return null;
}

function rectOfAnnot(
  document: PDFDocument,
  dict: PDFDict,
  pdfLib: typeof import('pdf-lib'),
): PdfRect | null {
  const { PDFArray, PDFNumber, PDFRef, PDFName } = pdfLib;
  const array = dict.lookupMaybe(PDFName.of('Rect'), PDFArray);
  if (!array || array.size() < 4) return null;
  const values: number[] = [];
  for (let index = 0; index < 4; index += 1) {
    const item = array.get(index);
    const number =
      item instanceof PDFNumber
        ? item
        : item instanceof PDFRef
          ? document.context.lookupMaybe(item, PDFNumber)
          : undefined;
    if (!number) return null;
    values.push(number.asNumber());
  }
  return rectFromPoints(values[0], values[1], values[2], values[3]);
}

function scrubWidgetField(
  document: PDFDocument,
  dict: PDFDict,
  entry: unknown,
  pdfLib: typeof import('pdf-lib'),
): void {
  const { PDFArray, PDFDict, PDFName, PDFRef } = pdfLib;
  const subtype = dict
    .lookupMaybe(PDFName.of('Subtype'), PDFName)
    ?.decodeText();
  if (subtype !== 'Widget') return;

  // Walk from the widget through its parent fields, nearest first.
  const chain: PDFDict[] = [];
  let current: PDFDict = dict;
  let guard = 0;
  while (guard < 32) {
    const parentValue = current.get(PDFName.of('Parent'));
    if (!parentValue) break;
    const parent = document.context.lookupMaybe(parentValue, PDFDict);
    if (!parent) break;
    chain.push(parent);
    current = parent;
    guard += 1;
  }

  // The value lives on the widget or one of its fields. Delete the value,
  // its rich-text/alternate copies, and every appearance that may still paint
  // it from each dictionary in the chain.
  for (const target of [dict, ...chain]) {
    for (const key of [
      'V',
      'DV',
      'RV',
      'TU',
      'TM',
      'I',
      'Contents',
      'RC',
      'DS',
      'AP',
      'MK',
    ]) {
      target.delete(PDFName.of(key));
    }
  }

  const removeFromArray = (
    array: PDFArray,
    target: PDFDict,
    targetEntry?: unknown,
  ) => {
    for (let index = array.size() - 1; index >= 0; index -= 1) {
      const item = array.get(index);
      if (
        item === target ||
        (targetEntry !== undefined && item === targetEntry) ||
        (item instanceof PDFRef &&
          document.context.lookupMaybe(item, PDFDict) === target)
      ) {
        array.remove(index);
      }
    }
  };

  const acroForm = document.catalog.lookupMaybe(
    PDFName.of('AcroForm'),
    PDFDict,
  );
  // XFA datasets keep a parallel XML copy of field values. NookEdit does not
  // edit XFA, so drop it whenever a widget value is removed.
  acroForm?.delete(PDFName.of('XFA'));
  const fields = acroForm?.lookupMaybe(PDFName.of('Fields'), PDFArray);

  // Detach the widget from its immediate parent field, or from the form when
  // it is a merged field+widget dictionary.
  if (chain[0]) {
    const kids = chain[0].lookupMaybe(PDFName.of('Kids'), PDFArray);
    if (kids) removeFromArray(kids, dict, entry);
  } else if (fields) {
    removeFromArray(fields, dict, entry);
  }

  // Prune field nodes that no longer have any widgets, walking upwards.
  for (let index = 0; index < chain.length; index += 1) {
    const field = chain[index];
    const kids = field.lookupMaybe(PDFName.of('Kids'), PDFArray);
    if (!kids || kids.size() > 0) break;
    const parent = chain[index + 1];
    if (parent) {
      const parentKids = parent.lookupMaybe(PDFName.of('Kids'), PDFArray);
      if (parentKids) removeFromArray(parentKids, field);
    } else if (fields) {
      removeFromArray(fields, field);
    }
  }
}

function removeRedactedAnnotations(
  document: PDFDocument,
  page: PDFPage,
  rects: PdfRect[],
  pdfLib: typeof import('pdf-lib'),
): number {
  const { PDFArray, PDFDict, PDFName, PDFRef } = pdfLib;
  const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  if (!annots || annots.size() === 0) return 0;

  let removed = 0;
  const removedRefs = new Set<PDFRef>();
  const removedDicts = new Set<PDFDict>();
  const removeIndexes = new Set<number>();

  const markRemoved = (index: number, entry: unknown, dict: PDFDict) => {
    removeIndexes.add(index);
    removedDicts.add(dict);
    if (entry instanceof PDFRef) removedRefs.add(entry);
  };

  const findAnnotationIndex = (
    targetEntry: unknown,
    targetDict: PDFDict | null,
  ): number => {
    for (let index = 0; index < annots.size(); index += 1) {
      const candidate = annots.get(index);
      if (candidate === targetEntry) return index;
      if (
        targetDict &&
        candidate instanceof PDFRef &&
        document.context.lookupMaybe(candidate, PDFDict) === targetDict
      ) {
        return index;
      }
    }
    return -1;
  };

  for (let index = 0; index < annots.size(); index += 1) {
    const entry = annots.get(index);
    const dict = lookupAnnotDict(document, entry, pdfLib);
    if (!dict) continue;
    const rect = rectOfAnnot(document, dict, pdfLib);
    if (!rect || !rects.some((mark) => rectsOverlap(rect, mark))) continue;

    scrubWidgetField(document, dict, entry, pdfLib);
    markRemoved(index, entry, dict);

    // A note's popup belongs to the note; remove it with its parent.
    const popupRaw = dict.get(PDFName.of('Popup'));
    if (popupRaw !== undefined) {
      const popupDict = lookupAnnotDict(document, popupRaw, pdfLib);
      const popupIndex = findAnnotationIndex(popupRaw, popupDict);
      if (popupIndex >= 0 && popupIndex !== index) {
        const popupEntry = annots.get(popupIndex);
        if (popupDict) markRemoved(popupIndex, popupEntry, popupDict);
      }
    }
  }

  if (removeIndexes.size === 0) return 0;

  for (let index = annots.size() - 1; index >= 0; index -= 1) {
    if (!removeIndexes.has(index)) continue;
    annots.remove(index);
    removed += 1;
  }

  // Clear references to removed annotations from surviving dictionaries so
  // the deleted objects become unreachable and are pruned from the file.
  for (const otherPage of document.getPages()) {
    const otherAnnots = otherPage.node.lookupMaybe(
      PDFName.of('Annots'),
      PDFArray,
    );
    if (!otherAnnots) continue;
    for (let index = 0; index < otherAnnots.size(); index += 1) {
      const entry = otherAnnots.get(index);
      const dict = lookupAnnotDict(document, entry, pdfLib);
      if (!dict || removedDicts.has(dict)) continue;
      for (const key of ['Popup', 'Parent', 'IRT']) {
        const raw = dict.get(PDFName.of(key));
        if (raw === undefined) continue;
        const resolved = lookupAnnotDict(document, raw, pdfLib);
        if (
          (raw instanceof PDFRef && removedRefs.has(raw)) ||
          (resolved && removedDicts.has(resolved))
        ) {
          dict.delete(PDFName.of(key));
        }
      }
    }
  }

  if (annots.size() === 0) {
    page.node.delete(PDFName.of('Annots'));
  }
  return removed;
}
