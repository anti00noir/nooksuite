import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { PDFDocument } from 'pdf-lib';
import type { PdfRect } from './pdf-annotations';
import type { PagePlan } from './pdf-pages';

/** Kept in sync with the placeholder serialized into the signature dictionary. */
export const CERT_BYTE_RANGE_SENTINEL = '[0 9999999999 9999999999 9999999999]';
export const CERT_SIGNATURE_PLACEHOLDER_BYTES = 8192;

export type PdfCertificateSigner = {
  name: string;
  subject: string;
  issuer: string;
  serialNumber: string;
  notBefore: string;
  notAfter: string;
  certificate: unknown;
  privateKey: unknown;
};

export type PdfCertificateSignerInput =
  | {
      kind: 'pem';
      certificatePem: string;
      privateKeyPem: string;
      passphrase?: string;
    }
  | {
      kind: 'pkcs12';
      data: Uint8Array;
      passphrase?: string;
    };

export type PdfCertificateSignatureRequest = {
  id: string;
  /** Page-plan entry the signature widget is placed on. */
  entryKey: string;
  /** PDF user-space rectangle [x, y, width, height]. */
  rect: PdfRect;
  reason: string;
  location: string;
  signer: PdfCertificateSigner;
};

export type PdfSignatureSummary = {
  id: string;
  fieldName: string;
  signerName: string | null;
  reason: string | null;
  location: string | null;
  signingTime: string | null;
  filter: string | null;
  subFilter: string | null;
  coversWholeDocument: boolean;
  modificationsAfterSignature: number;
};

type Forge = any;

async function loadForge(): Promise<Forge> {
  const module: Forge = await import('node-forge');
  return module.default ?? module;
}

function binaryFromBytes(bytes: Uint8Array): string {
  let output = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    output += String.fromCharCode(
      ...bytes.subarray(offset, Math.min(bytes.length, offset + 8192)),
    );
  }
  return output;
}

function bytesFromBinary(binary: string): Uint8Array {
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index) & 0xff;
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  let output = '';
  for (const byte of bytes) {
    output += byte.toString(16).padStart(2, '0');
  }
  return output;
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

function fieldValue(cert: Forge, name: string): string {
  try {
    return cert.subject.getField(name)?.value ?? '';
  } catch {
    return '';
  }
}

function describeName(attributes: Forge[] | undefined): string {
  if (!attributes || attributes.length === 0) return '';
  return attributes
    .map((attribute) => {
      const shortName = attribute.shortName ?? attribute.name ?? attribute.type;
      return shortName ? `${shortName}=${attribute.value}` : String(attribute.value);
    })
    .join(', ');
}

function dateIso(date: Date | undefined): string {
  if (!date || Number.isNaN(date.getTime())) return '';
  return date.toISOString();
}

function keyMatchesCertificate(forge: Forge, key: Forge, cert: Forge): boolean {
  try {
    if (!key?.n || !cert?.publicKey?.n) return false;
    const keyN = key.n as { compareTo?: (other: unknown) => number };
    return keyN.compareTo?.(cert.publicKey.n) === 0;
  } catch {
    return false;
  }
}

function buildSigner(
  forge: Forge,
  certificate: Forge,
  privateKey: Forge,
): PdfCertificateSigner {
  const commonName = fieldValue(certificate, 'CN');
  const subject =
    describeName(certificate.subject?.attributes) || commonName || 'Certificate';
  const issuer = describeName(certificate.issuer?.attributes) || 'Certificate';
  const name =
    commonName ||
    fieldValue(certificate, 'E') ||
    fieldValue(certificate, 'emailAddress') ||
    subject ||
    'Certificate signer';
  return {
    name,
    subject,
    issuer,
    serialNumber: String(certificate.serialNumber ?? '').toUpperCase(),
    notBefore: dateIso(certificate.validity?.notBefore),
    notAfter: dateIso(certificate.validity?.notAfter),
    certificate,
    privateKey,
  };
}

/**
 * Parse a PEM certificate/key pair or a PKCS#12 archive into signer
 * credentials. Errors are rewritten with actionable messages because forge's
 * ASN.1 errors are not user friendly.
 */
export async function loadCertificateSigner(
  input: PdfCertificateSignerInput,
): Promise<PdfCertificateSigner> {
  const forge = await loadForge();

  if (input.kind === 'pem') {
    if (!input.certificatePem.trim()) {
      throw new Error('Choose a PEM certificate file.');
    }
    if (!input.privateKeyPem.trim()) {
      throw new Error('Choose a PEM private key file.');
    }
    let certificate: Forge;
    try {
      certificate = forge.pki.certificateFromPem(input.certificatePem);
    } catch {
      throw new Error(
        'Could not read the certificate. Choose a PEM-encoded X.509 certificate.',
      );
    }
    let privateKey: Forge;
    try {
      const encrypted =
        /ENCRYPTED/i.test(input.privateKeyPem) ||
        /Proc-Type:\s*4,\s*ENCRYPTED/i.test(input.privateKeyPem);
      privateKey = encrypted
        ? forge.pki.decryptRsaPrivateKey(
            input.privateKeyPem,
            input.passphrase ?? '',
          )
        : forge.pki.privateKeyFromPem(input.privateKeyPem);
      if (!privateKey) {
        throw new Error('empty key');
      }
    } catch {
      throw new Error(
        'Could not read the private key. Check that the PEM key is valid and the passphrase is correct.',
      );
    }
    if (!keyMatchesCertificate(forge, privateKey, certificate)) {
      throw new Error('The private key does not match the certificate.');
    }
    return buildSigner(forge, certificate, privateKey);
  }

  if (input.data.byteLength === 0) {
    throw new Error('Choose a PKCS#12 (.p12 or .pfx) file.');
  }
  let p12: Forge;
  try {
    const der = forge.asn1.fromDer(
      forge.util.createBuffer(binaryFromBytes(input.data)),
      {
        strict: true,
        parseAllBytes: false,
        decodeBitStrings: true,
      },
    );
    p12 = forge.pkcs12.pkcs12FromAsn1(der, input.passphrase ?? '');
  } catch {
    throw new Error(
      'Could not open the PKCS#12 file. Check the file and its passphrase.',
    );
  }

  const certificateBags =
    p12.getBags({ bagType: forge.pki.oids.certBag })[
      forge.pki.oids.certBag
    ] ?? [];
  const keyBags = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[
      forge.pki.oids.pkcs8ShroudedKeyBag
    ] ?? []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[
      forge.pki.oids.keyBag
    ] ?? []),
  ];
  const certificates = certificateBags
    .map((bag: Forge) => bag.cert)
    .filter(Boolean);
  const keys = keyBags.map((bag: Forge) => bag.key).filter(Boolean);

  let certificate: Forge | null = null;
  let privateKey: Forge | null = null;
  for (const candidateKey of keys) {
    for (const candidateCert of certificates) {
      if (keyMatchesCertificate(forge, candidateKey, candidateCert)) {
        privateKey = candidateKey;
        certificate = candidateCert;
        break;
      }
    }
    if (privateKey) break;
  }
  if (!certificate || !privateKey) {
    throw new Error(
      'The PKCS#12 file must contain a certificate and its matching private key.',
    );
  }
  return buildSigner(forge, certificate, privateKey);
}

function pdfText(value: string): string {
  return Array.from(value, (character) => {
    const code = character.codePointAt(0) ?? 63;
    if (code < 32 || code > 126) return '?';
    if (character === '(' || character === ')' || character === '\\') {
      return `\\${character}`;
    }
    return character;
  }).join('');
}

function pdfDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return (
    `D:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}` +
    `${pad(date.getUTCDate())}${pad(date.getUTCHours())}` +
    `${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

function signatureFieldName(existingNames: Set<string>): string {
  let counter = 0;
  while (true) {
    counter += 1;
    const suffix = Math.floor(Math.random() * 0xffff)
      .toString(16)
      .padStart(4, '0');
    const name = `Signature_${Date.now().toString(36)}_${counter}_${suffix}`;
    if (!existingNames.has(name)) return name;
  }
}

/**
 * Add an AcroForm signature field and widget with a visible appearance to the
 * document. The signature dictionary carries fixed-width `/ByteRange` and
 * `/Contents` placeholders that `patchCertificateSignature()` fills after the
 * document has been serialized.
 */
export async function addCertificateSignatureField(
  document: PDFDocument,
  plan: PagePlan,
  request: PdfCertificateSignatureRequest,
  pdfLib: typeof import('pdf-lib'),
): Promise<void> {
  const { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFString } =
    pdfLib;
  const pageIndex = plan.findIndex((entry) => entry.key === request.entryKey);
  if (pageIndex < 0) {
    throw new Error('The page for this certificate signature was removed.');
  }
  const page = document.getPage(pageIndex);
  const pageRef = page.ref;
  const context = document.context;

  const existingNames = new Set<string>();
  const existingForm = document.catalog.lookupMaybe(
    PDFName.of('AcroForm'),
    PDFDict,
  );
  const existingFields = existingForm?.lookupMaybe(
    PDFName.of('Fields'),
    PDFArray,
  );
  if (existingFields) {
    for (let index = 0; index < existingFields.size(); index += 1) {
      const fieldDict = existingFields.lookupMaybe(index, PDFDict);
      const title = fieldDict?.lookupMaybe(PDFName.of('T'), PDFString);
      if (title) existingNames.add(title.decodeText());
    }
  }
  const fieldName = signatureFieldName(existingNames);

  const width = Math.max(80, Math.round(request.rect[2] || 220));
  const height = Math.max(44, Math.round(request.rect[3] || 64));
  const x = Math.round(request.rect[0] || 36);
  const y = Math.round(request.rect[1] || 36);

  const lines = [
    `Digitally signed by ${request.signer.name}`.slice(0, 54),
    `Date: ${new Date().toISOString().replace('T', ' ').slice(0, 19)} UTC`,
  ];
  if (request.reason.trim()) {
    lines.push(`Reason: ${request.reason.trim()}`.slice(0, 58));
  }
  if (request.location.trim()) {
    lines.push(`Location: ${request.location.trim()}`.slice(0, 58));
  }

  const helvetica = context.obj({});
  helvetica.set(PDFName.of('Type'), PDFName.of('Font'));
  helvetica.set(PDFName.of('Subtype'), PDFName.of('Type1'));
  helvetica.set(PDFName.of('BaseFont'), PDFName.of('Helvetica'));
  const helveticaRef = context.register(helvetica);

  const appearanceCommands = [
    'q',
    `0.97 0.98 0.99 rg 0 0 ${width} ${height} re f`,
    `0.45 0.5 0.58 RG 0.8 w 0.4 0.4 ${width - 0.8} ${height - 0.8} re S`,
    '0.1 0.12 0.15 rg',
    ...lines.map((line, index) => {
      const size = index === 0 ? 8 : 7;
      const baseline = Math.max(4, height - 14 - index * 12);
      return `BT /Helv ${size} Tf 6 ${baseline} Td (${pdfText(line)}) Tj ET`;
    }),
    'Q',
  ].join('\n');
  const appearance = context.flateStream(appearanceCommands, {
    Type: 'XObject',
    Subtype: 'Form',
    FormType: 1,
    BBox: [0, 0, width, height],
    Resources: { Font: { Helv: helveticaRef } },
  });
  const appearanceRef = context.register(appearance);

  const signature = context.obj({});
  signature.set(PDFName.of('Type'), PDFName.of('Sig'));
  signature.set(PDFName.of('Filter'), PDFName.of('Adobe.PPKLite'));
  signature.set(
    PDFName.of('SubFilter'),
    PDFName.of('adbe.pkcs7.detached'),
  );
  signature.set(
    PDFName.of('ByteRange'),
    context.obj([0, 9999999999, 9999999999, 9999999999]),
  );
  signature.set(
    PDFName.of('Contents'),
    PDFHexString.of(
      '0'.repeat(CERT_SIGNATURE_PLACEHOLDER_BYTES * 2),
    ),
  );
  signature.set(
    PDFName.of('Name'),
    PDFString.of(request.signer.name.slice(0, 128)),
  );
  signature.set(PDFName.of('M'), PDFString.of(pdfDate(new Date())));
  if (request.reason.trim()) {
    signature.set(PDFName.of('Reason'), PDFString.of(request.reason.trim()));
  }
  if (request.location.trim()) {
    signature.set(
      PDFName.of('Location'),
      PDFString.of(request.location.trim()),
    );
  }
  const signatureRef = context.register(signature);

  const rect = context.obj([x, y, x + width, y + height]);
  const widget = context.obj({});
  widget.set(PDFName.of('Type'), PDFName.of('Annot'));
  widget.set(PDFName.of('Subtype'), PDFName.of('Widget'));
  widget.set(PDFName.of('FT'), PDFName.of('Sig'));
  widget.set(PDFName.of('T'), PDFString.of(fieldName));
  widget.set(PDFName.of('Rect'), rect);
  widget.set(PDFName.of('F'), PDFNumber.of(4));
  widget.set(PDFName.of('P'), pageRef);
  widget.set(PDFName.of('V'), signatureRef);
  widget.set(PDFName.of('AP'), context.obj({ N: appearanceRef }));
  widget.set(PDFName.of('Ff'), PDFNumber.of(0));
  const widgetRef = context.register(widget);

  const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  if (annots) {
    annots.push(widgetRef);
  } else {
    page.node.set(PDFName.of('Annots'), context.obj([widgetRef]));
  }

  const acroForm = existingForm ?? context.obj({});
  if (!existingForm) {
    document.catalog.set(
      PDFName.of('AcroForm'),
      context.register(acroForm),
    );
  }
  const fields = acroForm.lookupMaybe(PDFName.of('Fields'), PDFArray);
  if (fields) {
    fields.push(widgetRef);
  } else {
    acroForm.set(PDFName.of('Fields'), context.obj([widgetRef]));
  }
  acroForm.set(PDFName.of('SigFlags'), PDFNumber.of(3));
}

/**
 * Fill the certificate signature field's placeholder after saving: patch the
 * fixed-width ByteRange numbers, hash the signed byte spans, build a detached
 * CMS SignedData block, and write its hex into Contents (zero padded).
 */
export async function patchCertificateSignature(
  documentBytes: Uint8Array,
  request: PdfCertificateSignatureRequest,
): Promise<Uint8Array> {
  const forge = await loadForge();
  const bytes = documentBytes.slice();
  const text = latin1(bytes);

  const sentinelIndex = text.indexOf('9999999999 9999999999 9999999999');
  if (sentinelIndex < 0) {
    throw new Error('Could not find the PDF signature placeholder.');
  }
  const bracketOpen = text.lastIndexOf('[', sentinelIndex);
  const bracketClose = text.indexOf(']', sentinelIndex);
  if (bracketOpen < 0 || bracketClose < 0) {
    throw new Error('Could not read the PDF signature ByteRange.');
  }
  const tokenPattern = /\d+/g;
  const rangeInner = text.slice(bracketOpen + 1, bracketClose);
  const tokenPositions: Array<{ start: number; text: string }> = [];
  let match: RegExpExecArray | null;
  while ((match = tokenPattern.exec(rangeInner)) !== null) {
    tokenPositions.push({
      start: bracketOpen + 1 + match.index,
      text: match[0],
    });
  }
  if (tokenPositions.length !== 4 || tokenPositions[0].text !== '0') {
    throw new Error('The PDF signature ByteRange placeholder is malformed.');
  }

  const contentsKey = text.indexOf('/Contents', bracketClose);
  if (contentsKey < 0) {
    throw new Error('Could not find the PDF signature contents placeholder.');
  }
  let hexStart = contentsKey + '/Contents'.length;
  while (hexStart < bytes.length && text[hexStart] !== '<') {
    const char = text[hexStart];
    if (char !== ' ' && char !== '\r' && char !== '\n' && char !== '\t') {
      throw new Error('The PDF signature contents placeholder is malformed.');
    }
    hexStart += 1;
  }
  if (hexStart >= bytes.length) {
    throw new Error('Could not find the PDF signature contents placeholder.');
  }
  const hexEnd = text.indexOf('>', hexStart + 1);
  if (hexEnd < 0) {
    throw new Error('The PDF signature contents placeholder is malformed.');
  }
  const hexLength = hexEnd - hexStart - 1;
  if (hexLength < 2) {
    throw new Error('The PDF signature contents placeholder is malformed.');
  }

  // The ByteRange gap covers the '<...>' hex string, including delimiters.
  const gapStart = hexStart;
  const gapEnd = hexEnd + 1;
  const values = [gapStart, gapEnd, bytes.length - gapEnd];
  for (let index = 0; index < 3; index += 1) {
    const value = values[index];
    if (!Number.isFinite(value) || value < 0 || value >= 1e10) {
      throw new Error('The document is too large to sign as a PDF.');
    }
    const replacement = String(value).padEnd(10, ' ');
    const start = tokenPositions[index + 1].start;
    for (let offset = 0; offset < 10; offset += 1) {
      bytes[start + offset] = replacement.charCodeAt(offset);
    }
  }

  const signedBytes = new Uint8Array(gapStart + (bytes.length - gapEnd));
  signedBytes.set(bytes.subarray(0, gapStart), 0);
  signedBytes.set(bytes.subarray(gapEnd), gapStart);

  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(binaryFromBytes(signedBytes));
  p7.addCertificate(request.signer.certificate);
  p7.addSigner({
    key: request.signer.privateKey,
    certificate: request.signer.certificate,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: new Date() },
    ],
  });
  p7.sign({ detached: true });
  const derBinary = forge.asn1.toDer(p7.toAsn1()).getBytes();
  const cms = bytesFromBinary(derBinary);
  if (cms.length * 2 > hexLength) {
    throw new Error(
      'The certificate signature is too large for the signature field.',
    );
  }
  const hex = bytesToHex(cms).padEnd(hexLength, '0');
  for (let index = 0; index < hex.length; index += 1) {
    bytes[hexStart + 1 + index] = hex.charCodeAt(index);
  }
  return bytes;
}

/** Read the signature metadata pdf.js exposes for a loaded document. */
export async function readPdfSignatures(
  pdf: PDFDocumentProxy,
): Promise<PdfSignatureSummary[]> {
  const signatures = await pdf.getSignatures();
  if (!signatures) return [];
  return signatures.map((raw) => {
    const item = raw as Record<string, unknown>;
    return {
      id: typeof item.id === 'string' ? item.id : '',
      fieldName: typeof item.fieldName === 'string' ? item.fieldName : '',
      signerName: typeof item.signerName === 'string' ? item.signerName : null,
      reason: typeof item.reason === 'string' ? item.reason : null,
      location: typeof item.location === 'string' ? item.location : null,
      signingTime: typeof item.signingTime === 'string' ? item.signingTime : null,
      filter: typeof item.filter === 'string' ? item.filter : null,
      subFilter: typeof item.subFilter === 'string' ? item.subFilter : null,
      coversWholeDocument: item.coversWholeDocument === true,
      modificationsAfterSignature:
        typeof item.modificationsAfterSignature === 'number'
          ? item.modificationsAfterSignature
          : 0,
    };
  });
}

function derOid(forge: Forge, node: Forge): string {
  return forge.asn1.derToOid(node.value);
}

function normalizeSerial(serial: string): string {
  const cleaned = serial.toLowerCase().replace(/[^0-9a-f]/g, '');
  const trimmed = cleaned.replace(/^0+/, '');
  return trimmed || '0';
}

/**
 * Verify a detached CMS SignedData block against the signed bytes using the
 * certificate embedded in the CMS. Supports SHA-1/256/384/512 and RSA
 * PKCS#1 v1.5 signatures, matching what the signing path produces.
 */
export async function verifyDetachedCms(
  pkcs7: Uint8Array,
  signedContent: Uint8Array,
): Promise<{ valid: boolean; signerName: string | null; message?: string }> {
  const forge = await loadForge();
  try {
    // PDF signature Contents is fixed-width and zero padded after the DER
    // block, so let forge stop at the end of the ASN.1 structure.
    const root = forge.asn1.fromDer(
      forge.util.createBuffer(binaryFromBytes(pkcs7)),
      {
        strict: true,
        parseAllBytes: false,
        decodeBitStrings: true,
      },
    );
    const contentInfo = root.value;
    if (!Array.isArray(contentInfo) || contentInfo.length < 2) {
      return { valid: false, signerName: null, message: 'Malformed CMS.' };
    }
    const signedDataNode = contentInfo[1].value?.[0];
    const sd = signedDataNode?.value;
    if (!Array.isArray(sd)) {
      return {
        valid: false,
        signerName: null,
        message: 'Malformed SignedData.',
      };
    }

    let cursor = 3;
    const certificates: Forge[] = [];
    while (cursor < sd.length) {
      const node = sd[cursor];
      if (
        node.tagClass === forge.asn1.Class.CONTEXT_SPECIFIC &&
        node.type === 0
      ) {
        for (const certNode of node.value) {
          certificates.push(forge.pki.certificateFromAsn1(certNode));
        }
        cursor += 1;
      } else if (
        node.tagClass === forge.asn1.Class.CONTEXT_SPECIFIC &&
        node.type === 1
      ) {
        cursor += 1;
      } else {
        break;
      }
    }
    const signerInfosNode = sd[sd.length - 1];
    const signerInfo = signerInfosNode?.value?.[0];
    const parts = signerInfo?.value;
    if (!Array.isArray(parts) || certificates.length === 0) {
      return {
        valid: false,
        signerName: null,
        message: 'The signature has no signer information.',
      };
    }

    let offset = 2;
    const digestAlgorithmNode = parts[offset];
    offset += 1;
    const digestOid = derOid(forge, digestAlgorithmNode.value[0]);
    let signedAttrsNode: Forge | null = null;
    if (
      parts[offset]?.tagClass === forge.asn1.Class.CONTEXT_SPECIFIC &&
      parts[offset]?.type === 0
    ) {
      signedAttrsNode = parts[offset];
      offset += 1;
    }
    offset += 1; // signatureAlgorithm
    const signatureNode = parts[offset];
    if (!signatureNode) {
      return {
        valid: false,
        signerName: null,
        message: 'The signature has no signature value.',
      };
    }
    const signatureBinary = Array.isArray(signatureNode.value)
      ? signatureNode.value.join('')
      : signatureNode.value;

    const hashName =
      {
        [forge.pki.oids.sha1]: 'sha1',
        [forge.pki.oids.sha256]: 'sha256',
        [forge.pki.oids.sha384]: 'sha384',
        [forge.pki.oids.sha512]: 'sha512',
      }[digestOid] ?? null;
    if (!hashName) {
      return {
        valid: false,
        signerName: null,
        message: `Unsupported digest algorithm ${digestOid}.`,
      };
    }

    const contentBinary = binaryFromBytes(signedContent);
    const contentMd = forge.md[hashName].create();
    contentMd.update(contentBinary);
    const contentDigest = contentMd.digest().getBytes();

    let signatureDigest = contentDigest;
    if (signedAttrsNode) {
      let messageDigest: string | null = null;
      for (const attribute of signedAttrsNode.value) {
        const attributeParts = attribute?.value;
        if (!Array.isArray(attributeParts) || attributeParts.length < 2) {
          continue;
        }
        const oid = derOid(forge, attributeParts[0]);
        if (oid === '1.2.840.113549.1.9.4') {
          const digestOctet = attributeParts[1].value?.[0];
          messageDigest = Array.isArray(digestOctet?.value)
            ? digestOctet.value.join('')
            : digestOctet?.value ?? null;
        }
      }
      if (
        !messageDigest ||
        forge.util.bytesToHex(messageDigest) !==
          forge.util.bytesToHex(contentDigest)
      ) {
        return {
          valid: false,
          signerName: null,
          message: 'The signed content digest does not match.',
        };
      }
      const setNode = forge.asn1.create(
        forge.asn1.Class.UNIVERSAL,
        forge.asn1.Type.SET,
        true,
        signedAttrsNode.value,
      );
      const attrsBinary = forge.asn1.toDer(setNode).getBytes();
      const attrsMd = forge.md[hashName].create();
      attrsMd.update(attrsBinary);
      signatureDigest = attrsMd.digest().getBytes();
    }

    // Match the signer certificate by issuer/serial when available.
    let certificate: Forge | null = null;
    const sid = parts[1];
    if (
      sid?.tagClass === forge.asn1.Class.UNIVERSAL &&
      sid?.type === forge.asn1.Type.SEQUENCE
    ) {
      const serialNode = sid.value?.[1];
      const serialBinary = Array.isArray(serialNode?.value)
        ? serialNode.value.join('')
        : serialNode?.value ?? '';
      const serialHex = normalizeSerial(forge.util.bytesToHex(serialBinary));
      certificate =
        certificates.find(
          (candidate) =>
            normalizeSerial(String(candidate.serialNumber ?? '')) === serialHex,
        ) ?? null;
    }
    certificate = certificate ?? certificates[0];

    const commonName = fieldValue(certificate, 'CN') || null;
    let valid = false;
    try {
      valid = certificate.publicKey.verify(signatureDigest, signatureBinary);
    } catch {
      valid = false;
    }
    return {
      valid,
      signerName: commonName,
      ...(valid ? {} : { message: 'The signature does not verify.' }),
    };
  } catch (cause) {
    return {
      valid: false,
      signerName: null,
      message: cause instanceof Error ? cause.message : String(cause),
    };
  }
}
