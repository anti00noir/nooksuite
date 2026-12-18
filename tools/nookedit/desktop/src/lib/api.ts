import { invoke } from '@tauri-apps/api/core';

import type { Theme } from './theme';
import type { SavedSignature } from './pdf-signatures';

export type DocumentRecord = {
  id: string;
  name: string;
  mediaType: string;
  size: number;
  path: string;
  createdAt: string;
  updatedAt: string;
};

export type LibrarySnapshot = {
  root: string;
  libraryId: string;
  records: DocumentRecord[];
};

export type ImportOutcome = {
  library: LibrarySnapshot;
  imported: DocumentRecord[];
  errors: string[];
};

export type TextEncoding =
  | 'utf8'
  | 'utf8Bom'
  | 'utf16Le'
  | 'utf16Be'
  | 'windows1252';

export type LineEnding = 'lf' | 'crlf' | 'cr';

export type TextDocument = {
  text: string;
  encoding: TextEncoding;
  lineEnding: LineEnding;
  bom: boolean;
  mixedLineEndings: boolean;
  finalNewline: boolean;
  lossy: boolean;
};

export type Draft = {
  libraryId: string;
  documentId: string;
  documentName: string;
  text: string;
  encoding: TextEncoding;
  lineEnding: LineEnding;
  baseUpdatedAt: string;
  baseSize: number;
  savedAt: string;
};

export type Settings = {
  libraryPath?: string | null;
  theme?: Theme;
};

export type HeadlessConfig = {
  reportPath: string;
  libraryRoot: string | null;
  pdfPath: string | null;
  formPath: string | null;
};

export const api = {
  loadSettings: () => invoke<Settings>('load_settings'),
  saveSettings: (settings: Settings) => invoke<void>('save_settings', { settings }),
  defaultLibraryPath: () => invoke<string>('default_library_path'),
  openLibrary: (path: string) => invoke<LibrarySnapshot>('open_library', { path }),
  importDocuments: (root: string, paths: string[]) =>
    invoke<ImportOutcome>('import_documents', { root, paths }),
  importBytes: (
    root: string,
    name: string,
    mediaType: string,
    bytes: Uint8Array,
  ) =>
    invoke<DocumentRecord>('import_bytes', bytes, {
      headers: {
        'x-nooksuite-root': encodeURIComponent(root),
        'x-nooksuite-name': encodeURIComponent(name),
        'x-nooksuite-media-type': encodeURIComponent(mediaType),
      },
    }),
  renameDocument: (root: string, id: string, name: string) =>
    invoke<LibrarySnapshot>('rename_document', { root, id, name }),
  removeDocument: (root: string, id: string) =>
    invoke<LibrarySnapshot>('remove_document', { root, id }),
  readDocumentText: (root: string, id: string) =>
    invoke<string>('read_document_text', { root, id }),
  readTextDocument: (root: string, id: string) =>
    invoke<TextDocument>('read_text_document', { root, id }),
  readTextDocumentAs: (root: string, id: string, encoding: TextEncoding) =>
    invoke<TextDocument>('read_text_document_as', { root, id, encoding }),
  readDocumentBytes: (root: string, id: string) =>
    invoke<ArrayBuffer>('read_document_bytes', { root, id }),
  saveDocument: (root: string, id: string, text: string) =>
    invoke<DocumentRecord>('save_document', { root, id, text }),
  saveTextDocument: (
    root: string,
    id: string,
    text: string,
    encoding: TextEncoding,
    lineEnding: LineEnding,
  ) =>
    invoke<DocumentRecord>('save_text_document', {
      root,
      id,
      text,
      encoding,
      lineEnding,
    }),
  saveDocumentBytes: (root: string, id: string, bytes: Uint8Array) =>
    invoke<DocumentRecord>('save_document_bytes', bytes, {
      headers: {
        'x-nooksuite-root': encodeURIComponent(root),
        'x-nooksuite-id': encodeURIComponent(id),
      },
    }),
  exportDocument: (
    root: string,
    id: string,
    destination: string,
    text: string | null,
  ) => invoke<void>('export_document', { root, id, destination, text }),
  exportTextDocument: (
    root: string,
    id: string,
    destination: string,
    text: string,
    encoding: TextEncoding,
    lineEnding: LineEnding,
  ) =>
    invoke<void>('export_text_document', {
      root,
      id,
      destination,
      text,
      encoding,
      lineEnding,
    }),
  exportDocumentBytes: (destination: string, bytes: Uint8Array) =>
    invoke<void>('export_bytes', bytes, {
      headers: {
        'x-nooksuite-destination': encodeURIComponent(destination),
      },
    }),
  saveDraft: (draft: Draft) => invoke<void>('save_draft', { draft }),
  readDraft: (libraryId: string, documentId: string) =>
    invoke<Draft | null>('read_draft', { libraryId, documentId }),
  removeDraft: (libraryId: string, documentId: string) =>
    invoke<void>('remove_draft', { libraryId, documentId }),
  listDrafts: (libraryId: string) =>
    invoke<Draft[]>('list_drafts', { libraryId }),
  listSavedSignatures: () =>
    invoke<SavedSignature[]>('list_saved_signatures'),
  saveSignature: (signature: SavedSignature) =>
    invoke<SavedSignature>('save_signature', { signature }),
  deleteSignature: (id: string) =>
    invoke<void>('delete_signature', { id }),
};
