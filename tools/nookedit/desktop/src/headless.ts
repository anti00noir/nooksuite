import { invoke } from '@tauri-apps/api/core';

import { api, type HeadlessConfig } from './lib/api';
import { describeError } from './lib/errors';
import { hasOpenDialog, isTypingTarget } from './lib/keyboard';
import type { SavedAnnotationChange } from './lib/pdf-pages';
import {
  matchesLibraryFilter,
  matchesLibraryQuery,
  selectLibraryRecords,
} from './lib/library-view';

type LibraryReport = {
  root: string;
  importedId: string;
  reopenedText: string;
};

function latin1Bytes(data: Uint8Array): string {
  let output = '';
  for (let offset = 0; offset < data.length; offset += 8192) {
    output += String.fromCharCode(
      ...data.subarray(offset, Math.min(data.length, offset + 8192)),
    );
  }
  return output;
}

/**
 * Add decoded `<hex>` strings found inside a content stream. PDF text shown
 * with standard fonts is usually encoded as hex, so searching the raw stream
 * alone would never match the visible words.
 */
function decodePdfHexStrings(text: string): string {
  let added = '';
  const pattern = /<([0-9A-Fa-f\s]+)>/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const hex = match[1].replace(/\s+/g, '');
    if (hex.length < 2 || hex.length % 2 !== 0) continue;
    let decoded = '';
    for (let index = 0; index < hex.length; index += 2) {
      decoded += String.fromCharCode(parseInt(hex.slice(index, index + 2), 16));
    }
    added += `${decoded}\n`;
  }
  return added;
}

async function decodedPdfStreamText(stream: unknown): Promise<string | null> {
  const pdfLib = await import('pdf-lib');
  if (stream instanceof pdfLib.PDFRawStream) {
    try {
      return latin1Bytes(pdfLib.decodePDFRawStream(stream).decode());
    } catch {
      return null;
    }
  }
  if (stream instanceof pdfLib.PDFStream) {
    try {
      const value = stream as unknown as {
        getUnencodedContents?: () => Uint8Array;
      };
      const bytes =
        typeof value.getUnencodedContents === 'function'
          ? value.getUnencodedContents()
          : stream.getContents();
      return latin1Bytes(bytes);
    } catch {
      return null;
    }
  }
  return null;
}

/** Decoded contents of one page's content streams (all streams concatenated). */
async function readPdfPageContentText(
  bytes: Uint8Array,
  pageIndex: number,
): Promise<string> {
  const pdfLib = await import('pdf-lib');
  const document = await pdfLib.PDFDocument.load(bytes);
  const contents = document.getPage(pageIndex).node.Contents();
  if (!contents) return '';
  const entries =
    contents instanceof pdfLib.PDFArray ? contents.asArray() : [contents];
  let output = '';
  for (const entry of entries) {
    const resolved =
      entry instanceof pdfLib.PDFRef
        ? document.context.lookup(entry)
        : entry;
    const text = await decodedPdfStreamText(resolved);
    if (text) output += text;
  }
  return output;
}

/**
 * Collect every string, dictionary name, number, and decoded stream (content,
 * metadata, font data, appearance streams) in a PDF. Redaction tests use this
 * to check the deleted text is gone from the whole file, not just hidden from
 * page text extraction.
 */
async function collectPdfText(bytes: Uint8Array): Promise<string> {
  const pdfLib = await import('pdf-lib');
  const document = await pdfLib.PDFDocument.load(bytes);
  const seen = new Set<unknown>();
  const parts: string[] = [];

  const visit = (value: unknown, depth: number) => {
    if (!value || depth > 100 || seen.has(value)) return;
    seen.add(value);

    if (value instanceof pdfLib.PDFRef) {
      visit(document.context.lookup(value), depth + 1);
      return;
    }
    if (
      value instanceof pdfLib.PDFString ||
      value instanceof pdfLib.PDFHexString
    ) {
      parts.push(value.decodeText());
      return;
    }
    if (value instanceof pdfLib.PDFName) {
      parts.push(value.decodeText());
      return;
    }
    if (value instanceof pdfLib.PDFNumber) {
      parts.push(String(value.asNumber()));
      return;
    }
    if (value instanceof pdfLib.PDFDict) {
      for (const [key, child] of value.entries()) {
        visit(key, depth + 1);
        visit(child, depth + 1);
      }
      return;
    }
    if (value instanceof pdfLib.PDFArray) {
      for (let index = 0; index < value.size(); index += 1) {
        visit(value.get(index), depth + 1);
      }
      return;
    }
    if (value instanceof pdfLib.PDFStream) {
      visit(value.dict, depth + 1);
      const streamText =
        value instanceof pdfLib.PDFRawStream
          ? (() => {
              try {
                return latin1Bytes(pdfLib.decodePDFRawStream(value).decode());
              } catch {
                return null;
              }
            })()
          : (() => {
              try {
                return latin1Bytes(value.getContents());
              } catch {
                return null;
              }
            })();
      if (streamText !== null) {
        parts.push(streamText);
        parts.push(decodePdfHexStrings(streamText));
      }
    }
  };

  for (const [, value] of document.context.enumerateIndirectObjects()) {
    visit(value, 0);
  }
  return parts.join('\n');
}

// Runs the benchmark and library check inside a real Tauri/WebView2 window,
// writes the report, and exits. scripts/run-headless.mjs watches for the file.
export async function runHeadless(config: HeadlessConfig) {
  const report: Record<string, unknown> = {
    startedAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
  };

  try {
    const { runPdfBenchmark } = await import('./pdf-benchmark');
    report.pdf = await runPdfBenchmark('/fixtures/100-pages.pdf');
  } catch (error) {
    report.pdfError = describeError(error);
  }

  if (config.libraryRoot) {
    try {
      report.library = await invoke('headless_library_check', {
        root: config.libraryRoot,
      });
    } catch (error) {
      report.libraryError = describeError(error);
    }
  }

  const library = report.library as LibraryReport | undefined;

  // Exercise the same IPC wrappers the UI uses: text with metadata, raw bytes,
  // a save that keeps the encoding, and a forced reopen.
  if (library) {
    try {
      const document = await api.readTextDocument(
        library.root,
        library.importedId,
      );
      const bytes = await api.readDocumentBytes(library.root, library.importedId);
      const saved = await api.saveTextDocument(
        library.root,
        library.importedId,
        'saved over ipc\n',
        document.encoding,
        document.lineEnding,
      );
      const after = await api.readTextDocument(
        library.root,
        library.importedId,
      );
      const forced = await api.readTextDocumentAs(
        library.root,
        library.importedId,
        'utf8',
      );

      report.ipc = {
        readMatches: document.text === library.reopenedText,
        encoding: document.encoding,
        lineEnding: document.lineEnding,
        isArrayBuffer: bytes instanceof ArrayBuffer,
        byteLength: bytes.byteLength,
        savedSize: saved.size,
        saveMatches: after.text === 'saved over ipc\n',
        savedEncoding: after.encoding,
        savedLineEnding: after.lineEnding,
        forcedEncoding: forced.encoding,
      };
    } catch (error) {
      report.ipcError = describeError(error);
    }
  }

  // Drafts live outside the library. Write, read, list, and remove one through
  // the same commands the editor uses.
  try {
    const libraryId = 'lib_headlesscheck';
    const documentId = 'doc_headlesscheck';
    const draft = {
      libraryId,
      documentId,
      documentName: 'headless draft.txt',
      text: 'draft text\n',
      encoding: 'windows1252' as const,
      lineEnding: 'crlf' as const,
      baseUpdatedAt: '2026-01-01T00:00:00.000Z',
      baseSize: 10,
      savedAt: new Date().toISOString(),
    };

    await api.saveDraft(draft);
    const read = await api.readDraft(libraryId, documentId);
    const listed = await api.listDrafts(libraryId);
    await api.removeDraft(libraryId, documentId);
    const removed = await api.readDraft(libraryId, documentId);

    report.drafts = {
      saved: read?.text === draft.text && read.encoding === draft.encoding,
      listed: listed.some((item) => item.documentId === documentId),
      removed: removed === null,
    };
  } catch (error) {
    report.draftsError = describeError(error);
  }

  // Reusable signatures live in the app config directory and are available to
  // every document. Save, list, and delete one over IPC.
  try {
    const id = `sig_headless_${Date.now().toString(36)}`;
    const signature = {
      id,
      name: 'Headless signature',
      source: {
        type: 'typed' as const,
        text: 'Ada Lovelace',
        font: 'caveat' as const,
        fontSize: 36,
      },
      color: '#1c3f94',
      savedAt: new Date().toISOString(),
    };
    const saved = await api.saveSignature(signature);
    const listed = await api.listSavedSignatures();
    await api.deleteSignature(id);
    const after = await api.listSavedSignatures();

    report.savedSignatures = {
      saved: saved.id === id && saved.source.type === 'typed',
      listed: listed.some((item) => item.id === id && item.name === signature.name),
      removed: !after.some((item) => item.id === id),
    };
  } catch (error) {
    report.savedSignaturesError = describeError(error);
  }

  // Import the fixture through the UI's command, read it back as raw bytes,
  // and render page one with the same pdf.js build the viewer uses.
  if (config.pdfPath && config.libraryRoot) {
    try {
      const outcome = await api.importDocuments(config.libraryRoot, [
        config.pdfPath,
      ]);
      const record = outcome.imported[0];
      if (!record) {
        throw new Error(outcome.errors[0] ?? 'The PDF fixture was not imported.');
      }

      const bytes = await api.readDocumentBytes(config.libraryRoot, record.id);
      const byteLength = bytes.byteLength;
      const { pdfjs } = await import('./lib/pdf');
      // pdf.js transfers the buffer to its worker, so give it a copy and keep
      // the original for the page-operation check below.
      const loadingTask = pdfjs.getDocument({
        data: new Uint8Array(bytes).slice(),
      });
      const pdf = await loadingTask.promise;
      const page = await pdf.getPage(1);
      const viewport = page.getViewport({ scale: 1 });

      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport }).promise;

      report.pdfViewer = {
        name: record.name,
        pages: pdf.numPages,
        width: Math.round(viewport.width),
        height: Math.round(viewport.height),
        byteLength,
        rendered: true,
      };

      // Exercise the same reducer, pdf.js page rewrite, and binary save the UI
      // uses: rotate, duplicate, move, delete, then undo the delete.
      try {
        const { buildEditedPdfBytes, identityPlan, planReducer } = await import(
          './lib/pdf-pages'
        );

        let state = {
          plan: identityPlan(pdf.numPages).slice(0, 3),
          history: [] as ReturnType<typeof identityPlan>[],
        };
        state = planReducer(state, { type: 'rotate', index: 0, delta: 90 });
        state = planReducer(state, { type: 'duplicate', index: 0 });
        state = planReducer(state, {
          type: 'move',
          index: 1,
          delta: state.plan.length - 2,
        });
        state = planReducer(state, { type: 'remove', index: 1 });
        const pagesAfterRemove = state.plan.length;
        state = planReducer(state, { type: 'undo' });
        const pagesAfterUndo = state.plan.length;

        const plannedBytes = await buildEditedPdfBytes(
          pdf,
          state.plan,
          pdf.numPages,
        );
        const savedRecord = await api.saveDocumentBytes(
          config.libraryRoot,
          record.id,
          plannedBytes,
        );
        const savedBytes = await api.readDocumentBytes(
          config.libraryRoot,
          record.id,
        );

        const savedTask = pdfjs.getDocument({
          data: new Uint8Array(savedBytes).slice(),
        });
        const savedPdf = await savedTask.promise;
        const rotations: number[] = [];
        for (let number = 1; number <= savedPdf.numPages; number += 1) {
          rotations.push((await savedPdf.getPage(number)).rotate);
        }

        report.pdfPageOps = {
          plannedPages: state.plan.length,
          pagesAfterRemove,
          pagesAfterUndo,
          undone: pagesAfterUndo === pagesAfterRemove + 1,
          savedPages: savedPdf.numPages,
          rotations,
          plannedBytes: plannedBytes.byteLength,
          savedBytes: savedBytes.byteLength,
          recordSize: savedRecord.size,
          sizesMatch:
            savedRecord.size === plannedBytes.byteLength &&
            savedBytes.byteLength === plannedBytes.byteLength,
          orderMatches:
            savedPdf.numPages === 4 &&
            rotations[0] === 90 &&
            rotations[1] === 0 &&
            rotations[2] === 0 &&
            rotations[3] === 90,
        };

        await savedTask.destroy();
      } catch (error) {
        report.pdfPageOpsError = describeError(error);
      }

      // Insert a blank page, an external PDF page, and a PNG page between the
      // fixture's own pages, then check order, page boxes, rotations, text, and
      // painted image content after reopening the saved bytes.
      try {
        const {
          buildEditedPdfBytes,
          identityPlan,
          insertedEntry,
          planReducer,
        } = await import('./lib/pdf-pages');

        const imageCanvas = document.createElement('canvas');
        imageCanvas.width = 64;
        imageCanvas.height = 32;
        const imageContext = imageCanvas.getContext('2d');
        if (!imageContext) throw new Error('No 2D canvas context.');
        imageContext.fillStyle = '#3a7bd5';
        imageContext.fillRect(0, 0, imageCanvas.width, imageCanvas.height);
        const imageBlob = await new Promise<Blob | null>((resolve) => {
          imageCanvas.toBlob(resolve, 'image/png');
        });
        if (!imageBlob) throw new Error('Could not encode the image page.');
        const imageBytes = new Uint8Array(await imageBlob.arrayBuffer());
        const externalBytes = new Uint8Array(bytes).slice();

        const basePlan = identityPlan(pdf.numPages).slice(0, 2);
        const blank = insertedEntry({
          kind: 'blank',
          width: 200,
          height: 300,
        });
        const externalPage = insertedEntry({
          kind: 'pdf',
          data: externalBytes,
          pageIndex: 99,
          width: 612,
          height: 792,
        });
        const imagePage = insertedEntry({
          kind: 'image',
          data: imageBytes,
          format: 'png',
          width: 320,
          height: 180,
        });

        let insertState = {
          plan: basePlan,
          history: [] as ReturnType<typeof identityPlan>[],
        };
        insertState = planReducer(insertState, {
          type: 'insert',
          index: 1,
          entries: [blank],
        });
        insertState = planReducer(insertState, {
          type: 'insert',
          index: 3,
          entries: [externalPage, imagePage],
        });
        insertState = planReducer(insertState, {
          type: 'rotate',
          index: 2,
          delta: 90,
        });
        insertState = planReducer(insertState, {
          type: 'rotate',
          index: 4,
          delta: 90,
        });

        let undoState = {
          plan: identityPlan(1),
          history: [] as ReturnType<typeof identityPlan>[],
        };
        undoState = planReducer(undoState, {
          type: 'insert',
          index: 1,
          entries: [blank],
        });
        const insertUndo =
          undoState.plan.length === 2 &&
          planReducer(undoState, { type: 'undo' }).plan.length === 1;

        const insertedBytes = await buildEditedPdfBytes(
          pdf,
          insertState.plan,
          pdf.numPages,
        );
        const insertTask = pdfjs.getDocument({
          data: insertedBytes.slice(),
        });
        const insertedPdf = await insertTask.promise;
        const pageInfos: Array<{
          width: number;
          height: number;
          rotate: number;
          text: string;
        }> = [];
        for (let number = 1; number <= insertedPdf.numPages; number += 1) {
          const checkPage = await insertedPdf.getPage(number);
          const checkViewport = checkPage.getViewport({ scale: 1 });
          const content = await checkPage.getTextContent();
          const text = content.items
            .map((item) => ('str' in item ? item.str : ''))
            .join(' ');
          pageInfos.push({
            width: Math.round(checkViewport.width),
            height: Math.round(checkViewport.height),
            rotate: checkPage.rotate,
            text,
          });
        }

        const lastPage = await insertedPdf.getPage(insertedPdf.numPages);
        const imageViewport = lastPage.getViewport({ scale: 0.5 });
        const renderCanvas = document.createElement('canvas');
        renderCanvas.width = Math.ceil(imageViewport.width);
        renderCanvas.height = Math.ceil(imageViewport.height);
        await lastPage.render({ canvas: renderCanvas, viewport: imageViewport })
          .promise;
        const rendered = renderCanvas
          .getContext('2d')
          ?.getImageData(0, 0, renderCanvas.width, renderCanvas.height).data;
        let paintedPixels = 0;
        if (rendered) {
          for (let index = 0; index < rendered.length; index += 4) {
            if (
              rendered[index] < 240 ||
              rendered[index + 1] < 240 ||
              rendered[index + 2] < 240
            ) {
              paintedPixels += 1;
            }
          }
        }

        const hasPageNumber = (text: string, number: number) =>
          new RegExp(`page ${number}(?!\\d)`).test(text);
        const orderOk =
          pageInfos.length === 5 &&
          hasPageNumber(pageInfos[0].text, 1) &&
          pageInfos[1].text.trim() === '' &&
          pageInfos[1].width === 200 &&
          pageInfos[1].height === 300 &&
          hasPageNumber(pageInfos[2].text, 2) &&
          pageInfos[2].rotate === 90 &&
          pageInfos[2].width === 792 &&
          pageInfos[2].height === 612 &&
          hasPageNumber(pageInfos[3].text, 100) &&
          pageInfos[3].width === 612 &&
          pageInfos[3].height === 792 &&
          pageInfos[4].width === 180 &&
          pageInfos[4].height === 320 &&
          pageInfos[4].rotate === 90;

        // A plan made only of inserted pages starts from a blank pdf-lib
        // document, and its rotations still apply by plan index.
        let allInsertState = {
          plan: [
            insertedEntry({ kind: 'blank', width: 300, height: 400 }),
            insertedEntry({ kind: 'blank', width: 100, height: 200 }),
          ],
          history: [] as ReturnType<typeof identityPlan>[],
        };
        allInsertState = planReducer(allInsertState, {
          type: 'rotate',
          index: 1,
          delta: 90,
        });
        const onlyInsertBytes = await buildEditedPdfBytes(
          pdf,
          allInsertState.plan,
          pdf.numPages,
        );
        const onlyInsertTask = pdfjs.getDocument({
          data: onlyInsertBytes.slice(),
        });
        const onlyInsertPdf = await onlyInsertTask.promise;
        const onlyInsertSizes: string[] = [];
        const onlyInsertRotations: number[] = [];
        for (let number = 1; number <= onlyInsertPdf.numPages; number += 1) {
          const checkPage = await onlyInsertPdf.getPage(number);
          const checkViewport = checkPage.getViewport({ scale: 1 });
          onlyInsertSizes.push(
            `${Math.round(checkViewport.width)}x${Math.round(checkViewport.height)}`,
          );
          onlyInsertRotations.push(checkPage.rotate);
        }
        const allInsertOk =
          onlyInsertPdf.numPages === 2 &&
          onlyInsertSizes[0] === '300x400' &&
          onlyInsertSizes[1] === '200x100' &&
          onlyInsertRotations[0] === 0 &&
          onlyInsertRotations[1] === 90;
        await onlyInsertTask.destroy();

        report.pdfInserts = {
          pages: insertedPdf.numPages,
          sizes: pageInfos.map((info) => `${info.width}x${info.height}`),
          rotations: pageInfos.map((info) => info.rotate),
          orderOk,
          imagePainted: paintedPixels > 200,
          insertUndo,
          allInsertOk,
        };

        await insertTask.destroy();
      } catch (error) {
        report.pdfInsertsError = describeError(error);
      }

      await loadingTask.destroy();
    } catch (error) {
      report.pdfViewerError = describeError(error);
    }
  }

  // Fill a real AcroForm through the same helpers the viewer uses, save it
  // through pdf.js, then make a page edit on top and verify both survived.
  if (config.formPath && config.libraryRoot) {
    const root = config.libraryRoot;

    try {
      const outcome = await api.importDocuments(root, [config.formPath]);
      const record = outcome.imported[0];
      if (!record) {
        throw new Error(outcome.errors[0] ?? 'The form fixture was not imported.');
      }

      const {
        applyFormChanges,
        applyFormValue,
        formValuesOf,
        readFormFields,
      } = await import('./lib/pdf-forms');
      const { createNoteDraft, readPageAnnotations, rectToViewport } =
        await import('./lib/pdf-annotations');
      const { buildEditedPdfBytes, identityPlan, insertedEntry, planReducer } =
        await import('./lib/pdf-pages');
      const { pdfjs } = await import('./lib/pdf');

      const openPdf = async () => {
        const source = await api.readDocumentBytes(root, record.id);
        const task = pdfjs.getDocument({
          data: new Uint8Array(source).slice(),
        });
        return { task, pdf: await task.promise };
      };

      const first = await openPdf();
      const fields = await readFormFields(first.pdf);
      const baseline = formValuesOf(fields);
      const values = { ...baseline };
      const byName = new Map(fields.map((field) => [field.name, field]));

      // Inline form filling needs each widget's PDF-space rectangle. Confirm
      // every field has geometry inside the page and that the viewer's
      // PDF-to-viewport conversion lands on the fixture's name input.
      const firstPage = await first.pdf.getPage(1);
      const firstViewport = firstPage.getViewport({ scale: 1 });
      const nameField = byName.get('applicant.name');
      const nameWidget = nameField?.widgets[0];
      const nameBox = nameWidget
        ? rectToViewport(firstViewport, nameWidget.rect)
        : null;
      const colourField = byName.get('applicant.colour');
      const widgetGeometry =
        fields.every(
          (field) =>
            field.widgets.length > 0 &&
            field.widgets.every(
              (widget) =>
                widget.page === 0 &&
                widget.rect[0] >= 0 &&
                widget.rect[1] >= 0 &&
                widget.rect[0] + widget.rect[2] <= 612 &&
                widget.rect[1] + widget.rect[3] <= 792 &&
                widget.rect[2] > 0 &&
                widget.rect[3] > 0,
            ),
        ) &&
        (colourField?.widgets.length ?? 0) === 2 &&
        !!nameBox &&
        Math.abs(nameBox.left - 47.5) <= 1.5 &&
        Math.abs(nameBox.top - 139.5) <= 1.5 &&
        Math.abs(nameBox.width - 301) <= 1.5 &&
        Math.abs(nameBox.height - 25) <= 1.5;

      const setField = (name: string, value: string | boolean) => {
        const field = byName.get(name);
        if (!field) throw new Error(`Missing form field ${name}.`);
        values[field.key] = value;
        applyFormValue(first.pdf, field, value);
      };

      const notes = 'Filled by the headless check.\nSecond line.';
      setField('applicant.name', 'Ada Lovelace');
      setField('applicant.notes', notes);
      setField('applicant.agree', true);
      setField('applicant.colour', 'blue');
      setField('applicant.plan', 'pro');

      applyFormChanges(first.pdf, fields, values, baseline);
      const formBytes = await buildEditedPdfBytes(
        first.pdf,
        identityPlan(first.pdf.numPages),
        first.pdf.numPages,
        true,
      );
      await first.task.destroy();
      await api.saveDocumentBytes(root, record.id, formBytes);

      const saved = await openPdf();
      const savedFields = await readFormFields(saved.pdf);
      const savedValues = formValuesOf(savedFields);
      const valueOf = (
        list: typeof savedFields,
        listValues: typeof savedValues,
        name: string,
      ) => {
        const field = list.find((candidate) => candidate.name === name);
        return field ? listValues[field.key] : undefined;
      };

      const formSaved =
        valueOf(savedFields, savedValues, 'applicant.name') === 'Ada Lovelace' &&
        valueOf(savedFields, savedValues, 'applicant.notes') === notes &&
        valueOf(savedFields, savedValues, 'applicant.agree') === true &&
        valueOf(savedFields, savedValues, 'applicant.colour') === 'blue' &&
        valueOf(savedFields, savedValues, 'applicant.plan') === 'pro';

      // Now edit a field and rotate the page in one save. This is the path
      // where pdf.js extractPages() and pdf-lib have to cooperate.
      const savedNotes = savedFields.find(
        (field) => field.name === 'applicant.notes',
      );
      if (!savedNotes) throw new Error('Missing notes field after saving.');

      const rotatedNotes = 'Edited after a page rotation.';
      applyFormValue(saved.pdf, savedNotes, rotatedNotes);

      let state = {
        plan: identityPlan(saved.pdf.numPages),
        history: [] as ReturnType<typeof identityPlan>[],
      };
      state = planReducer(state, { type: 'rotate', index: 0, delta: 90 });
      state = planReducer(state, {
        type: 'insert',
        index: 1,
        entries: [
          insertedEntry({ kind: 'blank', width: 200, height: 300 }),
        ],
      });

      const combinedNote = createNoteDraft(
        'form-note-1',
        state.plan[0].key,
        0,
        [320, 600],
      );
      combinedNote.contents = 'Saved with the form.';

      const editedBytes = await buildEditedPdfBytes(
        saved.pdf,
        state.plan,
        saved.pdf.numPages,
        true,
        [combinedNote],
      );
      await saved.task.destroy();
      await api.saveDocumentBytes(root, record.id, editedBytes);

      const edited = await openPdf();
      const rotations: number[] = [];
      for (let number = 1; number <= edited.pdf.numPages; number += 1) {
        rotations.push((await edited.pdf.getPage(number)).rotate);
      }

      const editedFields = await readFormFields(edited.pdf);
      const editedValues = formValuesOf(editedFields);
      const editedAnnotations = await readPageAnnotations(edited.pdf);
      const annotationWithForm = editedAnnotations.some(
        (annotation) =>
          annotation.kind === 'note' &&
          annotation.page === 0 &&
          annotation.contents === 'Saved with the form.',
      );

      report.pdfForms = {
        fieldCount: fields.length,
        fieldNames: fields.map((field) => field.name),
        widgetGeometry,
        widgetSummary: fields.map(
          (field) => `${field.name}:${field.widgets.length}`,
        ),
        values: {
          name: valueOf(savedFields, savedValues, 'applicant.name') ?? null,
          notes: valueOf(savedFields, savedValues, 'applicant.notes') ?? null,
          agree: valueOf(savedFields, savedValues, 'applicant.agree') ?? null,
          colour: valueOf(savedFields, savedValues, 'applicant.colour') ?? null,
          plan: valueOf(savedFields, savedValues, 'applicant.plan') ?? null,
        },
        formSaved,
        rotationAfterPageEdit: rotations[0] ?? null,
        insertedWithForm:
          edited.pdf.numPages === 2 && rotations[1] === 0,
        fieldsAfterPageEdit: editedFields.length,
        annotationWithForm,
        formSurvived:
          valueOf(editedFields, editedValues, 'applicant.name') ===
            'Ada Lovelace' &&
          valueOf(editedFields, editedValues, 'applicant.notes') ===
            rotatedNotes &&
          valueOf(editedFields, editedValues, 'applicant.agree') === true &&
          valueOf(editedFields, editedValues, 'applicant.colour') === 'blue' &&
          valueOf(editedFields, editedValues, 'applicant.plan') === 'pro' &&
          annotationWithForm,
      };

      await edited.task.destroy();
    } catch (error) {
      report.pdfFormsError = describeError(error);
    }
  }

  // Add a note and a highlight through the viewer helpers, then rotate and move
  // the annotated page to prove both annotations and rotation follow the page.
  if (config.pdfPath && config.libraryRoot) {
    const root = config.libraryRoot;

    try {
      const outcome = await api.importDocuments(root, [config.pdfPath]);
      const record = outcome.imported[0];
      if (!record) {
        throw new Error(outcome.errors[0] ?? 'The PDF fixture was not imported.');
      }

      const {
        createSignatureDraft,
        readPageAnnotations,
        rectToViewport,
        resizeRect,
      } = await import('./lib/pdf-annotations');
      const { buildEditedPdfBytes, identityPlan } = await import(
        './lib/pdf-pages'
      );
      const { pdfjs } = await import('./lib/pdf');
      const {
        SIGNATURE_MARKER_TITLE,
        SIGNATURE_TITLE,
        parseSignatureMarker,
      } = await import('./lib/pdf-signatures');

      const openPdf = async (data?: Uint8Array) => {
        const source =
          data ??
          new Uint8Array(await api.readDocumentBytes(root, record.id));
        const task = pdfjs.getDocument({ data: source.slice() });
        return { task, pdf: await task.promise };
      };
      const rectsMatch = (
        left: number[] | undefined,
        right: number[] | undefined,
        tolerance = 0.75,
      ) =>
        !!left &&
        !!right &&
        left.length === 4 &&
        right.length === 4 &&
        left.every(
          (value, index) => Math.abs(value - right[index]) <= tolerance,
        );

      const first = await openPdf();
      const plan = identityPlan(first.pdf.numPages);

      const typedDraft = createSignatureDraft(
        'sig-typed',
        plan[0].key,
        0,
        [120, 640],
        {
          type: 'typed',
          text: 'Ada Lovelace',
          font: 'caveat',
          fontSize: 36,
        },
        '#1c3f94',
        '2026-12-18',
      );
      const imageCanvas = document.createElement('canvas');
      imageCanvas.width = 60;
      imageCanvas.height = 24;
      const imageContext = imageCanvas.getContext('2d');
      if (!imageContext) throw new Error('No 2D canvas context.');
      imageContext.fillStyle = '#1f2227';
      imageContext.fillRect(8, 8, 44, 4);
      const imageDraft = createSignatureDraft(
        'sig-image',
        plan[0].key,
        0,
        [400, 640],
        {
          type: 'image',
          dataUrl: imageCanvas.toDataURL('image/png'),
          width: 60,
          height: 24,
        },
        '#1f2227',
      );

      const firstBytes = await buildEditedPdfBytes(
        first.pdf,
        plan,
        first.pdf.numPages,
        false,
        [typedDraft, imageDraft],
      );
      await first.task.destroy();
      await api.saveDocumentBytes(root, record.id, firstBytes);

      const saved = await openPdf();
      const savedAnnotations = await readPageAnnotations(saved.pdf);
      const typedSaved = savedAnnotations.find(
        (item) => item.kind === 'signature' && item.signature?.type === 'typed',
      );
      const imageSaved = savedAnnotations.find(
        (item) => item.kind === 'signature' && item.signature?.type === 'image',
      );
      const savedPage = await saved.pdf.getPage(1);
      const rawAnnots = await savedPage.getAnnotations();
      const rawStamps = rawAnnots.filter((item) => item.subtype === 'Stamp');
      const visibleStamps = rawStamps.filter(
        (item) => item.titleObj?.str === SIGNATURE_TITLE,
      );
      const markerStamps = rawStamps.filter(
        (item) => item.titleObj?.str === SIGNATURE_MARKER_TITLE,
      );
      const markerIds = markerStamps
        .map((item) =>
          parseSignatureMarker(item.contentsObj?.str ?? item.contents),
        )
        .map((marker) => marker?.id)
        .filter(Boolean);
      const typedSavedSource = typedSaved?.signature;
      const typedSavedOk =
        !!typedSaved &&
        typedSaved.page === 0 &&
        typedSaved.contents === 'Ada Lovelace' &&
        typedSaved.color.toLowerCase() === '#1c3f94' &&
        typedSaved.signatureDate === '2026-12-18' &&
        typedSavedSource?.type === 'typed' &&
        typedSavedSource.text === 'Ada Lovelace' &&
        typedSavedSource.font === 'caveat' &&
        typedSavedSource.fontSize === 36 &&
        rectsMatch(typedSaved.rects[0], typedDraft.rects[0]);
      const imageSavedSource = imageSaved?.signature;
      const imageDraftSource = imageDraft.signature;
      const imageSavedOk =
        !!imageSaved &&
        imageSaved.page === 0 &&
        imageSaved.contents === 'Signature image' &&
        !imageSaved.signatureDate &&
        imageSavedSource?.type === 'image' &&
        imageDraftSource?.type === 'image' &&
        imageSavedSource.dataUrl === imageDraftSource.dataUrl &&
        imageSavedSource.width === 60 &&
        imageSavedSource.height === 24 &&
        rectsMatch(imageSaved.rects[0], imageDraft.rects[0]);
      const markerIdsOk =
        visibleStamps.length === 2 &&
        markerStamps.length === 2 &&
        markerIds.includes('sig-typed') &&
        markerIds.includes('sig-image');

      // Flatten an exported copy. The library document stays editable.
      const flattenedBytes = await buildEditedPdfBytes(
        saved.pdf,
        plan,
        saved.pdf.numPages,
        false,
        [],
        [],
        [],
        true,
      );
      const flattened = await openPdf(flattenedBytes);
      const flatPage = await flattened.pdf.getPage(1);
      const flatAnnots = await flatPage.getAnnotations();
      const flatText = await flatPage.getTextContent();
      const flatTextHasSignature = flatText.items.some(
        (item) => 'str' in item && item.str.includes('Ada Lovelace'),
      );
      const flatOpList = await flatPage.getOperatorList();
      let flatFormPaints = 0;
      for (const fn of flatOpList.fnArray) {
        if (fn === pdfjs.OPS.paintFormXObjectBegin) flatFormPaints += 1;
      }
      const flattenedReport = {
        annotationsRemoved: flatAnnots.length === 0,
        typedTextPainted: flatTextHasSignature,
        imagePainted: flatFormPaints >= 2,
        libraryStillEditable:
          (await readPageAnnotations(saved.pdf)).filter(
            (item) => item.kind === 'signature',
          ).length === 2,
      };
      await flattened.task.destroy();

      // Move and recolor the typed signature, resize the image signature.
      let resizedImage: ReturnType<typeof resizeRect> | null = null;
      if (imageSaved && imageSaved.rects.length === 1) {
        const savedViewport = savedPage.getViewport({ scale: 1 });
        const box = rectToViewport(savedViewport, imageSaved.rects[0]);
        resizedImage = resizeRect(
          savedViewport,
          imageSaved.rects,
          { x: box.left, y: box.top },
          1.25,
          1.15,
        );
      }
      const changes: SavedAnnotationChange[] = [];
      if (typedSaved) {
        changes.push({
          id: typedSaved.id,
          page: typedSaved.page,
          kind: typedSaved.kind,
          rects: typedSaved.rects,
          quads: typedSaved.quads,
          contents: typedSaved.contents,
          title: typedSaved.title,
          deleted: false,
          nextContents: typedSaved.contents,
          move: { dx: 24, dy: -32 },
          color: '#0f172a',
          signatureDate: '2026-12-19',
        });
      }
      if (imageSaved && resizedImage) {
        changes.push({
          id: imageSaved.id,
          page: imageSaved.page,
          kind: imageSaved.kind,
          rects: imageSaved.rects,
          quads: imageSaved.quads,
          contents: imageSaved.contents,
          title: imageSaved.title,
          deleted: false,
          nextContents: imageSaved.contents,
          geometry: resizedImage,
        });
      }
      const changedBytes = await buildEditedPdfBytes(
        saved.pdf,
        plan,
        saved.pdf.numPages,
        false,
        [],
        changes,
      );
      await saved.task.destroy();
      await api.saveDocumentBytes(root, record.id, changedBytes);

      const changed = await openPdf();
      const changedAnnotations = await readPageAnnotations(changed.pdf);
      const typedChanged = changedAnnotations.find(
        (item) => item.kind === 'signature' && item.signature?.type === 'typed',
      );
      const imageChanged = changedAnnotations.find(
        (item) => item.kind === 'signature' && item.signature?.type === 'image',
      );
      const typedMoved =
        !!typedChanged &&
        !!typedSaved &&
        rectsMatch(
          typedChanged.rects[0],
          [
            typedSaved.rects[0][0] + 24,
            typedSaved.rects[0][1] - 32,
            typedSaved.rects[0][2],
            typedSaved.rects[0][3],
          ],
          1.5,
        );
      const typedRecolored =
        typedChanged?.color.toLowerCase() === '#0f172a';
      const typedDateChanged =
        typedChanged?.signatureDate === '2026-12-19';
      const imageResized =
        !!imageChanged &&
        !!resizedImage &&
        rectsMatch(imageChanged.rects[0], resizedImage.rects[0], 0.75);

      // Delete the image signature; its hidden marker must go too.
      let imageDeleted = false;
      let typedSurvivedDelete = false;
      let markersCleaned = false;
      if (imageChanged) {
        const deletedBytes = await buildEditedPdfBytes(
          changed.pdf,
          identityPlan(changed.pdf.numPages),
          changed.pdf.numPages,
          false,
          [],
          [
            {
              id: imageChanged.id,
              page: imageChanged.page,
              kind: imageChanged.kind,
              rects: imageChanged.rects,
              quads: imageChanged.quads,
              contents: imageChanged.contents,
              title: imageChanged.title,
              deleted: true,
              nextContents: imageChanged.contents,
            },
          ],
        );
        await changed.task.destroy();
        await api.saveDocumentBytes(root, record.id, deletedBytes);

        const after = await openPdf();
        const afterAnnotations = await readPageAnnotations(after.pdf);
        imageDeleted = !afterAnnotations.some(
          (item) =>
            item.kind === 'signature' && item.signature?.type === 'image',
        );
        typedSurvivedDelete = afterAnnotations.some(
          (item) =>
            item.kind === 'signature' &&
            item.signature?.type === 'typed' &&
            item.contents === 'Ada Lovelace',
        );
        const afterStamps = (await (await after.pdf.getPage(1)).getAnnotations()).filter(
          (item) => item.subtype === 'Stamp',
        );
        markersCleaned =
          afterStamps.filter(
            (item) => item.titleObj?.str === SIGNATURE_MARKER_TITLE,
          ).length === 1 &&
          afterStamps.filter(
            (item) => item.titleObj?.str === SIGNATURE_TITLE,
          ).length === 1;
        await after.task.destroy();
      } else {
        await changed.task.destroy();
      }

      const signatureFlattened =
        flattenedReport.annotationsRemoved &&
        flattenedReport.typedTextPainted &&
        flattenedReport.imagePainted &&
        flattenedReport.libraryStillEditable;
      const signaturesSurvived =
        typedSavedOk &&
        imageSavedOk &&
        markerIdsOk &&
        flattenedReport.libraryStillEditable &&
        typedMoved &&
        typedRecolored &&
        typedDateChanged &&
        imageResized &&
        imageDeleted &&
        typedSurvivedDelete &&
        markersCleaned;

      report.pdfSignatures = {
        typedSaved: typedSavedOk,
        imageSaved: imageSavedOk,
        markerIdsOk,
        visibleStamps: visibleStamps.length,
        markerStamps: markerStamps.length,
        flattened: flattenedReport,
        typedMoved,
        typedRecolored,
        typedDateChanged,
        imageResized,
        imageDeleted,
        typedSurvivedDelete,
        markersCleaned,
        signatureFlattened,
        signaturesSurvived,
      };
    } catch (error) {
      report.pdfSignaturesError = describeError(error);
    }
  }

  // Add a note and a highlight through the viewer helpers, then rotate and move
  // the annotated page to prove both annotations and rotation follow the page.
  if (config.pdfPath && config.libraryRoot) {
    const root = config.libraryRoot;

    try {
      const outcome = await api.importDocuments(root, [config.pdfPath]);
      const record = outcome.imported[0];
      if (!record) {
        throw new Error(outcome.errors[0] ?? 'The PDF fixture was not imported.');
      }

      const {
        createHighlightDraft,
        createInkDraft,
        createMarkupDraft,
        createNoteDraft,
        createTextDraft,
        readPageAnnotations,
        rectToViewport,
        resizeQuads,
        resizeRect,
        translateQuads,
        translateRects,
      } = await import('./lib/pdf-annotations');
      const { buildEditedPdfBytes, identityPlan, planReducer } = await import(
        './lib/pdf-pages'
      );
      const { pdfjs } = await import('./lib/pdf');

      const openPdf = async () => {
        const source = await api.readDocumentBytes(root, record.id);
        const task = pdfjs.getDocument({
          data: new Uint8Array(source).slice(),
        });
        return { task, pdf: await task.promise };
      };

      const first = await openPdf();
      const firstPlan = identityPlan(first.pdf.numPages);
      const note = createNoteDraft('note-1', firstPlan[0].key, 0, [120, 620]);
      note.contents = 'Headless note';
      note.rects = translateRects(note.rects, 5, -12);

      const highlightPage = await first.pdf.getPage(2);
      const highlight = createHighlightDraft(
        'highlight-1',
        firstPlan[1].key,
        1,
        highlightPage.getViewport({ scale: 1 }),
        { x: 60, y: 60 },
        { x: 240, y: 110 },
      );

      // Exercise the other text-markup subtypes through the same drag helper.
      const firstPage = await first.pdf.getPage(1);
      const firstViewport = firstPage.getViewport({ scale: 1 });
      const markup = (
        id: string,
        kind: 'underline' | 'strikeout' | 'squiggly',
        y: number,
      ) =>
        createMarkupDraft(
          id,
          firstPlan[0].key,
          0,
          firstViewport,
          { x: 40, y },
          { x: 300, y: y + 18 },
          kind,
        );
      const underline = markup('underline-1', 'underline', 300);
      const strikeout = markup('strikeout-1', 'strikeout', 340);
      strikeout.contents = 'Draft strikeout comment';
      strikeout.quads = translateQuads(strikeout.quads, 0, -30);
      strikeout.rects = translateRects(strikeout.rects, 0, -30);
      const squiggly = markup('squiggly-1', 'squiggly', 380);
      // Resize a draft markup from its top-left corner before saving it.
      const [squigglyX, squigglyY] = firstViewport.convertToViewportPoint(
        squiggly.quads[0][0],
        squiggly.quads[0][1],
      );
      const resizedSquiggly = resizeQuads(
        firstViewport,
        squiggly.quads,
        { x: squigglyX, y: squigglyY },
        1.4,
        1.5,
      );
      squiggly.quads = resizedSquiggly.quads;
      squiggly.rects = resizedSquiggly.rects;

      const ink = createInkDraft(
        'ink-1',
        firstPlan[0].key,
        0,
        [70, 150, 110, 120, 150, 165, 190, 130, 230, 170],
      );
      ink.contents = 'Draft ink comment';

      const textBox = createTextDraft(
        'text-1',
        firstPlan[0].key,
        0,
        firstViewport,
        { x: 40, y: 430 },
        { x: 280, y: 520 },
      );
      textBox.contents = 'Draft free text — café\nsecond line';
      textBox.fontSize = 18;

      const firstBytes = await buildEditedPdfBytes(
        first.pdf,
        firstPlan,
        first.pdf.numPages,
        false,
        [note, highlight, underline, strikeout, squiggly, ink, textBox],
      );
      await first.task.destroy();
      await api.saveDocumentBytes(root, record.id, firstBytes);

      const saved = await openPdf();
      const savedAnnotations = await readPageAnnotations(saved.pdf);
      const savedKinds = new Set(savedAnnotations.map((item) => item.kind));
      const noteSaved = savedAnnotations.some(
        (item) =>
          item.kind === 'note' &&
          item.page === 0 &&
          item.contents === 'Headless note',
      );
      const savedNote = savedAnnotations.find(
        (item) => item.kind === 'note' && item.contents === 'Headless note',
      );
      const savedStrikeout = savedAnnotations.find(
        (item) => item.kind === 'strikeout',
      );
      const savedSquiggly = savedAnnotations.find(
        (item) => item.kind === 'squiggly',
      );
      const savedInk = savedAnnotations.find((item) => item.kind === 'ink');
      const savedText = savedAnnotations.find((item) => item.kind === 'text');
      const highlightSaved = savedAnnotations.some(
        (item) => item.kind === 'highlight' && item.page === 1,
      );
      const markupSaved =
        savedKinds.has('underline') &&
        savedKinds.has('strikeout') &&
        savedKinds.has('squiggly');
      const strikeoutCommentSaved =
        savedStrikeout?.contents === 'Draft strikeout comment';
      const noteDraftMoved =
        !!savedNote &&
        Math.abs(savedNote.rects[0][0] - note.rects[0][0]) <= 2.5 &&
        Math.abs(savedNote.rects[0][1] - note.rects[0][1]) <= 2.5;
      const strikeoutDraftMoved =
        !!savedStrikeout &&
        savedStrikeout.quads.length === 1 &&
        savedStrikeout.quads[0].every(
          (value, index) => Math.abs(value - strikeout.quads[0][index]) <= 0.5,
        );
      const squigglyDraftResized =
        !!savedSquiggly &&
        savedSquiggly.quads.length === 1 &&
        savedSquiggly.quads[0].every(
          (value, index) => Math.abs(value - squiggly.quads[0][index]) <= 0.5,
        );
      const inkSaved =
        !!savedInk &&
        savedInk.page === 0 &&
        savedInk.contents === 'Draft ink comment' &&
        savedInk.inkLists.length === 1 &&
        savedInk.inkLists[0].length === ink.inkLists[0].length &&
        savedInk.inkLists[0].every(
          (value, index) => Math.abs(value - ink.inkLists[0][index]) <= 0.5,
        );
      const textSaved =
        !!savedText &&
        savedText.page === 0 &&
        savedText.contents === 'Draft free text — café\nsecond line' &&
        savedText.rects.length === 1 &&
        savedText.rects[0].every(
          (value, index) => Math.abs(value - textBox.rects[0][index]) <= 1,
        );
      const textSizeSaved = savedText?.fontSize === 18;

      // Rotate the annotated page and move it to the end. The old note, the
      // new note, and the rotation must all land on the new page index.
      let state = {
        plan: identityPlan(saved.pdf.numPages),
        history: [] as ReturnType<typeof identityPlan>[],
      };
      const follow = createNoteDraft(
        'note-2',
        state.plan[0].key,
        0,
        [200, 500],
      );
      follow.contents = 'Follows page';
      state = planReducer(state, { type: 'rotate', index: 0, delta: 90 });
      state = planReducer(state, {
        type: 'move',
        index: 0,
        delta: state.plan.length - 1,
      });

      const editedBytes = await buildEditedPdfBytes(
        saved.pdf,
        state.plan,
        saved.pdf.numPages,
        false,
        [follow],
      );
      await saved.task.destroy();
      await api.saveDocumentBytes(root, record.id, editedBytes);

      const edited = await openPdf();
      const rotations: number[] = [];
      for (let number = 1; number <= edited.pdf.numPages; number += 1) {
        rotations.push((await edited.pdf.getPage(number)).rotate);
      }

      const editedAnnotations = await readPageAnnotations(edited.pdf);
      const lastPage = edited.pdf.numPages - 1;
      const followed = editedAnnotations.find(
        (item) => item.contents === 'Follows page',
      );
      const originalNote = editedAnnotations.find(
        (item) => item.contents === 'Headless note',
      );
      const movedHighlight = editedAnnotations.find(
        (item) => item.kind === 'highlight',
      );
      const movedUnderline = editedAnnotations.find(
        (item) => item.kind === 'underline',
      );
      const movedStrikeout = editedAnnotations.find(
        (item) => item.kind === 'strikeout',
      );
      const movedInk = editedAnnotations.find((item) => item.kind === 'ink');
      const movedText = editedAnnotations.find((item) => item.kind === 'text');
      // Resize the saved text box in the document that is about to be rebuilt.
      let resizedText: ReturnType<typeof resizeRect> | null = null;
      if (movedText && movedText.rects.length === 1) {
        const textViewport = (
          await edited.pdf.getPage(movedText.page + 1)
        ).getViewport({ scale: 1 });
        const textBoxView = rectToViewport(
          textViewport,
          movedText.rects[0],
        );
        resizedText = resizeRect(
          textViewport,
          movedText.rects,
          { x: textBoxView.left, y: textBoxView.top },
          1.1,
          1.3,
        );
      }
      // Resize the saved highlight from its top-left corner in the document
      // that is about to be rebuilt.
      let resizedHighlight: ReturnType<typeof resizeQuads> | null = null;
      if (movedHighlight && movedHighlight.quads.length === 1) {
        const highlightViewport = (
          await edited.pdf.getPage(movedHighlight.page + 1)
        ).getViewport({ scale: 1 });
        const [highlightX, highlightY] =
          highlightViewport.convertToViewportPoint(
            movedHighlight.quads[0][0],
            movedHighlight.quads[0][1],
          );
        resizedHighlight = resizeQuads(
          highlightViewport,
          movedHighlight.quads,
          { x: highlightX, y: highlightY },
          0.75,
          0.6,
        );
      }

      // Edit one saved note and one saved markup comment, move both, then
      // delete a saved underline. The change plan rotates a page, so this also
      // exercises matching after extractPages() rebuilds the document.
      const savedChanges = [];
      if (originalNote) {
        savedChanges.push({
          id: originalNote.id,
          page: originalNote.page,
          kind: originalNote.kind,
          rects: originalNote.rects,
          quads: originalNote.quads,
          contents: originalNote.contents,
          title: originalNote.title,
          deleted: false,
          nextContents: 'Headless note edited',
          move: { dx: 10, dy: 15 },
        });
      }
      if (movedUnderline) {
        savedChanges.push({
          id: movedUnderline.id,
          page: movedUnderline.page,
          kind: movedUnderline.kind,
          rects: movedUnderline.rects,
          quads: movedUnderline.quads,
          contents: movedUnderline.contents,
          title: movedUnderline.title,
          deleted: true,
          nextContents: movedUnderline.contents,
        });
      }
      if (movedHighlight && resizedHighlight) {
        savedChanges.push({
          id: movedHighlight.id,
          page: movedHighlight.page,
          kind: movedHighlight.kind,
          rects: movedHighlight.rects,
          quads: movedHighlight.quads,
          contents: movedHighlight.contents,
          title: movedHighlight.title,
          deleted: false,
          nextContents: movedHighlight.contents,
          geometry: resizedHighlight,
        });
      }
      if (movedStrikeout) {
        savedChanges.push({
          id: movedStrikeout.id,
          page: movedStrikeout.page,
          kind: movedStrikeout.kind,
          rects: movedStrikeout.rects,
          quads: movedStrikeout.quads,
          contents: movedStrikeout.contents,
          title: movedStrikeout.title,
          deleted: false,
          nextContents: 'Edited strikeout comment',
          move: { dx: 0, dy: -20 },
        });
      }
      if (movedInk) {
        savedChanges.push({
          id: movedInk.id,
          page: movedInk.page,
          kind: movedInk.kind,
          rects: movedInk.rects,
          quads: movedInk.quads,
          contents: movedInk.contents,
          title: movedInk.title,
          deleted: false,
          nextContents: 'Edited ink comment',
          move: { dx: 12, dy: -18 },
        });
      }
      if (movedText && resizedText) {
        savedChanges.push({
          id: movedText.id,
          page: movedText.page,
          kind: movedText.kind,
          rects: movedText.rects,
          quads: movedText.quads,
          contents: movedText.contents,
          title: movedText.title,
          deleted: false,
          nextContents: 'Edited free text — café\nsecond line',
          geometry: resizedText,
          fontSize: 24,
        });
      }

      const changePlan = planReducer(
        {
          plan: identityPlan(edited.pdf.numPages),
          history: [] as ReturnType<typeof identityPlan>[],
        },
        { type: 'rotate', index: 0, delta: 90 },
      ).plan;

      const changedBytes = await buildEditedPdfBytes(
        edited.pdf,
        changePlan,
        edited.pdf.numPages,
        false,
        [],
        savedChanges,
      );
      await edited.task.destroy();
      await api.saveDocumentBytes(root, record.id, changedBytes);

      const changed = await openPdf();
      const changedAnnotations = await readPageAnnotations(changed.pdf);
      const changedNote = changedAnnotations.find(
        (item) => item.contents === 'Headless note edited',
      );
      const changedStrikeout = changedAnnotations.find(
        (item) => item.kind === 'strikeout',
      );
      const changedHighlight = changedAnnotations.find(
        (item) => item.kind === 'highlight',
      );
      const changedInk = changedAnnotations.find(
        (item) => item.kind === 'ink',
      );
      const changedText = changedAnnotations.find(
        (item) => item.kind === 'text',
      );
      const noteEdited = changedNote?.page === lastPage;
      const underlineDeleted = !changedAnnotations.some(
        (item) => item.kind === 'underline',
      );
      const highlightKept = changedAnnotations.some(
        (item) => item.kind === 'highlight' && item.page === 0,
      );
      const strikeoutEdited =
        changedStrikeout?.contents === 'Edited strikeout comment';
      const noteMoved =
        !!changedNote &&
        !!originalNote &&
        Math.abs(changedNote.rects[0][0] - originalNote.rects[0][0] - 10) <=
          2.5 &&
        Math.abs(changedNote.rects[0][1] - originalNote.rects[0][1] - 15) <=
          2.5;
      const strikeoutMoved =
        !!changedStrikeout &&
        !!movedStrikeout &&
        changedStrikeout.quads.length === 1 &&
        movedStrikeout.quads.length === 1 &&
        changedStrikeout.quads[0].every(
          (value, index) =>
            Math.abs(
              value -
                (movedStrikeout.quads[0][index] +
                  (index % 2 === 0 ? 0 : -20)),
            ) <= 0.5,
        );
      const highlightResized =
        !!changedHighlight &&
        !!movedHighlight &&
        !!resizedHighlight &&
        movedHighlight.quads.length === 1 &&
        changedHighlight.quads.length === 1 &&
        Math.abs(
          resizedHighlight.rects[0][2] - movedHighlight.rects[0][2],
        ) > 5 &&
        changedHighlight.quads[0].every(
          (value, index) =>
            Math.abs(value - resizedHighlight!.quads[0][index]) <= 0.5,
        );
      const inkEdited = changedInk?.contents === 'Edited ink comment';
      const inkMoved =
        !!changedInk &&
        !!movedInk &&
        changedInk.inkLists.length === 1 &&
        movedInk.inkLists.length === 1 &&
        changedInk.inkLists[0].length === movedInk.inkLists[0].length &&
        changedInk.inkLists[0].every(
          (value, index) =>
            Math.abs(
              value -
                (movedInk.inkLists[0][index] +
                  (index % 2 === 0 ? 12 : -18)),
            ) <= 0.5,
        );
      const textEdited =
        changedText?.contents === 'Edited free text — café\nsecond line';
      const textSizeEdited = changedText?.fontSize === 24;
      const textResized =
        !!changedText &&
        !!movedText &&
        !!resizedText &&
        changedText.page === movedText.page &&
        changedText.rects.length === 1 &&
        resizedText.rects.length === 1 &&
        Math.abs(
          resizedText.rects[0][2] - movedText.rects[0][2],
        ) > 5 &&
        changedText.rects[0].every(
          (value, index) =>
            Math.abs(value - resizedText!.rects[0][index]) <= 0.5,
        );

      report.pdfAnnotations = {
        savedCount: savedAnnotations.length,
        savedKinds: [...savedKinds],
        noteSaved,
        highlightSaved,
        markupSaved,
        strikeoutCommentSaved,
        noteDraftMoved,
        strikeoutDraftMoved,
        squigglyDraftResized,
        inkSaved,
        textSaved,
        textSizeSaved,
        rotationAfterMove: rotations[lastPage] ?? null,
        editedCount: editedAnnotations.length,
        noteFollowedPage: followed?.page === lastPage,
        originalFollowedPage: originalNote?.page === lastPage,
        highlightFollowedPage: movedHighlight?.page === 0,
        changedCount: changedAnnotations.length,
        noteEdited,
        underlineDeleted,
        highlightKept,
        strikeoutEdited,
        noteMoved,
        strikeoutMoved,
        highlightResized,
        inkEdited,
        inkMoved,
        textEdited,
        textResized,
        textSizeEdited,
        annotationsSurvived:
          noteSaved &&
          highlightSaved &&
          markupSaved &&
          strikeoutCommentSaved &&
          noteDraftMoved &&
          strikeoutDraftMoved &&
          squigglyDraftResized &&
          inkSaved &&
          textSaved &&
          textSizeSaved &&
          rotations[lastPage] === 90 &&
          followed?.page === lastPage &&
          originalNote?.page === lastPage &&
          movedHighlight?.page === 0 &&
          noteEdited &&
          underlineDeleted &&
          highlightKept &&
          strikeoutEdited &&
          noteMoved &&
          strikeoutMoved &&
          highlightResized &&
          inkEdited &&
          inkMoved &&
          textEdited &&
          textResized &&
          textSizeEdited,
      };

      await changed.task.destroy();
    } catch (error) {
      report.pdfAnnotationsError = describeError(error);
    }
  }

  // Edit an existing PDF text line, reopen it, edit it again, then move the page
  // to prove the cover, redraw, and marker follow the page.
  if (config.pdfPath && config.libraryRoot) {
    const root = config.libraryRoot;

    try {
      const outcome = await api.importDocuments(root, [config.pdfPath]);
      const record = outcome.imported[0];
      if (!record) {
        throw new Error(outcome.errors[0] ?? 'The PDF fixture was not imported.');
      }

      const { buildEditedPdfBytes, identityPlan, planReducer } = await import(
        './lib/pdf-pages'
      );
      const { parseTextEditMarker, readPageText } = await import(
        './lib/pdf-text'
      );
      const { pdfjs } = await import('./lib/pdf');

      const source = new Uint8Array(
        await api.readDocumentBytes(root, record.id),
      );
      const openPdf = async (data: Uint8Array) => {
        const task = pdfjs.getDocument({ data: data.slice() });
        return { task, pdf: await task.promise };
      };
      const markersOnPage = async (
        pdf: Awaited<ReturnType<typeof openPdf>>['pdf'],
        pageIndex: number,
      ) => {
        const page = await pdf.getPage(pageIndex + 1);
        const annotations = await page.getAnnotations();
        return annotations.flatMap((annotation) => {
          const marker = parseTextEditMarker(
            annotation.contentsObj?.str,
          );
          return marker ? [marker] : [];
        });
      };

      const first = await openPdf(source);
      const firstPage = await first.pdf.getPage(1);
      const firstLines = await readPageText(firstPage);
      const sourceLine = firstLines.find((line) =>
        line.text.includes('Line 1:'),
      );
      if (!sourceLine) {
        throw new Error('The PDF fixture has no editable first text line.');
      }

      const plan = identityPlan(first.pdf.numPages);
      const edit = {
        id: 'headless-text-1',
        lineKey: sourceLine.key,
        entryKey: plan[0].key,
        page: 0,
        rect: sourceLine.rect,
        baseline: sourceLine.baseline,
        size: sourceLine.size,
        width: sourceLine.width,
        before: sourceLine.text,
        text: 'Headless replacement line',
        color: '#111111',
        background: '#ffffff',
      };

      const savedBytes = await buildEditedPdfBytes(
        first.pdf,
        plan,
        first.pdf.numPages,
        false,
        [],
        [],
        [edit],
      );
      await first.task.destroy();

      const saved = await openPdf(savedBytes);
      const savedPage = await saved.pdf.getPage(1);
      const savedMarkers = await markersOnPage(saved.pdf, 0);
      const savedLines = await readPageText(savedPage);
      const savedLine = savedLines.find(
        (line) => line.editId === edit.id,
      );
      const savedText = await savedPage.getTextContent();
      const replacementInPageText = savedText.items.some(
        (item) => 'str' in item && item.str.includes(edit.text),
      );
      const originalHidden = !savedLines.some((line) =>
        line.text.includes('Line 1:'),
      );
      const noDuplicate =
        savedLines.filter((line) => line.editId === edit.id).length === 1;

      const secondEdit = {
        ...edit,
        lineKey: savedLine?.key ?? edit.lineKey,
        rect: savedLine?.rect ?? edit.rect,
        baseline: savedLine?.baseline ?? edit.baseline,
        size: savedLine?.size ?? edit.size,
        width: savedLine?.width ?? edit.width,
        before: savedLine?.text ?? edit.text,
        text: 'Headless second version',
      };
      const secondBytes = await buildEditedPdfBytes(
        saved.pdf,
        plan,
        saved.pdf.numPages,
        false,
        [],
        [],
        [secondEdit],
      );
      await saved.task.destroy();

      const second = await openPdf(secondBytes);
      const secondPage = await second.pdf.getPage(1);
      const secondMarkers = await markersOnPage(second.pdf, 0);
      const secondLines = await readPageText(secondPage);
      const secondLine = secondLines.find(
        (line) => line.editId === edit.id,
      );
      const markerUpdated =
        secondMarkers.length === 1 && secondMarkers[0].text === secondEdit.text;
      const reEdited = secondLine?.text === secondEdit.text;

      // Move the edited page to the end and save again.
      const moved = planReducer(
        { plan: identityPlan(second.pdf.numPages), history: [] },
        { type: 'move', index: 0, delta: second.pdf.numPages - 1 },
      );
      const lastIndex = second.pdf.numPages - 1;
      const movedEdit = {
        ...secondEdit,
        entryKey: moved.plan[lastIndex].key,
        text: 'Headless moved line',
      };
      const movedBytes = await buildEditedPdfBytes(
        second.pdf,
        moved.plan,
        second.pdf.numPages,
        false,
        [],
        [],
        [movedEdit],
      );
      await second.task.destroy();

      const followed = await openPdf(movedBytes);
      const lastMarkers = await markersOnPage(followed.pdf, lastIndex);
      const lastLines = await readPageText(
        await followed.pdf.getPage(lastIndex + 1),
      );
      const firstLinesAfterMove = await readPageText(
        await followed.pdf.getPage(1),
      );
      const followedPage =
        lastMarkers.length === 1 &&
        lastMarkers[0].text === movedEdit.text &&
        lastLines.some((line) => line.text === movedEdit.text) &&
        !firstLinesAfterMove.some((line) => line.text === movedEdit.text);
      await followed.task.destroy();

      report.pdfTextEdits = {
        lineCount: firstLines.length,
        lineFound: true,
        markerSaved: savedMarkers.length === 1 && savedMarkers[0].text === edit.text,
        replacementInPageText,
        originalHidden,
        noDuplicate,
        reEdited,
        markerUpdated,
        followedPage,
        survived:
          savedMarkers.length === 1 &&
          savedMarkers[0].text === edit.text &&
          replacementInPageText &&
          originalHidden &&
          noDuplicate &&
          reEdited &&
          markerUpdated &&
          followedPage,
      };
    } catch (error) {
      report.pdfTextEditsError = describeError(error);
    }
  }

  // True redaction: remove a line of text and a filled form widget, then check
  // the content is gone from page text, raw content streams, annotations, and
  // the field tree while the black box stays painted.
  if (config.pdfPath && config.formPath && config.libraryRoot) {
    const root = config.libraryRoot;

    try {
      const { buildEditedPdfBytes, identityPlan } = await import(
        './lib/pdf-pages'
      );
      const { readPageText } = await import('./lib/pdf-text');
      const { pdfjs } = await import('./lib/pdf');
      const pdfLib = await import('pdf-lib');

      const outcome = await api.importDocuments(root, [config.pdfPath]);
      const record = outcome.imported[0];
      if (!record) {
        throw new Error(outcome.errors[0] ?? 'The PDF fixture was not imported.');
      }
      const source = new Uint8Array(
        await api.readDocumentBytes(root, record.id),
      );
      const sourceTask = pdfjs.getDocument({ data: source.slice() });
      const sourcePdf = await sourceTask.promise;
      const plan = identityPlan(sourcePdf.numPages);
      const lines = await readPageText(await sourcePdf.getPage(1));
      const line5 = lines.find((line) => line.text.includes('Line 5:'));
      if (!line5) {
        throw new Error('The PDF fixture has no Line 5 to redact.');
      }
      const rect = [
        line5.rect[0] - 2,
        line5.rect[1] - 2,
        line5.rect[2] + 4,
        line5.rect[3] + 4,
      ] as [number, number, number, number];
      const savedBytes = await buildEditedPdfBytes(
        sourcePdf,
        plan,
        sourcePdf.numPages,
        false,
        [],
        [],
        [],
        false,
        [
          {
            id: 'headless-redaction-text',
            entryKey: plan[0].key,
            page: 0,
            rect,
          },
        ],
      );
      await sourceTask.destroy();

      const lineHex = (value: string) =>
        [...value]
          .map((char) => char.charCodeAt(0).toString(16).padStart(2, '0'))
          .join('');
      const afterTask = pdfjs.getDocument({ data: savedBytes.slice() });
      const afterPdf = await afterTask.promise;
      const afterPage = await afterPdf.getPage(1);
      const afterText = (await afterPage.getTextContent()).items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ');
      const pageContent = await readPdfPageContentText(savedBytes, 0);
      const loweredContent = pageContent.toLowerCase();
      const textRemoved =
        !afterText.includes('Line 5:') &&
        afterText.includes('Line 4:') &&
        afterText.includes('Line 6:');
      const rawRemoved =
        !loweredContent.includes(lineHex('Line 5:')) &&
        loweredContent.includes(lineHex('Line 4:'));
      const boxPresent = /re\s+f/i.test(pageContent);

      let boxPainted = false;
      try {
        const viewport = afterPage.getViewport({ scale: 1 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await afterPage.render({ canvas, viewport }).promise;
        const pixel = canvas
          .getContext('2d')
          ?.getImageData(
            Math.round(viewport.convertToViewportPoint(
              rect[0] + rect[2] / 2,
              rect[1] + rect[3] / 2,
            )[0]),
            Math.round(viewport.convertToViewportPoint(
              rect[0] + rect[2] / 2,
              rect[1] + rect[3] / 2,
            )[1]),
            1,
            1,
          ).data;
        boxPainted =
          !!pixel &&
          pixel[0] <= 32 &&
          pixel[1] <= 32 &&
          pixel[2] <= 32 &&
          pixel[3] > 200;
      } catch {
        boxPainted = false;
      }
      await afterTask.destroy();

      // Filled form widget redaction: the field and its value must disappear.
      const formOutcome = await api.importDocuments(root, [config.formPath]);
      const formRecord = formOutcome.imported[0];
      if (!formRecord) {
        throw new Error(
          formOutcome.errors[0] ?? 'The form fixture was not imported.',
        );
      }
      const formSource = new Uint8Array(
        await api.readDocumentBytes(root, formRecord.id),
      );
      const filledDoc = await pdfLib.PDFDocument.load(formSource);
      filledDoc
        .getForm()
        .getTextField('applicant.name')
        .setText('Headless Secret Name');
      const filledBytes = await filledDoc.save();
      const filledTask = pdfjs.getDocument({ data: filledBytes.slice() });
      const filledPdf = await filledTask.promise;
      const filledPlan = identityPlan(1);
      const formSaved = await buildEditedPdfBytes(
        filledPdf,
        filledPlan,
        1,
        true,
        [],
        [],
        [],
        false,
        [
          {
            id: 'headless-redaction-widget',
            entryKey: filledPlan[0].key,
            page: 0,
            rect: [44, 624, 310, 32],
          },
        ],
      );
      await filledTask.destroy();

      const formAfterTask = pdfjs.getDocument({ data: formSaved.slice() });
      const formAfterPdf = await formAfterTask.promise;
      const formWidgets = (
        await (await formAfterPdf.getPage(1)).getAnnotations()
      ).filter((annotation) => annotation.subtype === 'Widget');
      await formAfterTask.destroy();
      const formAfterDoc = await pdfLib.PDFDocument.load(formSaved);
      const fieldNames = formAfterDoc
        .getForm()
        .getFields()
        .map((field) => field.getName());
      const allText = await collectPdfText(formSaved);
      const fieldRemoved = !fieldNames.includes('applicant.name');
      const widgetRemoved = formWidgets.length === 5;
      const secretGone = !allText.includes('Headless Secret Name');

      report.pdfRedaction = {
        textRemoved,
        rawRemoved,
        boxPresent,
        boxPainted,
        fieldRemoved,
        fieldCount: fieldNames.length,
        widgetCount: formWidgets.length,
        widgetRemoved,
        secretGone,
        survived:
          textRemoved &&
          rawRemoved &&
          boxPresent &&
          boxPainted &&
          fieldRemoved &&
          widgetRemoved &&
          secretGone,
      };
    } catch (error) {
      report.pdfRedactionError = describeError(error);
    }
  }

  // Metadata editing, encryption, lossless compression, and certificate
  // signatures through the save pipeline used by the viewer.
  if (config.pdfPath && config.libraryRoot) {
    const root = config.libraryRoot;
    try {
      const { buildEditedPdfBytes, identityPlan } = await import(
        './lib/pdf-pages'
      );
      const { normalizePdfMetadataDate } = await import('./lib/pdf-metadata');
      type PdfMetadata = import('./lib/pdf-metadata').PdfMetadata;
      const {
        ALL_PDF_PERMISSIONS,
        EMPTY_PDF_SECURITY_SETTINGS,
        validatePdfSecurity,
      } = await import('./lib/pdf-security');
      const {
        loadCertificateSigner,
        readPdfSignatures,
        verifyDetachedCms,
      } = await import('./lib/pdf-cert-signatures');
      const { pdfjs } = await import('./lib/pdf');
      const pdfLib = await import('pdf-lib');

      type PdfjsDocument = Awaited<
        ReturnType<typeof pdfjs.getDocument>['promise']
      >;
      const tryOpen = async (
        bytes: Uint8Array,
        password?: string,
      ): Promise<
        | {
            ok: true;
            task: ReturnType<typeof pdfjs.getDocument>;
            document: PdfjsDocument;
          }
        | { ok: false }
      > => {
        const task = pdfjs.getDocument({
          data: bytes.slice(),
          ...(password !== undefined ? { password } : {}),
          verbosity: 0,
        });
        try {
          const document = await task.promise;
          return { ok: true, task, document };
        } catch {
          await task.destroy().catch(() => undefined);
          return { ok: false };
        }
      };      const outcome = await api.importDocuments(root, [config.pdfPath]);
      const record = outcome.imported[0];
      if (!record) {
        throw new Error(
          outcome.errors[0] ?? 'The PDF fixture was not imported.',
        );
      }
      const source = new Uint8Array(
        await api.readDocumentBytes(root, record.id),
      );
      const sourceTask = pdfjs.getDocument({ data: source.slice() });
      const sourcePdf = await sourceTask.promise;
      const plan = identityPlan(sourcePdf.numPages);
      const sourceText = latin1Bytes(source);
      // Metadata: Info dictionary and catalog XMP should both reflect edits.
      const metadata: PdfMetadata = {
        title: 'Harbor & Pine <Report>',
        author: 'Ada Lovelace',
        subject: 'Quarterly "review"',
        keywords: 'harbor, pine, annual',
        creator: 'NookEdit',
        producer: 'NookSuite',
        creationDate: '2026-01-02T03:04',
        modificationDate: '2026-02-03T04:05',
      };
      const metadataBytes = await buildEditedPdfBytes(
        sourcePdf,
        plan,
        sourcePdf.numPages,
        false,
        [],
        [],
        [],
        false,
        [],
        { metadata },
      );      let metadataInfoOk = false;
      let metadataXmpOk = false;
      {
        const opened = await tryOpen(metadataBytes);
        if (opened.ok) {
          const info = (await opened.document.getMetadata()).info as Record<
            string,
            unknown
          >;
          metadataInfoOk =
            info.Title === metadata.title &&
            info.Author === metadata.author &&
            info.Subject === metadata.subject &&
            info.Keywords === metadata.keywords &&
            info.Creator === metadata.creator &&
            info.Producer === metadata.producer &&
            normalizePdfMetadataDate(info.CreationDate) ===
              metadata.creationDate &&
            normalizePdfMetadataDate(info.ModDate) === metadata.modificationDate;
          await opened.task.destroy();
        }
        const loaded = await pdfLib.PDFDocument.load(metadataBytes, {
          updateMetadata: false,
        });
        const entry = loaded.catalog.get(pdfLib.PDFName.of('Metadata'));
        const stream =
          entry instanceof pdfLib.PDFRef
            ? loaded.context.lookup(entry)
            : entry;
        const xmp = stream ? await decodedPdfStreamText(stream) : null;
        metadataXmpOk =
          !!xmp &&
          xmp.includes('Harbor &amp; Pine &lt;Report&gt;') &&
          xmp.includes('<pdf:Keywords>harbor, pine, annual</pdf:Keywords>') &&
          xmp.includes('<xmp:CreateDate>2026-01-02T03:04:00Z</xmp:CreateDate>') &&
          xmp.includes('<xmp:ModifyDate>2026-02-03T04:05:00Z</xmp:ModifyDate>');
      }      // Encryption: protect, reject a wrong password, apply permissions, keep
      // and remove protection when editing an encrypted source, re-protect with
      // a new password/algorithm, and allow owner-only protection.
      const protect = {
        ...EMPTY_PDF_SECURITY_SETTINGS,
        mode: 'protect' as const,
        userPassword: 'harbor-user',
        ownerPassword: 'harbor-owner',
        algorithm: 'AES-256' as const,
        permissions: {
          ...ALL_PDF_PERMISSIONS,
          copying: false,
          modifying: false,
        },
      };
      let encryptOk = false;
      let keepOk = false;
      let removeOk = false;
      let changeOk = false;
      let ownerOnlyOk = false;
      if (validatePdfSecurity(protect) === null) {
        const encryptedBytes = await buildEditedPdfBytes(
          sourcePdf,
          plan,
          sourcePdf.numPages,
          false,
          [],
          [],
          [],
          false,
          [],
          { security: protect },
        );
        const hasEncrypt = latin1Bytes(encryptedBytes).includes('/Encrypt');        const wrong = await tryOpen(encryptedBytes, 'wrong-password');        const opened = await tryOpen(encryptedBytes, 'harbor-user');
        let permissionsOk = false;
        let pagesOk = false;
        if (opened.ok) {
          const permissions = await opened.document.getPermissions();
          permissionsOk =
            permissions !== null &&
            permissions.has(4) &&
            permissions.has(1024) &&
            !permissions.has(8) &&
            !permissions.has(16);
          pagesOk = opened.document.numPages === sourcePdf.numPages;
          const encryptedPlan = identityPlan(opened.document.numPages);

          const keptBytes = await buildEditedPdfBytes(
            opened.document,
            encryptedPlan,
            opened.document.numPages,
            false,
            [],
            [],
            [],
            false,
            [],
            {
              security: null,
              sourcePassword: 'harbor-user',
              metadata,
            },
          );
          const removedBytes = await buildEditedPdfBytes(
            opened.document,
            encryptedPlan,
            opened.document.numPages,
            false,
            [],
            [],
            [],
            false,
            [],
            {
              security: { ...EMPTY_PDF_SECURITY_SETTINGS, mode: 'remove' },
              sourcePassword: 'harbor-user',
            },
          );
          const changedBytes = await buildEditedPdfBytes(
            opened.document,
            encryptedPlan,
            opened.document.numPages,
            false,
            [],
            [],
            [],
            false,
            [],
            {
              security: {
                ...protect,
                userPassword: 'new-user',
                ownerPassword: 'new-owner',
                algorithm: 'AES-128',
              },
              sourcePassword: 'harbor-user',
              metadata,
            },
          );
          await opened.task.destroy();

          const kept = await tryOpen(keptBytes, 'harbor-user');
          if (kept.ok) {
            const keptInfo = (await kept.document.getMetadata()).info as Record<
              string,
              unknown
            >;
            keepOk =
              kept.document.numPages === sourcePdf.numPages &&
              keptInfo.Title === metadata.title;
            await kept.task.destroy();
          }

          const removed = await tryOpen(removedBytes);
          if (removed.ok) {
            removeOk =
              removed.document.numPages === sourcePdf.numPages &&
              (await removed.document.getPermissions()) === null;
            await removed.task.destroy();
          }

          const changed = await tryOpen(changedBytes, 'new-user');
          if (changed.ok) {
            const changedInfo = (await changed.document.getMetadata())
              .info as Record<string, unknown>;
            changeOk =
              changed.document.numPages === sourcePdf.numPages &&
              changedInfo.Title === metadata.title &&
              (await changed.document.getPermissions()) !== null;
            await changed.task.destroy();
          }
        }
        encryptOk =
          hasEncrypt && !wrong.ok && permissionsOk && pagesOk;

        const ownerBytes = await buildEditedPdfBytes(
          sourcePdf,
          plan,
          sourcePdf.numPages,
          false,
          [],
          [],
          [],
          false,
          [],
          {
            security: {
              ...protect,
              userPassword: '',
              ownerPassword: 'owner-only',
            },
          },
        );
        const owner = await tryOpen(ownerBytes, '');
        if (owner.ok) {
          ownerOnlyOk =
            owner.document.numPages === sourcePdf.numPages &&
            latin1Bytes(ownerBytes).includes('/Encrypt');
          await owner.task.destroy();
        }
      }      // Compression: an uncompressed synthetic document should shrink while
      // keeping its text readable.
      let compressionOk = false;
      {
        const synthetic = await pdfLib.PDFDocument.create();
        const syntheticPage = synthetic.addPage([612, 792]);
        for (let index = 0; index < 240; index += 1) {
          syntheticPage.drawText(
            `Repeated line ${index % 12} with extra words to make the page stream long enough to compress.`,
            { x: 20, y: 760 - (index % 60) * 12, size: 8 },
          );
        }
        const syntheticBytes = await synthetic.save({
          useObjectStreams: false,
        });
        const syntheticTask = pdfjs.getDocument({
          data: syntheticBytes.slice(),
        });
        const syntheticPdf = await syntheticTask.promise;
        const syntheticPlan = identityPlan(syntheticPdf.numPages);
        const compressedBytes = await buildEditedPdfBytes(
          syntheticPdf,
          syntheticPlan,
          syntheticPdf.numPages,
          false,
          [],
          [],
          [],
          false,
          [],
          { compression: true },
        );
        await syntheticTask.destroy();
        const compressed = await tryOpen(compressedBytes);
        let textOk = false;
        if (compressed.ok) {
          const content = await (
            await compressed.document.getPage(1)
          ).getTextContent();
          textOk = content.items.some(
            (item) =>
              'str' in item && item.str.includes('Repeated line'),
          );
          await compressed.task.destroy();
        }
        compressionOk =
          compressedBytes.length < syntheticBytes.length && textOk;
      }      // Certificate signatures: sign a PDF with a self-signed RSA key, read it
      // back through pdf.js, rebuild the signed byte spans from ByteRange, and
      // verify the detached CMS. Also parse a PKCS#12 bundle and reject mixing
      // encryption with signing in one save.
      let signatureOk = false;
      let pkcs12Ok = false;
      let combinedRejected = false;
      {
        const forgeModule = (await import('node-forge')) as unknown as {
          default?: unknown;
        } & Record<string, unknown>;
        const forge = (forgeModule.default ?? forgeModule) as {
          pki: Record<string, any>;
          pkcs12: Record<string, any>;
          md: Record<string, any>;
          asn1: Record<string, any>;
          util: Record<string, any>;
        };
        const keys = forge.pki.rsa.generateKeyPair({
          bits: 1024,
          workers: 0,
        });
        const certificate = forge.pki.createCertificate();
        certificate.publicKey = keys.publicKey;
        certificate.serialNumber = '01AB';
        certificate.validity.notBefore = new Date(Date.now() - 86_400_000);
        certificate.validity.notAfter = new Date(
          Date.now() + 365 * 86_400_000,
        );
        const attributes = [
          { name: 'commonName', value: 'Harbor Pine Signer' },
          { name: 'organizationName', value: 'NookSuite Test' },
        ];
        certificate.setSubject(attributes);
        certificate.setIssuer(attributes);
        certificate.sign(keys.privateKey, forge.md.sha256.create());        const certificatePem =
          forge.pki.certificateToPem(certificate);
        const privateKeyPem = forge.pki.privateKeyToPem(keys.privateKey);
        const signer = await loadCertificateSigner({
          kind: 'pem',
          certificatePem,
          privateKeyPem,
        });
        const request = {
          id: 'headless-certificate',
          entryKey: plan[0].key,
          rect: [36, 36, 220, 64] as [number, number, number, number],
          reason: 'Headless approval',
          location: 'Harbor',
          signer,
        };
        const signedBytes = await buildEditedPdfBytes(
          sourcePdf,
          plan,
          sourcePdf.numPages,
          false,
          [],
          [],
          [],
          false,
          [],
          { certificateSignatures: [request] },
        );        const opened = await tryOpen(signedBytes);        if (opened.ok) {          const rawSignatures = (await opened.document.getSignatures()) as
            | Array<{
                id: string;
                signerName?: string;
                coversWholeDocument?: boolean;
              }>
            | null;
          const summaries = await readPdfSignatures(opened.document);
          const first = rawSignatures?.[0];
          const signatureData = first
            ? ((await opened.document.getSignatureData(first.id)) as {
                pkcs7?: Uint8Array;
              } | null)
            : null;
          const signedText = latin1Bytes(signedBytes);
          const rangeMatch = /\/ByteRange\s*\[([^\]]+)\]/.exec(signedText);
          const rangeValues = rangeMatch?.[1]
            .trim()
            .split(/\s+/)
            .map(Number);
          let valid = false;
          if (
            signatureData?.pkcs7 &&
            rangeValues?.length === 4 &&
            rangeValues[0] === 0 &&
            rangeValues[2] < signedBytes.length
          ) {
            const [start, firstLength, secondStart] = rangeValues;
            const signedContent = new Uint8Array(
              firstLength + (signedBytes.length - secondStart),
            );
            signedContent.set(
              signedBytes.subarray(start, start + firstLength),
              0,
            );
            signedContent.set(
              signedBytes.subarray(secondStart),
              firstLength,
            );
            const verified = await verifyDetachedCms(
              signatureData.pkcs7,
              signedContent,
            );
            valid =
              verified.valid &&
              verified.signerName === 'Harbor Pine Signer';
          }
          signatureOk =
            !!first &&
            first.coversWholeDocument === true &&
            first.signerName === 'Harbor Pine Signer' &&
            summaries.length === 1 &&
            summaries[0].coversWholeDocument &&
            summaries[0].signerName === 'Harbor Pine Signer' &&
            valid;
          await opened.task.destroy();
        }        const p12 = forge.pkcs12.toPkcs12Asn1(
          keys.privateKey,
          [certificate],
          'headless-p12',
          { algorithm: '3des' },
        );
        const der = forge.asn1.toDer(p12).getBytes() as string;
        const p12Bytes = new Uint8Array(der.length);
        for (let index = 0; index < der.length; index += 1) {
          p12Bytes[index] = der.charCodeAt(index) & 0xff;
        }
        const p12Signer = await loadCertificateSigner({
          kind: 'pkcs12',
          data: p12Bytes,
          passphrase: 'headless-p12',
        });
        pkcs12Ok = p12Signer.name === 'Harbor Pine Signer';

        try {
          await buildEditedPdfBytes(
            sourcePdf,
            plan,
            sourcePdf.numPages,
            false,
            [],
            [],
            [],
            false,
            [],
            {
              security: protect,
              certificateSignatures: [request],
            },
          );
        } catch (error) {
          combinedRejected = /cannot be combined/i.test(describeError(error));
        }
      }      await sourceTask.destroy();

      const metadataOk = metadataInfoOk && metadataXmpOk;
      const signaturePassed = signatureOk && pkcs12Ok && combinedRejected;
      report.pdfSecurity = {
        metadataOk,
        metadataInfoOk,
        metadataXmpOk,
        encryptOk,
        keepOk,
        removeOk,
        changeOk,
        ownerOnlyOk,
        compressionOk,
        signatureOk,
        pkcs12Ok,
        combinedRejected,
        sourceEncrypted: sourceText.includes('/Encrypt'),
        survived:
          metadataOk &&
          encryptOk &&
          keepOk &&
          removeOk &&
          changeOk &&
          ownerOnlyOk &&
          compressionOk &&
          signaturePassed,
      };
    } catch (error) {
      report.pdfSecurityError = describeError(error);
    }
  }

  // Exercise the unified undo/redo stack and document search helpers used by
  // read/edit mode, inline typing, and searching edited text.
  if (config.pdfPath && config.libraryRoot) {
    const root = config.libraryRoot;

    try {
      const outcome = await api.importDocuments(root, [config.pdfPath]);
      const record = outcome.imported[0];
      if (!record) {
        throw new Error(outcome.errors[0] ?? 'The PDF fixture was not imported.');
      }

      const {
        EMPTY_ANNOTATION_EDITOR_STATE,
        EMPTY_PDF_HISTORY,
        recordPdfHistory,
        redoPdfHistory,
        undoPdfHistory,
      } = await import('./lib/pdf-history');
      const {
        findTextMatches,
        searchLines,
        searchPdfText,
      } = await import('./lib/pdf-search');
      const { identityPlan, planReducer } = await import('./lib/pdf-pages');
      const { applyTextEdits, readPageText } = await import('./lib/pdf-text');
      const { pdfjs } = await import('./lib/pdf');

      const bytes = new Uint8Array(
        await api.readDocumentBytes(root, record.id),
      );
      const task = pdfjs.getDocument({ data: bytes.slice() });
      const pdf = await task.promise;
      const plan = identityPlan(pdf.numPages);

      const pageLines = await readPageText(await pdf.getPage(1));
      const sourceLine = pageLines.find((line) =>
        line.text.includes('Line 1:'),
      );
      if (!sourceLine) {
        throw new Error('The PDF fixture has no editable first text line.');
      }

      const edit = {
        id: 'headless-search-edit',
        lineKey: sourceLine.key,
        entryKey: plan[0].key,
        page: 0,
        rect: sourceLine.rect,
        baseline: sourceLine.baseline,
        size: sourceLine.size,
        width: sourceLine.width,
        before: sourceLine.text,
        text: 'Headless searchable replacement',
        color: '#111111',
        background: '#ffffff',
      };

      type Snapshot = import('./lib/pdf-history').PdfEditorSnapshot;
      type History = import('./lib/pdf-history').PdfHistory;
      const { EMPTY_PDF_METADATA } = await import('./lib/pdf-metadata');
      const { EMPTY_PDF_SECURITY_SETTINGS } = await import('./lib/pdf-security');

      const base: Snapshot = {
        plan,
        formValues: {},
        annotations: EMPTY_ANNOTATION_EDITOR_STATE,
        textEdits: [],
        redactions: [],
        metadata: { ...EMPTY_PDF_METADATA },
        security: {
          ...EMPTY_PDF_SECURITY_SETTINGS,
          permissions: { ...EMPTY_PDF_SECURITY_SETTINGS.permissions },
        },
        compression: false,
        certificateSignatures: [],
      };
      const rotatedPlan = planReducer(
        { plan, history: [] },
        { type: 'rotate', index: 0, delta: 90 },
      ).plan;
      const rotated: Snapshot = { ...base, plan: rotatedPlan };
      const formed: Snapshot = {
        ...rotated,
        formValues: { 'field-1': 'Ada Lovelace' },
      };
      const annotated: Snapshot = {
        ...formed,
        annotations: {
          ...EMPTY_ANNOTATION_EDITOR_STATE,
          savedEdits: { 'annotation-1': 'Edited comment' },
        },
      };
      const edited: Snapshot = { ...annotated, textEdits: [edit] };

      // Record page, form, annotation, and text states on one stack.
      let history: History = EMPTY_PDF_HISTORY;
      history = recordPdfHistory(history, base, null, 1000);
      history = recordPdfHistory(history, rotated, null, 2000);
      history = recordPdfHistory(history, formed, null, 3000);
      history = recordPdfHistory(history, annotated, null, 4000);

      // Same-tag changes inside the window collapse; a different tag does not.
      let coalescedHistory = recordPdfHistory(
        EMPTY_PDF_HISTORY,
        base,
        null,
        100,
      );
      coalescedHistory = recordPdfHistory(
        coalescedHistory,
        rotated,
        'edit:annotation-1',
        1000,
      );
      coalescedHistory = recordPdfHistory(
        coalescedHistory,
        formed,
        'edit:annotation-1',
        1800,
      );
      const coalesced = coalescedHistory.past.length === 2;
      const separateTag =
        recordPdfHistory(coalescedHistory, annotated, 'edit:other', 1900).past
          .length === 3;

      let current: Snapshot = edited;
      const undone: Snapshot[] = [];
      for (let index = 0; index < 4; index += 1) {
        const step = undoPdfHistory(history, current);
        if (!step) throw new Error('The unified undo stack ran out early.');
        history = step.history;
        current = step.snapshot;
        undone.push(current);
      }
      const unifiedUndo =
        undone[0].textEdits.length === 0 &&
        undone[0].annotations.savedEdits['annotation-1'] === 'Edited comment' &&
        undone[1].formValues['field-1'] === 'Ada Lovelace' &&
        Object.keys(undone[1].annotations.savedEdits).length === 0 &&
        undone[2].plan[0].rotation === 90 &&
        undone[2].formValues['field-1'] === undefined &&
        undone[3].plan[0].rotation === 0 &&
        undone[3].plan === plan;
      const undoExhausted = undoPdfHistory(history, current) === null;

      const redone: Snapshot[] = [];
      for (let index = 0; index < 4; index += 1) {
        const step = redoPdfHistory(history, current, 5000 + index);
        if (!step) throw new Error('The unified redo stack ran out early.');
        history = step.history;
        current = step.snapshot;
        redone.push(current);
      }
      const unifiedRedo =
        redone[3] === edited &&
        redone[3].textEdits.length === 1 &&
        history.past.length === 4 &&
        history.future.length === 0;

      // Recording after an undo drops the redo branch.
      const undoneOnce = undoPdfHistory(history, current);
      if (!undoneOnce) throw new Error('Undo after redo returned nothing.');
      const branched = recordPdfHistory(
        undoneOnce.history,
        formed,
        null,
        9000,
      );
      const redoCleared = branched.future.length === 0;

      const replaced = planReducer(
        { plan: rotatedPlan, history: [] },
        { type: 'replace', plan },
      );
      const planReplace = replaced.plan === plan;

      // Search the real fixture, including an unsaved edit and a moved page.
      const baseline = await searchPdfText(pdf, plan, [], 'line 1:');
      const hitsPage = baseline[0];
      const baselineOk =
        baseline.length === plan.length &&
        baseline.every(
          (hit, index) =>
            hit.planIndex === index &&
            hit.page === index &&
            hit.entryKey === plan[index].key,
        ) &&
        !!hitsPage &&
        hitsPage.matchStart === 0 &&
        hitsPage.matchLength === 'Line 1:'.length &&
        hitsPage.rect[2] > 0 &&
        hitsPage.rect[0] >= sourceLine.rect[0] - 0.01 &&
        hitsPage.rect[0] + hitsPage.rect[2] <=
          sourceLine.rect[0] + sourceLine.rect[2] + 0.01;

      const capped = await searchPdfText(pdf, plan, [], 'quick', 5);
      const emptyHits = await searchPdfText(pdf, plan, [], '   ');
      const repeated = findTextMatches('Alpha alpha ALPHA', 'alpha');
      const searchLimit =
        capped.length === 5 &&
        emptyHits.length === 0 &&
        repeated.join(',') === '0,6,12';

      const editedLines = applyTextEdits(pageLines, [edit]);
      const target = {
        planIndex: 0,
        page: 0,
        entryKey: plan[0].key,
      };
      const pageAfterEdit = searchLines(editedLines, 'Line 1:', target);
      const pageReplacement = searchLines(
        editedLines,
        'searchable replacement',
        target,
      );
      const searchEdits =
        pageAfterEdit.length === 0 &&
        pageReplacement.length === 1 &&
        pageReplacement[0].lineKey === edit.lineKey &&
        pageReplacement[0].matchStart === edit.text.indexOf(
          'searchable replacement',
        );

      const replacementHits = await searchPdfText(
        pdf,
        plan,
        [edit],
        'searchable replacement',
      );
      const moved = planReducer(
        { plan, history: [] },
        { type: 'move', index: 0, delta: plan.length - 1 },
      );
      const lastIndex = moved.plan.length - 1;
      const movedEdit = {
        ...edit,
        entryKey: moved.plan[lastIndex].key,
      };
      const movedHits = await searchPdfText(
        pdf,
        moved.plan,
        [movedEdit],
        'searchable replacement',
      );
      const searchPlan =
        replacementHits.length === 1 &&
        replacementHits[0].planIndex === 0 &&
        replacementHits[0].entryKey === plan[0].key &&
        movedHits.length === 1 &&
        movedHits[0].planIndex === lastIndex &&
        movedHits[0].page === 0 &&
        movedHits[0].entryKey === moved.plan[lastIndex].key;

      await task.destroy();

      report.pdfEditing = {
        unifiedUndo,
        unifiedRedo,
        undoExhausted,
        coalesced,
        separateTag,
        redoCleared,
        planReplace,
        baselineOk,
        searchLimit,
        searchEdits,
        searchPlan,
      };
    } catch (error) {
      report.pdfEditingError = describeError(error);
    }
  }

  // Split a fixture into two parts, import one through the raw-bytes command,
  // then merge the parts back and count pages with pdf.js.
  if (config.pdfPath && config.libraryRoot) {
    const root = config.libraryRoot;

    try {
      const outcome = await api.importDocuments(root, [config.pdfPath]);
      const record = outcome.imported[0];
      if (!record) {
        throw new Error(outcome.errors[0] ?? 'The PDF fixture was not imported.');
      }

      const bytes = new Uint8Array(await api.readDocumentBytes(root, record.id));
      const {
        extractPdfPages,
        mergePdfBytes,
        mergePdfParts,
        parsePageRangeList,
        splitPdfBytes,
      } = await import('./lib/pdf-compose');
      const { pdfjs } = await import('./lib/pdf');

      const countPages = async (data: Uint8Array) => {
        const task = pdfjs.getDocument({ data: data.slice() });
        const document = await task.promise;
        const pages = document.numPages;
        await task.destroy();
        return pages;
      };

      const readTexts = async (data: Uint8Array) => {
        const task = pdfjs.getDocument({ data: data.slice() });
        const document = await task.promise;
        const texts: string[] = [];
        for (let number = 1; number <= document.numPages; number += 1) {
          const page = await document.getPage(number);
          const content = await page.getTextContent();
          texts.push(
            content.items
              .map((item) => ('str' in item ? item.str : ''))
              .join(' '),
          );
        }
        await task.destroy();
        return texts;
      };

      const hasPage = (text: string, number: number) =>
        new RegExp(`page ${number}(?!\\d)`).test(text);

      const parts = await splitPdfBytes(bytes, [
        { from: 0, to: 0 },
        { from: 1, to: 2 },
      ]);
      const merged = await mergePdfBytes(parts.map((part) => part.bytes));

      const parsed = parsePageRangeList('3, 1-2', 100);
      let invalidRejected = false;
      try {
        parsePageRangeList('1, nope', 100);
      } catch {
        invalidRejected = true;
      }
      const rangeListOk =
        parsed.length === 3 &&
        parsed[0] === 2 &&
        parsed[1] === 0 &&
        parsed[2] === 1 &&
        invalidRejected;

      const extracted = await extractPdfPages(bytes, parsed);
      const extractedTexts = await readTexts(extracted);
      const extractOrderOk =
        extractedTexts.length === 3 &&
        hasPage(extractedTexts[0], 3) &&
        hasPage(extractedTexts[1], 1) &&
        hasPage(extractedTexts[2], 2);

      const orderedMerge = await mergePdfParts([
        { bytes: parts[0].bytes, indices: [0] },
        { bytes: parts[1].bytes, indices: [1, 0] },
      ]);
      const orderedTexts = await readTexts(orderedMerge);
      const mergeOrderOk =
        orderedTexts.length === 3 &&
        hasPage(orderedTexts[0], 1) &&
        hasPage(orderedTexts[1], 3) &&
        hasPage(orderedTexts[2], 2);

      const imported = await api.importBytes(
        root,
        'headless split.pdf',
        'application/pdf',
        parts[0].bytes,
      );
      const importedBytes = new Uint8Array(
        await api.readDocumentBytes(root, imported.id),
      );

      report.pdfCompose = {
        splitParts: parts.length,
        firstPages: await countPages(parts[0].bytes),
        secondPages: await countPages(parts[1].bytes),
        mergedPages: await countPages(merged),
        importedName: imported.name,
        importedMediaType: imported.mediaType,
        importedSize: imported.size,
        importedMatches:
          importedBytes.byteLength === parts[0].bytes.byteLength &&
          importedBytes.every((value, index) => value === parts[0].bytes[index]),
        rangeListOk,
        extractOrderOk,
        mergeOrderOk,
      };
    } catch (error) {
      report.pdfComposeError = describeError(error);
    }
  }

  // Check the format registry and the HTML sandbox without opening a document.
  // The registry is pure data, so this catches an extension or media type that
  // would otherwise fall through to the "no preview" branch.
  try {
    const { FORMATS, documentFormat } = await import('./lib/documents');
    const { HTML_PREVIEW_CSP, sandboxHtml } = await import('./lib/html');

    const record = (name: string, mediaType = 'application/octet-stream') => ({
      id: 'doc_formatcheck',
      name,
      mediaType,
      size: 0,
      path: 'documents/doc_formatcheck',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    const typescript = documentFormat(record('view.tsx'));
    const html = documentFormat(record('page.html'));
    const docx = documentFormat(
      record(
        'report.docx',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ),
    );
    const odt = documentFormat(record('notes.odt'));
    const xlsx = documentFormat(record('book.xlsx'));
    const textFallback = documentFormat(record('notes.unknown', 'text/plain'));
    const headSource = '<html><head><title>t</title></head><body>x</body></html>';
    const fragmentSource = '<p>hello</p>';
    const refreshSource =
      '<head><meta http-equiv="refresh" content="0;url=https://example.com"></head><body>x</body>';
    const baseSource = '<base href="https://example.com/"><p>x</p>';
    const headSandbox = sandboxHtml(headSource);
    const fragmentSandbox = sandboxHtml(fragmentSource);
    const refreshSandbox = sandboxHtml(refreshSource);
    const baseSandbox = sandboxHtml(baseSource);

    // A sandboxed srcdoc iframe must not run scripts. postMessage would reach
    // the parent if the script executed, even without same-origin access.
    const scriptRan = await new Promise<boolean>((resolve) => {
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', '');
      frame.style.display = 'none';

      const onMessage = (event: MessageEvent) => {
        if (event.data === 'sandbox-ran') resolve(true);
      };
      window.addEventListener('message', onMessage);

      frame.srcdoc = sandboxHtml(
        '<script>parent.postMessage("sandbox-ran", "*")</script>',
      );
      document.body.append(frame);

      window.setTimeout(() => {
        window.removeEventListener('message', onMessage);
        frame.remove();
        resolve(false);
      }, 150);
    });

    report.formats = {
      count: FORMATS.length,
      typescript: typescript.id,
      typescriptLanguage: typescript.language,
      typescriptEditable: typescript.editable,
      htmlPreview: html.preview,
      docxPreview: docx.preview,
      docxOffice: docx.office,
      odtPreview: odt.preview,
      odtOffice: odt.office,
      xlsxPreview: xlsx.preview,
      xlsxOffice: xlsx.office,
      textFallback: textFallback.id,
      csp: HTML_PREVIEW_CSP,
      sandboxHasCsp: headSandbox.includes(HTML_PREVIEW_CSP),
      sandboxInjectsHead:
        headSandbox.indexOf('<meta charset') < headSandbox.indexOf('<title>'),
      sandboxWrapsFragment:
        fragmentSandbox.startsWith('<!doctype html>') &&
        fragmentSandbox.includes('<p>hello</p>'),
      sandboxStripsRefresh: !refreshSandbox.includes('https://example.com'),
      sandboxStripsBase: !baseSandbox.toLowerCase().includes('<base'),
      sandboxCspNavigation:
        HTML_PREVIEW_CSP.includes("form-action 'none'") &&
        HTML_PREVIEW_CSP.includes("base-uri 'none'"),
      sandboxScriptBlocked: !scriptRan,
    };
  } catch (error) {
    report.formatsError = describeError(error);
  }

  // Exercise the library workspace's pure filtering, searching, and sorting
  // rules without needing a real library on disk.
  try {
    const records = [
      {
        id: 'doc_notes',
        name: 'Notes.md',
        mediaType: 'text/markdown',
        size: 30,
        path: 'Notes.md',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
      },
      {
        id: 'doc_report',
        name: 'Report.pdf',
        mediaType: 'application/pdf',
        size: 200,
        path: 'Report.pdf',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-03T00:00:00.000Z',
      },
      {
        id: 'doc_photo',
        name: 'Photo.png',
        mediaType: 'image/png',
        size: 100,
        path: 'Photo.png',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'doc_budget',
        name: 'Budget.xlsx',
        mediaType:
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        size: 400,
        path: 'Budget.xlsx',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-04T00:00:00.000Z',
      },
      {
        id: 'doc_data',
        name: 'Data.csv',
        mediaType: 'text/csv',
        size: 20,
        path: 'Data.csv',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2025-12-31T00:00:00.000Z',
      },
    ];

    const names = (
      state: Parameters<typeof selectLibraryRecords>[1],
    ) => selectLibraryRecords(records, state).map((record) => record.name);

    report.libraryView = {
      textFilter: names({ query: '', filter: 'text', sort: 'name' }),
      pdfFilter: names({ query: '', filter: 'pdf', sort: 'name' }),
      imageFilter: names({ query: '', filter: 'image', sort: 'name' }),
      officeFilter: names({ query: '', filter: 'office', sort: 'name' }),
      nameSort: names({ query: '', filter: 'all', sort: 'name' }),
      sizeSort: names({ query: '', filter: 'all', sort: 'size' }),
      updatedSort: names({ query: '', filter: 'all', sort: 'updated' }),
      searchByName: names({ query: 'budget', filter: 'all', sort: 'name' }),
      searchByType: names({ query: 'pdf', filter: 'all', sort: 'name' }),
      pdfMatchesImageFilter: matchesLibraryFilter(records[1], 'image'),
      pdfMatchesTypeQuery: matchesLibraryQuery(records[1], 'application/pdf'),
    };
  } catch (error) {
    report.libraryViewError = describeError(error);
  }

  // Check the keyboard helpers against real DOM controls. The shortcut
  // listeners rely on these to stay out of text fields and open dialogs.
  try {
    const textInput = document.createElement('input');
    textInput.type = 'text';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    const button = document.createElement('button');
    const select = document.createElement('select');
    const editable = document.createElement('div');
    editable.contentEditable = 'true';

    for (const element of [textInput, checkbox, button, select, editable]) {
      document.body.appendChild(element);
    }

    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');

    const keyboard = {
      textInput: isTypingTarget(textInput),
      checkbox: isTypingTarget(checkbox),
      button: isTypingTarget(button),
      select: isTypingTarget(select),
      editable: isTypingTarget(editable),
      noDialog: hasOpenDialog(),
      withDialog: false,
    };

    document.body.appendChild(dialog);
    keyboard.withDialog = hasOpenDialog();

    dialog.remove();
    for (const element of [textInput, checkbox, button, select, editable]) {
      element.remove();
    }

    report.keyboard = keyboard;
  } catch (error) {
    report.keyboardError = describeError(error);
  }

  // Parse a quoted CSV sample and a couple of delimiter variants. The table
  // view is read-only, so this is the layer that has to preserve fields.
  try {
    const { columnLabel, delimiterLabel, parseDelimited } = await import(
      './lib/csv'
    );

    const sample =
      'name,note\n"Ada, Lovelace","said ""hi""\nnext line"\nBob,ok\n';
    const parsed = parseDelimited(sample);
    const semicolon = parseDelimited('a;b;c\n1;2;3\n');
    const tabbed = parseDelimited('a\tb\n1\t2\n');
    const trailing = parseDelimited('a,b\n');
    const empty = parseDelimited('');
    const spaced = parseDelimited('a, "b,c"\n');

    report.csv = {
      delimiter: parsed.delimiter,
      delimiterLabel: delimiterLabel(parsed.delimiter),
      rows: parsed.rowCount,
      columns: parsed.columnCount,
      quotedComma: parsed.rows[1]?.[0] === 'Ada, Lovelace',
      escapedQuote: parsed.rows[1]?.[1] === 'said "hi"\nnext line',
      lastCell: parsed.rows[2]?.[1] === 'ok',
      trailingNewlineRows: trailing.rowCount,
      semicolon: semicolon.delimiter === ';' && semicolon.columnCount === 3,
      tab: tabbed.delimiter === '\t' && tabbed.columnCount === 2,
      spacedQuote:
        spaced.columnCount === 2 && spaced.rows[0]?.[1]?.trim() === 'b,c',
      emptyRows: empty.rowCount,
      columnLabels: [columnLabel(0), columnLabel(25), columnLabel(26), columnLabel(701)],
    };
  } catch (error) {
    report.csvError = describeError(error);
  }

  // Rotate and flip a generated image through the same canvas helpers the
  // viewer uses, and check the output format mapping.
  try {
    const {
      drawTransformed,
      encodeCanvas,
      imageOutputFor,
      withExtension,
    } = await import('./lib/image');

    const source = document.createElement('canvas');
    source.width = 40;
    source.height = 20;
    const context = source.getContext('2d');
    if (!context) throw new Error('Could not create a source canvas.');
    context.fillStyle = '#3a7bd5';
    context.fillRect(0, 0, source.width, source.height);

    const blob = await new Promise<Blob | null>((resolve) => {
      source.toBlob(resolve, 'image/png');
    });
    if (!blob) throw new Error('Could not encode the source image.');

    const url = URL.createObjectURL(blob);
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const next = new Image();
      next.onload = () => resolve(next);
      next.onerror = () => reject(new Error('Could not load the source image.'));
      next.src = url;
    });

    const rotated = drawTransformed(
      image,
      { rotation: 90, flipX: false, flipY: false },
      'image/png',
    );
    const flipped = drawTransformed(
      image,
      { rotation: 0, flipX: true, flipY: false },
      'image/png',
    );
    const bytes = await encodeCanvas(rotated, 'image/png');
    URL.revokeObjectURL(url);

    report.images = {
      source: `${image.naturalWidth}x${image.naturalHeight}`,
      rotated: `${rotated.width}x${rotated.height}`,
      flipped: `${flipped.width}x${flipped.height}`,
      encodedBytes: bytes.byteLength,
      pngExtension: imageOutputFor('image/png').extension,
      gifExtension: imageOutputFor('image/gif').extension,
      renamed: withExtension('photo.old.gif', 'png'),
    };
  } catch (error) {
    report.imagesError = describeError(error);
  }

  // Render the generated DOCX, ODT, and XLSX fixtures with the same lazy
  // parsers the preview uses. The fixtures are plain zip containers served from
  // the app bundle, so this checks extraction, XML walking, and HTML escaping.
  try {
    const {
      MAX_OFFICE_UNCOMPRESSED_BYTES,
      readOfficeZip,
      renderOfficeHtml,
    } = await import('./lib/office');
    const { renderSpreadsheet } = await import('./lib/spreadsheet');
    const { zipSync } = await import('fflate');

    const load = async (name: string) => {
      const response = await fetch(`/fixtures/${name}`);
      if (!response.ok) throw new Error(`Could not load ${name}.`);
      return new Uint8Array(await response.arrayBuffer());
    };

    const docx = await renderOfficeHtml('docx', await load('office-sample.docx'));
    const odt = await renderOfficeHtml('odt', await load('office-sample.odt'));
    const xlsx = await renderSpreadsheet(await load('office-sample.xlsx'));

    // A tiny zip that expands past the budget must be refused before Mammoth or
    // the sheet reader sees it.
    let zipBombRejected = false;
    try {
      const bomb = zipSync({
        'content.xml': new Uint8Array(MAX_OFFICE_UNCOMPRESSED_BYTES + 1),
      });
      await readOfficeZip(bomb, 'test archive');
    } catch (error) {
      zipBombRejected = describeError(error).includes('preview limit');
    }

    const sheet = xlsx.sheets[0];
    const sheetHtml = sheet?.html ?? '';

    report.office = {
      docxHasText: docx.html.includes('Hello from a DOCX file.'),
      docxHasTable: docx.html.includes('<table'),
      docxWarnings: docx.warnings.length,
      odtHasText: odt.html.includes('Hello from an ODT file.'),
      odtHasList: odt.html.includes('<li>'),
      odtHasTable: odt.html.includes('<table>'),
      odtWarnings: odt.warnings.length,
      sheetCount: xlsx.sheets.length,
      sheetNames: xlsx.sheets.map((view) => view.name),
      rows: sheet?.rowCount ?? 0,
      columns: sheet?.columnCount ?? 0,
      sharedString: sheetHtml.includes('Alpha'),
      inlineString: sheetHtml.includes('Inline'),
      boolean: sheetHtml.includes('TRUE'),
      date: sheetHtml.includes('2024-01-15'),
      merged: sheetHtml.includes('colspan="3"'),
      secondSheet: xlsx.sheets[1]?.html.includes('Second sheet') ?? false,
      truncated: sheet?.truncated ?? false,
      zipBombRejected,
      xlsxWarnings: xlsx.warnings.length,
    };
  } catch (error) {
    report.officeError = describeError(error);
  }

  report.finishedAt = new Date().toISOString();
  await invoke('save_report', {
    path: config.reportPath,
    body: JSON.stringify(report, null, 2),
  });
  await invoke('quit_app');
}
