import type { PDFDocument } from 'pdf-lib';

export type PdfCompressionResult = {
  changed: number;
  savedBytes: number;
};

/**
 * Losslessly compress document streams with zlib level 9. Unfiltered streams
 * gain a FlateDecode filter when that shrinks them; existing Flate streams are
 * recompressed when the result is smaller. XRef and object streams are left
 * alone because the writer owns their layout.
 */
export async function compressPdfDocument(
  document: PDFDocument,
): Promise<PdfCompressionResult> {
  const { PDFName, PDFNumber, PDFRawStream, decodePDFRawStream } =
    await import('pdf-lib');
  const { zlibSync } = await import('fflate');
  let changed = 0;
  let savedBytes = 0;

  for (const [ref, object] of [...document.context.enumerateIndirectObjects()]) {
    if (!(object instanceof PDFRawStream)) continue;
    const type = object.dict.get(PDFName.of('Type'))?.toString();
    if (type === '/XRef' || type === '/ObjStm') continue;

    const filter = object.dict.get(PDFName.of('Filter'));
    if (!filter) {
      if (object.contents.length < 32) continue;
      const compressed = zlibSync(object.contents, { level: 9 });
      if (compressed.length >= object.contents.length) continue;
      object.dict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
      object.dict.delete(PDFName.of('DecodeParms'));
      object.dict.set(PDFName.of('Length'), PDFNumber.of(compressed.length));
      document.context.assign(ref, PDFRawStream.of(object.dict, compressed));
      changed += 1;
      savedBytes += object.contents.length - compressed.length;
      continue;
    }

    if (filter.toString() !== '/FlateDecode') continue;
    let decoded: Uint8Array;
    try {
      decoded = decodePDFRawStream(object).decode();
    } catch {
      continue;
    }
    const compressed = zlibSync(decoded, { level: 9 });
    if (compressed.length >= object.contents.length) continue;
    object.dict.set(PDFName.of('Length'), PDFNumber.of(compressed.length));
    document.context.assign(ref, PDFRawStream.of(object.dict, compressed));
    changed += 1;
    savedBytes += object.contents.length - compressed.length;
  }

  return { changed, savedBytes };
}
