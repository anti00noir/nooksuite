import type { PDFDocument } from 'pdf-lib';

/**
 * Document metadata edited through the Properties panel. Values mirror the
 * PDF Info dictionary; dates are stored as UTC `YYYY-MM-DDTHH:mm` strings so
 * they can be edited with a `datetime-local` input without timezone drift.
 */
export type PdfMetadata = {
  title: string;
  author: string;
  subject: string;
  keywords: string;
  creator: string;
  producer: string;
  creationDate: string;
  modificationDate: string;
};

export const EMPTY_PDF_METADATA: PdfMetadata = {
  title: '',
  author: '',
  subject: '',
  keywords: '',
  creator: '',
  producer: '',
  creationDate: '',
  modificationDate: '',
};

export const PDF_METADATA_FIELDS: Array<{
  key: keyof PdfMetadata;
  label: string;
  placeholder?: string;
}> = [
  { key: 'title', label: 'Title' },
  { key: 'author', label: 'Author' },
  { key: 'subject', label: 'Subject' },
  { key: 'keywords', label: 'Keywords', placeholder: 'comma, separated' },
  { key: 'creator', label: 'Creator' },
  { key: 'producer', label: 'Producer' },
];

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * Convert a PDF date string (`D:YYYYMMDDHHmmSSOHH'mm'`) or an ISO timestamp to
 * the UTC `YYYY-MM-DDTHH:mm` form used by the metadata editor.
 */
function buildUtcDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  offsetMinutes = 0,
): Date | null {
  if (
    !Number.isFinite(year) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }
  const local = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(local);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return new Date(local - offsetMinutes * 60_000);
}

/**
 * Parse a PDF date (`D:YYYYMMDDHHmmSS+HH'mm'`) or an ISO timestamp into the UTC
 * `YYYY-MM-DDTHH:mm` form used by the metadata editor.
 */
export function normalizePdfMetadataDate(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';

  if (trimmed.startsWith('D:')) {
    const match =
      /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(Z|[+-]\d{2}(?:'?\d{2})?)?/.exec(
        trimmed,
      );
    if (!match) return '';
    let offsetMinutes = 0;
    const zone = match[7];
    if (zone && zone !== 'Z') {
      const sign = zone[0] === '-' ? -1 : 1;
      const digits = zone.slice(1).replace("'", '');
      const hours = Number(digits.slice(0, 2) || '0');
      const minutes = Number(digits.slice(2, 4) || '0');
      if (hours > 23 || minutes > 59) return '';
      offsetMinutes = sign * (hours * 60 + minutes);
    }
    const date = buildUtcDate(
      Number(match[1]),
      Number(match[2] ?? '01'),
      Number(match[3] ?? '01'),
      Number(match[4] ?? '00'),
      Number(match[5] ?? '00'),
      Number(match[6] ?? '00'),
      offsetMinutes,
    );
    return date ? formatMetadataDate(date) : '';
  }

  const match =
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(
      trimmed,
    );
  if (!match) return '';
  let offsetMinutes = 0;
  const zone = match[7];
  if (zone && zone !== 'Z') {
    const sign = zone[0] === '-' ? -1 : 1;
    const digits = zone.slice(1).replace(':', '');
    const hours = Number(digits.slice(0, 2) || '0');
    const minutes = Number(digits.slice(2, 4) || '0');
    if (hours > 23 || minutes > 59) return '';
    offsetMinutes = sign * (hours * 60 + minutes);
  }
  const date = buildUtcDate(
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    Number(match[4] ?? '00'),
    Number(match[5] ?? '00'),
    Number(match[6] ?? '00'),
    offsetMinutes,
  );
  return date ? formatMetadataDate(date) : '';
}

function formatMetadataDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}` +
    `-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:` +
    `${pad(date.getUTCMinutes())}`
  );
}

/** Parse an editor date string as UTC. Returns null for blank/invalid input. */
export function metadataDateToDate(value: string): Date | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const match =
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? '00');
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

function metadataDateToIso(value: string): string {
  const date = metadataDateToDate(value);
  if (!date) return '';
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function metadataDateToPdf(value: string): string {
  const date = metadataDateToDate(value);
  if (!date) return '';
  const pad = (part: number) => String(part).padStart(2, '0');
  return (
    `D:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}` +
    `${pad(date.getUTCDate())}${pad(date.getUTCHours())}` +
    `${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

export function pdfMetadataFromInfo(info: Record<string, unknown>): PdfMetadata {
  return {
    title: stringValue(info.Title),
    author: stringValue(info.Author),
    subject: stringValue(info.Subject),
    keywords: stringValue(info.Keywords),
    creator: stringValue(info.Creator),
    producer: stringValue(info.Producer),
    creationDate: normalizePdfMetadataDate(info.CreationDate),
    modificationDate: normalizePdfMetadataDate(info.ModDate),
  };
}

/** Normalize editable metadata before comparing or writing it. */
export function normalizePdfMetadata(metadata: PdfMetadata): PdfMetadata {
  return {
    title: metadata.title,
    author: metadata.author,
    subject: metadata.subject,
    keywords: metadata.keywords,
    creator: metadata.creator,
    producer: metadata.producer,
    creationDate: metadata.creationDate
      ? normalizePdfMetadataDate(metadata.creationDate)
      : '',
    modificationDate: metadata.modificationDate
      ? normalizePdfMetadataDate(metadata.modificationDate)
      : '',
  };
}

export function pdfMetadataEqual(a: PdfMetadata, b: PdfMetadata): boolean {
  const left = normalizePdfMetadata(a);
  const right = normalizePdfMetadata(b);
  return (
    left.title === right.title &&
    left.author === right.author &&
    left.subject === right.subject &&
    left.keywords === right.keywords &&
    left.creator === right.creator &&
    left.producer === right.producer &&
    left.creationDate === right.creationDate &&
    left.modificationDate === right.modificationDate
  );
}

export function pdfMetadataError(metadata: PdfMetadata): string | null {
  if (
    metadata.creationDate.trim() &&
    !metadataDateToDate(metadata.creationDate)
  ) {
    return 'Enter the creation date as YYYY-MM-DDTHH:mm in UTC, or leave it blank.';
  }
  if (
    metadata.modificationDate.trim() &&
    !metadataDateToDate(metadata.modificationDate)
  ) {
    return 'Enter the modification date as YYYY-MM-DDTHH:mm in UTC, or leave it blank.';
  }
  return null;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function xmlAlt(value: string): string {
  return `<rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(value)}</rdf:li></rdf:Alt>`;
}

function xmlSeq(value: string): string {
  return `<rdf:Seq><rdf:li>${escapeXml(value)}</rdf:li></rdf:Seq>`;
}

/** Build the catalog XMP packet mirrored from the Info dictionary fields. */
export function buildPdfMetadataXmp(metadata: PdfMetadata): string {
  const clean = normalizePdfMetadata(metadata);
  const parts: string[] = [];
  if (clean.title) parts.push(`<dc:title>${xmlAlt(clean.title)}</dc:title>`);
  if (clean.author) parts.push(`<dc:creator>${xmlSeq(clean.author)}</dc:creator>`);
  if (clean.subject) {
    parts.push(`<dc:description>${xmlAlt(clean.subject)}</dc:description>`);
  }
  if (clean.keywords) {
    parts.push(`<pdf:Keywords>${escapeXml(clean.keywords)}</pdf:Keywords>`);
  }
  if (clean.creator) {
    parts.push(`<xmp:CreatorTool>${escapeXml(clean.creator)}</xmp:CreatorTool>`);
  }
  if (clean.producer) {
    parts.push(`<pdf:Producer>${escapeXml(clean.producer)}</pdf:Producer>`);
  }
  const creation = metadataDateToIso(clean.creationDate);
  if (creation) {
    parts.push(`<xmp:CreateDate>${creation}</xmp:CreateDate>`);
  }
  const modification = metadataDateToIso(clean.modificationDate);
  if (modification) {
    parts.push(`<xmp:ModifyDate>${modification}</xmp:ModifyDate>`);
  }

  return (
    '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>' +
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">' +
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
    '<rdf:Description rdf:about="" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" ' +
    'xmlns:xmp="http://ns.adobe.com/xap/1.0/" ' +
    'xmlns:pdf="http://ns.adobe.com/pdf/1.3/">' +
    parts.join('') +
    '</rdf:Description></rdf:RDF></x:xmpmeta>' +
    '<?xpacket end="w"?>'
  );
}

/**
 * Write metadata to both the Info dictionary and the catalog XMP stream.
 * Blank fields (including dates) are removed from Info so cleared values do
 * not read back from a stale entry.
 */
export async function applyPdfMetadata(
  document: PDFDocument,
  metadata: PdfMetadata,
): Promise<void> {
  const { PDFDict, PDFHexString, PDFName, PDFString } = await import('pdf-lib');
  const clean = normalizePdfMetadata(metadata);
  const error = pdfMetadataError(clean);
  if (error) throw new Error(error);

  const context = document.context;
  let info =
    typeof context.trailerInfo.Info !== 'undefined'
      ? context.lookupMaybe(context.trailerInfo.Info, PDFDict)
      : undefined;
  const ensureInfo = () => {
    if (!info) {
      info = context.obj({});
      context.trailerInfo.Info = context.register(info);
    }
    return info;
  };

  const setText = (key: string, value: string) => {
    if (value) {
      ensureInfo().set(PDFName.of(key), PDFHexString.fromText(value));
    } else if (info) {
      info.delete(PDFName.of(key));
    }
  };
  const setDate = (key: string, value: string) => {
    const pdfDate = metadataDateToPdf(value);
    if (pdfDate) {
      ensureInfo().set(PDFName.of(key), PDFString.of(pdfDate));
    } else if (info) {
      info.delete(PDFName.of(key));
    }
  };

  // Write the fields explicitly as UTF-16 hex strings. pdf-lib's setter for
  // Keywords joins arrays with spaces; keeping the edited text intact makes
  // the Info dictionary and XMP match exactly.
  setText('Title', clean.title);
  setText('Author', clean.author);
  setText('Subject', clean.subject);
  setText('Keywords', clean.keywords);
  setText('Creator', clean.creator);
  setText('Producer', clean.producer);
  setDate('CreationDate', clean.creationDate);
  setDate('ModDate', clean.modificationDate);

  const xmp = buildPdfMetadataXmp(clean);
  const metadataStream = context.flateStream(new TextEncoder().encode(xmp), {
    Type: 'Metadata',
    Subtype: 'XML',
  });
  document.catalog.set(PDFName.of('Metadata'), context.register(metadataStream));
}
