import type { DocumentRecord } from './api';
import type { OfficeKind } from './office';

export type PreviewKind =
  | 'markdown'
  | 'text'
  | 'html'
  | 'pdf'
  | 'image'
  | 'csv'
  | 'office'
  | 'none';

export type EditorLanguage =
  | 'markdown'
  | 'json'
  | 'javascript'
  | 'typescript'
  | 'html'
  | 'css'
  | 'xml'
  | 'python'
  | 'rust'
  | null;

export type DocumentFormat = {
  id: string;
  label: string;
  extensions: readonly string[];
  mediaTypes: readonly string[];
  preview: PreviewKind;
  editable: boolean;
  language: EditorLanguage;
  office?: OfficeKind;
};

function textFormat(
  id: string,
  label: string,
  extensions: readonly string[],
  language: EditorLanguage,
  mediaTypes: readonly string[] = [],
): DocumentFormat {
  return {
    id,
    label,
    extensions,
    mediaTypes,
    preview: 'text',
    editable: true,
    language,
  };
}

// One table drives recognition, labels, editor language, and export filters.
// Add a format here instead of growing a chain of extension checks.
export const FORMATS: readonly DocumentFormat[] = [
  {
    id: 'markdown',
    label: 'Markdown',
    extensions: ['md', 'markdown', 'mdown', 'mkd'],
    mediaTypes: ['text/markdown'],
    preview: 'markdown',
    editable: true,
    language: 'markdown',
  },
  {
    id: 'html',
    label: 'HTML',
    extensions: ['html', 'htm', 'xhtml', 'shtml'],
    mediaTypes: ['text/html', 'application/xhtml+xml'],
    preview: 'html',
    editable: true,
    language: 'html',
  },
  {
    id: 'json',
    label: 'JSON',
    extensions: ['json', 'jsonc', 'webmanifest', 'map'],
    mediaTypes: ['application/json', 'application/ld+json'],
    preview: 'text',
    editable: true,
    language: 'json',
  },
  textFormat(
    'javascript',
    'JavaScript',
    ['js', 'jsx', 'mjs', 'cjs'],
    'javascript',
    ['text/javascript', 'application/javascript'],
  ),
  textFormat(
    'typescript',
    'TypeScript',
    ['ts', 'tsx', 'mts', 'cts'],
    'typescript',
    ['text/typescript', 'application/typescript'],
  ),
  textFormat('css', 'CSS', ['css', 'scss', 'less'], 'css', [
    'text/css',
    'text/x-scss',
    'text/x-less',
  ]),
  textFormat(
    'xml',
    'XML',
    ['xml', 'xsd', 'xsl', 'xslt', 'rss', 'atom', 'plist'],
    'xml',
    ['application/xml', 'text/xml'],
  ),
  textFormat('yaml', 'YAML', ['yaml', 'yml'], null, [
    'application/yaml',
    'text/yaml',
  ]),
  textFormat('toml', 'TOML', ['toml'], null),
  textFormat('python', 'Python', ['py', 'pyw', 'pyi'], 'python', [
    'text/x-python',
  ]),
  textFormat('rust', 'Rust', ['rs'], 'rust', ['text/rust']),
  textFormat(
    'shell',
    'Shell script',
    ['sh', 'bash', 'zsh', 'fish', 'bat', 'cmd', 'ps1'],
    null,
  ),
  {
    id: 'csv',
    label: 'CSV',
    extensions: ['csv'],
    mediaTypes: ['text/csv'],
    preview: 'csv',
    editable: true,
    language: null,
  },
  {
    id: 'tsv',
    label: 'TSV',
    extensions: ['tsv'],
    mediaTypes: ['text/tab-separated-values'],
    preview: 'csv',
    editable: true,
    language: null,
  },
  textFormat(
    'plaintext',
    'Text',
    [
      'txt',
      'text',
      'log',
      'ini',
      'cfg',
      'conf',
      'env',
      'properties',
      'gitignore',
      'editorconfig',
    ],
    null,
    ['text/plain'],
  ),
  {
    id: 'pdf',
    label: 'PDF',
    extensions: ['pdf'],
    mediaTypes: ['application/pdf'],
    preview: 'pdf',
    editable: false,
    language: null,
  },
  {
    id: 'docx',
    label: 'Word document',
    extensions: ['docx'],
    mediaTypes: [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ],
    preview: 'office',
    editable: false,
    language: null,
    office: 'docx',
  },
  {
    id: 'odt',
    label: 'OpenDocument text',
    extensions: ['odt'],
    mediaTypes: ['application/vnd.oasis.opendocument.text'],
    preview: 'office',
    editable: false,
    language: null,
    office: 'odt',
  },
  {
    id: 'xlsx',
    label: 'Excel workbook',
    extensions: ['xlsx'],
    mediaTypes: [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ],
    preview: 'office',
    editable: false,
    language: null,
    office: 'xlsx',
  },
  {
    id: 'image',
    label: 'Image',
    extensions: [
      'png',
      'jpg',
      'jpeg',
      'gif',
      'webp',
      'svg',
      'avif',
      'bmp',
    ],
    mediaTypes: [],
    preview: 'image',
    editable: false,
    language: null,
  },
];

export const OTHER_FORMAT: DocumentFormat = {
  id: 'other',
  label: 'File',
  extensions: [],
  mediaTypes: [],
  preview: 'none',
  editable: false,
  language: null,
};

const BY_EXTENSION = new Map<string, DocumentFormat>();
const BY_MEDIA_TYPE = new Map<string, DocumentFormat>();

for (const format of FORMATS) {
  for (const extension of format.extensions) {
    BY_EXTENSION.set(extension, format);
  }
  for (const mediaType of format.mediaTypes) {
    BY_MEDIA_TYPE.set(mediaType, format);
  }
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > -1 && dot < name.length - 1
    ? name.slice(dot + 1).toLocaleLowerCase()
    : '';
}

export function documentFormat(record: DocumentRecord): DocumentFormat {
  const extension = extensionOf(record.name);
  const byExtension = BY_EXTENSION.get(extension);
  if (byExtension) return byExtension;

  const mediaType = record.mediaType.toLocaleLowerCase();
  const byMediaType = BY_MEDIA_TYPE.get(mediaType);
  if (byMediaType) return byMediaType;

  if (mediaType.startsWith('image/')) {
    return FORMATS.find((format) => format.id === 'image') ?? OTHER_FORMAT;
  }
  if (mediaType.endsWith('+json')) {
    return FORMATS.find((format) => format.id === 'json') ?? OTHER_FORMAT;
  }
  if (mediaType.endsWith('+xml')) {
    return FORMATS.find((format) => format.id === 'xml') ?? OTHER_FORMAT;
  }
  if (mediaType.startsWith('text/')) {
    return FORMATS.find((format) => format.id === 'plaintext') ?? OTHER_FORMAT;
  }

  return OTHER_FORMAT;
}

export function exportFilters(
  format: DocumentFormat,
): { name: string; extensions: string[] }[] {
  switch (format.preview) {
    case 'pdf':
      return [{ name: 'PDF', extensions: ['pdf'] }];
    case 'markdown':
      return [
        { name: 'Markdown', extensions: ['md', 'markdown'] },
        { name: 'Plain text', extensions: ['txt'] },
      ];
    case 'html':
      return [
        { name: 'HTML', extensions: ['html', 'htm'] },
        { name: 'Plain text', extensions: ['txt'] },
      ];
    case 'text':
      return [
        { name: 'Plain text', extensions: ['txt'] },
        { name: 'Markdown', extensions: ['md', 'markdown'] },
      ];
    case 'csv':
      return [
        { name: 'CSV', extensions: ['csv'] },
        { name: 'TSV', extensions: ['tsv'] },
        { name: 'Plain text', extensions: ['txt'] },
      ];
    case 'office':
      return [{ name: format.label, extensions: [...format.extensions] }];
    case 'image':
      return [
        {
          name: 'Image',
          extensions: [
            'png',
            'jpg',
            'jpeg',
            'gif',
            'webp',
            'svg',
            'avif',
            'bmp',
          ],
        },
      ];
    default:
      return [{ name: 'All files', extensions: ['*'] }];
  }
}

export function wordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}
