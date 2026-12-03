import { useCallback, useEffect, useRef, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open } from '@tauri-apps/plugin-dialog';

import { ConfirmDialog } from './ConfirmDialog';
import { DocumentRow } from './DocumentRow';
import { PdfMergeDialog } from './PdfMergeDialog';
import { Alert, Button, EmptyState, Toast } from './ui';
import { FolderIcon, ImportIcon, MergeIcon } from './ui/icons';
import { api, type DocumentRecord, type Draft, type LibrarySnapshot } from './lib/api';
import { documentFormat } from './lib/documents';
import { describeError } from './lib/errors';
import { formatDateTime, formatSize } from './lib/format';

type Props = {
  snapshot: LibrarySnapshot;
  drafts: Draft[];
  busy: boolean;
  error: string | null;
  notice: string | null;
  onSnapshot: (snapshot: LibrarySnapshot) => void;
  onOpenLibrary: (path: string) => Promise<boolean>;
  onOpenDocument: (record: DocumentRecord) => void;
  onBusy: (busy: boolean) => void;
  onError: (message: string | null) => void;
  onNotice: (message: string | null) => void;
};

export function LibraryView({
  snapshot,
  drafts,
  busy,
  error,
  notice,
  onSnapshot,
  onOpenLibrary,
  onOpenDocument,
  onBusy,
  onError,
  onNotice,
}: Props) {
  const [dragging, setDragging] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<DocumentRecord | null>(null);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeBusy, setMergeBusy] = useState(false);
  const importing = useRef(false);

  const pdfRecords = snapshot.records.filter(
    (record) => documentFormat(record).preview === 'pdf',
  );

  const importPaths = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0 || importing.current) return;

      importing.current = true;
      onBusy(true);
      onError(null);
      onNotice(null);

      try {
        const outcome = await api.importDocuments(snapshot.root, paths);
        onSnapshot(outcome.library);

        if (outcome.imported.length > 0) {
          onNotice(
            `Imported ${outcome.imported.length} ${
              outcome.imported.length === 1 ? 'document' : 'documents'
            }.`,
          );
        }
        if (outcome.errors.length > 0) {
          onError(
            `${outcome.errors.length} file${
              outcome.errors.length === 1 ? '' : 's'
            } could not be imported. ${outcome.errors[0]}`,
          );
        }
      } catch (cause) {
        onError(describeError(cause));
      } finally {
        importing.current = false;
        onBusy(false);
      }
    },
    [snapshot.root, onBusy, onError, onNotice, onSnapshot],
  );

  // Tauri delivers native drops here; HTML5 drop events do not carry paths.
  useEffect(() => {
    if (!isTauri()) return;

    let unlisten: (() => void) | undefined;
    let disposed = false;

    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type === 'drop') {
          setDragging(false);
          void importPaths(event.payload.paths);
        } else if (event.payload.type === 'leave') {
          setDragging(false);
        } else {
          setDragging(true);
        }
      })
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch((cause) => onError(describeError(cause)));

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [importPaths, onError]);

  const rename = useCallback(
    async (id: string, name: string) => {
      onBusy(true);
      onError(null);
      onNotice(null);

      try {
        onSnapshot(await api.renameDocument(snapshot.root, id, name));
        onNotice('Document renamed.');
        return true;
      } catch (cause) {
        onError(describeError(cause));
        return false;
      } finally {
        onBusy(false);
      }
    },
    [snapshot.root, onBusy, onError, onNotice, onSnapshot],
  );

  const cancelDelete = useCallback(() => setPendingDelete(null), []);

  async function confirmDelete() {
    if (!pendingDelete) return;

    onBusy(true);
    onError(null);
    onNotice(null);

    try {
      onSnapshot(await api.removeDocument(snapshot.root, pendingDelete.id));
      onNotice(`Deleted "${pendingDelete.name}".`);
      setPendingDelete(null);
    } catch (cause) {
      onError(describeError(cause));
    } finally {
      onBusy(false);
    }
  }

  async function mergePdfs(ids: string[]) {
    const selected = ids
      .map((id) => snapshot.records.find((record) => record.id === id))
      .filter((record): record is DocumentRecord => Boolean(record));

    if (selected.length < 2) return;

    setMergeBusy(true);
    onBusy(true);
    onError(null);
    onNotice(null);

    try {
      const sources: Uint8Array[] = [];
      for (const record of selected) {
        const buffer = await api.readDocumentBytes(snapshot.root, record.id);
        sources.push(new Uint8Array(buffer));
      }

      // pdf-lib only loads when a merge actually runs.
      const { mergePdfBytes } = await import('./lib/pdf-compose');
      const bytes = await mergePdfBytes(sources);
      const stamp = new Date().toISOString().slice(0, 10);
      const created = await api.importBytes(
        snapshot.root,
        `Merged ${stamp}.pdf`,
        'application/pdf',
        bytes,
      );

      onSnapshot(await api.openLibrary(snapshot.root));
      setMergeOpen(false);
      onNotice(`Merged ${selected.length} PDFs into "${created.name}".`);
    } catch (cause) {
      onError(describeError(cause));
    } finally {
      setMergeBusy(false);
      onBusy(false);
    }
  }

  async function chooseFiles() {
    if (!isTauri()) return;

    const selection = await open({
      multiple: true,
      directory: false,
      title: 'Import documents',
    });
    const paths = Array.isArray(selection) ? selection : selection ? [selection] : [];

    await importPaths(paths);
  }

  async function changeLibrary() {
    if (!isTauri()) return;

    const selected = await open({
      directory: true,
      multiple: false,
      title: 'Choose a library folder',
    });

    if (typeof selected === 'string') await onOpenLibrary(selected);
  }

  const totalSize = snapshot.records.reduce((sum, record) => sum + record.size, 0);

  return (
    <main className="library">
      <header className="topbar">
        <div className="brand">
          <h1>NookEdit</h1>
          <p className="library-path" title={snapshot.root}>
            {snapshot.root}
          </p>
        </div>
        <div className="topbar-actions">
          <Button
            variant="primary"
            icon={<ImportIcon />}
            onClick={() => void chooseFiles()}
            disabled={busy}
          >
            Import
          </Button>
          <Button
            icon={<MergeIcon />}
            onClick={() => setMergeOpen(true)}
            disabled={busy || pdfRecords.length < 2}
            title={
              pdfRecords.length < 2
                ? 'Import at least two PDFs to merge them'
                : 'Combine PDFs into a new document'
            }
          >
            Merge PDFs
          </Button>
          <Button
            variant="ghost"
            icon={<FolderIcon />}
            onClick={() => void changeLibrary()}
            disabled={busy}
          >
            Change library
          </Button>
        </div>
      </header>

      <div className="library-summary">
        <span>
          {snapshot.records.length}{' '}
          {snapshot.records.length === 1 ? 'document' : 'documents'}
        </span>
        <span>{formatSize(totalSize)}</span>
        <span>Drop files anywhere to import</span>
      </div>

      {error && (
        <Alert tone="danger" onDismiss={() => onError(null)}>
          {error}
        </Alert>
      )}
      <Toast message={notice} onDismiss={() => onNotice(null)} />

      {drafts.length > 0 && (
        <section className="draft-recovery" aria-label="Unsaved drafts">
          <div className="draft-recovery-head">
            <strong>
              {drafts.length === 1
                ? 'An unsaved draft is available'
                : `${drafts.length} unsaved drafts are available`}
            </strong>
            <span>Open a document to restore or discard its draft.</span>
          </div>
          <ul>
            {drafts.map((draft) => {
              const record = snapshot.records.find(
                (candidate) => candidate.id === draft.documentId,
              );
              if (!record) return null;

              return (
                <li key={draft.documentId}>
                  <button
                    type="button"
                    className="draft-open"
                    onClick={() => onOpenDocument(record)}
                  >
                    {record.name}
                  </button>
                  <span>{formatDateTime(draft.savedAt)}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {snapshot.records.length === 0 ? (
        <EmptyState
          icon={<ImportIcon />}
          title="No documents yet"
          body="Import a file or drop one anywhere in this window."
          action={
            <Button
              variant="primary"
              icon={<ImportIcon />}
              onClick={() => void chooseFiles()}
              disabled={busy}
            >
              Import documents
            </Button>
          }
        />
      ) : (
        <ul className="doc-list">
          {snapshot.records.map((record) => (
            <DocumentRow
              key={record.id}
              record={record}
              busy={busy}
              onOpen={onOpenDocument}
              onDelete={setPendingDelete}
              onRename={rename}
            />
          ))}
        </ul>
      )}

      {dragging && (
        <div className="drop-overlay">
          <div>Drop files to import</div>
        </div>
      )}

      {pendingDelete && (
        <ConfirmDialog
          busy={busy}
          title="Delete document"
          body={`Delete "${pendingDelete.name}"? Its file is removed from the library folder.`}
          confirmLabel="Delete document"
          onCancel={cancelDelete}
          onConfirm={() => void confirmDelete()}
        />
      )}

      {mergeOpen && (
        <PdfMergeDialog
          records={pdfRecords}
          busy={mergeBusy}
          onCancel={() => setMergeOpen(false)}
          onConfirm={(ids) => void mergePdfs(ids)}
        />
      )}
    </main>
  );
}
