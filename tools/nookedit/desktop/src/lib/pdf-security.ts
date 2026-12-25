import type { PDFDocument } from 'pdf-lib';

export const PDF_ENCRYPTION_ALGORITHMS = [
  'AES-256',
  'AES-128',
  'RC4-128',
  'RC4-40',
] as const;

export type PdfEncryptionAlgorithm =
  (typeof PDF_ENCRYPTION_ALGORITHMS)[number];

export type PdfSecurityMode = 'unchanged' | 'protect' | 'remove';

export type PdfSecurityPermissions = {
  printing: boolean;
  modifying: boolean;
  copying: boolean;
  annotating: boolean;
  fillingForms: boolean;
  contentAccessibility: boolean;
  documentAssembly: boolean;
};

export type PdfSecuritySettings = {
  mode: PdfSecurityMode;
  userPassword: string;
  ownerPassword: string;
  algorithm: PdfEncryptionAlgorithm;
  allowWeakCryptography: boolean;
  permissions: PdfSecurityPermissions;
};

export const PDF_PERMISSION_FIELDS: Array<{
  key: keyof PdfSecurityPermissions;
  label: string;
  description: string;
}> = [
  {
    key: 'printing',
    label: 'Printing',
    description: 'Print the document at full resolution.',
  },
  {
    key: 'modifying',
    label: 'Changing the document',
    description: 'Edit page content and document structure.',
  },
  {
    key: 'copying',
    label: 'Copying content',
    description: 'Select and copy text and graphics.',
  },
  {
    key: 'annotating',
    label: 'Adding annotations',
    description: 'Add comments, highlights, and form entries.',
  },
  {
    key: 'fillingForms',
    label: 'Filling form fields',
    description: 'Fill in existing interactive form fields.',
  },
  {
    key: 'contentAccessibility',
    label: 'Accessibility extraction',
    description: 'Read content with screen readers.',
  },
  {
    key: 'documentAssembly',
    label: 'Page assembly',
    description: 'Insert, rotate, or remove pages.',
  },
];

export const ALL_PDF_PERMISSIONS: PdfSecurityPermissions = {
  printing: true,
  modifying: true,
  copying: true,
  annotating: true,
  fillingForms: true,
  contentAccessibility: true,
  documentAssembly: true,
};

export const DEFAULT_PDF_PERMISSIONS: PdfSecurityPermissions = {
  printing: true,
  modifying: false,
  copying: true,
  annotating: true,
  fillingForms: true,
  contentAccessibility: true,
  documentAssembly: false,
};

export const EMPTY_PDF_SECURITY_SETTINGS: PdfSecuritySettings = {
  mode: 'unchanged',
  userPassword: '',
  ownerPassword: '',
  algorithm: 'AES-256',
  allowWeakCryptography: false,
  permissions: { ...DEFAULT_PDF_PERMISSIONS },
};

export function clonePdfSecuritySettings(
  settings: PdfSecuritySettings,
): PdfSecuritySettings {
  return {
    ...settings,
    permissions: { ...settings.permissions },
  };
}

export function pdfSecuritySettingsEqual(
  a: PdfSecuritySettings,
  b: PdfSecuritySettings,
): boolean {
  return (
    a.mode === b.mode &&
    a.userPassword === b.userPassword &&
    a.ownerPassword === b.ownerPassword &&
    a.algorithm === b.algorithm &&
    a.allowWeakCryptography === b.allowWeakCryptography &&
    a.permissions.printing === b.permissions.printing &&
    a.permissions.modifying === b.permissions.modifying &&
    a.permissions.copying === b.permissions.copying &&
    a.permissions.annotating === b.permissions.annotating &&
    a.permissions.fillingForms === b.permissions.fillingForms &&
    a.permissions.contentAccessibility === b.permissions.contentAccessibility &&
    a.permissions.documentAssembly === b.permissions.documentAssembly
  );
}

export function isWeakPdfEncryption(
  algorithm: PdfEncryptionAlgorithm,
): boolean {
  return algorithm === 'RC4-128' || algorithm === 'RC4-40';
}

export function validatePdfSecurity(
  settings: PdfSecuritySettings,
): string | null {
  if (settings.mode !== 'protect') return null;
  if (!settings.userPassword && !settings.ownerPassword) {
    return 'Enter a user password, an owner password, or both.';
  }
  if (isWeakPdfEncryption(settings.algorithm) && !settings.allowWeakCryptography) {
    return 'RC4 encryption is weak and only supported for older viewers. Enable weak encryption or choose AES-256.';
  }
  return null;
}

export type PdfEffectiveEncryption = {
  userPassword: string;
  ownerPassword: string;
  algorithm: PdfEncryptionAlgorithm;
  permissions: PdfSecurityPermissions;
  allowWeakCryptography: boolean;
};

function randomOwnerPassword(): string {
  const bytes = new Uint8Array(18);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}

/**
 * Work out the encryption that should be written when saving. An untouched
 * encrypted document is re-protected with the password that opened it; an
 * owner-only document (opened with an empty password) keeps an empty user
 * password and gets a random owner password. Removing encryption returns null.
 */
export function effectivePdfEncryption(
  settings: PdfSecuritySettings,
  source: { sourceEncrypted: boolean; sourcePassword: string },
): PdfEffectiveEncryption | null {
  if (settings.mode === 'remove') return null;
  if (settings.mode === 'protect') {
    return {
      userPassword: settings.userPassword,
      ownerPassword: settings.ownerPassword,
      algorithm: settings.algorithm,
      permissions: { ...settings.permissions },
      allowWeakCryptography: settings.allowWeakCryptography,
    };
  }
  if (!source.sourceEncrypted) return null;
  const password = source.sourcePassword;
  return {
    userPassword: password,
    ownerPassword: password || randomOwnerPassword(),
    algorithm: 'AES-256',
    permissions: { ...ALL_PDF_PERMISSIONS },
    allowWeakCryptography: false,
  };
}

/** Apply cantoo/pdf-lib encryption using the resolved effective settings. */
export function applyPdfEncryption(
  document: PDFDocument,
  encryption: PdfEffectiveEncryption,
): void {
  document.encrypt({
    userPassword: encryption.userPassword,
    ownerPassword: encryption.ownerPassword,
    algorithm: encryption.algorithm,
    allowWeakCryptography: encryption.allowWeakCryptography,
    permissions: {
      printing: encryption.permissions.printing
        ? 'highResolution'
        : false,
      modifying: encryption.permissions.modifying,
      copying: encryption.permissions.copying,
      annotating: encryption.permissions.annotating,
      fillingForms: encryption.permissions.fillingForms,
      contentAccessibility: encryption.permissions.contentAccessibility,
      documentAssembly: encryption.permissions.documentAssembly,
    },
  });
}

function latin1(data: Uint8Array): string {
  let output = '';
  for (let offset = 0; offset < data.length; offset += 8192) {
    output += String.fromCharCode(
      ...data.subarray(offset, Math.min(data.length, offset + 8192)),
    );
  }
  return output;
}

/**
 * Load a PDF with cantoo/pdf-lib after removing the partial xref/encryption
 * artifacts pdf.js leaves behind when an encrypted document is edited or
 * extracted. The raw parse supplies the original Info/ID references and the
 * encryption dictionary object number so the decrypted context can replace
 * them cleanly and be saved without encryption (or re-encrypted deliberately).
 */
export async function loadSanitizedPdfDocument(
  bytes: Uint8Array,
  password = '',
): Promise<PDFDocument> {
  const pdfLib = await import('pdf-lib');
  const { PDFDocument, PDFInvalidObject, PDFName, PDFRawStream } = pdfLib;

  let rawDocument: PDFDocument | null = null;
  try {
    rawDocument = await PDFDocument.load(bytes, {
      ignoreEncryption: true,
      updateMetadata: false,
    });
  } catch {
    rawDocument = null;
  }

  if (!rawDocument?.isEncrypted) {
    return PDFDocument.load(bytes, { password, updateMetadata: false });
  }

  const info = rawDocument.context.trailerInfo.Info;
  const id = rawDocument.context.trailerInfo.ID;
  const encryptRef = rawDocument.context.trailerInfo.Encrypt;
  const loaded = await PDFDocument.load(bytes, {
    password,
    updateMetadata: false,
  });
  const context = loaded.context;

  const encryptObjectNumber = (
    encryptRef as unknown as { objectNumber?: number } | undefined
  )?.objectNumber;
  for (const [ref, object] of [...context.enumerateIndirectObjects()]) {
    if (object instanceof PDFInvalidObject) {
      const data = (object as unknown as { data?: Uint8Array }).data;
      const text = latin1(data ?? new Uint8Array());
      if (text.includes('/XRef')) context.delete(ref);
    } else if (object instanceof PDFRawStream) {
      if (object.dict.lookup(PDFName.of('Type')) === PDFName.of('XRef')) {
        context.delete(ref);
      }
    }
    const objectNumber = (ref as unknown as { objectNumber?: number })
      .objectNumber;
    if (
      encryptObjectNumber !== undefined &&
      objectNumber === encryptObjectNumber
    ) {
      context.delete(ref);
    }
  }

  if (info) context.trailerInfo.Info = info;
  if (id) context.trailerInfo.ID = id;
  if (context.trailerInfo.Encrypt) {
    delete context.trailerInfo.Encrypt;
  }
  return loaded;
}

export function isPdfPasswordError(cause: unknown): boolean {
  const message =
    cause instanceof Error
      ? cause.message
      : typeof cause === 'string'
        ? cause
        : '';
  return /password/i.test(message) && /incorrect|invalid|required|empty/i.test(
    message,
  );
}
