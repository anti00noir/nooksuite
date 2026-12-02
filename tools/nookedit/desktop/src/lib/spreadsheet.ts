import { escapeHtml, readOfficeZip } from './office';

// A preview is not a spreadsheet engine. Cap the grid so a document with a
// million formatted cells cannot stall the webview; the original bytes are
// still exportable in full.
export const MAX_ROWS = 500;
export const MAX_COLUMNS = 40;
export const MAX_SHEETS = 50;

const REL_NS =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

// Built-in number formats that Excel treats as dates or times. Custom formats
// are checked by their code below.
const BUILTIN_DATE_FORMATS = new Set([
  14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36,
  45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58,
]);

export type SheetView = {
  name: string;
  html: string;
  rowCount: number;
  columnCount: number;
  truncated: boolean;
};

export type SpreadsheetRender = {
  sheets: SheetView[];
  warnings: string[];
};

type XmlParent = Document | Element;

type Cell = {
  text: string;
  colspan: number;
  rowspan: number;
};

type ZipFiles = Record<string, Uint8Array>;

export async function renderSpreadsheet(
  bytes: Uint8Array,
): Promise<SpreadsheetRender> {
  const files = await readOfficeZip(bytes, 'workbook');

  const sharedStrings = readSharedStrings(files);
  const dateStyles = readDateStyles(files);
  const entries = sheetEntries(files);
  const warnings: string[] = [];

  if (entries.length === 0) {
    throw new Error('The workbook has no worksheets.');
  }

  if (entries.length > MAX_SHEETS) {
    warnings.push(
      `Showing the first ${MAX_SHEETS} of ${entries.length} sheets.`,
    );
  }

  const sheets: SheetView[] = [];

  for (const entry of entries.slice(0, MAX_SHEETS)) {
    const source = files[entry.path];
    if (!source) {
      warnings.push(`Skipped the missing sheet "${entry.name}".`);
      continue;
    }

    const view = renderSheet(
      entry.name,
      decode(source),
      sharedStrings,
      dateStyles,
    );
    if (view) sheets.push(view);
  }

  if (sheets.length === 0) {
    throw new Error('The workbook has no readable worksheets.');
  }

  return { sheets, warnings };
}

function renderSheet(
  name: string,
  source: string,
  sharedStrings: string[],
  dateStyles: boolean[],
): SheetView {
  const document = parseXml(source);
  const rows = new Map<number, Map<number, Cell>>();
  const covered = new Set<string>();
  let maxRow = -1;
  let maxColumn = -1;
  let nextRow = 0;

  for (const rowElement of byName(document, 'row')) {
    const declared = parseRef(
      rowElement.getAttribute('r')
        ? `A${rowElement.getAttribute('r')}`
        : null,
    );
    const rowIndex = declared?.row ?? nextRow;
    nextRow = rowIndex + 1;

    let nextColumn = 0;
    for (const cellElement of childrenNamed(rowElement, 'c')) {
      const position = parseRef(cellElement.getAttribute('r')) ?? {
        row: rowIndex,
        column: nextColumn,
      };
      nextColumn = position.column + 1;

      const cell: Cell = {
        text: cellText(cellElement, sharedStrings, dateStyles),
        colspan: 1,
        rowspan: 1,
      };

      let row = rows.get(position.row);
      if (!row) {
        row = new Map();
        rows.set(position.row, row);
      }
      row.set(position.column, cell);

      maxRow = Math.max(maxRow, position.row);
      maxColumn = Math.max(maxColumn, position.column);
    }
  }

  for (const mergeElement of byName(document, 'mergeCell')) {
    const range = parseRange(mergeElement.getAttribute('ref'));
    if (!range || range.r1 >= MAX_ROWS || range.c1 >= MAX_COLUMNS) continue;

    let row = rows.get(range.r1);
    if (!row) {
      row = new Map();
      rows.set(range.r1, row);
    }

    const cell = row.get(range.c1) ?? { text: '', colspan: 1, rowspan: 1 };
    cell.colspan = Math.max(
      cell.colspan,
      Math.min(range.c2 - range.c1 + 1, MAX_COLUMNS - range.c1),
    );
    cell.rowspan = Math.max(
      cell.rowspan,
      Math.min(range.r2 - range.r1 + 1, MAX_ROWS - range.r1),
    );
    row.set(range.c1, cell);

    for (let r = range.r1; r <= range.r2; r += 1) {
      for (let c = range.c1; c <= range.c2; c += 1) {
        if (r !== range.r1 || c !== range.c1) covered.add(`${r},${c}`);
      }
    }

    maxRow = Math.max(maxRow, range.r2);
    maxColumn = Math.max(maxColumn, range.c2);
  }

  const rowCount = maxRow + 1;
  const columnCount = maxColumn + 1;
  const displayRows = Math.min(rowCount, MAX_ROWS);
  const displayColumns = Math.min(columnCount, MAX_COLUMNS);

  if (rowCount === 0 || columnCount === 0) {
    return {
      name,
      html: '<p class="sheet-empty">This sheet is empty.</p>',
      rowCount: 0,
      columnCount: 0,
      truncated: false,
    };
  }

  let html =
    '<table class="sheet-table"><thead><tr>' +
    '<th class="sheet-rownum" scope="col"></th>';

  for (let column = 0; column < displayColumns; column += 1) {
    html += `<th scope="col">${columnLabel(column)}</th>`;
  }
  html += '</tr></thead><tbody>';

  for (let rowIndex = 0; rowIndex < displayRows; rowIndex += 1) {
    html += `<tr><th class="sheet-rownum" scope="row">${rowIndex + 1}</th>`;
    const row = rows.get(rowIndex);

    for (let column = 0; column < displayColumns; column += 1) {
      if (covered.has(`${rowIndex},${column}`)) continue;

      const cell = row?.get(column);
      if (!cell) {
        html += '<td></td>';
        continue;
      }

      const colspan = Math.min(cell.colspan, displayColumns - column);
      const rowspan = Math.min(cell.rowspan, displayRows - rowIndex);
      const attributes =
        (colspan > 1 ? ` colspan="${colspan}"` : '') +
        (rowspan > 1 ? ` rowspan="${rowspan}"` : '');
      html += `<td${attributes}>${cell.text ? escapeHtml(cell.text) : ''}</td>`;
    }

    html += '</tr>';
  }

  html += '</tbody></table>';

  return {
    name,
    html,
    rowCount,
    columnCount,
    truncated: rowCount > MAX_ROWS || columnCount > MAX_COLUMNS,
  };
}

function sheetEntries(files: ZipFiles): { name: string; path: string }[] {
  const workbook = files['xl/workbook.xml'];
  if (!workbook) {
    throw new Error('The workbook has no xl/workbook.xml.');
  }

  const document = parseXml(decode(workbook));
  const relationships = readRelationships(files, 'xl/workbook.xml');

  return byName(document, 'sheet').map((sheet, index) => {
    const id =
      sheet.getAttributeNS(REL_NS, 'id') ??
      sheet.getAttribute('r:id') ??
      '';
    const target =
      relationships.get(id) ?? `xl/worksheets/sheet${index + 1}.xml`;
    return {
      name: sheet.getAttribute('name') ?? `Sheet ${index + 1}`,
      path: target,
    };
  });
}

function readRelationships(
  files: ZipFiles,
  partPath: string,
): Map<string, string> {
  const slash = partPath.lastIndexOf('/');
  const directory = slash > -1 ? partPath.slice(0, slash + 1) : '';
  const name = slash > -1 ? partPath.slice(slash + 1) : partPath;
  const source = files[`${directory}_rels/${name}.rels`];
  const relationships = new Map<string, string>();

  if (!source) return relationships;

  for (const relationship of byName(parseXml(decode(source)), 'Relationship')) {
    const id = relationship.getAttribute('Id');
    const target = relationship.getAttribute('Target');
    if (id && target) {
      relationships.set(id, resolvePath(partPath, target));
    }
  }

  return relationships;
}

function readSharedStrings(files: ZipFiles): string[] {
  const source = files['xl/sharedStrings.xml'];
  if (!source) return [];

  return byName(parseXml(decode(source)), 'si').map(sharedStringText);
}

// A shared string is either a single <t> or a set of rich-text runs. Phonetic
// hints live in <rPh> and are not part of the displayed value.
function sharedStringText(item: Element): string {
  let text = '';

  for (const child of Array.from(item.children)) {
    if (child.localName === 't') {
      text += child.textContent ?? '';
    } else if (child.localName === 'r') {
      for (const run of Array.from(child.children)) {
        if (run.localName === 't') text += run.textContent ?? '';
      }
    }
  }

  return text;
}

function readDateStyles(files: ZipFiles): boolean[] {
  const source = files['xl/styles.xml'];
  if (!source) return [];

  const document = parseXml(decode(source));
  const custom = new Map<number, string>();

  for (const format of byName(document, 'numFmt')) {
    const id = Number(format.getAttribute('numFmtId'));
    const code = format.getAttribute('formatCode');
    if (Number.isFinite(id) && code) custom.set(id, code);
  }

  const cellFormats = byName(document, 'cellXfs')[0];
  if (!cellFormats) return [];

  return childrenNamed(cellFormats, 'xf').map((format) => {
    const id = Number(format.getAttribute('numFmtId') ?? '0');
    return isDateFormat(id, custom.get(id));
  });
}

function cellText(
  cell: Element,
  sharedStrings: string[],
  dateStyles: boolean[],
): string {
  const type = cell.getAttribute('t');
  const value = childrenNamed(cell, 'v')[0]?.textContent ?? '';

  switch (type) {
    case 's': {
      const index = Number(value);
      return Number.isFinite(index) ? (sharedStrings[index] ?? '') : '';
    }
    case 'inlineStr':
      return byName(cell, 't')
        .map((text) => text.textContent ?? '')
        .join('');
    case 'str':
    case 'e':
    case 'd':
      return value;
    case 'b':
      return value === '1' ? 'TRUE' : 'FALSE';
    default: {
      const number = Number(value);
      if (value !== '' && Number.isFinite(number)) {
        const style = Number(cell.getAttribute('s') ?? '0');
        if (dateStyles[style]) return formatSerial(number);
      }
      return value;
    }
  }
}

function isDateFormat(id: number, code: string | undefined): boolean {
  if (BUILTIN_DATE_FORMATS.has(id)) return true;
  if (!code) return false;

  const stripped = code
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/_.?/g, '')
    .replace(/\*./g, '');

  return /[ymdhs]/i.test(stripped);
}

// Excel counts days from 1900-01-01 but pretends 1900 was a leap year. Serials
// below 60 use the real epoch; later serials absorb the phantom 1900-02-29.
function formatSerial(serial: number): string {
  const epoch = serial < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
  const date = new Date(epoch + Math.round(serial * 86_400_000));
  if (Number.isNaN(date.getTime())) return String(serial);

  const day = `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(
    date.getUTCDate(),
  )}`;
  if (serial % 1 === 0) return day;

  return `${day} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function columnLabel(index: number): string {
  let value = index + 1;
  let label = '';

  while (value > 0) {
    const remainder = (value - 1) % 26;
    label = String.fromCharCode(65 + remainder) + label;
    value = Math.floor((value - 1) / 26);
  }

  return label;
}

function parseRef(
  reference: string | null,
): { row: number; column: number } | null {
  if (!reference) return null;

  const match = /^\$?([A-Za-z]+)\$?(\d+)$/.exec(reference.trim());
  if (!match) return null;

  let column = 0;
  for (const character of match[1].toUpperCase()) {
    column = column * 26 + (character.charCodeAt(0) - 64);
  }

  return { row: Number(match[2]) - 1, column: column - 1 };
}

function parseRange(reference: string | null): {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
} | null {
  if (!reference) return null;

  const [start, end = start] = reference.split(':');
  const first = parseRef(start);
  const last = parseRef(end);
  if (!first || !last) return null;

  return {
    r1: Math.min(first.row, last.row),
    c1: Math.min(first.column, last.column),
    r2: Math.max(first.row, last.row),
    c2: Math.max(first.column, last.column),
  };
}

function resolvePath(partPath: string, target: string): string {
  let decoded = target;
  try {
    decoded = decodeURIComponent(target);
  } catch {
    // Keep the raw target when it is not valid percent-encoding.
  }

  const segments = decoded.startsWith('/')
    ? []
    : partPath.split('/').slice(0, -1);

  for (const segment of decoded.replace(/^\//, '').split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') segments.pop();
    else segments.push(segment);
  }

  return segments.join('/');
}

function parseXml(source: string): Document {
  const document = new DOMParser().parseFromString(source, 'application/xml');
  if (document.getElementsByTagName('parsererror').length > 0) {
    throw new Error('The workbook XML could not be parsed.');
  }
  return document;
}

// OOXML normally writes elements without namespace prefixes, so the fast path
// is a direct tag lookup. Prefixed producers fall back to a local-name scan.
function byName(node: XmlParent, name: string): Element[] {
  const matches = Array.from(node.getElementsByTagName(name));
  if (matches.length > 0) return matches;

  return Array.from(node.getElementsByTagName('*')).filter(
    (element) => element.localName === name,
  );
}

function childrenNamed(node: Element, name: string): Element[] {
  return Array.from(node.children).filter(
    (child) => child.localName === name,
  );
}

function decode(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}
