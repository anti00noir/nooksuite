import { useCallback, useEffect, useRef, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ask, save as saveFile } from '@tauri-apps/plugin-dialog';

import { ConfirmDialog } from './ConfirmDialog';
import { CsvTable } from './CsvTable';
import { HtmlPreview } from './HtmlPreview';
import { ImagePreview, type ImagePreviewHandle } from './ImagePreview';
import { MarkdownPreview } from './MarkdownPreview';
import { OfficePreview } from './OfficePreview';
import { PdfViewer, type PdfViewerHandle } from './PdfViewer';
import { TextEditor } from './TextEditor';
import {
  api,
  type DocumentRecord,
  type Draft,
  type LineEnding,
  type TextDocument,
  type TextEncoding,
} from './lib/api';
import {
  documentFormat,
  exportFilters,
  wordCount,
} from './lib/documents';
import { describeError } from './lib/errors';
import { formatDate, formatDateTime, formatSize } from './lib/format';
import {
  ENCODING_LABELS,
  ENCODING_OPTIONS,
  LINE_ENDING_LABELS,
  LINE_ENDING_OPTIONS,
} from './lib/text';

type Props = {
  root: string;
  libraryId: string;
  record: DocumentRecord;
  onBack: () => void;
  onRecordUpdated: (record: DocumentRecord) => void;
  onLibraryChanged: () => Promise<void>;
};

export function DocumentView({
  root,
  libraryId,
  record,
  onBack,
  onRecordUpdated,
  onLibraryChanged,
}: Props) {
  const format = documentFormat(record);
  const editable = format.editable;
  const canSave = editable || format.preview === 'pdf';
  const hasPreview =
    format.preview === 'markdown' ||
    format.preview === 'html' ||
    format.preview === 'csv';

  const pdfRef = useRef<PdfViewerHandle>(null);
  const imageRef = useRef<ImagePreviewHandle>(null);
  const [pdfDirty, setPdfDirty] = useState(false);
  const [imageDirty, setImageDirty] = useState(false);
  const [content, setContent] = useState('');
  const [baseline, setBaseline] = useState('');
  const [loading, setLoading] = useState(editable);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState(format.preview === 'csv');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmReopen, setConfirmReopen] = useState(false);
  const [encoding, setEncoding] = useState<TextEncoding>('utf8');
  const [detectedEncoding, setDetectedEncoding] =
    useState<TextEncoding>('utf8');
  const [lineEnding, setLineEnding] = useState<LineEnding>('lf');
  const [savedLineEnding, setSavedLineEnding] = useState<LineEnding>('lf');
  const [mixedLineEndings, setMixedLineEndings] = useState(false);
  const [lossy, setLossy] = useState(false);
  const [editorKey, setEditorKey] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [draftBase, setDraftBase] = useState<{
    updatedAt: string;
    size: number;
  } | null>(null);
  const saving = useRef(false);

  const previewLabel =
    format.preview === 'csv'
      ? preview
        ? 'Raw'
        : 'Table'
      : format.preview === 'html'
        ? preview
          ? 'Source'
          : 'Preview'
        : preview
          ? 'Write'
          : 'Preview';

  const metadataChanged =
    encoding !== detectedEncoding || lineEnding !== savedLineEnding;

  const dirty = editable
    ? !loading && (content !== baseline || metadataChanged)
    : format.preview === 'pdf'
      ? pdfDirty
      : format.preview === 'image'
        ? imageDirty
        : false;

  const draftConflict = draft
    ? draft.baseUpdatedAt !== record.updatedAt || draft.baseSize !== record.size
    : false;

  const conflict = draftBase
    ? draftBase.updatedAt !== record.updatedAt || draftBase.size !== record.size
    : false;

  // The close handler is registered once per document, so it reads the latest
  // buffer through this ref instead of re-subscribing on every keystroke.
  const latest = useRef({
    dirty,
    editable,
    content,
    encoding,
    lineEnding,
    draft,
  });

  useEffect(() => {
    latest.current = {
      dirty,
      editable,
      content,
      encoding,
      lineEnding,
      draft,
    };
  });

  const applyDocument = useCallback((next: TextDocument) => {
    setContent(next.text);
    setBaseline(next.text);
    setEncoding(next.encoding);
    setDetectedEncoding(next.encoding);
    setLineEnding(next.lineEnding);
    setSavedLineEnding(next.lineEnding);
    setMixedLineEndings(next.mixedLineEndings);
    setLossy(next.lossy);
    // The editor reads `value` once on mount, so a reopen has to remount it.
    setEditorKey((key) => key + 1);
  }, []);

  useEffect(() => {
    if (!editable) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setError(null);

    void api
      .readTextDocument(root, record.id)
      .then(async (document) => {
        if (cancelled) return;
        applyDocument(document);

        // A draft that matches the file exactly is just leftover bookkeeping.
        try {
          const saved = await api.readDraft(libraryId, record.id);
          if (cancelled || !saved) return;

          if (
            saved.text === document.text &&
            saved.encoding === document.encoding &&
            saved.lineEnding === document.lineEnding
          ) {
            await api.removeDraft(libraryId, record.id);
            return;
          }

          setDraft(saved);
        } catch (cause) {
          if (!cancelled) setError(describeError(cause));
        }
      })
      .catch((cause) => {
        if (!cancelled) setLoadError(describeError(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [root, libraryId, record.id, editable, applyDocument]);

  useEffect(() => {
    if (!notice) return;

    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Autosave a draft while the buffer is dirty. Debounced so typing does not
  // write on every keystroke; the close handler flushes immediately.
  useEffect(() => {
    if (!editable || loading || !dirty || draft) return;

    const timer = window.setTimeout(() => {
      void api
        .saveDraft({
          libraryId,
          documentId: record.id,
          documentName: record.name,
          text: content,
          encoding,
          lineEnding,
          baseUpdatedAt: draftBase?.updatedAt ?? record.updatedAt,
          baseSize: draftBase?.size ?? record.size,
          savedAt: new Date().toISOString(),
        })
        .catch((cause) => setError(describeError(cause)));
    }, 750);

    return () => window.clearTimeout(timer);
  }, [
    editable,
    loading,
    dirty,
    draft,
    draftBase,
    libraryId,
    record.id,
    record.name,
    record.updatedAt,
    record.size,
    content,
    encoding,
    lineEnding,
  ]);

  const flushDraft = useCallback(async () => {
    const current = latest.current;
    if (!current.editable || !current.dirty || current.draft) return;

    await api.saveDraft({
      libraryId,
      documentId: record.id,
      documentName: record.name,
      text: current.content,
      encoding: current.encoding,
      lineEnding: current.lineEnding,
      baseUpdatedAt: draftBase?.updatedAt ?? record.updatedAt,
      baseSize: draftBase?.size ?? record.size,
      savedAt: new Date().toISOString(),
    });
  }, [
    libraryId,
    record.id,
    record.name,
    record.updatedAt,
    record.size,
    draftBase,
  ]);

  // Guard the native window. The draft is written before the prompt, so even
  // a crash or a forced close leaves the latest buffer recoverable.
  useEffect(() => {
    if (!isTauri()) return;

    const appWindow = getCurrentWindow();
    let unlisten: (() => void) | undefined;
    let disposed = false;

    void appWindow
      .onCloseRequested(async (event) => {
        const current = latest.current;
        if (!current.dirty) return;

        event.preventDefault();

        if (current.editable) {
          try {
            await flushDraft();
          } catch (cause) {
            setError(describeError(cause));
          }
        }

        let close = false;

        try {
          close = await ask(
            current.editable
              ? 'You have unsaved changes. A draft is kept so you can recover them next time. Close anyway?'
              : 'You have unsaved changes. Close anyway?',
            {
              title: 'Close NookEdit?',
              kind: 'warning',
              okLabel: 'Close',
              cancelLabel: 'Cancel',
            },
          );
        } catch (cause) {
          setError(describeError(cause));
        }

        if (close) await appWindow.destroy();
      })
      .then((off) => {
        if (disposed) off();
        else unlisten = off;
      })
      .catch((cause) => setError(describeError(cause)));

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [flushDraft]);

  // Browser fallback for development, where there is no native window API.
  useEffect(() => {
    if (!dirty || isTauri()) return;

    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }

    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const save = useCallback(async () => {
    if (busy) return false;

    if (format.preview === 'pdf') {
      if (!pdfDirty) return false;

      setBusy(true);
      setError(null);
      setNotice(null);

      try {
        const saved = (await pdfRef.current?.save()) ?? false;
        if (saved) setNotice('Saved.');
        return saved;
      } finally {
        setBusy(false);
      }
    }

    if (
      !editable ||
      loading ||
      saving.current ||
      (content === baseline && !metadataChanged)
    ) {
      return false;
    }

    if (lossy) {
      setError(
        'This file could not be decoded cleanly. Reopen it with the correct encoding, or use Save as UTF-8.',
      );
      return false;
    }

    saving.current = true;
    setBusy(true);
    setError(null);

    try {
      const updated = await api.saveTextDocument(
        root,
        record.id,
        content,
        encoding,
        lineEnding,
      );
      setBaseline(content);
      setDetectedEncoding(encoding);
      setSavedLineEnding(lineEnding);
      setMixedLineEndings(false);
      setDraft(null);
      setDraftBase(null);
      onRecordUpdated(updated);

      // The saved bytes are now the source of truth.
      try {
        await api.removeDraft(libraryId, record.id);
      } catch {
        // A leftover draft is harmless; the next open discards it if it matches.
      }

      setNotice('Saved.');
      return true;
    } catch (cause) {
      setError(describeError(cause));
      return false;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }, [
    busy,
    format.preview,
    pdfDirty,
    editable,
    loading,
    content,
    baseline,
    metadataChanged,
    lossy,
    encoding,
    lineEnding,
    root,
    libraryId,
    record.id,
    onRecordUpdated,
  ]);

  useEffect(() => {
    if (!canSave) return;

    function onKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void save();
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canSave, save]);

  function onContentChange(next: string) {
    setContent(next);
    // A "Saved." banner left over from the last save would be misleading as
    // soon as the buffer changes again.
    setNotice(null);
  }

  function requestBack() {
    if (dirty) setConfirmDiscard(true);
    else onBack();
  }

  async function reopenWithEncoding() {
    setConfirmReopen(false);
    setBusy(true);
    setError(null);
    setNotice(null);

    try {
      const next = await api.readTextDocumentAs(root, record.id, encoding);

      // Reopening is an explicit choice to start over from the file.
      if (draft) {
        try {
          await api.removeDraft(libraryId, record.id);
        } catch {
          // Ignore a draft that could not be removed.
        }
      }
      setDraft(null);
      setDraftBase(null);
      applyDocument(next);
      setNotice(`Reopened as ${ENCODING_LABELS[encoding]}.`);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  }

  function requestReopen() {
    if (dirty) setConfirmReopen(true);
    else void reopenWithEncoding();
  }

  function restoreDraft() {
    if (!draft) return;

    const changed = draftConflict;
    setContent(draft.text);
    setEncoding(draft.encoding);
    setLineEnding(draft.lineEnding);
    setLossy(false);
    setMixedLineEndings(false);
    // Keep the draft's original base so the conflict warning survives another
    // crash and a later autosave.
    setDraftBase({ updatedAt: draft.baseUpdatedAt, size: draft.baseSize });
    setDraft(null);
    setEditorKey((key) => key + 1);
    setNotice(
      changed
        ? 'Draft restored. The file changed on disk; saving will overwrite it.'
        : 'Draft restored. Save to keep it.',
    );
  }

  async function discardDraft() {
    if (!draft) return;

    try {
      await api.removeDraft(libraryId, record.id);
      setDraft(null);
      setDraftBase(null);
      setNotice('Draft discarded.');
    } catch (cause) {
      setError(describeError(cause));
    }
  }

  // A lossy decode inserted replacement characters. Saving is blocked by
  // default, but the user can explicitly choose to write the buffer as UTF-8.
  async function saveAsUtf8() {
    if (busy || loading || saving.current) return;

    saving.current = true;
    setBusy(true);
    setError(null);

    try {
      const updated = await api.saveTextDocument(
        root,
        record.id,
        content,
        'utf8',
        lineEnding,
      );
      setBaseline(content);
      setEncoding('utf8');
      setDetectedEncoding('utf8');
      setSavedLineEnding(lineEnding);
      setLossy(false);
      setMixedLineEndings(false);
      setDraft(null);
      setDraftBase(null);
      onRecordUpdated(updated);

      try {
        await api.removeDraft(libraryId, record.id);
      } catch {
        // A leftover draft is harmless.
      }

      setNotice('Saved as UTF-8.');
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  async function exportDocument() {
    if (busy || loading) return;

    try {
      const transformedImage =
        format.preview === 'image' && imageRef.current?.isDirty()
          ? imageRef.current
          : null;
      const imageOutput = transformedImage?.output();

      const destination = await saveFile({
        title: 'Export document',
        defaultPath: transformedImage?.outputName() ?? record.name,
        filters: imageOutput
          ? [{ name: imageOutput.label, extensions: [imageOutput.extension] }]
          : exportFilters(format),
      });

      if (typeof destination !== 'string') return;

      setBusy(true);
      setError(null);
      setNotice(null);

      if (transformedImage) {
        const bytes = await transformedImage.buildBytes();
        await api.exportDocumentBytes(destination, bytes);
      } else if (format.preview === 'pdf' && pdfRef.current?.isDirty()) {
        const bytes = await pdfRef.current.buildBytes();
        await api.exportDocumentBytes(destination, bytes);
      } else if (editable) {
        await api.exportTextDocument(
          root,
          record.id,
          destination,
          content,
          encoding,
          lineEnding,
        );
      } else {
        await api.exportDocument(root, record.id, destination, null);
      }
      setNotice(`Exported to ${destination}.`);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="document">
      <header className="doc-header">
        <button type="button" className="ghost back" onClick={requestBack}>
          ← Library
        </button>

        <div className="doc-heading">
          <h1 title={record.name}>
            {record.name}
            {dirty && <span className="dirty-dot" aria-label="Unsaved changes" />}
          </h1>
          <p className="doc-sub">
            {format.label}
            <span aria-hidden="true"> · </span>
            {formatSize(record.size)}
            <span aria-hidden="true"> · </span>
            Updated {formatDate(record.updatedAt)}
          </p>
        </div>

        <div className="doc-header-actions">
          {hasPreview && (
            <button type="button" onClick={() => setPreview((value) => !value)}>
              {previewLabel}
            </button>
          )}
          {canSave && (
            <button
              type="button"
              className="primary"
              onClick={() => void save()}
              disabled={!dirty || busy || lossy}
            >
              {busy ? 'Saving…' : 'Save'}
            </button>
          )}
          <button type="button" onClick={() => void exportDocument()} disabled={busy || loading}>
            Export
          </button>
        </div>
      </header>

      {error && (
        <p className="status error" role="alert">
          {error}
        </p>
      )}
      {notice && <p className="status notice">{notice}</p>}

      {editable ? (
        loading ? (
          <div className="doc-loading">Loading document…</div>
        ) : loadError ? (
          <div className="doc-loading">{loadError}</div>
        ) : (
          <>
            {draft && (
              <div className="draft-banner" role="status">
                <div className="draft-copy">
                  <strong>
                    Unsaved changes from {formatDateTime(draft.savedAt)} are
                    available.
                  </strong>
                  <span>
                    {draftConflict
                      ? ' The file changed on disk after this draft; saving will overwrite it.'
                      : ' Restore them or discard the draft.'}
                  </span>
                </div>
                <div className="draft-actions">
                  <button type="button" className="primary" onClick={restoreDraft}>
                    Restore draft
                  </button>
                  <button type="button" onClick={() => void discardDraft()}>
                    Discard draft
                  </button>
                </div>
              </div>
            )}

            <div className={preview ? 'editor-pane is-hidden' : 'editor-pane'}>
              <TextEditor
                key={`${record.id}:${editorKey}`}
                value={content}
                language={format.language}
                visible={!preview}
                onChange={onContentChange}
                onSave={() => void save()}
              />
            </div>

            {preview && format.preview === 'markdown' && (
              <div className="preview-pane">
                <MarkdownPreview source={content} />
              </div>
            )}
            {preview && format.preview === 'html' && (
              <div className="preview-pane preview-html">
                <HtmlPreview source={content} />
              </div>
            )}
            {preview && format.preview === 'csv' && (
              <CsvTable text={content} />
            )}

            <footer className="doc-footer">
              <span>{wordCount(content)} words</span>
              <span>{content.length} characters</span>
              <span className={dirty ? 'dirty' : undefined}>
                {dirty ? 'Unsaved changes' : 'Saved'}
              </span>

              <span className="footer-meta">
                {ENCODING_LABELS[encoding]} · {LINE_ENDING_LABELS[lineEnding]}
              </span>

              <label className="footer-field">
                Encoding
                <select
                  value={encoding}
                  onChange={(event) =>
                    setEncoding(event.target.value as TextEncoding)
                  }
                  disabled={busy}
                >
                  {ENCODING_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="footer-field">
                Line endings
                <select
                  value={lineEnding}
                  onChange={(event) =>
                    setLineEnding(event.target.value as LineEnding)
                  }
                  disabled={busy}
                >
                  {LINE_ENDING_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>

              {encoding !== detectedEncoding && (
                <button
                  type="button"
                  className="footer-action"
                  onClick={requestReopen}
                  disabled={busy}
                >
                  Reopen with this encoding
                </button>
              )}

              {content.length > 0 && !content.endsWith('\n') && (
                <span className="footer-note">No final newline</span>
              )}
              {record.size > 5 * 1024 * 1024 && (
                <span className="footer-warning">
                  Large file ({formatSize(record.size)}); editing may be slow.
                </span>
              )}
              {mixedLineEndings && (
                <span className="footer-warning">
                  Mixed line endings; saving uses{' '}
                  {LINE_ENDING_LABELS[lineEnding]}.
                </span>
              )}
              {conflict && (
                <span className="footer-warning">
                  This file changed on disk after the draft; saving overwrites
                  it.
                </span>
              )}
              {lossy && (
                <>
                  <span className="footer-warning">
                    Some bytes could not be decoded. Reopen with the correct
                    encoding before saving.
                  </span>
                  <button
                    type="button"
                    className="footer-action"
                    onClick={() => void saveAsUtf8()}
                    disabled={busy}
                  >
                    Save as UTF-8
                  </button>
                </>
              )}
            </footer>
          </>
        )
      ) : format.preview === 'pdf' ? (
        <PdfViewer
          ref={pdfRef}
          root={root}
          record={record}
          onError={setError}
          onDirtyChange={setPdfDirty}
          onRecordUpdated={onRecordUpdated}
          onLibraryChanged={onLibraryChanged}
          onNotice={setNotice}
        />
      ) : format.preview === 'image' ? (
        <ImagePreview
          ref={imageRef}
          root={root}
          record={record}
          onError={setError}
          onDirtyChange={setImageDirty}
        />
      ) : format.preview === 'office' ? (
        <OfficePreview
          root={root}
          record={record}
          kind={format.office ?? 'docx'}
          onError={setError}
        />
      ) : (
        <section className="unsupported">
          <h2>No preview for this file yet</h2>
          <p>
            {record.name} is stored in the library. Editing and preview for this
            format are not implemented; you can still export a copy.
          </p>
          <button type="button" className="primary" onClick={() => void exportDocument()}>
            Export a copy
          </button>
        </section>
      )}

      {confirmDiscard && (
        <ConfirmDialog
          busy={false}
          title="Discard changes?"
          body={`"${record.name}" has unsaved changes. Leaving the editor discards them.`}
          confirmLabel="Discard changes"
          onCancel={() => setConfirmDiscard(false)}
          onConfirm={() => {
            setConfirmDiscard(false);
            if (editable) {
              void api.removeDraft(libraryId, record.id).catch(() => {
                // A leftover draft is harmless; the next open discards it.
              });
            }
            onBack();
          }}
        />
      )}

      {confirmReopen && (
        <ConfirmDialog
          busy={busy}
          title="Reopen with this encoding?"
          body={`Reopening re-reads "${record.name}" from disk as ${ENCODING_LABELS[encoding]}. Unsaved changes will be discarded.`}
          confirmLabel="Reopen"
          onCancel={() => setConfirmReopen(false)}
          onConfirm={() => void reopenWithEncoding()}
        />
      )}
    </main>
  );
}
