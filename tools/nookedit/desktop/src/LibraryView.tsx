import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open } from '@tauri-apps/plugin-dialog';

import { ConfirmDialog } from './ConfirmDialog';
import { DocumentRow } from './DocumentRow';
import { PdfMergeDialog, type PdfMergeSelection } from './PdfMergeDialog';
import {
  Alert,
  Button,
  EmptyState,
  IconButton,
  SegmentedControl,
  ShortcutsDialog,
  ThemeToggle,
  Toast,
  Toolbar,
  ToolbarSpacer,
  type ShortcutGroup,
} from './ui';
import {
  CloseIcon,
  DeleteIcon,
  FolderIcon,
  ImportIcon,
  KeyboardIcon,
  MergeIcon,
  SearchIcon,
} from './ui/icons';
import { api, type DocumentRecord, type Draft, type LibrarySnapshot } from './lib/api';
import { documentFormat } from './lib/documents';
import { describeError } from './lib/errors';
import { formatDateTime, formatSize } from './lib/format';
import type { Theme } from './lib/theme';
import {
  hasOpenDialog,
  isTypingTarget,
  modifierKeyLabel,
} from './lib/keyboard';
import {
  LIBRARY_FILTERS,
  LIBRARY_SORTS,
  selectLibraryRecords,
  type LibraryFilter,
  type LibrarySort,
  type LibraryViewState,
} from './lib/library-view';

type Props = {
  snapshot: LibrarySnapshot;
  drafts: Draft[];
  busy: boolean;
  error: string | null;
  notice: string | null;
  viewState: LibraryViewState;
  theme: Theme;
  onToggleTheme: () => void;
  onViewState: Dispatch<SetStateAction<LibraryViewState>>;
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
  viewState,
  theme,
  onToggleTheme,
  onViewState,
  onSnapshot,
  onOpenLibrary,
  onOpenDocument,
  onBusy,
  onError,
  onNotice,
}: Props) {
  const [dragging, setDragging] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<DocumentRecord[] | null>(
    null,
  );
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeInitial, setMergeInitial] = useState<string[]>([]);
  const [mergeBusy, setMergeBusy] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const importing = useRef(false);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const initialScroll = useRef(viewState.scrollY);

  const updateView = useCallback(
    (patch: Partial<LibraryViewState>) => {
      onViewState((current) => ({ ...current, ...patch }));
    },
    [onViewState],
  );

  const pdfRecords = useMemo(
    () =>
      snapshot.records.filter(
        (record) => documentFormat(record).preview === 'pdf',
      ),
    [snapshot.records],
  );

  const visibleRecords = useMemo(
    () =>
      selectLibraryRecords(snapshot.records, {
        query: viewState.query,
        filter: viewState.filter,
        sort: viewState.sort,
      }),
    [snapshot.records, viewState.query, viewState.filter, viewState.sort],
  );

  const selectedSet = useMemo(
    () => new Set(viewState.selected),
    [viewState.selected],
  );

  const selectedRecords = useMemo(
    () => snapshot.records.filter((record) => selectedSet.has(record.id)),
    [snapshot.records, selectedSet],
  );

  const selectedPdfIds = useMemo(
    () =>
      selectedRecords
        .filter((record) => documentFormat(record).preview === 'pdf')
        .map((record) => record.id),
    [selectedRecords],
  );

  const allSelected =
    visibleRecords.length > 0 &&
    visibleRecords.every((record) => selectedSet.has(record.id));
  const someSelected =
    !allSelected &&
    visibleRecords.some((record) => selectedSet.has(record.id));
  const filtering =
    viewState.query.trim() !== '' || viewState.filter !== 'all';
  const visibleSize = visibleRecords.reduce(
    (sum, record) => sum + record.size,
    0,
  );

  // Returning from a document remounts the library; restore the reading
  // position captured when the document was opened, then put focus back on
  // the row so keyboard navigation continues where it left off.
  useLayoutEffect(() => {
    window.scrollTo(0, initialScroll.current);

    const id = viewState.lastOpenedId;
    if (!id) return;

    const row = document.querySelector<HTMLButtonElement>(
      `[data-doc-open="${id}"]`,
    );
    row?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someSelected;
    }
  }, [someSelected]);

  // Drop selections whose records disappeared after a delete or library reload.
  useEffect(() => {
    const ids = new Set(snapshot.records.map((record) => record.id));
    const next = viewState.selected.filter((id) => ids.has(id));

    if (next.length !== viewState.selected.length) {
      onViewState((current) => ({ ...current, selected: next }));
    }
  }, [snapshot.records, viewState.selected, onViewState]);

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
    const targets = pendingDelete;
    if (!targets || targets.length === 0) return;

    onBusy(true);
    onError(null);
    onNotice(null);

    let latest = snapshot;
    let removed = 0;

    try {
      for (const record of targets) {
        latest = await api.removeDocument(snapshot.root, record.id);
        removed += 1;
      }

      onSnapshot(latest);
      updateView({ selected: [] });
      onNotice(
        targets.length === 1
          ? `Deleted "${targets[0].name}".`
          : `Deleted ${targets.length} documents.`,
      );
    } catch (cause) {
      onError(describeError(cause));

      if (removed > 0) {
        try {
          onSnapshot(await api.openLibrary(snapshot.root));
        } catch {
          // The error above already explains the failure.
        }
      }
    } finally {
      setPendingDelete(null);
      onBusy(false);
    }
  }

  async function mergePdfs(parts: PdfMergeSelection[]) {
    const selected = parts
      .map((part) => ({
        part,
        record: snapshot.records.find((item) => item.id === part.id),
      }))
      .filter(
        (item): item is { part: PdfMergeSelection; record: DocumentRecord } =>
          Boolean(item.record),
      );

    if (selected.length < 2) return;

    setMergeBusy(true);
    onBusy(true);
    onError(null);
    onNotice(null);

    try {
      // pdf-lib only loads when a merge actually runs.
      const { mergePdfParts, parsePageRangeList, pdfPageCount } =
        await import('./lib/pdf-compose');
      const sources: Array<{ bytes: Uint8Array; indices: number[] }> = [];
      for (const { part, record } of selected) {
        const buffer = await api.readDocumentBytes(snapshot.root, record.id);
        const bytes = new Uint8Array(buffer);
        const count = await pdfPageCount(bytes);
        let indices: number[];
        try {
          indices = parsePageRangeList(part.ranges, count);
        } catch (cause) {
          throw new Error(
            `“${record.name}”: ${
              cause instanceof Error ? cause.message : 'invalid page range.'
            }`,
          );
        }
        sources.push({ bytes, indices });
      }

      const bytes = await mergePdfParts(sources);
      const stamp = new Date().toISOString().slice(0, 10);
      const created = await api.importBytes(
        snapshot.root,
        `Merged ${stamp}.pdf`,
        'application/pdf',
        bytes,
      );

      onSnapshot(await api.openLibrary(snapshot.root));
      setMergeOpen(false);
      setMergeInitial([]);
      updateView({ selected: [] });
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

  function openDocument(record: DocumentRecord) {
    updateView({ scrollY: window.scrollY, lastOpenedId: record.id });
    onOpenDocument(record);
  }

  function toggleSelected(record: DocumentRecord, checked: boolean) {
    onViewState((current) => {
      const next = new Set(current.selected);
      if (checked) next.add(record.id);
      else next.delete(record.id);
      return { ...current, selected: [...next] };
    });
  }

  function toggleSelectAll(checked: boolean) {
    updateView({
      selected: checked ? visibleRecords.map((record) => record.id) : [],
    });
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) return;

      const typing = isTypingTarget(event.target);
      const mod = event.ctrlKey || event.metaKey;

      if (event.key === '?' && !mod && !event.altKey) {
        if (typing || hasOpenDialog()) return;
        event.preventDefault();
        setShortcutsOpen(true);
        return;
      }

      if (event.key === '/' && !mod && !event.altKey) {
        if (typing || hasOpenDialog()) return;
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }

      if (mod && !event.shiftKey && event.key.toLowerCase() === 'a') {
        if (typing || hasOpenDialog() || busy) return;
        event.preventDefault();
        updateView({ selected: visibleRecords.map((record) => record.id) });
        return;
      }

      if (event.key === 'Escape' && !mod && !event.altKey) {
        if (typing || hasOpenDialog()) return;

        if (viewState.query) updateView({ query: '', selected: [] });
        else if (viewState.filter !== 'all')
          updateView({ filter: 'all', selected: [] });
        else if (viewState.selected.length > 0) updateView({ selected: [] });
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    busy,
    updateView,
    viewState.query,
    viewState.filter,
    viewState.selected.length,
    visibleRecords,
  ]);

  function clearFilters() {
    updateView({ query: '', filter: 'all', selected: [] });
  }

  function openMerge(ids: string[]) {
    setMergeInitial(ids);
    setMergeOpen(true);
  }

  const mod = modifierKeyLabel();
  const shortcutGroups: ShortcutGroup[] = [
    {
      title: 'Library',
      items: [
        { keys: '/', label: 'Focus search' },
        { keys: `${mod} + A`, label: 'Select all visible documents' },
        { keys: 'Enter', label: 'Open the focused document' },
        { keys: 'Esc', label: 'Clear search, filters, or selection' },
      ],
    },
    {
      title: 'General',
      items: [
        { keys: '?', label: 'Show keyboard shortcuts' },
        { keys: 'Esc', label: 'Close dialogs and menus' },
      ],
    },
  ];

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
            onClick={() => openMerge([])}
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
          <IconButton
            label="Keyboard shortcuts"
            icon={<KeyboardIcon />}
            onClick={() => setShortcutsOpen(true)}
          />
          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
        </div>
      </header>

      <div className="library-summary">
        <span>
          {filtering
            ? `${visibleRecords.length} of ${snapshot.records.length}`
            : snapshot.records.length}{' '}
          {snapshot.records.length === 1 ? 'document' : 'documents'}
        </span>
        <span>{formatSize(visibleSize)}</span>
        <span>{filtering ? 'Filtered view' : 'Drop files anywhere to import'}</span>
      </div>

      <Toolbar className="library-toolbar" label="Library controls">
        <div className="library-search" role="search">
          <SearchIcon />
          <input
            ref={searchRef}
            type="text"
            value={viewState.query}
            onChange={(event) =>
              updateView({ query: event.target.value, selected: [] })
            }
            onKeyDown={(event) => {
              if (event.key === 'Escape' && viewState.query) {
                event.preventDefault();
                updateView({ query: '', selected: [] });
              }
            }}
            placeholder="Search documents"
            aria-label="Search documents"
          />
          {viewState.query && (
            <IconButton
              label="Clear search"
              icon={<CloseIcon />}
              onClick={() => updateView({ query: '', selected: [] })}
            />
          )}
        </div>

        <SegmentedControl<LibraryFilter>
          label="Filter documents"
          value={viewState.filter}
          options={LIBRARY_FILTERS}
          onChange={(filter) => updateView({ filter, selected: [] })}
        />

        <label className="library-sort">
          Sort
          <select
            value={viewState.sort}
            onChange={(event) =>
              updateView({ sort: event.target.value as LibrarySort })
            }
          >
            {LIBRARY_SORTS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <ToolbarSpacer />

        <label className="select-all">
          <input
            ref={selectAllRef}
            type="checkbox"
            checked={allSelected}
            onChange={(event) => toggleSelectAll(event.target.checked)}
            disabled={busy || visibleRecords.length === 0}
            aria-label="Select all visible documents"
          />
          Select all
        </label>
      </Toolbar>

      {error && (
        <Alert tone="danger" onDismiss={() => onError(null)}>
          {error}
        </Alert>
      )}
      <Toast message={notice} onDismiss={() => onNotice(null)} />

      {selectedRecords.length > 0 && (
        <div className="selection-bar">
          <strong aria-live="polite">
            {selectedRecords.length} selected
          </strong>
          <Button
            icon={<MergeIcon />}
            onClick={() => openMerge(selectedPdfIds)}
            disabled={busy || selectedPdfIds.length < 2}
            title={
              selectedPdfIds.length < 2
                ? 'Select at least two PDFs to merge them'
                : 'Merge the selected PDFs into a new document'
            }
          >
            Merge selected
          </Button>
          <Button
            variant="danger"
            icon={<DeleteIcon />}
            onClick={() => setPendingDelete(selectedRecords)}
            disabled={busy}
          >
            Delete
          </Button>
          <Button
            variant="ghost"
            onClick={() => updateView({ selected: [] })}
            disabled={busy}
          >
            Clear
          </Button>
        </div>
      )}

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
                    onClick={() => openDocument(record)}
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
      ) : visibleRecords.length === 0 ? (
        <EmptyState
          icon={<SearchIcon />}
          title="No matching documents"
          body="Try a different search or filter."
          action={<Button onClick={clearFilters}>Clear search and filters</Button>}
        />
      ) : (
        <ul className="doc-list">
          {visibleRecords.map((record) => (
            <DocumentRow
              key={record.id}
              record={record}
              busy={busy}
              selected={selectedSet.has(record.id)}
              onSelect={toggleSelected}
              onOpen={openDocument}
              onDelete={(target) => setPendingDelete([target])}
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
          title={
            pendingDelete.length === 1
              ? 'Delete document'
              : `Delete ${pendingDelete.length} documents`
          }
          body={
            pendingDelete.length === 1
              ? `Delete "${pendingDelete[0].name}"? Its file is removed from the library folder.`
              : `Delete ${pendingDelete.length} documents? Their files are removed from the library folder.`
          }
          confirmLabel={
            pendingDelete.length === 1
              ? 'Delete document'
              : `Delete ${pendingDelete.length} documents`
          }
          onCancel={cancelDelete}
          onConfirm={() => void confirmDelete()}
        />
      )}

      {mergeOpen && (
        <PdfMergeDialog
          records={pdfRecords}
          initialSelected={mergeInitial}
          busy={mergeBusy}
          onCancel={() => {
            setMergeOpen(false);
            setMergeInitial([]);
          }}
          onConfirm={(parts) => void mergePdfs(parts)}
        />
      )}

      {shortcutsOpen && (
        <ShortcutsDialog
          groups={shortcutGroups}
          onClose={() => setShortcutsOpen(false)}
        />
      )}
    </main>
  );
}
