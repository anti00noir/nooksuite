export type Delimiter = ',' | '\t' | ';' | '|';

export type DelimitedDocument = {
  delimiter: Delimiter;
  rows: string[][];
  columnCount: number;
  rowCount: number;
};

export const DELIMITERS: readonly { value: Delimiter; label: string }[] = [
  { value: ',', label: 'Comma' },
  { value: '\t', label: 'Tab' },
  { value: ';', label: 'Semicolon' },
  { value: '|', label: 'Pipe' },
];

export function delimiterLabel(delimiter: Delimiter): string {
  return DELIMITERS.find((option) => option.value === delimiter)?.label ?? 'Comma';
}

// RFC 4180-style parsing: quotes protect delimiters and newlines, and a
// doubled quote inside a quoted field is one literal quote. The input has
// already been normalized to \n by the Rust text layer, but \r\n and lone \r
// are accepted so the parser can also be used on raw pasted text.
function parseWithDelimiter(text: string, delimiter: Delimiter): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const pushField = () => {
    row.push(field);
    field = '';
  };

  const pushRow = () => {
    pushField();
    rows.push(row);
    row = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];

    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (character === '"' && field.trim().length === 0) {
      inQuotes = true;
    } else if (character === delimiter) {
      pushField();
    } else if (character === '\r') {
      if (text[index + 1] === '\n') index += 1;
      pushRow();
    } else if (character === '\n') {
      pushRow();
    } else {
      field += character;
    }
  }

  // A file without a final newline still has one last field/row. A file that
  // ends with a newline already pushed its last row and must not gain an empty
  // row here.
  if (field.length > 0 || row.length > 0) pushRow();

  return rows;
}

function detectDelimiter(text: string): Delimiter {
  const sample = text.slice(0, 64 * 1024);
  let best: Delimiter = ',';
  let bestScore = -1;

  for (const { value } of DELIMITERS) {
    const rows = parseWithDelimiter(sample, value);
    if (rows.length === 0) continue;

    let widest = 0;
    for (const row of rows) widest = Math.max(widest, row.length);
    if (widest < 2) continue;

    let consistent = 0;
    for (const row of rows) {
      if (row.length === widest) consistent += 1;
    }

    // A delimiter that produces the same column count on most rows is much
    // more likely than one that merely appears often (decimal commas, prose
    // containing semicolons, and so on). Ties keep the earlier candidate.
    const score = consistent * 10000 + widest;
    if (score > bestScore) {
      best = value;
      bestScore = score;
    }
  }

  return best;
}

export function parseDelimited(
  text: string,
  delimiter?: Delimiter,
): DelimitedDocument {
  const chosen = delimiter ?? detectDelimiter(text);
  const rows = parseWithDelimiter(text, chosen);

  let columnCount = 0;
  for (const row of rows) columnCount = Math.max(columnCount, row.length);

  return {
    delimiter: chosen,
    rows,
    columnCount,
    rowCount: rows.length,
  };
}

// Spreadsheet-style labels: A, B, ... Z, AA, AB, ... and so on.
export function columnLabel(index: number): string {
  let label = '';
  let value = index + 1;

  while (value > 0) {
    const remainder = (value - 1) % 26;
    label = String.fromCharCode(65 + remainder) + label;
    value = Math.floor((value - 1) / 26);
  }

  return label;
}
