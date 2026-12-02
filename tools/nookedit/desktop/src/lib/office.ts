export type OfficeKind = 'docx' | 'odt' | 'xlsx';
export type OfficeTextKind = Exclude<OfficeKind, 'xlsx'>;

export type OfficeRender = {
  html: string;
  warnings: string[];
};

// Office files are zip containers, so a hostile document can be a zip bomb or
// expand into something far larger than the file on disk. Refuse the biggest
// inputs before any parser sees them.
export const MAX_OFFICE_BYTES = 25 * 1024 * 1024;
export const MAX_OFFICE_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;

type ZipFiles = Record<string, Uint8Array>;

// Read an office archive with a decompressed-size budget. The first pass reads
// only the central directory (the filter refuses every entry), so a bomb cannot
// be inflated just to be measured. The second pass extracts the files.
export async function checkOfficeZip(
  bytes: Uint8Array,
  label: string,
): Promise<void> {
  const { unzipSync } = await import('fflate');
  let total = 0;

  try {
    unzipSync(bytes, {
      filter: (file) => {
        total += file.originalSize;
        return false;
      },
    });
  } catch {
    throw new Error(`The ${label} is not a valid archive.`);
  }

  if (total > MAX_OFFICE_UNCOMPRESSED_BYTES) {
    throw new Error(
      `The ${label} expands beyond the ${
        MAX_OFFICE_UNCOMPRESSED_BYTES / (1024 * 1024)
      } MB preview limit.`,
    );
  }
}

export async function readOfficeZip(
  bytes: Uint8Array,
  label: string,
): Promise<ZipFiles> {
  await checkOfficeZip(bytes, label);

  const { unzipSync } = await import('fflate');
  try {
    return unzipSync(bytes) as ZipFiles;
  } catch {
    throw new Error(`The ${label} is not a valid archive.`);
  }
}

// Shared presentation for rendered office documents. This is a trusted constant
// that is prepended after the document HTML has been sanitized.
export const OFFICE_PREVIEW_STYLE = `<style>
  :root { color-scheme: light; }
  body {
    margin: 0 auto;
    max-width: 820px;
    padding: 36px 40px 64px;
    font: 15px/1.55 "Segoe UI", system-ui, sans-serif;
    color: #1c1f23;
    background: #fff;
  }
  h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin: 1.4em 0 0.5em; }
  h1 { font-size: 1.9em; }
  p { margin: 0.6em 0; }
  table { border-collapse: collapse; margin: 1em 0; }
  td, th { border: 1px solid #d6dade; padding: 5px 9px; text-align: left; vertical-align: top; }
  th { background: #f2f4f6; }
  img { max-width: 100%; height: auto; }
  .odt-note { color: #6b7280; }
  .sheet-table { border-collapse: collapse; font: 13px/1.4 "Segoe UI", system-ui, sans-serif; }
  .sheet-table td, .sheet-table th { border: 1px solid #d6dade; padding: 4px 8px; white-space: pre-wrap; }
  .sheet-table thead th { position: sticky; top: 0; background: #f2f4f6; }
  .sheet-table .sheet-rownum { background: #f2f4f6; color: #6b7280; text-align: right; font-weight: 500; }
</style>`;

export function officePreviewHtml(body: string, wide = false): string {
  const layout = wide
    ? '<style>body{max-width:none;padding:16px 20px 40px}</style>'
    : '';
  return `${OFFICE_PREVIEW_STYLE}${layout}${body}`;
}

const ODF = {
  office: 'urn:oasis:names:tc:opendocument:xmlns:office:1.0',
  text: 'urn:oasis:names:tc:opendocument:xmlns:text:1.0',
  table: 'urn:oasis:names:tc:opendocument:xmlns:table:1.0',
  draw: 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0',
  xlink: 'http://www.w3.org/1999/xlink',
};

export async function renderOfficeHtml(
  kind: OfficeTextKind,
  bytes: Uint8Array,
): Promise<OfficeRender> {
  return kind === 'docx' ? renderDocx(bytes) : renderOdt(bytes);
}

async function renderDocx(bytes: Uint8Array): Promise<OfficeRender> {
  // Pre-flight the archive with the same decompressed-size budget as ODT, then
  // let Mammoth read word/document.xml, follow the document's style map, and
  // turn embedded images into data URLs. It never evaluates macros.
  await checkOfficeZip(bytes, 'Word document');

  const loaded = await import('mammoth');
  const mammoth = loaded.default ?? loaded;
  const result = await mammoth.convertToHtml(
    { arrayBuffer: toArrayBuffer(bytes) },
    { externalFileAccess: false },
  );

  return {
    html: sanitizeOfficeHtml(result.value),
    warnings: result.messages.map((message) => message.message),
  };
}

async function renderOdt(bytes: Uint8Array): Promise<OfficeRender> {
  const files = await readOfficeZip(bytes, 'OpenDocument file');
  const content = files['content.xml'];

  if (!content) {
    throw new Error('The OpenDocument file has no content.xml.');
  }

  const document = parseXml(new TextDecoder().decode(content));
  const text = document.getElementsByTagNameNS(ODF.office, 'text')[0];
  if (!text) {
    throw new Error('The OpenDocument file has no body text.');
  }

  const warnings: string[] = [];
  const html = odtChildren(text, files, warnings);
  return { html: sanitizeOfficeHtml(html), warnings };
}

function odtChildren(
  node: Element,
  files: ZipFiles,
  warnings: string[],
): string {
  let html = '';

  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) {
      html += escapeHtml(child.textContent ?? '');
    } else if (child.nodeType === 1) {
      html += odtElement(child as Element, files, warnings);
    }
  }

  return html;
}

function odtElement(
  element: Element,
  files: ZipFiles,
  warnings: string[],
): string {
  const namespace = element.namespaceURI;
  const name = element.localName;

  if (namespace === ODF.text) {
    switch (name) {
      case 'h': {
        const level = clamp(
          Number(element.getAttributeNS(ODF.text, 'outline-level') ?? 2),
          1,
          6,
        );
        return `<h${level}>${odtChildren(element, files, warnings)}</h${level}>`;
      }
      case 'p':
        return `<p>${odtChildren(element, files, warnings)}</p>`;
      case 'span':
        return `<span>${odtChildren(element, files, warnings)}</span>`;
      case 's': {
        const count = Math.max(
          1,
          Math.min(
            80,
            Number(element.getAttributeNS(ODF.text, 'c') ?? 1) || 1,
          ),
        );
        return '&nbsp;'.repeat(count);
      }
      case 'tab':
        return '&nbsp;&nbsp;&nbsp;&nbsp;';
      case 'line-break':
        return '<br>';
      case 'a':
        // The preview has no external navigation, so keep the text only.
        return `<span>${odtChildren(element, files, warnings)}</span>`;
      case 'list':
        return `<ul>${odtChildren(element, files, warnings)}</ul>`;
      case 'list-item':
      case 'list-header':
        return `<li>${odtChildren(element, files, warnings)}</li>`;
      case 'note':
        return `<span class="odt-note">${odtChildren(element, files, warnings)}</span>`;
      case 'bookmark':
      case 'bookmark-start':
      case 'bookmark-end':
      case 'soft-page-break':
        return '';
      default:
        return odtChildren(element, files, warnings);
    }
  }

  if (namespace === ODF.table) {
    if (name === 'table') {
      return `<table>${odtChildren(element, files, warnings)}</table>`;
    }
    if (name === 'table-row') {
      return `<tr>${odtChildren(element, files, warnings)}</tr>`;
    }
    if (name === 'table-cell' || name === 'covered-table-cell') {
      const colspan = positiveInt(
        element.getAttributeNS(ODF.table, 'number-columns-spanned'),
      );
      const rowspan = positiveInt(
        element.getAttributeNS(ODF.table, 'number-rows-spanned'),
      );
      const attributes =
        (colspan ? ` colspan="${colspan}"` : '') +
        (rowspan ? ` rowspan="${rowspan}"` : '');
      return `<td${attributes}>${odtChildren(element, files, warnings)}</td>`;
    }
    return odtChildren(element, files, warnings);
  }

  if (namespace === ODF.draw) {
    if (name === 'frame') {
      const image = Array.from(element.children).find(
        (child) =>
          child.namespaceURI === ODF.draw && child.localName === 'image',
      );
      const href =
        image?.getAttributeNS(ODF.xlink, 'href') ??
        image?.getAttribute('xlink:href') ??
        '';
      const path = safeZipPath(href);
      const data = path ? files[path] : undefined;
      const mimeType = path ? imageMimeType(path) : null;

      if (data && mimeType) {
        return `<img src="data:${mimeType};base64,${toBase64(data)}" alt="">`;
      }
      if (href) warnings.push(`Skipped an embedded image (${href}).`);
      return odtChildren(element, files, warnings);
    }
    return '';
  }

  return odtChildren(element, files, warnings);
}

/**
 * Defense in depth on top of the sandboxed iframe: remove elements that could
 * execute, navigate, or submit, drop event handlers, keep links inert, and
 * allow only raster data images.
 */
export function sanitizeOfficeHtml(source: string): string {
  const document = new DOMParser().parseFromString(source, 'text/html');
  const body = document.body;

  for (const element of Array.from(
    body.querySelectorAll(
      'script,style,iframe,object,embed,link,meta,base,form,input,button,textarea,select,video,audio,source,track,svg',
    ),
  )) {
    element.remove();
  }

  for (const element of Array.from(body.querySelectorAll('*'))) {
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();

      if (name.startsWith('on')) {
        element.removeAttribute(attribute.name);
      } else if (name === 'href') {
        if (!attribute.value.trim().startsWith('#')) {
          element.removeAttribute(attribute.name);
        }
      } else if (name === 'src') {
        if (!isSafeImageUrl(attribute.value)) {
          element.removeAttribute(attribute.name);
        }
      } else if (
        name === 'srcset' ||
        name === 'poster' ||
        name === 'action' ||
        name === 'formaction' ||
        name === 'xlink:href'
      ) {
        element.removeAttribute(attribute.name);
      } else if (
        name === 'style' &&
        /url\s*\(|expression\s*\(|@import/i.test(attribute.value)
      ) {
        element.removeAttribute(attribute.name);
      }
    }

    if (element.tagName === 'IMG' && !element.getAttribute('src')) {
      element.remove();
    }
  }

  return body.innerHTML;
}

function isSafeImageUrl(value: string): boolean {
  const url = value.trim().toLowerCase();
  return (
    url.startsWith('blob:') ||
    /^data:image\/(png|jpeg|jpg|gif|webp|bmp);/.test(url)
  );
}

function parseXml(source: string): Document {
  const document = new DOMParser().parseFromString(source, 'application/xml');
  if (document.getElementsByTagName('parsererror').length > 0) {
    throw new Error('The document XML could not be parsed.');
  }
  return document;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function positiveInt(value: string | null): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 1 ? Math.round(parsed) : null;
}

function safeZipPath(href: string): string | null {
  if (!href) return null;

  let decoded = href;
  try {
    decoded = decodeURIComponent(href);
  } catch {
    // Keep the raw href if it is not valid percent-encoding.
  }

  const normalized = decoded.replace(/^\.\//, '').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..')) return null;
  return normalized;
}

function imageMimeType(path: string): string | null {
  switch (path.toLowerCase().split('.').pop()) {
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'bmp':
      return 'image/bmp';
    default:
      return null;
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(
      ...bytes.subarray(offset, offset + chunkSize),
    );
  }

  return btoa(binary);
}
