// Runs the checks inside a real Tauri/WebView2 window without a human
// clicking. The app reads NOOKEDIT_HEADLESS_REPORT on launch, renders the PDF
// benchmark, exercises the library (import/rename/edit/export/reopen), reads
// documents back over IPC, imports and renders a PDF, writes JSON, and exits.
//
// Usage:
//   node scripts/run-headless.mjs                  # uses release build if present
//   node scripts/run-headless.mjs --debug          # force the debug build
//   node scripts/run-headless.mjs --skip-library   # PDF benchmark only
//
// Build first with: npm run tauri build

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const targetDir = path.join(here, '..', 'src-tauri', 'target');

const forceDebug = process.argv.includes('--debug');
const skipLibrary =
  process.argv.includes('--skip-library') || process.argv.includes('--skip-fs');
const timeoutMs = 180_000;

function findExecutable() {
  const candidates = forceDebug
    ? [path.join(targetDir, 'debug', 'nookedit.exe')]
    : [
        path.join(targetDir, 'release', 'nookedit.exe'),
        path.join(targetDir, 'debug', 'nookedit.exe'),
      ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }

  throw new Error(
    `No NookEdit executable found. Build it first:\n  npm run tauri build\nLooked in:\n  ${candidates.join('\n  ')}`,
  );
}

const exe = findExecutable();
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nookedit-headless-'));
const reportPath = path.join(workDir, `report-${stamp}.json`);
const libraryRoot = path.join(workDir, 'library');
const pdfPath = path.join(here, '..', 'public', 'fixtures', '100-pages.pdf');
const formPath = path.join(here, '..', 'public', 'fixtures', 'form-sample.pdf');

if (!skipLibrary) fs.mkdirSync(libraryRoot, { recursive: true });

console.log(`Running ${exe}`);
console.log(`Report: ${reportPath}`);

const env = { ...process.env, NOOKEDIT_HEADLESS_REPORT: reportPath };
if (!skipLibrary) {
  env.NOOKEDIT_HEADLESS_LIBRARY_ROOT = libraryRoot;
  if (fs.existsSync(pdfPath)) env.NOOKEDIT_HEADLESS_PDF_PATH = pdfPath;
  if (fs.existsSync(formPath)) env.NOOKEDIT_HEADLESS_FORM_PATH = formPath;
}

const child = spawn(exe, [], { env, stdio: 'inherit' });

const deadline = Date.now() + timeoutMs;
let exited = false;
child.on('exit', () => {
  exited = true;
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

while (!fs.existsSync(reportPath)) {
  if (exited) {
    throw new Error('The app exited without writing a report. Run it with --debug and watch the console.');
  }
  if (Date.now() > deadline) {
    child.kill();
    throw new Error(`Timed out after ${timeoutMs / 1000}s waiting for the report.`);
  }
  await sleep(250);
}

// Let the app flush and quit on its own before we read the file.
await sleep(500);

const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
console.log('\n--- report ---');
console.log(JSON.stringify(report, null, 2));

if (report.pdf) {
  const { pages, firstPageMs, totalMs, msPerPage, pagesPerSecond, heapMb } = report.pdf;
  console.log('\n--- summary ---');
  console.log(
    `${pages} pages · first page ${firstPageMs.toFixed(0)} ms · total ${totalMs.toFixed(0)} ms · ` +
      `${msPerPage.toFixed(1)} ms/page · ${pagesPerSecond.toFixed(1)} pages/sec · ` +
      `heap ${heapMb == null ? 'n/a' : `${heapMb.toFixed(1)} MB`}`,
  );
}

if (!skipLibrary && report.library) {
  const {
    libraryId,
    importedName,
    renamedName,
    recordCount,
    reopenedCount,
    persisted,
    textEncoding,
    textLineEnding,
    textMixedLineEndings,
    textFinalNewline,
    textRoundTrip,
  } = report.library;
  console.log(
    `library check: ${libraryId} imported=${JSON.stringify(importedName)} ` +
      `renamed=${JSON.stringify(renamedName)} records=${recordCount} ` +
      `reopened=${reopenedCount} persisted=${persisted}`,
  );
  console.log(
    `text fidelity: encoding=${textEncoding} endings=${textLineEnding} ` +
      `mixed=${textMixedLineEndings} finalNewline=${textFinalNewline} ` +
      `roundTrip=${textRoundTrip}`,
  );

  if (!textRoundTrip) {
    process.exitCode = 1;
    console.error('text fidelity check failed');
  }
}

if (report.ipc) {
  const {
    readMatches,
    encoding,
    lineEnding,
    isArrayBuffer,
    byteLength,
    savedSize,
    saveMatches,
    savedEncoding,
    savedLineEnding,
  } = report.ipc;
  console.log(
    `ipc check: readMatches=${readMatches} encoding=${encoding} endings=${lineEnding} ` +
      `arrayBuffer=${isArrayBuffer} bytes=${byteLength} savedSize=${savedSize} ` +
      `saveMatches=${saveMatches} savedEncoding=${savedEncoding} ` +
      `savedLineEnding=${savedLineEnding}`,
  );

  if (!readMatches || !saveMatches) {
    process.exitCode = 1;
    console.error('text ipc check failed');
  }
}

if (report.drafts) {
  const { saved, listed, removed } = report.drafts;
  console.log(`draft check: saved=${saved} listed=${listed} removed=${removed}`);

  if (!saved || !listed || !removed) {
    process.exitCode = 1;
    console.error('draft check failed');
  }
}

if (report.draftsError) {
  process.exitCode = 1;
  console.error(`draft check error: ${report.draftsError}`);
}

if (report.savedSignatures) {
  const { saved, listed, removed } = report.savedSignatures;
  console.log(
    `saved signature check: saved=${saved} listed=${listed} removed=${removed}`,
  );

  if (!saved || !listed || !removed) {
    process.exitCode = 1;
    console.error('saved signature check failed');
  }
}

if (report.savedSignaturesError) {
  process.exitCode = 1;
  console.error(
    `saved signature check error: ${report.savedSignaturesError}`,
  );
}

if (report.formats) {
  const {
    count,
    typescript,
    typescriptLanguage,
    typescriptEditable,
    htmlPreview,
    docxPreview,
    docxOffice,
    odtPreview,
    odtOffice,
    xlsxPreview,
    xlsxOffice,
    textFallback,
    sandboxHasCsp,
    sandboxInjectsHead,
    sandboxWrapsFragment,
    sandboxStripsRefresh,
    sandboxStripsBase,
    sandboxCspNavigation,
    sandboxScriptBlocked,
  } = report.formats;
  console.log(
    `format check: formats=${count} tsx=${typescript}/${typescriptLanguage} ` +
      `editable=${typescriptEditable} html=${htmlPreview} ` +
      `docx=${docxPreview}/${docxOffice} odt=${odtPreview}/${odtOffice} ` +
      `xlsx=${xlsxPreview}/${xlsxOffice} ` +
      `textFallback=${textFallback} sandboxCsp=${sandboxHasCsp} ` +
      `sandboxHead=${sandboxInjectsHead} sandboxFragment=${sandboxWrapsFragment} ` +
      `sandboxRefresh=${sandboxStripsRefresh} sandboxBase=${sandboxStripsBase} ` +
      `sandboxNav=${sandboxCspNavigation} ` +
      `sandboxScriptBlocked=${sandboxScriptBlocked}`,
  );

  if (
    typescript !== 'typescript' ||
    typescriptLanguage !== 'typescript' ||
    !typescriptEditable ||
    htmlPreview !== 'html' ||
    docxPreview !== 'office' ||
    docxOffice !== 'docx' ||
    odtPreview !== 'office' ||
    odtOffice !== 'odt' ||
    xlsxPreview !== 'office' ||
    xlsxOffice !== 'xlsx' ||
    textFallback !== 'plaintext' ||
    !sandboxHasCsp ||
    !sandboxInjectsHead ||
    !sandboxWrapsFragment ||
    !sandboxStripsRefresh ||
    !sandboxStripsBase ||
    !sandboxCspNavigation ||
    !sandboxScriptBlocked
  ) {
    process.exitCode = 1;
    console.error('format check failed');
  }
}

if (report.formatsError) {
  process.exitCode = 1;
  console.error(`format check error: ${report.formatsError}`);
}

if (report.csv) {
  const {
    delimiter,
    delimiterLabel,
    rows,
    columns,
    quotedComma,
    escapedQuote,
    lastCell,
    trailingNewlineRows,
    semicolon,
    tab,
    spacedQuote,
    emptyRows,
    columnLabels,
  } = report.csv;
  console.log(
    `csv check: delimiter=${JSON.stringify(delimiter)}/${delimiterLabel} ` +
      `rows=${rows} columns=${columns} quotedComma=${quotedComma} ` +
      `escapedQuote=${escapedQuote} lastCell=${lastCell} ` +
      `trailing=${trailingNewlineRows} semicolon=${semicolon} tab=${tab} ` +
      `spacedQuote=${spacedQuote} emptyRows=${emptyRows} ` +
      `labels=${columnLabels.join(',')}`,
  );

  if (
    delimiter !== ',' ||
    delimiterLabel !== 'Comma' ||
    rows !== 3 ||
    columns !== 2 ||
    !quotedComma ||
    !escapedQuote ||
    !lastCell ||
    trailingNewlineRows !== 1 ||
    !semicolon ||
    !tab ||
    !spacedQuote ||
    emptyRows !== 0 ||
    columnLabels.join(',') !== 'A,Z,AA,ZZ'
  ) {
    process.exitCode = 1;
    console.error('csv check failed');
  }
}

if (report.csvError) {
  process.exitCode = 1;
  console.error(`csv check error: ${report.csvError}`);
}

if (report.images) {
  const {
    source,
    rotated,
    flipped,
    encodedBytes,
    pngExtension,
    gifExtension,
    renamed,
  } = report.images;
  console.log(
    `image check: source=${source} rotated=${rotated} flipped=${flipped} ` +
      `bytes=${encodedBytes} png=${pngExtension} gif=${gifExtension} ` +
      `renamed=${renamed}`,
  );

  if (
    source !== '40x20' ||
    rotated !== '20x40' ||
    flipped !== '40x20' ||
    encodedBytes <= 0 ||
    pngExtension !== 'png' ||
    gifExtension !== 'png' ||
    renamed !== 'photo.old.png'
  ) {
    process.exitCode = 1;
    console.error('image check failed');
  }
}

if (report.imagesError) {
  process.exitCode = 1;
  console.error(`image check error: ${report.imagesError}`);
}

if (report.office) {
  const {
    docxHasText,
    docxHasTable,
    docxWarnings,
    odtHasText,
    odtHasList,
    odtHasTable,
    odtWarnings,
    sheetCount,
    sheetNames,
    rows,
    columns,
    sharedString,
    inlineString,
    boolean,
    date,
    merged,
    secondSheet,
    truncated,
    zipBombRejected,
    xlsxWarnings,
  } = report.office;
  console.log(
    `office check: docx=${docxHasText}/${docxHasTable}/${docxWarnings} ` +
      `odt=${odtHasText}/${odtHasList}/${odtHasTable}/${odtWarnings} ` +
      `sheets=${sheetCount} names=${sheetNames.join(',')} ` +
      `rows=${rows} columns=${columns} shared=${sharedString} ` +
      `inline=${inlineString} bool=${boolean} date=${date} ` +
      `merged=${merged} second=${secondSheet} truncated=${truncated} ` +
      `zipBomb=${zipBombRejected} xlsxWarnings=${xlsxWarnings}`,
  );

  if (
    !docxHasText ||
    !docxHasTable ||
    !odtHasText ||
    !odtHasList ||
    !odtHasTable ||
    sheetCount !== 2 ||
    sheetNames.join(',') !== 'Data,Notes' ||
    rows !== 4 ||
    columns !== 3 ||
    !sharedString ||
    !inlineString ||
    !boolean ||
    !date ||
    !merged ||
    !secondSheet ||
    truncated ||
    !zipBombRejected
  ) {
    process.exitCode = 1;
    console.error('office check failed');
  }
}

if (report.officeError) {
  process.exitCode = 1;
  console.error(`office check error: ${report.officeError}`);
}

if (report.keyboard) {
  const { textInput, checkbox, button, select, editable, noDialog, withDialog } =
    report.keyboard;
  console.log(
    `keyboard check: text=${textInput} checkbox=${checkbox} button=${button} ` +
      `select=${select} editable=${editable} ` +
      `noDialog=${noDialog} withDialog=${withDialog}`,
  );

  if (
    !textInput ||
    checkbox ||
    button ||
    !select ||
    !editable ||
    noDialog ||
    !withDialog
  ) {
    process.exitCode = 1;
    console.error('keyboard target check failed');
  }
}

if (report.keyboardError) {
  process.exitCode = 1;
  console.error(`keyboard check error: ${report.keyboardError}`);
}

if (report.pdfViewer) {
  const { name, pages, width, height, byteLength } = report.pdfViewer;
  console.log(
    `pdf viewer: ${JSON.stringify(name)} pages=${pages} page1=${width}x${height} ` +
      `bytes=${byteLength}`,
  );
}

if (report.pdfPageOps) {
  const {
    plannedPages,
    pagesAfterRemove,
    pagesAfterUndo,
    savedPages,
    rotations,
    sizesMatch,
    orderMatches,
  } = report.pdfPageOps;
  console.log(
    `pdf page ops: plan=${plannedPages} remove=${pagesAfterRemove} undo=${pagesAfterUndo} ` +
      `savedPages=${savedPages} rotations=[${rotations.join(',')}] ` +
      `sizesMatch=${sizesMatch} orderMatches=${orderMatches}`,
  );

  if (!sizesMatch || !orderMatches) {
    process.exitCode = 1;
    console.error('pdf page operations check failed');
  }
}

if (report.pdfPageOpsError) {
  process.exitCode = 1;
  console.error(`pdf page ops error: ${report.pdfPageOpsError}`);
}

if (report.pdfInserts) {
  const {
    pages,
    sizes,
    rotations,
    orderOk,
    imagePainted,
    insertUndo,
    allInsertOk,
  } = report.pdfInserts;
  console.log(
    `pdf inserts: pages=${pages} sizes=[${sizes.join(',')}] ` +
      `rotations=[${rotations.join(',')}] order=${orderOk} ` +
      `image=${imagePainted} undo=${insertUndo} allInserts=${allInsertOk}`,
  );

  if (!orderOk || !imagePainted || !insertUndo || !allInsertOk) {
    process.exitCode = 1;
    console.error('pdf insert check failed');
  }
}

if (report.pdfInsertsError) {
  process.exitCode = 1;
  console.error(`pdf inserts error: ${report.pdfInsertsError}`);
}

if (report.pdfForms) {
  const {
    fieldCount,
    values,
    widgetGeometry,
    widgetSummary,
    formSaved,
    rotationAfterPageEdit,
    insertedWithForm,
    fieldsAfterPageEdit,
    annotationWithForm,
    formSurvived,
  } = report.pdfForms;
  console.log(
    `pdf forms: fields=${fieldCount} widgets=${widgetSummary.join(',')} ` +
      `geometry=${widgetGeometry} values=${JSON.stringify(values)} ` +
      `saved=${formSaved} rotation=${rotationAfterPageEdit} ` +
      `inserted=${insertedWithForm} fieldsAfterPageEdit=${fieldsAfterPageEdit} ` +
      `annotationWithForm=${annotationWithForm} survived=${formSurvived}`,
  );

  if (
    !formSaved ||
    !formSurvived ||
    !widgetGeometry ||
    !insertedWithForm ||
    rotationAfterPageEdit !== 90
  ) {
    process.exitCode = 1;
    console.error('pdf form check failed');
  }
}

if (report.pdfFormsError) {
  process.exitCode = 1;
  console.error(`pdf forms error: ${report.pdfFormsError}`);
}

if (report.pdfAnnotations) {
  const {
    savedCount,
    savedKinds,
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
    rotationAfterMove,
    editedCount,
    noteFollowedPage,
    originalFollowedPage,
    highlightFollowedPage,
    changedCount,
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
    annotationsSurvived,
  } = report.pdfAnnotations;
  console.log(
    `pdf annotations: saved=${savedCount} kinds=${JSON.stringify(savedKinds)} ` +
      `note=${noteSaved} highlight=${highlightSaved} markup=${markupSaved} ` +
      `markupComment=${strikeoutCommentSaved} ink=${inkSaved} ` +
      `text=${textSaved} textSize=${textSizeSaved} ` +
      `draftMoved=${noteDraftMoved}/${strikeoutDraftMoved} ` +
      `draftResized=${squigglyDraftResized} ` +
      `edited=${editedCount} rotation=${rotationAfterMove} ` +
      `noteFollowed=${noteFollowedPage} originalFollowed=${originalFollowedPage} ` +
      `highlightFollowed=${highlightFollowedPage} ` +
      `changed=${changedCount} noteEdited=${noteEdited} ` +
      `underlineDeleted=${underlineDeleted} highlightKept=${highlightKept} ` +
      `strikeoutEdited=${strikeoutEdited} inkEdited=${inkEdited} ` +
      `textEdited=${textEdited} ` +
      `savedMoved=${noteMoved}/${strikeoutMoved}/${inkMoved} ` +
      `savedResized=${highlightResized}/${textResized} ` +
      `textSizeEdited=${textSizeEdited} ` +
      `survived=${annotationsSurvived}`,
  );

  if (
    !annotationsSurvived ||
    !markupSaved ||
    !strikeoutCommentSaved ||
    !inkSaved ||
    !textSaved ||
    !textSizeSaved ||
    !noteDraftMoved ||
    !strikeoutDraftMoved ||
    !squigglyDraftResized ||
    !noteEdited ||
    !underlineDeleted ||
    !highlightKept ||
    !strikeoutEdited ||
    !noteMoved ||
    !strikeoutMoved ||
    !highlightResized ||
    !inkEdited ||
    !inkMoved ||
    !textEdited ||
    !textResized ||
    !textSizeEdited
  ) {
    process.exitCode = 1;
    console.error('pdf annotation check failed');
  }
}

if (report.pdfAnnotationsError) {
  console.error(`pdf annotations error: ${report.pdfAnnotationsError}`);
}

if (report.pdfSignatures) {
  const {
    typedSaved,
    imageSaved,
    markerIdsOk,
    visibleStamps,
    markerStamps,
    flattened,
    typedMoved,
    typedRecolored,
    typedDateChanged,
    imageResized,
    imageDeleted,
    typedSurvivedDelete,
    markersCleaned,
    signatureFlattened,
    signaturesSurvived,
  } = report.pdfSignatures;
  console.log(
    `pdf signatures: typed=${typedSaved} image=${imageSaved} ` +
      `markers=${markerIdsOk} stamps=${visibleStamps}/${markerStamps} ` +
      `flattened=${flattened?.annotationsRemoved}/${flattened?.typedTextPainted}/` +
      `${flattened?.imagePainted}/${flattened?.libraryStillEditable} ` +
      `edited=${typedMoved}/${typedRecolored}/${typedDateChanged}/${imageResized} ` +
      `deleted=${imageDeleted} typedKept=${typedSurvivedDelete} ` +
      `markersCleaned=${markersCleaned} flatten=${signatureFlattened} ` +
      `survived=${signaturesSurvived}`,
  );

  if (
    !typedSaved ||
    !imageSaved ||
    !markerIdsOk ||
    !flattened?.annotationsRemoved ||
    !flattened?.typedTextPainted ||
    !flattened?.imagePainted ||
    !flattened?.libraryStillEditable ||
    !typedMoved ||
    !typedRecolored ||
    !typedDateChanged ||
    !imageResized ||
    !imageDeleted ||
    !typedSurvivedDelete ||
    !markersCleaned ||
    !signatureFlattened ||
    !signaturesSurvived
  ) {
    process.exitCode = 1;
    console.error('pdf signature check failed');
  }
}

if (report.pdfSignaturesError) {
  process.exitCode = 1;
  console.error(`pdf signatures error: ${report.pdfSignaturesError}`);
}

if (report.pdfTextEdits) {
  const {
    lineCount,
    lineFound,
    markerSaved,
    replacementInPageText,
    originalHidden,
    noDuplicate,
    reEdited,
    markerUpdated,
    followedPage,
    survived,
  } = report.pdfTextEdits;
  console.log(
    `pdf text edits: lines=${lineCount} found=${lineFound} marker=${markerSaved} ` +
      `inText=${replacementInPageText} originalHidden=${originalHidden} ` +
      `noDuplicate=${noDuplicate} reEdited=${reEdited} ` +
      `markerUpdated=${markerUpdated} followed=${followedPage} ` +
      `survived=${survived}`,
  );

  if (
    !survived ||
    !lineFound ||
    !markerSaved ||
    !replacementInPageText ||
    !originalHidden ||
    !noDuplicate ||
    !reEdited ||
    !markerUpdated ||
    !followedPage
  ) {
    process.exitCode = 1;
    console.error('pdf text edit check failed');
  }
}

if (report.pdfTextEditsError) {
  process.exitCode = 1;
  console.error(`pdf text edits error: ${report.pdfTextEditsError}`);
}

if (report.pdfRedaction) {
  const {
    textRemoved,
    rawRemoved,
    boxPresent,
    boxPainted,
    fieldRemoved,
    widgetRemoved,
    secretGone,
    survived,
  } = report.pdfRedaction;
  console.log(
    `pdf redaction: text=${textRemoved} raw=${rawRemoved} ` +
      `box=${boxPresent}/${boxPainted} field=${fieldRemoved} ` +
      `widget=${widgetRemoved} secretGone=${secretGone} survived=${survived}`,
  );
  if (
    !textRemoved ||
    !rawRemoved ||
    !boxPresent ||
    !boxPainted ||
    !fieldRemoved ||
    !widgetRemoved ||
    !secretGone ||
    !survived
  ) {
    process.exitCode = 1;
    console.error('pdf redaction check failed');
  }
}

if (report.pdfRedactionError) {
  process.exitCode = 1;
  console.error(`pdf redaction error: ${report.pdfRedactionError}`);
}

if (report.pdfSecurity) {
  const {
    metadataOk,
    encryptOk,
    keepOk,
    removeOk,
    changeOk,
    ownerOnlyOk,
    compressionOk,
    signatureOk,
    pkcs12Ok,
    combinedRejected,
    survived,
  } = report.pdfSecurity;
  console.log(
    `pdf security: metadata=${metadataOk} encrypt=${encryptOk} ` +
      `keep=${keepOk} remove=${removeOk} change=${changeOk} ` +
      `ownerOnly=${ownerOnlyOk} compression=${compressionOk} ` +
      `signature=${signatureOk} pkcs12=${pkcs12Ok} ` +
      `combinedRejected=${combinedRejected} survived=${survived}`,
  );
  if (
    !metadataOk ||
    !encryptOk ||
    !keepOk ||
    !removeOk ||
    !changeOk ||
    !ownerOnlyOk ||
    !compressionOk ||
    !signatureOk ||
    !pkcs12Ok ||
    !combinedRejected ||
    !survived
  ) {
    process.exitCode = 1;
    console.error('pdf security check failed');
  }
}

if (report.pdfSecurityError) {
  process.exitCode = 1;
  console.error(`pdf security error: ${report.pdfSecurityError}`);
}

if (report.pdfEditing) {
  const {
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
  } = report.pdfEditing;
  console.log(
    `pdf editing: undo=${unifiedUndo}/${undoExhausted} redo=${unifiedRedo} ` +
      `coalesced=${coalesced} separate=${separateTag} redoCleared=${redoCleared} ` +
      `planReplace=${planReplace} search=${baselineOk}/${searchLimit}/` +
      `${searchEdits}/${searchPlan}`,
  );

  if (
    !unifiedUndo ||
    !unifiedRedo ||
    !undoExhausted ||
    !coalesced ||
    !separateTag ||
    !redoCleared ||
    !planReplace ||
    !baselineOk ||
    !searchLimit ||
    !searchEdits ||
    !searchPlan
  ) {
    process.exitCode = 1;
    console.error('pdf editing check failed');
  }
}

if (report.pdfEditingError) {
  process.exitCode = 1;
  console.error(`pdf editing error: ${report.pdfEditingError}`);
}

if (report.pdfCompose) {
  const {
    splitParts,
    firstPages,
    secondPages,
    mergedPages,
    importedName,
    importedMediaType,
    importedSize,
    importedMatches,
    rangeListOk,
    extractOrderOk,
    mergeOrderOk,
  } = report.pdfCompose;
  console.log(
    `pdf compose: parts=${splitParts} first=${firstPages} second=${secondPages} ` +
      `merged=${mergedPages} imported=${JSON.stringify(importedName)} ` +
      `type=${importedMediaType} size=${importedSize} matches=${importedMatches} ` +
      `ranges=${rangeListOk} extract=${extractOrderOk} order=${mergeOrderOk}`,
  );

  if (
    splitParts !== 2 ||
    firstPages !== 1 ||
    secondPages !== 2 ||
    mergedPages !== 3 ||
    importedMediaType !== 'application/pdf' ||
    !importedMatches ||
    !rangeListOk ||
    !extractOrderOk ||
    !mergeOrderOk
  ) {
    process.exitCode = 1;
    console.error('pdf compose check failed');
  }
}

if (report.pdfComposeError) {
  process.exitCode = 1;
  console.error(`pdf compose error: ${report.pdfComposeError}`);
}

if (report.ipcError) {
  process.exitCode = 1;
  console.error(`ipc error: ${report.ipcError}`);
}
if (report.pdfViewerError) {
  process.exitCode = 1;
  console.error(`pdf viewer error: ${report.pdfViewerError}`);
}
if (report.pdfPageOpsError) {
  process.exitCode = 1;
  console.error(`pdf page ops error: ${report.pdfPageOpsError}`);
}
if (report.pdfAnnotationsError) {
  process.exitCode = 1;
  console.error(`pdf annotations error: ${report.pdfAnnotationsError}`);
}
if (report.pdfSignaturesError) {
  process.exitCode = 1;
  console.error(`pdf signatures error: ${report.pdfSignaturesError}`);
}
if (report.pdfTextEditsError) {
  process.exitCode = 1;
  console.error(`pdf text edits error: ${report.pdfTextEditsError}`);
}
if (report.pdfSecurityError) {
  process.exitCode = 1;
  console.error(`pdf security error: ${report.pdfSecurityError}`);
}
if (report.pdfEditingError) {
  process.exitCode = 1;
  console.error(`pdf editing error: ${report.pdfEditingError}`);
}

console.log(`\nTemp workspace: ${workDir}`);
