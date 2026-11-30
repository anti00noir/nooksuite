import { useCallback, useEffect, useRef, useState } from 'react';
import { save as saveFile } from '@tauri-apps/plugin-dialog';

import { ConfirmDialog } from './ConfirmDialog';
import { ImagePreview } from './ImagePreview';
import { MarkdownPreview } from './MarkdownPreview';
import { PdfViewer, type PdfViewerHandle } from './PdfViewer';
import { TextEditor } from './TextEditor';
import {
  api,
  type DocumentRecord,
  type LineEnding,
  type TextDocument,
  type TextEncoding,
} from './lib/api';
import {
  documentKind,
  exportFilters,
  isTextKind,
  kindLabel,
  wordCount,
} from './lib/documents';
import { describeError } from './lib/errors';
import { formatDate, formatSize } from './lib/format';
import {
  ENCODING_LABELS,
  ENCODING_OPTIONS,
  LINE_ENDING_LABELS,
  LINE_ENDING_OPTIONS,
} from './lib/text';

type Props = {
  root: string;
  record: DocumentRecord;
  onBack: () => void;
  onRecordUpdated: (record: DocumentRecord) => void;
};

export function DocumentView({ root, record, onBack, onRecordUpdated }: Props) {
  const kind = documentKind(record);
  const editable = isTextKind(kind);
  const canSave = editable || kind === 'pdf';

  const pdfRef = useRef<PdfViewerHandle>(null);
  const [pdfDirty, setPdfDirty] = useState(false);
  const [content, setContent] = useState('');
  const [baseline, setBaseline] = useState('');
  const [loading, setLoading] = useState(editable);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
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
  const saving = useRef(false);

  const metadataChanged =
    encoding !== detectedEncoding || lineEnding !== savedLineEnding;

  const dirty = editable
    ? !loading && (content !== baseline || metadataChanged)
    : kind === 'pdf'
      ? pdfDirty
      : false;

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
      .then((document) => {
        if (!cancelled) applyDocument(document);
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
  }, [root, record.id, editable, applyDocument]);

  useEffect(() => {
    if (!notice) return;

    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const save = useCallback(async () => {
    if (busy) return false;

    if (kind === 'pdf') {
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
      onRecordUpdated(updated);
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
    kind,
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
      onRecordUpdated(updated);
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
      const destination = await saveFile({
        title: 'Export document',
        defaultPath: record.name,
        filters: exportFilters(kind),
      });

      if (typeof destination !== 'string') return;

      setBusy(true);
      setError(null);
      setNotice(null);

      if (kind === 'pdf' && pdfRef.current?.isDirty()) {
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
            {kindLabel(kind)}
            <span aria-hidden="true"> · </span>
            {formatSize(record.size)}
            <span aria-hidden="true"> · </span>
            Updated {formatDate(record.updatedAt)}
          </p>
        </div>

        <div className="doc-header-actions">
          {kind === 'markdown' && (
            <button type="button" onClick={() => setPreview((value) => !value)}>
              {preview ? 'Write' : 'Preview'}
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
            <div className={preview ? 'editor-pane is-hidden' : 'editor-pane'}>
              <TextEditor
                key={`${record.id}:${editorKey}`}
                value={content}
                markdown={kind === 'markdown'}
                visible={!preview}
                onChange={onContentChange}
                onSave={() => void save()}
              />
            </div>

            {preview && (
              <div className="preview-pane">
                <MarkdownPreview source={content} />
              </div>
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
      ) : kind === 'pdf' ? (
        <PdfViewer
          ref={pdfRef}
          root={root}
          record={record}
          onError={setError}
          onDirtyChange={setPdfDirty}
          onRecordUpdated={onRecordUpdated}
        />
      ) : kind === 'image' ? (
        <ImagePreview root={root} record={record} onError={setError} />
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
