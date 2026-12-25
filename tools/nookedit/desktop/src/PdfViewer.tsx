import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import type {
  PointerEvent as ReactPointerEvent,
  Ref,
} from 'react';
import type {
  PDFDocumentProxy,
  PDFDocumentLoadingTask,
  PDFPageProxy,
  PageViewport,
  RenderTask,
} from 'pdfjs-dist';

import { ConfirmDialog } from './ConfirmDialog';
import { PdfAnnotationPanel } from './PdfAnnotationPanel';
import { PdfCertificateSignatureDialog } from './PdfCertificateSignatureDialog';
import { PdfExtractDialog } from './PdfExtractDialog';
import { PdfFormOverlay } from './PdfFormOverlay';
import { PdfFormPanel } from './PdfFormPanel';
import { PdfInsertDialog } from './PdfInsertDialog';
import { PdfMetadataDialog } from './PdfMetadataDialog';
import { PdfPasswordDialog } from './PdfPasswordDialog';
import { PdfPropertiesBar } from './PdfPropertiesBar';
import { PdfRedactionPanel } from './PdfRedactionPanel';
import { PdfSearchBar } from './PdfSearchBar';
import { PdfSecurityDialog } from './PdfSecurityDialog';
import { PdfSplitDialog } from './PdfSplitDialog';
import { PdfTextPanel } from './PdfTextPanel';
import { SignatureDialog } from './SignatureDialog';
import {
  Button,
  IconButton,
  SegmentedControl,
  Toolbar,
  ToolbarGroup,
} from './ui';
import {
  AnnotateIcon,
  BackIcon,
  ChevronRightIcon,
  ExportIcon,
  FormIcon,
  GridIcon,
  ImportIcon,
  RedactIcon,
  RedoIcon,
  RevertIcon,
  SearchIcon,
  SignatureIcon,
  SinglePageIcon,
  SplitIcon,
  TextEditIcon,
  UndoIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from './ui/icons';
import { api, type DocumentRecord } from './lib/api';
import { describeError } from './lib/errors';
import { hasOpenDialog } from './lib/keyboard';
import { pdfjs } from './lib/pdf';
import {
  extractPdfPages,
  splitPdfBytes,
  type PageRange,
} from './lib/pdf-compose';
import {
  createInkDraft,
  createMarkupDraft,
  createNoteDraft,
  createSignatureDraft,
  createTextDraft,
  INK_COLOR,
  inkToViewportPoints,
  MARKUP_COLORS,
  overlayAnnotationIds,
  quadToSvgPoints,
  quadToViewportLine,
  readPageAnnotations,
  rectToViewport,
  resizeQuads,
  resizeRect,
  squigglyPoints,
  TEXT_FONT_SIZE,
  translateInkLists,
  translateQuads,
  translateRects,
  type AnnotationDraft,
  type AnnotationTool,
  type DisplayAnnotation,
  type MarkupKind,
  type PageAnnotation,
  type PdfGeometry,
  type PdfRect,
} from './lib/pdf-annotations';
import {
  measureSignatureTextWidth,
  normalizeSignatureText,
  SIGNATURE_DATE_FONT_SIZE,
  signatureContentRect,
  type SavedSignature,
  type SignatureSource,
} from './lib/pdf-signatures';
import {
  applyFormChanges,
  applyFormValue,
  applyFormValues,
  cloneFormValues,
  formValuesEqual,
  formValuesOf,
  readFormFields,
  resetFormValues,
  type FormField,
  type FormValue,
} from './lib/pdf-forms';
import {
  EMPTY_PDF_HISTORY,
  redoPdfHistory,
  recordPdfHistory,
  undoPdfHistory,
  type AnnotationMove,
  type PdfEditorSnapshot,
  type PdfHistory,
} from './lib/pdf-history';
import {
  buildEditedPdfBytes,
  insertedEntry,
  isIdentityPlan,
  pageRotation,
  planReducer,
  type PageEntry,
  type PageInsert,
  type PlanAction,
  type SavedAnnotationChange,
} from './lib/pdf-pages';
import {
  isValidRect,
  viewportRectToPdf,
  type PdfRedactionMark,
} from './lib/pdf-redaction';
import {
  pdfMetadataEqual,
  pdfMetadataFromInfo,
  EMPTY_PDF_METADATA,
  type PdfMetadata,
} from './lib/pdf-metadata';
import {
  clonePdfSecuritySettings,
  effectivePdfEncryption,
  EMPTY_PDF_SECURITY_SETTINGS,
  type PdfSecuritySettings,
} from './lib/pdf-security';
import {
  readPdfSignatures,
  type PdfCertificateSignatureRequest,
  type PdfSignatureSummary,
} from './lib/pdf-cert-signatures';
import { searchPdfText, type PdfSearchHit } from './lib/pdf-search';
import {
  applyTextEdits,
  fitTextSize,
  measureTextWidth,
  readPageText,
  sampleTextColors,
  textLineGeometry,
  type PdfTextEdit,
  type PdfTextLine,
} from './lib/pdf-text';

const MIN_SCALE = 0.25;
const MAX_SCALE = 4;
// ResizeObserver reports the content box, which already excludes the scroll
// container's padding. Only a small safety gap is needed.
const PAGE_PADDING = 2;
const THUMB_MAX_WIDTH = 132;
const THUMB_MAX_HEIGHT = 176;

function hasMove(move: AnnotationMove | undefined): move is AnnotationMove {
  return !!move && (Math.abs(move.dx) > 0.01 || Math.abs(move.dy) > 0.01);
}

/** Displayed page box for an inserted page, after its plan rotation. */
function insertPageSize(entry: PageEntry): { width: number; height: number } {
  const insert = entry.insert;
  if (!insert) return { width: 0, height: 0 };
  const swapped = ((entry.rotation % 360) + 360) % 180 !== 0;
  return swapped
    ? { width: insert.height, height: insert.width }
    : { width: insert.width, height: insert.height };
}

function toSavedChange(
  annotation: PageAnnotation,
  deleted: boolean,
  nextContents: string,
  move?: AnnotationMove,
  geometry?: PdfGeometry,
  fontSize?: number,
  color?: string,
  signatureDate?: string | null,
): SavedAnnotationChange {
  const change: SavedAnnotationChange = {
    id: annotation.id,
    page: annotation.page,
    kind: annotation.kind,
    rects: annotation.rects,
    quads: annotation.quads,
    contents: annotation.contents,
    title: annotation.title,
    deleted,
    nextContents,
    move,
    geometry,
    fontSize,
  };
  if (color !== undefined) change.color = color;
  if (signatureDate !== undefined) change.signatureDate = signatureDate;
  return change;
}

export type PdfViewerHandle = {
  isDirty: () => boolean;
  save: () => Promise<boolean>;
  buildBytes: (flatten?: boolean) => Promise<Uint8Array>;
  /** Confirm redaction/signature-invalidation prompts before exporting. */
  confirmExport: (flatten: boolean) => Promise<boolean>;
};

type Props = {
  root: string;
  record: DocumentRecord;
  onError: (message: string | null) => void;
  onDirtyChange: (dirty: boolean) => void;
  onRecordUpdated: (record: DocumentRecord) => void;
  onLibraryChanged: () => Promise<void>;
  onNotice: (message: string) => void;
  ref?: Ref<PdfViewerHandle>;
};

export function PdfViewer({
  root,
  record,
  onError,
  onDirtyChange,
  onRecordUpdated,
  onLibraryChanged,
  onNotice,
  ref,
}: Props) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [active, setActive] = useState<{
    page: PDFPageProxy;
    rotation: number;
  } | null>(null);
  const [baseSize, setBaseSize] = useState<{ width: number; height: number } | null>(
    null,
  );
  const [planState, dispatch] = useReducer(planReducer, {
    plan: [],
    history: [],
  });
  const [pageNumber, setPageNumber] = useState(1);
  const [pageDraft, setPageDraft] = useState('1');
  const [fit, setFit] = useState<'width' | 'page' | 'none'>('width');
  const [zoom, setZoom] = useState(1);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<'single' | 'grid'>('single');
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [sourcePageCount, setSourcePageCount] = useState(0);
  const [fields, setFields] = useState<FormField[]>([]);
  const [formValues, setFormValues] = useState<Record<string, FormValue>>({});
  const [savedFormValues, setSavedFormValues] = useState<
    Record<string, FormValue>
  >({});
  const [showForm, setShowForm] = useState(false);
  const [annotations, setAnnotations] = useState<PageAnnotation[]>([]);
  const [drafts, setDrafts] = useState<AnnotationDraft[]>([]);
  const [savedEdits, setSavedEdits] = useState<Record<string, string>>({});
  const [savedMoves, setSavedMoves] = useState<Record<string, AnnotationMove>>(
    {},
  );
  const [savedGeometry, setSavedGeometry] = useState<
    Record<string, PdfGeometry>
  >({});
  const [savedFontSizes, setSavedFontSizes] = useState<Record<string, number>>(
    {},
  );
  const [removedSaved, setRemovedSaved] = useState<string[]>([]);
  const [savedColors, setSavedColors] = useState<Record<string, string>>({});
  const [savedDates, setSavedDates] = useState<Record<string, string | null>>(
    {},
  );
  const [signatureOpen, setSignatureOpen] = useState(false);
  const [savedSignatures, setSavedSignatures] = useState<SavedSignature[]>([]);
  const [pendingSignature, setPendingSignature] = useState<{
    source: SignatureSource;
    color: string;
    date?: string;
  } | null>(null);
  const [viewMode, setViewMode] = useState<'read' | 'edit'>('read');
  const [history, setHistory] = useState<PdfHistory>(EMPTY_PDF_HISTORY);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PdfSearchHit[]>([]);
  const [searchIndex, setSearchIndex] = useState(-1);
  const [searchBusy, setSearchBusy] = useState(false);
  const [tool, setTool] = useState<AnnotationTool>('select');
  const [textSize, setTextSize] = useState(TEXT_FONT_SIZE);
  const [showAnnotations, setShowAnnotations] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showText, setShowText] = useState(false);
  const [textLines, setTextLines] = useState<PdfTextLine[]>([]);
  const [textEntryKey, setTextEntryKey] = useState<string | null>(null);
  const [textEdits, setTextEdits] = useState<PdfTextEdit[]>([]);
  const [selectedTextKey, setSelectedTextKey] = useState<string | null>(null);
  const [textDraft, setTextDraft] = useState('');
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitBusy, setSplitBusy] = useState(false);
  const [insertOpen, setInsertOpen] = useState(false);
  const [extractOpen, setExtractOpen] = useState(false);
  const [extractBusy, setExtractBusy] = useState(false);
  const [inlineForm, setInlineForm] = useState(true);
  const [redactions, setRedactions] = useState<PdfRedactionMark[]>([]);
  const [redactionMode, setRedactionMode] = useState(false);
  const [redactionConfirm, setRedactionConfirm] = useState<
    'save' | 'export' | null
  >(null);
  const [metadata, setMetadata] = useState<PdfMetadata>({
    ...EMPTY_PDF_METADATA,
  });
  const [savedMetadata, setSavedMetadata] = useState<PdfMetadata>({
    ...EMPTY_PDF_METADATA,
  });
  const [metadataOpen, setMetadataOpen] = useState(false);
  const [security, setSecurity] = useState<PdfSecuritySettings>(() =>
    clonePdfSecuritySettings(EMPTY_PDF_SECURITY_SETTINGS),
  );
  const [securityOpen, setSecurityOpen] = useState(false);
  const [pendingSecurity, setPendingSecurity] =
    useState<PdfSecuritySettings | null>(null);
  const [compression, setCompression] = useState(false);
  const [certificateSignatures, setCertificateSignatures] = useState<
    PdfCertificateSignatureRequest[]
  >([]);
  const [certSignOpen, setCertSignOpen] = useState(false);
  const [existingSignatures, setExistingSignatures] = useState<
    PdfSignatureSummary[]
  >([]);
  const [encrypted, setEncrypted] = useState(false);
  const [passwordPrompt, setPasswordPrompt] = useState<{
    incorrect: boolean;
  } | null>(null);
  const [signatureConfirm, setSignatureConfirm] = useState<
    'save' | 'export' | null
  >(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const savingRef = useRef(false);
  const taskRef = useRef<PDFDocumentLoadingTask | null>(null);
  const annotationCounter = useRef(0);
  const textEditCounter = useRef(0);
  const redactionCounter = useRef(0);
  const redactionConfirmResolve = useRef<((ok: boolean) => void) | null>(
    null,
  );
  const signatureConfirmResolve = useRef<((ok: boolean) => void) | null>(null);
  const passwordUpdateRef = useRef<((value: string | Error) => void) | null>(
    null,
  );
  const passwordCancelledRef = useRef(false);
  const passwordAttemptedRef = useRef(false);
  const sourcePasswordRef = useRef('');
  const sourcePasswordsRef = useRef(new Map<string, string>());
  const sessionKeyRef = useRef('');
  const historyRef = useRef<PdfHistory>(EMPTY_PDF_HISTORY);
  const editorSnapshotRef = useRef<PdfEditorSnapshot | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchRunRef = useRef(0);
  const skipTextCommitRef = useRef(false);

  const plan = planState.plan;
  const activeRedactions = useMemo(
    () =>
      redactions.filter((mark) =>
        plan.some((page) => page.key === mark.entryKey),
      ),
    [redactions, plan],
  );
  const redactionItems = useMemo(() => {
    const pageByKey = new Map(
      plan.map((page, index) => [page.key, index + 1]),
    );
    return redactions.map((mark) => ({
      mark,
      page: pageByKey.get(mark.entryKey) ?? null,
    }));
  }, [redactions, plan]);
  editorSnapshotRef.current = {
    plan,
    formValues,
    annotations: {
      drafts,
      savedEdits,
      savedMoves,
      savedGeometry,
      savedFontSizes,
      removedSaved,
      savedColors,
      savedDates,
    },
    textEdits,
    redactions,
    metadata,
    security,
    compression,
    certificateSignatures,
  };
  const planDirty = !isIdentityPlan(plan, sourcePageCount);
  const formDirty = !formValuesEqual(formValues, savedFormValues);
  const savedChanges = useMemo<SavedAnnotationChange[]>(() => {
    const changes: SavedAnnotationChange[] = [];
    const removed = new Set(removedSaved);

    for (const annotation of annotations) {
      if (removed.has(annotation.id)) {
        changes.push(toSavedChange(annotation, true, annotation.contents));
        continue;
      }

      const move = savedMoves[annotation.id];
      const geometry = savedGeometry[annotation.id];
      const fontSize = savedFontSizes[annotation.id];
      const contentsChanged =
        savedEdits[annotation.id] !== undefined &&
        savedEdits[annotation.id] !== annotation.contents;
      const sizeChanged =
        fontSize !== undefined &&
        fontSize !== (annotation.fontSize ?? TEXT_FONT_SIZE);
      const color = savedColors[annotation.id];
      const colorChanged =
        color !== undefined &&
        color.toLowerCase() !== annotation.color.toLowerCase();
      const hasDateOverride = Object.prototype.hasOwnProperty.call(
        savedDates,
        annotation.id,
      );
      const dateChanged = annotation.kind === 'signature' && hasDateOverride;
      if (
        !contentsChanged &&
        !hasMove(move) &&
        !geometry &&
        !sizeChanged &&
        !colorChanged &&
        !dateChanged
      ) {
        continue;
      }

      changes.push(
        toSavedChange(
          annotation,
          false,
          savedEdits[annotation.id] ?? annotation.contents,
          !geometry && hasMove(move) ? move : undefined,
          geometry,
          sizeChanged ? fontSize : undefined,
          colorChanged ? color : undefined,
          dateChanged ? (savedDates[annotation.id] ?? null) : undefined,
        ),
      );
    }

    return changes;
  }, [
    annotations,
    removedSaved,
    savedEdits,
    savedMoves,
    savedGeometry,
    savedFontSizes,
    savedColors,
    savedDates,
  ]);
  const annotationDirty = drafts.length > 0 || savedChanges.length > 0;
  const textDirty = textEdits.length > 0;
  const redactionDirty = activeRedactions.length > 0;
  const metadataDirty = !pdfMetadataEqual(metadata, savedMetadata);
  const securityDirty = security.mode !== 'unchanged';
  const compressionDirty = compression;
  const certificateSignatureDirty = certificateSignatures.length > 0;
  const dirty =
    planDirty ||
    formDirty ||
    annotationDirty ||
    textDirty ||
    redactionDirty ||
    metadataDirty ||
    securityDirty ||
    compressionDirty ||
    certificateSignatureDirty;
  const encryptionActive = encrypted
    ? security.mode !== 'remove'
    : security.mode === 'protect';
  const pageCount = plan.length;
  const entry = plan[pageNumber - 1];
  const currentRedactions = useMemo(
    () =>
      entry
        ? redactions.filter((mark) => mark.entryKey === entry.key)
        : [],
    [redactions, entry],
  );

  // Fields keep the source page index they were read from. Show the page where
  // that source currently sits in the plan, and hide fields whose page was
  // removed.
  const visibleFields = useMemo(() => {
    const pageBySource = new Map<number, number>();
    plan.forEach((page, index) => {
      if (!pageBySource.has(page.source)) pageBySource.set(page.source, index);
    });

    return fields
      .map((field) => ({
        ...field,
        page: pageBySource.get(field.page) ?? -1,
      }))
      .filter((field) => field.page >= 0);
  }, [fields, plan]);

  // Widgets for the source page currently on the canvas, for direct filling.
  const inlineFields = useMemo(
    () =>
      visibleFields.filter((field) =>
        field.widgets.some((widget) => widget.page === entry?.source),
      ),
    [visibleFields, entry?.source],
  );
  const inlineFormActive =
    viewMode === 'edit' &&
    tool === 'select' &&
    inlineForm &&
    !entry?.insert &&
    inlineFields.length > 0;
  const inlineWidgetIds = useMemo(() => {
    const ids = new Set<string>();
    if (!inlineFormActive) return ids;
    for (const field of inlineFields) {
      for (const widget of field.widgets) {
        if (widget.page === entry?.source) ids.add(widget.id);
      }
    }
    return ids;
  }, [inlineFormActive, inlineFields, entry?.source]);

  // Existing annotations keep their source page, so map them into the current
  // plan the same way as form fields. Drafts already point at a plan entry.
  const removedSavedSet = useMemo(
    () => new Set(removedSaved),
    [removedSaved],
  );
  const displayAnnotations = useMemo(() => {
    const pageBySource = new Map<number, number>();
    plan.forEach((page, index) => {
      if (!pageBySource.has(page.source)) pageBySource.set(page.source, index);
    });
    const pageByKey = new Map(
      plan.map((page, index) => [page.key, index]),
    );

    const shown: DisplayAnnotation[] = [];
    for (const annotation of annotations) {
      if (removedSavedSet.has(annotation.id)) continue;
      const page = pageBySource.get(annotation.page);
      if (page === undefined) continue;
      const contents = savedEdits[annotation.id] ?? annotation.contents;
      const move = savedMoves[annotation.id];
      const geometry = savedGeometry[annotation.id];
      const fontSize = savedFontSizes[annotation.id] ?? annotation.fontSize;
      const color = savedColors[annotation.id] ?? annotation.color;
      const hasDateOverride = Object.prototype.hasOwnProperty.call(
        savedDates,
        annotation.id,
      );
      const rawDate = hasDateOverride
        ? savedDates[annotation.id]
        : annotation.signatureDate;
      const signatureDate =
        annotation.kind === 'signature' && rawDate ? rawDate : undefined;
      const moved = !geometry && hasMove(move);
      const contentsChanged =
        savedEdits[annotation.id] !== undefined &&
        savedEdits[annotation.id] !== annotation.contents;
      const sizeChanged = savedFontSizes[annotation.id] !== undefined;
      const colorChanged =
        color.toLowerCase() !== annotation.color.toLowerCase();
      const dateChanged =
        annotation.kind === 'signature' &&
        signatureDate !== annotation.signatureDate;
      shown.push({
        ...annotation,
        page,
        contents,
        color,
        fontSize,
        signatureDate,
        rects: geometry
          ? geometry.rects
          : moved
            ? translateRects(annotation.rects, move.dx, move.dy)
            : annotation.rects,
        quads: geometry
          ? geometry.quads
          : moved
            ? translateQuads(annotation.quads, move.dx, move.dy)
            : annotation.quads,
        inkLists: moved
          ? translateInkLists(annotation.inkLists, move.dx, move.dy)
          : annotation.inkLists,
        edited:
          contentsChanged ||
          moved ||
          !!geometry ||
          sizeChanged ||
          colorChanged ||
          dateChanged,
      });
    }
    for (const draft of drafts) {
      const page = pageByKey.get(draft.entryKey);
      if (page === undefined) continue;
      shown.push({
        id: draft.id,
        kind: draft.kind,
        page,
        entryKey: draft.entryKey,
        rects: draft.rects,
        quads: draft.quads,
        inkLists: draft.inkLists,
        contents: draft.contents,
        title: 'You',
        color: draft.color,
        fontSize: draft.fontSize ?? TEXT_FONT_SIZE,
        ...(draft.signature ? { signature: draft.signature } : {}),
        ...(draft.signatureDate
          ? { signatureDate: draft.signatureDate }
          : {}),
        draft: true,
      });
    }
    return shown;
  }, [
    annotations,
    drafts,
    plan,
    removedSavedSet,
    savedEdits,
    savedMoves,
    savedGeometry,
    savedFontSizes,
    savedColors,
    savedDates,
  ]);

  const currentAnnotations = useMemo(
    () => displayAnnotations.filter((item) => item.page === pageNumber - 1),
    [displayAnnotations, pageNumber],
  );
  const selectedAnnotation = useMemo(
    () => displayAnnotations.find((item) => item.id === selectedId) ?? null,
    [displayAnnotations, selectedId],
  );

  function editForTextLine(line: PdfTextLine): PdfTextEdit | undefined {
    if (!entry) return undefined;
    return textEdits.find(
      (edit) =>
        edit.entryKey === entry.key &&
        (edit.lineKey === line.key ||
          (line.editId !== undefined && edit.id === line.editId)),
    );
  }

  const currentTextLines = useMemo(() => {
    if (!entry || textEntryKey !== entry.key) return [];
    const edits = textEdits.filter((edit) => edit.entryKey === entry.key);
    return applyTextEdits(textLines, edits);
  }, [entry, textEntryKey, textLines, textEdits]);

  const selectedTextLine = useMemo(
    () =>
      currentTextLines.find((line) => line.key === selectedTextKey) ?? null,
    [currentTextLines, selectedTextKey],
  );
  const selectedTextEdit = selectedTextLine
    ? editForTextLine(selectedTextLine)
    : undefined;

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    let cancelled = false;
    let task: PDFDocumentLoadingTask | null = null;
    // Keep the previous document alive until its replacement has loaded.
    // Effects in this commit may still render from it, and destroying it here
    // would make those renders throw inside pdf.js.
    const previous = taskRef.current;

    const sessionKey = `${root}:${record.id}`;
    sessionKeyRef.current = sessionKey;
    sourcePasswordRef.current = sourcePasswordsRef.current.get(sessionKey) ?? '';
    const savedPassword = sourcePasswordRef.current;
    let autoTried = false;
    let savedTried = false;
    passwordCancelledRef.current = false;
    passwordAttemptedRef.current = false;
    passwordUpdateRef.current = null;

    setLoading(true);
    setPdf(null);
    setActive(null);
    setBaseSize(null);
    setPageNumber(1);
    setPageDraft('1');
    setFields([]);
    setFormValues({});
    setSavedFormValues({});
    setShowForm(false);
    setInsertOpen(false);
    setExtractOpen(false);
    setInlineForm(true);
    setAnnotations([]);
    setDrafts([]);
    setSavedEdits({});
    setSavedMoves({});
    setSavedGeometry({});
    setSavedFontSizes({});
    setRemovedSaved([]);
    setSavedColors({});
    setSavedDates({});
    setSignatureOpen(false);
    setPendingSignature(null);
    clearHistory();
    setViewMode('read');
    setSearchOpen(false);
    setSearchQuery('');
    setSearchResults([]);
    setSearchIndex(-1);
    setTool('select');
    setTextSize(TEXT_FONT_SIZE);
    setSelectedId(null);
    setShowText(false);
    setTextLines([]);
    setTextEntryKey(null);
    setTextEdits([]);
    setSelectedTextKey(null);
    setTextDraft('');
    setRedactions([]);
    setRedactionMode(false);
    setMetadata({ ...EMPTY_PDF_METADATA });
    setSavedMetadata({ ...EMPTY_PDF_METADATA });
    setMetadataOpen(false);
    setSecurity(clonePdfSecuritySettings(EMPTY_PDF_SECURITY_SETTINGS));
    setSecurityOpen(false);
    setPendingSecurity(null);
    setCompression(false);
    setCertificateSignatures([]);
    setCertSignOpen(false);
    setExistingSignatures([]);
    setEncrypted(false);
    setPasswordPrompt(null);
    setSignatureConfirm(null);

    void (async () => {
      const buffer = await api.readDocumentBytes(root, record.id);
      if (cancelled) return;

      const bytes = new Uint8Array(buffer);

      // pdf.js transfers the buffer it is given to its worker, so hand it a
      // copy and keep the source bytes out of the worker's ownership.
      task = pdfjs.getDocument({ data: bytes.slice() });
      taskRef.current = task;
      task.onPassword = (
        updatePassword: (value: string | Error) => void,
        reason: number,
      ) => {
        if (cancelled) {
          updatePassword(new Error('Password cancelled'));
          return;
        }
        passwordUpdateRef.current = updatePassword;
        if (!savedTried && savedPassword) {
          savedTried = true;
          updatePassword(savedPassword);
          return;
        }
        if (!autoTried && !savedPassword) {
          // Many protected PDFs use an empty user password with an owner
          // password, and open without prompting. Try that once first.
          autoTried = true;
          updatePassword('');
          return;
        }
        void reason;
        setPasswordPrompt({ incorrect: passwordAttemptedRef.current });
      };

      let document: PDFDocumentProxy;
      try {
        document = await task.promise;
      } catch (cause) {
        if (taskRef.current === task) taskRef.current = null;
        await task.destroy().catch(() => undefined);
        if (cancelled) return;
        if (passwordCancelledRef.current) {
          passwordUpdateRef.current = null;
          void previous?.destroy();
          setLoading(false);
          setPasswordPrompt(null);
          onError('Password required to open this PDF.');
          return;
        }
        throw cause;
      }

      if (cancelled) {
        if (taskRef.current === task) taskRef.current = null;
        await task.destroy().catch(() => undefined);
        if (previous && previous !== task) void previous.destroy();
        return;
      }

      setPasswordPrompt(null);
      passwordUpdateRef.current = null;

      if (previous && previous !== task) void previous.destroy();

      setSourcePageCount(document.numPages);
      setPdf(document);
      dispatch({ type: 'reset', pageCount: document.numPages });

      try {
        const isEncrypted = (await document.getPermissions()) !== null;
        if (cancelled) return;
        setEncrypted(isEncrypted);
      } catch (cause) {
        console.warn('Could not read PDF permissions', cause);
      }

      try {
        const read = await document.getMetadata();
        if (cancelled) return;
        const info = pdfMetadataFromInfo(
          (read.info ?? {}) as Record<string, unknown>,
        );
        setMetadata(info);
        setSavedMetadata({ ...info });
      } catch (cause) {
        console.warn('Could not read PDF metadata', cause);
      }

      try {
        const signatures = await readPdfSignatures(document);
        if (cancelled) return;
        setExistingSignatures(signatures);
      } catch (cause) {
        console.warn('Could not read PDF signatures', cause);
      }

      try {
        const read = await readFormFields(document);
        if (cancelled) return;
        const values = formValuesOf(read);
        setFields(read);
        setFormValues(values);
        setSavedFormValues(cloneFormValues(values));
      } catch (cause) {
        // A malformed form should not stop the rest of the PDF from opening.
        console.warn('Could not read PDF form fields', cause);
      }

      try {
        const read = await readPageAnnotations(document);
        if (cancelled) return;
        setAnnotations(read);
      } catch (cause) {
        // Annotation parsing is best-effort; the page still renders.
        console.warn('Could not read PDF annotations', cause);
      }
    })().catch((cause) => {
      if (cancelled) return;
      void previous?.destroy();
      setLoading(false);
      setPasswordPrompt(null);
      onError(describeError(cause));
    });

    return () => {
      cancelled = true;
      passwordUpdateRef.current = null;
    };
  }, [root, record.id, version, onError]);

  useEffect(
    () => () => {
      const task = taskRef.current;
      taskRef.current = null;
      void task?.destroy();
      destroyInsertedDocuments();
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    api
      .listSavedSignatures()
      .then((list) => {
        if (!cancelled) setSavedSignatures(list);
      })
      .catch((cause) => {
        console.warn('Could not load saved signatures', cause);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (selectedId && !displayAnnotations.some((item) => item.id === selectedId)) {
      setSelectedId(null);
    }
  }, [displayAnnotations, selectedId]);

  useEffect(() => {
    if (
      selectedTextKey &&
      entry &&
      textEntryKey === entry.key &&
      !currentTextLines.some((line) => line.key === selectedTextKey)
    ) {
      setSelectedTextKey(null);
      setTextDraft('');
    }
  }, [currentTextLines, entry, selectedTextKey, textEntryKey]);

  useEffect(() => {
    if (tool !== 'signature') setPendingSignature(null);
  }, [tool]);

  useEffect(() => {
    if (!pdf || !entry) return;

    // Inserted pages have no page proxy in the source document. The render
    // branch below draws their blank or image preview from the entry itself.
    if (entry.insert) {
      setLoading(false);
      setActive(null);
      setBaseSize(insertPageSize(entry));
      return;
    }

    let cancelled = false;

    void pdf
      .getPage(entry.source + 1)
      .then((next) => {
        if (cancelled) return;
        const rotation = pageRotation(next, entry);
        const viewport = next.getViewport({ scale: 1, rotation });
        setBaseSize({ width: viewport.width, height: viewport.height });
        setActive({ page: next, rotation });
        setLoading(false);
      })
      .catch((cause) => {
        if (cancelled) return;
        setLoading(false);
        onError(describeError(cause));
      });

    return () => {
      cancelled = true;
    };
  }, [pdf, entry, onError]);

  useEffect(() => {
    if (!showText || !active || !entry) {
      setTextLines([]);
      setTextEntryKey(null);
      setSelectedTextKey(null);
      setTextDraft('');
      return;
    }

    let cancelled = false;
    const entryKey = entry.key;
    setTextLines([]);
    setTextEntryKey(null);
    setSelectedTextKey(null);
    setTextDraft('');

    void readPageText(active.page)
      .then((lines) => {
        if (cancelled) return;
        setTextLines(lines);
        setTextEntryKey(entryKey);
      })
      .catch((cause) => {
        if (cancelled) return;
        // Text editing is optional; the page still renders without it.
        console.warn('Could not read PDF text', cause);
        setTextEntryKey(entryKey);
      });

    return () => {
      cancelled = true;
    };
  }, [showText, active, entry?.key]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;

    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setSize({ width: rect.width, height: rect.height });
    });

    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (pageCount === 0 || pageNumber <= pageCount) return;
    setPageNumber(pageCount);
    setPageDraft(String(pageCount));
  }, [pageCount, pageNumber]);

  const scale = useMemo(() => {
    if (!baseSize) return 1;

    const availableWidth = Math.max(size.width - PAGE_PADDING * 2, 160);
    const availableHeight = Math.max(size.height - PAGE_PADDING * 2, 160);
    const widthScale = availableWidth / baseSize.width;
    const heightScale = availableHeight / baseSize.height;

    const raw =
      fit === 'width'
        ? widthScale
        : fit === 'page'
          ? Math.min(widthScale, heightScale)
          : zoom;

    return Math.min(MAX_SCALE, Math.max(MIN_SCALE, raw));
  }, [baseSize, size, fit, zoom]);

  const viewport = useMemo(() => {
    if (!active) return null;
    return active.page.getViewport({ scale, rotation: active.rotation });
  }, [active, scale]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!active || !canvas || mode !== 'single') return;

    let cancelled = false;
    let task: RenderTask | null = null;

    const viewport = active.page.getViewport({
      scale,
      rotation: active.rotation,
    });
    const ratio = Math.min(window.devicePixelRatio || 1, 2.5);

    canvas.width = Math.floor(viewport.width * ratio);
    canvas.height = Math.floor(viewport.height * ratio);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;

    void (async () => {
      // The canvas paints unsupported annotations and form widgets. Supported
      // annotations are painted by our overlay, so skip their appearances here
      // or saved text boxes would show their text twice.
      const overlayIds = new Set<string>();
      try {
        const pageAnnotations = await active.page.getAnnotations();
        for (const id of overlayAnnotationIds(pageAnnotations)) {
          overlayIds.add(id);
        }
      } catch {
        // Keep rendering the page even if its annotation list cannot be read.
      }
      // Inline form controls replace the widget appearances on the canvas.
      for (const id of inlineWidgetIds) overlayIds.add(id);
      if (cancelled) return;

      let skipDepth = 0;
      try {
        task = active.page.render({
          canvas,
          viewport,
          transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
          annotationMode: pdfjs.AnnotationMode.ENABLE,
          operationsFilter:
            overlayIds.size === 0
              ? undefined
              : (index, operatorList) => {
                  const op = operatorList.fnArray[index];
                  if (op === pdfjs.OPS.beginAnnotation) {
                    if (overlayIds.has(operatorList.argsArray[index][0])) {
                      skipDepth += 1;
                      return false;
                    }
                  } else if (
                    op === pdfjs.OPS.endAnnotation &&
                    skipDepth > 0
                  ) {
                    skipDepth -= 1;
                    return false;
                  }
                  return skipDepth === 0;
                },
        });
      } catch (cause) {
        if (!cancelled) onError(describeError(cause));
        return;
      }

      task.promise.catch((cause: unknown) => {
        if (cancelled) return;
        const name = (cause as { name?: string } | null)?.name;
        if (name === 'RenderingCancelledException') return;
        onError(describeError(cause));
      });
    })();

    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [active, scale, mode, onError, inlineWidgetIds]);

  const buildBytes = useCallback(async (flatten = false) => {
    if (!pdf) throw new Error('The PDF is still loading.');

    // Persist only the fields the user actually changed. This also clears
    // values that were edited and then changed back.
    applyFormChanges(pdf, fields, formValues, savedFormValues);
    return buildEditedPdfBytes(
      pdf,
      plan,
      sourcePageCount,
      fields.length > 0,
      drafts,
      savedChanges,
      textEdits,
      flatten,
      activeRedactions,
      {
        metadata: metadataDirty ? metadata : null,
        security: securityDirty ? security : null,
        sourcePassword: sourcePasswordRef.current,
        compression,
        certificateSignatures,
      },
    );
  }, [
    pdf,
    fields,
    formValues,
    savedFormValues,
    plan,
    sourcePageCount,
    drafts,
    savedChanges,
    textEdits,
    activeRedactions,
    metadataDirty,
    metadata,
    securityDirty,
    security,
    compression,
    certificateSignatures,
  ]);

  function requestRedactionConfirm(action: 'save' | 'export'): Promise<boolean> {
    return new Promise((resolve) => {
      redactionConfirmResolve.current?.(false);
      redactionConfirmResolve.current = resolve;
      setRedactionConfirm(action);
    });
  }

  function settleRedactionConfirm(ok: boolean) {
    const resolve = redactionConfirmResolve.current;
    redactionConfirmResolve.current = null;
    setRedactionConfirm(null);
    resolve?.(ok);
  }

  function requestSignatureConfirm(action: 'save' | 'export'): Promise<boolean> {
    return new Promise((resolve) => {
      signatureConfirmResolve.current?.(false);
      signatureConfirmResolve.current = resolve;
      setSignatureConfirm(action);
    });
  }

  function settleSignatureConfirm(ok: boolean) {
    const resolve = signatureConfirmResolve.current;
    signatureConfirmResolve.current = null;
    setSignatureConfirm(null);
    resolve?.(ok);
  }

  function submitPassword(password: string) {
    const update = passwordUpdateRef.current;
    if (!update) return;
    passwordUpdateRef.current = null;
    passwordAttemptedRef.current = true;
    sourcePasswordRef.current = password;
    sourcePasswordsRef.current.set(sessionKeyRef.current, password);
    setPasswordPrompt(null);
    update(password);
  }

  function cancelPassword() {
    passwordCancelledRef.current = true;
    setPasswordPrompt(null);
    const update = passwordUpdateRef.current;
    passwordUpdateRef.current = null;
    update?.(new Error('Password cancelled'));
  }

  const save = useCallback(async () => {
    if (
      savingRef.current ||
      (!planDirty &&
        !formDirty &&
        !annotationDirty &&
        !textDirty &&
        !redactionDirty &&
        !metadataDirty &&
        !securityDirty &&
        !compressionDirty &&
        !certificateSignatureDirty)
    ) {
      return false;
    }
    if (!pdf) return false;

    if (activeRedactions.length > 0) {
      const confirmed = await requestRedactionConfirm('save');
      if (!confirmed) return false;
    }
    if (existingSignatures.length > 0) {
      const confirmed = await requestSignatureConfirm('save');
      if (!confirmed) return false;
    }

    savingRef.current = true;
    setBusy(true);

    try {
      const bytes = await buildBytes();
      const updated = await api.saveDocumentBytes(root, record.id, bytes);
      const nextEncryption = effectivePdfEncryption(security, {
        sourceEncrypted: encrypted,
        sourcePassword: sourcePasswordRef.current,
      });
      sourcePasswordRef.current = nextEncryption?.userPassword ?? '';
      sourcePasswordsRef.current.set(
        sessionKeyRef.current,
        sourcePasswordRef.current,
      );
      onRecordUpdated(updated);
      setSourcePageCount(plan.length);
      setSavedFormValues(cloneFormValues(formValues));
      setDrafts([]);
      setSavedEdits({});
      setSavedMoves({});
      setSavedGeometry({});
      setSavedFontSizes({});
      setRemovedSaved([]);
      setSavedColors({});
      setSavedDates({});
      setSavedMetadata({ ...metadata });
      setSecurity(clonePdfSecuritySettings(EMPTY_PDF_SECURITY_SETTINGS));
      setCompression(false);
      setCertificateSignatures([]);
      setExistingSignatures([]);
      setCertSignOpen(false);
      setMetadataOpen(false);
      setSecurityOpen(false);
      clearHistory();
      setSelectedId(null);
      setTool('select');
      setTextEdits([]);
      setSelectedTextKey(null);
      setTextDraft('');
      setRedactions([]);
      setRedactionMode(false);
      setSearchResults([]);
      setSearchIndex(-1);
      dispatch({ type: 'reset', pageCount: plan.length });
      setVersion((value) => value + 1);
      return true;
    } catch (cause) {
      onError(describeError(cause));
      return false;
    } finally {
      savingRef.current = false;
      setBusy(false);
    }
  }, [
    pdf,
    planDirty,
    formDirty,
    annotationDirty,
    textDirty,
    redactionDirty,
    metadataDirty,
    securityDirty,
    compressionDirty,
    certificateSignatureDirty,
    activeRedactions,
    existingSignatures.length,
    encrypted,
    security,
    metadata,
    buildBytes,
    formValues,
    plan.length,
    root,
    record.id,
    onRecordUpdated,
    onError,
  ]);

  async function splitPdf(ranges: PageRange[]) {
    if (!pdf) return;
    if (activeRedactions.length > 0) {
      const confirmed = await requestRedactionConfirm('export');
      if (!confirmed) return;
    }
    if (existingSignatures.length > 0) {
      const confirmed = await requestSignatureConfirm('export');
      if (!confirmed) return;
    }
    if (certificateSignatures.length > 0) {
      onError(
        'Save or remove the queued certificate signature before splitting this PDF.',
      );
      return;
    }

    setSplitBusy(true);
    setBusy(true);

    try {
      const encryption = effectivePdfEncryption(security, {
        sourceEncrypted: encrypted,
        sourcePassword: sourcePasswordRef.current,
      });
      const data = await buildBytes();
      const parts = await splitPdfBytes(data, ranges, {
        password: encryption?.userPassword ?? '',
        encryption,
      });
      const base = record.name.replace(/\.pdf$/i, '');

      for (const part of parts) {
        const label =
          part.range.from === part.range.to
            ? `page ${part.range.from + 1}`
            : `pages ${part.range.from + 1}-${part.range.to + 1}`;
        await api.importBytes(
          root,
          `${base} - ${label}.pdf`,
          'application/pdf',
          part.bytes,
        );
      }

      await onLibraryChanged();
      setSplitOpen(false);
      onNotice(
        `Created ${parts.length} new PDF${parts.length === 1 ? '' : 's'}.`,
      );
    } catch (cause) {
      onError(describeError(cause));
    } finally {
      setSplitBusy(false);
      setBusy(false);
    }
  }

  function insertPages(inserts: PageInsert[], position: number) {
    if (busy || viewMode !== 'edit' || inserts.length === 0) return;
    const entries = inserts.map((insert) => insertedEntry(insert));
    changePlan({ type: 'insert', index: position, entries });
    setInsertOpen(false);
    setMode('single');
    // goTo() clamps against the plan length from this render, which is one
    // reducer update behind, so clamp against the new total directly.
    const totalPages = pageCount + entries.length;
    const target = Math.min(totalPages, Math.max(1, position + 1));
    setPageNumber(target);
    setPageDraft(String(target));
    onNotice(
      `Inserted ${entries.length} page${entries.length === 1 ? '' : 's'}.`,
    );
  }

  async function extractPages(indices: number[]) {
    if (!pdf || indices.length === 0) return;
    if (activeRedactions.length > 0) {
      const confirmed = await requestRedactionConfirm('export');
      if (!confirmed) return;
    }
    if (existingSignatures.length > 0) {
      const confirmed = await requestSignatureConfirm('export');
      if (!confirmed) return;
    }
    if (certificateSignatures.length > 0) {
      onError(
        'Save or remove the queued certificate signature before extracting pages.',
      );
      return;
    }

    setExtractBusy(true);
    setBusy(true);

    try {
      const encryption = effectivePdfEncryption(security, {
        sourceEncrypted: encrypted,
        sourcePassword: sourcePasswordRef.current,
      });
      const data = await buildBytes();
      const bytes = await extractPdfPages(data, indices, {
        password: encryption?.userPassword ?? '',
        encryption,
      });
      const base = record.name.replace(/\.pdf$/i, '');
      const created = await api.importBytes(
        root,
        `${base} - extracted.pdf`,
        'application/pdf',
        bytes,
      );

      await onLibraryChanged();
      setExtractOpen(false);
      onNotice(
        `Extracted ${indices.length} page${
          indices.length === 1 ? '' : 's'
        } into "${created.name}".`,
      );
    } catch (cause) {
      onError(describeError(cause));
    } finally {
      setExtractBusy(false);
      setBusy(false);
    }
  }

  const requestRedactionConfirmRef = useRef(requestRedactionConfirm);
  requestRedactionConfirmRef.current = requestRedactionConfirm;
  const requestSignatureConfirmRef = useRef(requestSignatureConfirm);
  requestSignatureConfirmRef.current = requestSignatureConfirm;

  useImperativeHandle(
    ref,
    () => ({
      isDirty: () =>
        !isIdentityPlan(plan, sourcePageCount) ||
        !formValuesEqual(formValues, savedFormValues) ||
        drafts.length > 0 ||
        savedChanges.length > 0 ||
        textEdits.length > 0 ||
        activeRedactions.length > 0 ||
        metadataDirty ||
        securityDirty ||
        compressionDirty ||
        certificateSignatureDirty,
      save,
      buildBytes,
      confirmExport: async (flatten: boolean) => {
        if (activeRedactions.length > 0) {
          const confirmed = await requestRedactionConfirmRef.current('export');
          if (!confirmed) return false;
        }
        if (
          existingSignatures.length > 0 &&
          (dirty || flatten)
        ) {
          const confirmed = await requestSignatureConfirmRef.current('export');
          if (!confirmed) return false;
        }
        return true;
      },
    }),
    [
      plan,
      sourcePageCount,
      formValues,
      savedFormValues,
      drafts,
      savedChanges,
      textEdits,
      activeRedactions,
      metadataDirty,
      securityDirty,
      compressionDirty,
      certificateSignatureDirty,
      existingSignatures.length,
      dirty,
      save,
      buildBytes,
    ],
  );

  function goTo(next: number) {
    if (pageCount === 0) return;

    const clamped = Math.min(pageCount, Math.max(1, Math.round(next)));
    setPageNumber(clamped);
    setPageDraft(String(clamped));
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (hasOpenDialog()) return;

      const mod = event.ctrlKey || event.metaKey;
      if (mod && !event.altKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        openSearch();
        return;
      }

      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.key === 'Escape' && searchOpen) {
        event.preventDefault();
        closeSearch();
        return;
      }

      if (viewMode === 'edit' && mod && !event.altKey) {
        const key = event.key.toLowerCase();
        if (key === 'z') {
          event.preventDefault();
          if (event.shiftKey) redo();
          else undo();
          return;
        }
        if (key === 'y') {
          event.preventDefault();
          redo();
          return;
        }
      }

      if (mode !== 'single') return;

      if (event.key === 'ArrowRight' || event.key === 'PageDown') {
        event.preventDefault();
        goTo(pageNumber + 1);
      } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        goTo(pageNumber - 1);
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pageNumber, pageCount, mode, searchOpen, viewMode, busy]);

  function zoomBy(factor: number) {
    setFit('none');
    setZoom(Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * factor)));
  }

  function openPage(index: number) {
    setMode('single');
    goTo(index + 1);
  }

  function changeFormValue(field: FormField, value: FormValue) {
    if (!pdf || busy || viewMode !== 'edit') return;
    pushHistory(`form:${field.key}`);
    setFormValues((values) => ({ ...values, [field.key]: value }));
    applyFormValue(pdf, field, value);
  }

  function setHistoryState(next: PdfHistory) {
    historyRef.current = next;
    setHistory(next);
  }

  function clearHistory() {
    setHistoryState(EMPTY_PDF_HISTORY);
  }

  /**
   * Record the editor state before a change. Page order/rotation, form
   * values, annotation edits, and text edits share this one stack. Tagged
   * changes (typing, dragging, resizing) collapse into one undo step.
   */
  function pushHistory(tag: string | null) {
    const snapshot = editorSnapshotRef.current;
    if (!snapshot) return;
    setHistoryState(recordPdfHistory(historyRef.current, snapshot, tag));
  }

  function changePlan(action: PlanAction) {
    if (busy || viewMode !== 'edit') return;
    pushHistory(null);
    dispatch(action);
  }

  function restoreSnapshot(snapshot: PdfEditorSnapshot) {
    dispatch({ type: 'replace', plan: snapshot.plan });
    setFormValues(cloneFormValues(snapshot.formValues));
    if (pdf) {
      resetFormValues(pdf, fields);
      applyFormValues(pdf, fields, snapshot.formValues);
    }
    const annotations = snapshot.annotations;
    setDrafts(annotations.drafts);
    setSavedEdits(annotations.savedEdits);
    setSavedMoves(annotations.savedMoves);
    setSavedGeometry(annotations.savedGeometry);
    setSavedFontSizes(annotations.savedFontSizes);
    setRemovedSaved(annotations.removedSaved);
    setSavedColors(annotations.savedColors);
    setSavedDates(annotations.savedDates);
    setTextEdits(snapshot.textEdits);
    setRedactions(snapshot.redactions ?? []);
    setMetadata({ ...snapshot.metadata });
    setSecurity(clonePdfSecuritySettings(snapshot.security));
    setCompression(snapshot.compression ?? false);
    setCertificateSignatures([...(snapshot.certificateSignatures ?? [])]);
    setPendingSignature(null);
    setSelectedId(null);
    setSelectedTextKey(null);
    setTextDraft('');
  }

  function undo(): boolean {
    const current = editorSnapshotRef.current;
    if (!current || busy) return false;
    const result = undoPdfHistory(historyRef.current, current);
    if (!result) return false;
    setHistoryState(result.history);
    restoreSnapshot(result.snapshot);
    return true;
  }

  function redo(): boolean {
    const current = editorSnapshotRef.current;
    if (!current || busy) return false;
    const result = redoPdfHistory(historyRef.current, current);
    if (!result) return false;
    setHistoryState(result.history);
    restoreSnapshot(result.snapshot);
    return true;
  }

  function nextAnnotationId(): string {
    annotationCounter.current += 1;
    return `nook-${Date.now().toString(36)}-${annotationCounter.current}`;
  }

  function addNote(point: [number, number]) {
    if (!entry) return;

    pushHistory(null);
    const id = nextAnnotationId();
    setDrafts((current) => [
      ...current,
      createNoteDraft(id, entry.key, entry.source, point),
    ]);
    selectAnnotation(id);
    setShowAnnotations(true);
    setTool('select');
  }

  function addMarkup(
    kind: MarkupKind,
    start: { x: number; y: number },
    end: { x: number; y: number },
  ) {
    if (!entry || !viewport) return;

    pushHistory(null);
    const id = nextAnnotationId();
    setDrafts((current) => [
      ...current,
      createMarkupDraft(
        id,
        entry.key,
        entry.source,
        viewport,
        start,
        end,
        kind,
      ),
    ]);
    selectAnnotation(id);
    setShowAnnotations(true);
    setTool('select');
  }

  function addInk(path: number[]) {
    if (!entry || path.length < 4) return;

    pushHistory(null);
    const id = nextAnnotationId();
    setDrafts((current) => [
      ...current,
      createInkDraft(id, entry.key, entry.source, path),
    ]);
    selectAnnotation(id);
    setShowAnnotations(true);
    setTool('select');
  }

  function addText(
    start: { x: number; y: number },
    end: { x: number; y: number },
  ) {
    if (!entry || !viewport) return;

    pushHistory(null);
    const id = nextAnnotationId();
    setDrafts((current) => [
      ...current,
      createTextDraft(
        id,
        entry.key,
        entry.source,
        viewport,
        start,
        end,
        textSize,
      ),
    ]);
    selectAnnotation(id);
    setShowAnnotations(true);
    setTool('select');
  }

  function addSignature(point: [number, number]) {
    if (!entry || !pendingSignature) {
      setTool('select');
      return;
    }

    pushHistory(null);
    const id = nextAnnotationId();
    setDrafts((current) => [
      ...current,
      createSignatureDraft(
        id,
        entry.key,
        entry.source,
        point,
        pendingSignature.source,
        pendingSignature.color,
        pendingSignature.date,
      ),
    ]);
    selectAnnotation(id);
    setShowAnnotations(true);
    setPendingSignature(null);
    setTool('select');
  }

  function removeDraft(id: string) {
    pushHistory(null);
    setDrafts((current) => current.filter((draft) => draft.id !== id));
    setSelectedId((current) => (current === id ? null : current));
  }

  function nextTextEditId(): string {
    textEditCounter.current += 1;
    return `nookedit-text-${Date.now().toString(36)}-${textEditCounter.current}`;
  }

  function selectTextLine(line: PdfTextLine) {
    const existing = editForTextLine(line);
    skipTextCommitRef.current = false;
    setSelectedId(null);
    setSelectedTextKey(line.key);
    setTextDraft(existing?.text ?? line.text);
  }

  function cancelTextEditing() {
    skipTextCommitRef.current = true;
    setSelectedTextKey(null);
    setTextDraft('');
  }

  function applyTextEdit() {
    if (skipTextCommitRef.current) {
      skipTextCommitRef.current = false;
      return;
    }
    if (!entry || !selectedTextLine) return;

    const existing = editForTextLine(selectedTextLine);
    const text = textDraft;

    // A line that was opened but never changed needs no cover, redraw, or
    // reverse history step. Keep the selection so focus can move to the
    // properties bar input without dismissing it.
    if (!existing && text === selectedTextLine.text) return;
    if (existing && text === existing.text) return;

    let color = existing?.color ?? selectedTextLine.color;
    let background = existing?.background ?? selectedTextLine.background;
    if (!existing) {
      const canvas = canvasRef.current;
      if (canvas && viewport) {
        const sampled = sampleTextColors(canvas, viewport, selectedTextLine.rect);
        color = sampled.color;
        background = sampled.background;
      }
    }

    pushHistory(null);
    const next: PdfTextEdit = {
      id: existing?.id ?? selectedTextLine.editId ?? nextTextEditId(),
      lineKey: selectedTextLine.key,
      entryKey: entry.key,
      page: entry.source,
      rect: selectedTextLine.rect,
      baseline: selectedTextLine.baseline,
      size: fitTextSize(text, selectedTextLine.size, selectedTextLine.width),
      width: selectedTextLine.width,
      before:
        existing?.before ?? selectedTextLine.before ?? selectedTextLine.text,
      text,
      color,
      background,
    };

    setTextEdits((current) => {
      const index = current.findIndex(
        (edit) =>
          edit.entryKey === entry.key &&
          (edit.id === next.id || edit.lineKey === next.lineKey),
      );
      if (index === -1) return [...current, next];
      const copy = [...current];
      copy[index] = next;
      return copy;
    });
    setSelectedTextKey(next.lineKey);
  }

  function revertTextEdit(edit: PdfTextEdit) {
    pushHistory(null);
    setTextEdits((current) => current.filter((item) => item.id !== edit.id));
    if (selectedTextEdit?.id === edit.id) {
      setSelectedTextKey(null);
      setTextDraft('');
    }
  }

  function changeDraft(id: string, contents: string) {
    const current = drafts.find((draft) => draft.id === id);
    if (!current || current.contents === contents) return;
    pushHistory(`edit:${id}`);
    setDrafts((current) =>
      current.map((draft) =>
        draft.id === id ? { ...draft, contents } : draft,
      ),
    );
  }

  function removeSaved(id: string) {
    pushHistory(null);
    setRemovedSaved((current) =>
      current.includes(id) ? current : [...current, id],
    );
    setSelectedId((current) => (current === id ? null : current));
  }

  function changeSaved(id: string, contents: string) {
    const annotation = annotations.find((item) => item.id === id);
    if (!annotation) return;
    if ((savedEdits[id] ?? annotation.contents) === contents) return;

    pushHistory(`edit:${id}`);
    setSavedEdits((current) => {
      const next = { ...current };
      if (contents === annotation.contents) delete next[id];
      else next[id] = contents;
      return next;
    });
  }

  function changeAnnotationContents(id: string, contents: string) {
    if (drafts.some((draft) => draft.id === id)) changeDraft(id, contents);
    else changeSaved(id, contents);
  }

  function selectAnnotation(id: string | null) {
    if (id && selectedTextKey) {
      // Clicking an annotation does not focus a text field, so commit an
      // in-progress text edit before the selection moves away from its line.
      applyTextEdit();
    }
    setSelectedId(id);
    if (id) {
      skipTextCommitRef.current = true;
      setSelectedTextKey(null);
      setTextDraft('');
    }
  }

  function clearSelection() {
    if (selectedTextKey) applyTextEdit();
    setSelectedId(null);
    skipTextCommitRef.current = true;
    setSelectedTextKey(null);
    setTextDraft('');
  }

  function changeAnnotationColor(color: string) {
    if (!selectedAnnotation) return;
    const id = selectedAnnotation.id;
    const draft = drafts.find((item) => item.id === id);
    if (draft) {
      if (draft.color.toLowerCase() === color.toLowerCase()) return;
      pushHistory(`color:${id}`);
      setDrafts((current) =>
        current.map((item) =>
          item.id === id ? { ...item, color } : item,
        ),
      );
      return;
    }

    const saved = annotations.find((item) => item.id === id);
    if (!saved) return;
    if ((savedColors[id] ?? saved.color).toLowerCase() === color.toLowerCase()) {
      return;
    }
    pushHistory(`color:${id}`);
    setSavedColors((current) => {
      const next = { ...current };
      if (color.toLowerCase() === saved.color.toLowerCase()) delete next[id];
      else next[id] = color;
      return next;
    });
  }

  function changeAnnotationDate(date: string | undefined) {
    if (!selectedAnnotation || selectedAnnotation.kind !== 'signature') return;
    const id = selectedAnnotation.id;
    const draft = drafts.find((item) => item.id === id);
    if (draft) {
      if ((draft.signatureDate ?? undefined) === date) return;
      pushHistory(`date:${id}`);
      setDrafts((current) =>
        current.map((item) => {
          if (item.id !== id) return item;
          if (date) return { ...item, signatureDate: date };
          const { signatureDate: _removed, ...rest } = item;
          return rest;
        }),
      );
      return;
    }

    const saved = annotations.find((item) => item.id === id);
    if (!saved || saved.kind !== 'signature') return;
    const currentDate =
      savedDates[id] !== undefined || id in savedDates
        ? (savedDates[id] ?? undefined)
        : saved.signatureDate;
    if (currentDate === date) return;
    pushHistory(`date:${id}`);
    setSavedDates((current) => {
      const next = { ...current };
      if (date === saved.signatureDate) {
        delete next[id];
      } else if (date === undefined) {
        if (saved.signatureDate) next[id] = null;
        else delete next[id];
      } else {
        next[id] = date;
      }
      return next;
    });
  }

  function changeTextSize(size: number) {
    setTextSize(size);

    const draft = drafts.find(
      (item) => item.id === selectedId && item.kind === 'text',
    );
    if (draft) {
      if ((draft.fontSize ?? TEXT_FONT_SIZE) === size) return;
      pushHistory(`size:${draft.id}`);
      setDrafts((current) =>
        current.map((item) =>
          item.id === draft.id ? { ...item, fontSize: size } : item,
        ),
      );
      return;
    }

    const saved = annotations.find(
      (item) => item.id === selectedId && item.kind === 'text',
    );
    if (!saved) return;
    if (size === (saved.fontSize ?? TEXT_FONT_SIZE)) return;

    pushHistory(`size:${saved.id}`);
    setSavedFontSizes((current) => {
      const next = { ...current };
      if (size === (saved.fontSize ?? TEXT_FONT_SIZE)) delete next[saved.id];
      else next[saved.id] = size;
      return next;
    });
  }

  function moveAnnotation(id: string, dx: number, dy: number) {
    if (dx === 0 && dy === 0) return;
    if (drafts.some((draft) => draft.id === id)) {
      pushHistory(`move:${id}`);
      setDrafts((current) =>
        current.map((draft) =>
          draft.id === id
            ? {
                ...draft,
                rects: translateRects(draft.rects, dx, dy),
                quads: translateQuads(draft.quads, dx, dy),
                inkLists: translateInkLists(draft.inkLists, dx, dy),
              }
            : draft,
        ),
      );
      return;
    }

    if (!annotations.some((annotation) => annotation.id === id)) return;
    pushHistory(`move:${id}`);

    if (savedGeometry[id]) {
      setSavedGeometry((current) => {
        const geometry = current[id];
        if (!geometry) return current;
        return {
          ...current,
          [id]: {
            rects: translateRects(geometry.rects, dx, dy),
            quads: translateQuads(geometry.quads, dx, dy),
          },
        };
      });
      return;
    }

    setSavedMoves((current) => {
      const previous = current[id] ?? { dx: 0, dy: 0 };
      const next = { dx: previous.dx + dx, dy: previous.dy + dy };
      const updated = { ...current };
      if (hasMove(next)) updated[id] = next;
      else delete updated[id];
      return updated;
    });
  }

  function resizeAnnotation(id: string, geometry: PdfGeometry) {
    if (drafts.some((draft) => draft.id === id)) {
      pushHistory(`resize:${id}`);
      setDrafts((current) =>
        current.map((draft) =>
          draft.id === id
            ? { ...draft, rects: geometry.rects, quads: geometry.quads }
            : draft,
        ),
      );
      return;
    }

    if (!annotations.some((annotation) => annotation.id === id)) return;

    pushHistory(`resize:${id}`);
    setSavedGeometry((current) => ({ ...current, [id]: geometry }));
    setSavedMoves((current) => {
      if (!(id in current)) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  }

  function removeSelectedAnnotation() {
    if (!selectedAnnotation) return;
    if (selectedAnnotation.draft) removeDraft(selectedAnnotation.id);
    else removeSaved(selectedAnnotation.id);
  }

  function changeViewMode(next: 'read' | 'edit') {
    setViewMode(next);
    if (next === 'read') {
      setTool('select');
      setShowAnnotations(false);
      setShowText(false);
      setShowForm(false);
      setSignatureOpen(false);
      setPendingSignature(null);
      setRedactionMode(false);
      setMetadataOpen(false);
      setSecurityOpen(false);
      setCertSignOpen(false);
      clearSelection();
    }
  }

  function nextRedactionId(): string {
    redactionCounter.current += 1;
    return `nookedit-redaction-${Date.now().toString(36)}-${redactionCounter.current}`;
  }

  function addRedaction(rect: PdfRect) {
    if (
      !entry ||
      entry.insert ||
      busy ||
      viewMode !== 'edit' ||
      !redactionMode ||
      !isValidRect(rect)
    ) {
      return;
    }
    pushHistory(null);
    const mark: PdfRedactionMark = {
      id: nextRedactionId(),
      entryKey: entry.key,
      page: entry.source,
      rect,
    };
    setRedactions((current) => [...current, mark]);
  }

  function removeRedaction(id: string) {
    if (busy) return;
    pushHistory(null);
    setRedactions((current) => current.filter((mark) => mark.id !== id));
  }

  function clearRedactions() {
    if (busy || redactions.length === 0) return;
    pushHistory(null);
    setRedactions([]);
  }

  function toggleRedactionMode() {
    if (redactionMode) {
      setRedactionMode(false);
      return;
    }
    cancelTextEditing();
    setShowText(false);
    setShowAnnotations(false);
    setShowForm(false);
    setSignatureOpen(false);
    setPendingSignature(null);
    setTool('select');
    setMode('single');
    setRedactionMode(true);
  }

  function openSearch() {
    setSearchOpen(true);
    window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
  }

  function closeSearch() {
    searchRunRef.current += 1;
    setSearchOpen(false);
    setSearchQuery('');
    setSearchResults([]);
    setSearchIndex(-1);
    setSearchBusy(false);
  }

  function jumpToSearchHit(hit: PdfSearchHit) {
    setMode('single');
    goTo(hit.planIndex + 1);
  }

  function stepSearch(delta: number) {
    if (searchResults.length === 0) return;
    const base = searchIndex < 0 ? 0 : searchIndex;
    const next =
      (base + delta + searchResults.length) % searchResults.length;
    setSearchIndex(next);
    jumpToSearchHit(searchResults[next]);
  }

  async function runSearch(query: string) {
    const run = ++searchRunRef.current;
    const needle = query.trim();
    if (!pdf || !needle) {
      setSearchResults([]);
      setSearchIndex(-1);
      setSearchBusy(false);
      return;
    }

    setSearchBusy(true);
    try {
      const results = await searchPdfText(pdf, plan, textEdits, needle);
      if (run !== searchRunRef.current) return;
      setSearchResults(results);
      setSearchIndex(results.length > 0 ? 0 : -1);
      if (results.length > 0) jumpToSearchHit(results[0]);
    } catch (cause) {
      if (run !== searchRunRef.current) return;
      onError(describeError(cause));
      setSearchResults([]);
      setSearchIndex(-1);
    } finally {
      if (run === searchRunRef.current) setSearchBusy(false);
    }
  }

  useEffect(() => {
    if (!searchOpen) return;
    const timer = window.setTimeout(() => {
      void runSearch(searchQuery);
    }, 250);
    return () => window.clearTimeout(timer);
    // Re-run when the document, plan, or unsaved text edits change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchOpen, searchQuery, pdf, plan, textEdits]);

  function revert() {
    dispatch({ type: 'reset', pageCount: sourcePageCount });
    if (pdf) resetFormValues(pdf, fields);
    setFormValues(cloneFormValues(savedFormValues));
    setDrafts([]);
    setSavedEdits({});
    setSavedMoves({});
    setSavedGeometry({});
    setSavedFontSizes({});
    setRemovedSaved([]);
    setSavedColors({});
    setSavedDates({});
    setMetadata({ ...savedMetadata });
    setSecurity(clonePdfSecuritySettings(EMPTY_PDF_SECURITY_SETTINGS));
    setCompression(false);
    setCertificateSignatures([]);
    setMetadataOpen(false);
    setSecurityOpen(false);
    setPendingSecurity(null);
    setCertSignOpen(false);
    clearHistory();
    setPendingSignature(null);
    setTool('select');
    setTextEdits([]);
    setRedactions([]);
    setRedactionMode(false);
    setSearchResults([]);
    setSearchIndex(-1);
    clearSelection();
  }

  const currentSearchHits = useMemo(
    () => searchResults.filter((hit) => hit.planIndex === pageNumber - 1),
    [searchResults, pageNumber],
  );
  const activeSearchHit =
    searchIndex >= 0 ? (searchResults[searchIndex] ?? null) : null;

  return (
    <div className="pdf-viewer" data-mode={viewMode}>
      <Toolbar className="pdf-toolbar" label="PDF controls">
        <ToolbarGroup>
          <SegmentedControl<'read' | 'edit'>
            label="Editing mode"
            value={viewMode}
            options={[
              { value: 'read', label: 'Read' },
              { value: 'edit', label: 'Edit' },
            ]}
            onChange={changeViewMode}
          />
          {mode === 'single' ? (
            <>
              <IconButton
                label="Previous page"
                icon={<BackIcon />}
                onClick={() => goTo(pageNumber - 1)}
                disabled={pageNumber <= 1}
              />
              <form
                className="page-jump"
                onSubmit={(event) => {
                  event.preventDefault();
                  goTo(Number(pageDraft) || pageNumber);
                }}
              >
                <input
                  value={pageDraft}
                  onChange={(event) => setPageDraft(event.target.value)}
                  onBlur={() => setPageDraft(String(pageNumber))}
                  aria-label="Page number"
                  inputMode="numeric"
                  disabled={pageCount === 0}
                />
                <span>of {pageCount || pdf?.numPages || '…'}</span>
              </form>
              <IconButton
                label="Next page"
                icon={<ChevronRightIcon />}
                onClick={() => goTo(pageNumber + 1)}
                disabled={pageCount === 0 || pageNumber >= pageCount}
              />
            </>
          ) : (
            <span className="pdf-page-count">
              {pageCount} {pageCount === 1 ? 'page' : 'pages'}
            </span>
          )}
        </ToolbarGroup>

        <ToolbarGroup>
          {viewMode === 'edit' && (
            <>
              <Button
                variant="ghost"
                icon={<UndoIcon />}
                onClick={undo}
                disabled={history.past.length === 0 || busy}
                title="Undo the last PDF change (Ctrl+Z)"
              >
                Undo
              </Button>
              <Button
                variant="ghost"
                icon={<RedoIcon />}
                onClick={redo}
                disabled={history.future.length === 0 || busy}
                title="Redo the last PDF change (Ctrl+Y)"
              >
                Redo
              </Button>
              <Button
                variant="ghost"
                icon={<RevertIcon />}
                onClick={revert}
                disabled={!dirty || busy}
                title="Discard unsaved page, form, annotation, text, and redaction changes"
              >
                Revert
              </Button>
            </>
          )}

          <Button
            variant="ghost"
            icon={<SearchIcon />}
            onClick={openSearch}
            aria-pressed={searchOpen}
            title="Find text in this PDF (Ctrl+F)"
            disabled={!pdf}
          >
            Find
          </Button>

          <SegmentedControl<'single' | 'grid'>
            label="Page view"
            value={mode}
            options={[
              { value: 'single', label: 'Single', icon: <SinglePageIcon /> },
              { value: 'grid', label: 'Pages', icon: <GridIcon /> },
            ]}
            onChange={(next) => {
              setMode(next);
              if (next === 'grid') {
                setShowText(false);
                setRedactionMode(false);
                cancelTextEditing();
              }
            }}
          />

          <Button
            variant="ghost"
            icon={<SplitIcon />}
            onClick={() => setSplitOpen(true)}
            disabled={!pdf || busy || certificateSignatures.length > 0}
            title="Create new PDFs from pages of this document"
          >
            Split
          </Button>

          <Button
            variant="ghost"
            icon={<ExportIcon />}
            onClick={() => setExtractOpen(true)}
            disabled={!pdf || busy || certificateSignatures.length > 0}
            title="Save selected pages from this document as a new PDF"
          >
            Extract
          </Button>

          {viewMode === 'edit' && (
            <>
              <Button
                variant="ghost"
                icon={<ImportIcon />}
                onClick={() => setInsertOpen(true)}
                disabled={!pdf || busy}
                title="Insert blank pages, pages from another PDF, or images"
              >
                Insert
              </Button>

              {visibleFields.length > 0 && (
                <>
                  <Button
                    variant="ghost"
                    icon={<FormIcon />}
                    onClick={() => {
                      setRedactionMode(false);
                      setShowForm((value) => !value);
                    }}
                    aria-pressed={showForm}
                    title="Show the fillable form fields"
                  >
                    {showForm ? 'Hide form' : `Form (${visibleFields.length})`}
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setRedactionMode(false);
                      setInlineForm((value) => !value);
                    }}
                    aria-pressed={inlineForm}
                    title="Fill form fields directly on the page"
                  >
                    Fill on page
                  </Button>
                </>
              )}

              <Button
                variant="ghost"
                icon={<AnnotateIcon />}
                onClick={() => {
                  cancelTextEditing();
                  setShowText(false);
                  setRedactionMode(false);
                  setTool('select');
                  setShowAnnotations((value) => !value);
                }}
                aria-pressed={showAnnotations}
                title="Show notes and highlights"
                disabled={!pdf}
              >
                {showAnnotations
                  ? 'Hide annotations'
                  : displayAnnotations.length > 0
                    ? `Annotate (${displayAnnotations.length})`
                    : 'Annotate'}
              </Button>

              <Button
                variant="ghost"
                icon={<SignatureIcon />}
                onClick={() => {
                  cancelTextEditing();
                  setShowText(false);
                  setRedactionMode(false);
                  setMode('single');
                  setSignatureOpen(true);
                }}
                aria-pressed={tool === 'signature'}
                title="Add a signature to this page"
                disabled={!pdf || busy}
              >
                Sign
              </Button>

              <Button
                variant="ghost"
                icon={<TextEditIcon />}
                onClick={() => {
                  cancelTextEditing();
                  setShowAnnotations(false);
                  setRedactionMode(false);
                  setTool('select');
                  if (!showText) setMode('single');
                  setShowText((value) => !value);
                }}
                aria-pressed={showText}
                title="Edit the document's text in place"
                disabled={!pdf}
              >
                {showText
                  ? 'Hide text editing'
                  : textEdits.length > 0
                    ? `Edit text (${textEdits.length})`
                    : 'Edit text'}
              </Button>

              <Button
                variant="ghost"
                icon={<RedactIcon />}
                onClick={toggleRedactionMode}
                aria-pressed={redactionMode}
                title="Permanently remove content under marked areas"
                disabled={!pdf || busy}
              >
                {redactionMode
                  ? 'Hide redaction'
                  : activeRedactions.length > 0
                    ? `Redact (${activeRedactions.length})`
                    : 'Redact'}
              </Button>

              <Button
                variant="ghost"
                onClick={() => setMetadataOpen(true)}
                title="Edit the PDF title, author, subject, keywords, and dates"
                disabled={!pdf || busy}
              >
                Properties
              </Button>

              <Button
                variant="ghost"
                onClick={() => setSecurityOpen(true)}
                title={
                  encrypted
                    ? 'Change or remove password protection'
                    : 'Protect this PDF with a password'
                }
                disabled={!pdf || busy}
              >
                {encrypted ? 'Security (encrypted)' : 'Security'}
              </Button>

              <Button
                variant="ghost"
                icon={<SignatureIcon />}
                onClick={() => {
                  setMode('single');
                  setCertSignOpen(true);
                }}
                title="Add a certificate-based PDF signature"
                disabled={!pdf || busy}
              >
                {certificateSignatures.length > 0
                  ? 'Certificate (queued)'
                  : existingSignatures.length > 0
                    ? `Certificate (${existingSignatures.length})`
                    : 'Certificate'}
              </Button>

              <Button
                variant="ghost"
                onClick={() => {
                  pushHistory(null);
                  setCompression((value) => !value);
                }}
                aria-pressed={compression}
                title="Losslessly compress streams when saving or exporting"
                disabled={!pdf || busy}
              >
                {compression ? 'Compress: on' : 'Compress'}
              </Button>
            </>
          )}

          {mode === 'single' && (
            <>
              <IconButton
                label="Zoom out"
                icon={<ZoomOutIcon />}
                onClick={() => zoomBy(1 / 1.2)}
              />
              <span className="pdf-zoom">{Math.round(scale * 100)}%</span>
              <IconButton
                label="Zoom in"
                icon={<ZoomInIcon />}
                onClick={() => zoomBy(1.2)}
              />
              <Button
                variant="ghost"
                onClick={() => setFit('width')}
                aria-pressed={fit === 'width'}
              >
                Fit width
              </Button>
              <Button
                variant="ghost"
                onClick={() => setFit('page')}
                aria-pressed={fit === 'page'}
              >
                Fit page
              </Button>
            </>
          )}
        </ToolbarGroup>
      </Toolbar>

      {searchOpen && (
        <PdfSearchBar
          query={searchQuery}
          busy={searchBusy}
          index={searchIndex}
          count={searchResults.length}
          inputRef={searchInputRef}
          onChange={setSearchQuery}
          onPrev={() => stepSearch(-1)}
          onNext={() => stepSearch(1)}
          onClose={closeSearch}
        />
      )}

      {viewMode === 'edit' && (selectedAnnotation || selectedTextLine) && (
        <PdfPropertiesBar
          annotation={selectedAnnotation}
          textLine={selectedTextLine}
          textValue={textDraft}
          textEdited={!!selectedTextEdit}
          textSize={textSize}
          onAnnotationContentsChange={(value) => {
            if (selectedAnnotation) {
              changeAnnotationContents(selectedAnnotation.id, value);
            }
          }}
          onTextValueChange={setTextDraft}
          onApplyText={applyTextEdit}
          onCancelText={cancelTextEditing}
          onTextSizeChange={changeTextSize}
          onColorChange={changeAnnotationColor}
          onDateChange={changeAnnotationDate}
          onRemoveAnnotation={removeSelectedAnnotation}
          onClose={clearSelection}
        />
      )}

      <div className="pdf-body">
        <div
          className={mode === 'grid' ? 'pdf-grid' : 'pdf-scroll'}
          ref={containerRef}
        >
          {mode === 'grid' ? (
            plan.map((page, index) => (
              <article className="pdf-page-card" key={page.key}>
                <button
                  type="button"
                  className="pdf-page-open"
                  onClick={() => openPage(index)}
                  title={`Open page ${index + 1}`}
                >
                  <PageThumbnail pdf={pdf} entry={page} />
                  <span className="pdf-page-number">{index + 1}</span>
                </button>
                <div className="pdf-page-actions">
                  {viewMode === 'edit' && (
                    <>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() =>
                      changePlan({ type: 'rotate', index, delta: -90 })
                    }
                    aria-label={`Rotate page ${index + 1} left`}
                    title="Rotate left"
                    disabled={busy}
                  >
                    ↺
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() =>
                      changePlan({ type: 'rotate', index, delta: 90 })
                    }
                    aria-label={`Rotate page ${index + 1} right`}
                    title="Rotate right"
                    disabled={busy}
                  >
                    ↻
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() =>
                      changePlan({ type: 'move', index, delta: -1 })
                    }
                    aria-label={`Move page ${index + 1} left`}
                    title="Move left"
                    disabled={index === 0 || busy}
                  >
                    ←
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() =>
                      changePlan({ type: 'move', index, delta: 1 })
                    }
                    aria-label={`Move page ${index + 1} right`}
                    title="Move right"
                    disabled={index === pageCount - 1 || busy}
                  >
                    →
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => changePlan({ type: 'duplicate', index })}
                    aria-label={`Duplicate page ${index + 1}`}
                    title="Duplicate"
                    disabled={busy}
                  >
                    ⧉
                  </button>
                  <button
                    type="button"
                    className="ghost danger"
                    onClick={() => changePlan({ type: 'remove', index })}
                    aria-label={`Delete page ${index + 1}`}
                    title="Delete"
                    disabled={pageCount <= 1 || busy}
                  >
                    ✕
                  </button>
                    </>
                  )}
                </div>
              </article>
            ))
          ) : entry?.insert ? (
            <>
              <div
                className="pdf-canvas-wrap pdf-insert-wrap"
                style={
                  baseSize
                    ? {
                        width: baseSize.width * scale,
                        height: baseSize.height * scale,
                      }
                    : undefined
                }
              >
                <InsertPagePreview entry={entry} scale={scale} />
              </div>
              {loading && <p className="pdf-loading">Loading PDF…</p>}
            </>
          ) : (
            <>
              <div
                className="pdf-canvas-wrap"
                style={
                  viewport
                    ? { width: viewport.width, height: viewport.height }
                    : undefined
                }
              >
                <canvas ref={canvasRef} className="pdf-canvas" />
                {viewport && currentSearchHits.length > 0 && (
                  <SearchHighlightLayer
                    viewport={viewport}
                    hits={currentSearchHits}
                    activeHit={activeSearchHit}
                  />
                )}
                {viewport && (
                  <AnnotationLayer
                    viewport={viewport}
                    annotations={currentAnnotations}
                    tool={
                      viewMode === 'edit' && !redactionMode ? tool : 'select'
                    }
                    readOnly={viewMode !== 'edit' || redactionMode}
                    selectedId={viewMode === 'edit' ? selectedId : null}
                    onAddNote={addNote}
                    onAddMarkup={addMarkup}
                    onAddInk={addInk}
                    onAddText={addText}
                    onAddSignature={addSignature}
                    onSelect={(id) => {
                      if (id) selectAnnotation(id);
                      else clearSelection();
                    }}
                    onMoveAnnotation={moveAnnotation}
                    onResizeAnnotation={resizeAnnotation}
                    onEditText={changeAnnotationContents}
                  />
                )}
                {viewport && viewMode === 'edit' && showText && !redactionMode && (
                  <TextEditLayer
                    viewport={viewport}
                    lines={currentTextLines}
                    selectedKey={selectedTextKey}
                    draft={textDraft}
                    onSelect={selectTextLine}
                    onDraftChange={setTextDraft}
                    onApply={applyTextEdit}
                    onCancel={cancelTextEditing}
                  />
                )}
                {viewport && inlineFormActive && entry && !redactionMode && (
                  <PdfFormOverlay
                    viewport={viewport}
                    fields={inlineFields}
                    sourcePage={entry.source}
                    values={formValues}
                    busy={busy}
                    onChange={changeFormValue}
                  />
                )}
                {viewport && viewMode === 'edit' && redactionMode && (
                  <RedactionLayer
                    viewport={viewport}
                    marks={currentRedactions}
                    insertedPage={!!entry?.insert}
                    busy={busy}
                    onAdd={addRedaction}
                  />
                )}
              </div>
              {loading && <p className="pdf-loading">Loading PDF…</p>}
            </>
          )}
        </div>

        {viewMode === 'edit' && showForm && visibleFields.length > 0 && (
          <PdfFormPanel
            fields={visibleFields}
            values={formValues}
            busy={busy}
            onChange={changeFormValue}
            onGoToPage={openPage}
          />
        )}

        {viewMode === 'edit' && showAnnotations && (
          <PdfAnnotationPanel
            annotations={displayAnnotations}
            tool={tool}
            selectedId={selectedId}
            textSize={textSize}
            onToolChange={setTool}
            onTextSizeChange={changeTextSize}
            onGoToPage={openPage}
            onSelect={(annotation) => selectAnnotation(annotation.id)}
            onRemoveDraft={removeDraft}
            onChangeDraft={changeDraft}
            onRemoveSaved={removeSaved}
            onChangeSaved={changeSaved}
            onRequestSignature={() => {
              setMode('single');
              setSignatureOpen(true);
            }}
            onClose={() => {
              setShowAnnotations(false);
              setTool('select');
            }}
          />
        )}

        {viewMode === 'edit' && showText && (
          <PdfTextPanel
            selected={selectedTextLine}
            edit={selectedTextEdit}
            edits={textEdits}
            busy={busy}
            onRevert={revertTextEdit}
            onClose={() => {
              setShowText(false);
              cancelTextEditing();
            }}
          />
        )}

        {viewMode === 'edit' && redactionMode && (
          <PdfRedactionPanel
            items={redactionItems}
            currentPage={pageNumber}
            busy={busy}
            onGoToPage={openPage}
            onRemove={removeRedaction}
            onClear={clearRedactions}
            onClose={() => setRedactionMode(false)}
          />
        )}
      </div>

      {splitOpen && (
        <PdfSplitDialog
          name={record.name}
          pageCount={plan.length}
          busy={splitBusy}
          onCancel={() => setSplitOpen(false)}
          onConfirm={(ranges) => void splitPdf(ranges)}
        />
      )}

      {extractOpen && (
        <PdfExtractDialog
          name={record.name}
          pageCount={plan.length}
          busy={extractBusy}
          onCancel={() => setExtractOpen(false)}
          onConfirm={(indices) => void extractPages(indices)}
        />
      )}

      {insertOpen && (
        <PdfInsertDialog
          pageCount={plan.length}
          currentPage={pageNumber}
          busy={busy}
          onCancel={() => setInsertOpen(false)}
          onConfirm={insertPages}
        />
      )}

      {signatureOpen && (
        <SignatureDialog
          saved={savedSignatures}
          onCancel={() => setSignatureOpen(false)}
          onPlace={(source, color, date) => {
            setPendingSignature({ source, color, date });
            setSelectedId(null);
            setTool('signature');
            setShowAnnotations(true);
            setRedactionMode(false);
            setMode('single');
            setSignatureOpen(false);
            onNotice('Click the page to place the signature.');
          }}
          onSave={async (signature) => {
            const saved = await api.saveSignature(signature);
            setSavedSignatures((current) => [
              saved,
              ...current.filter((item) => item.id !== saved.id),
            ]);
            return saved;
          }}
          onDelete={async (id) => {
            await api.deleteSignature(id);
            setSavedSignatures((current) =>
              current.filter((item) => item.id !== id),
            );
          }}
        />
      )}

      {redactionConfirm && (
        <ConfirmDialog
          busy={false}
          title={
            redactionConfirm === 'save'
              ? 'Apply redactions and save?'
              : 'Apply redactions to exported copy?'
          }
          body={`This permanently deletes the content under ${
            activeRedactions.length
          } redaction${
            activeRedactions.length === 1 ? '' : 's'
          } from ${
            redactionConfirm === 'save'
              ? `"${record.name}"`
              : 'the exported PDF'
          }. Once saved, the removed text, images, and annotations cannot be recovered from that file.`}
          confirmLabel={
            redactionConfirm === 'save' ? 'Redact and save' : 'Redact and export'
          }
          onCancel={() => settleRedactionConfirm(false)}
          onConfirm={() => settleRedactionConfirm(true)}
        />
      )}

      {signatureConfirm && (
        <ConfirmDialog
          busy={false}
          title={
            signatureConfirm === 'save'
              ? 'Save and invalidate existing signatures?'
              : 'Rewrite signed PDF copy?'
          }
          body={`This PDF has ${
            existingSignatures.length
          } certificate signature${
            existingSignatures.length === 1 ? '' : 's'
          }. Saving ${
            signatureConfirm === 'save'
              ? `"${record.name}"`
              : 'the exported copy'
          } with edits rewrites the file and invalidates ${
            existingSignatures.length === 1 ? 'that signature' : 'those signatures'
          }. Have the new version signed again if signatures must stay valid.`}
          confirmLabel={
            signatureConfirm === 'save' ? 'Save anyway' : 'Export anyway'
          }
          onCancel={() => settleSignatureConfirm(false)}
          onConfirm={() => settleSignatureConfirm(true)}
        />
      )}

      {passwordPrompt && (
        <PdfPasswordDialog
          name={record.name}
          incorrect={passwordPrompt.incorrect}
          onUnlock={submitPassword}
          onCancel={cancelPassword}
        />
      )}

      {metadataOpen && (
        <PdfMetadataDialog
          metadata={metadata}
          busy={busy}
          onCancel={() => setMetadataOpen(false)}
          onApply={(next) => {
            setMetadataOpen(false);
            if (pdfMetadataEqual(next, metadata)) return;
            pushHistory(null);
            setMetadata(next);
            onNotice('Document properties will be updated when the PDF is saved.');
          }}
        />
      )}

      {securityOpen && (
        <PdfSecurityDialog
          name={record.name}
          encrypted={encrypted}
          settings={security}
          hasSignatures={existingSignatures.length > 0}
          busy={busy}
          onCancel={() => setSecurityOpen(false)}
          onApply={(next) => {
            setSecurityOpen(false);
            if (
              next.mode === 'remove' &&
              encrypted &&
              security.mode !== 'remove'
            ) {
              setPendingSecurity(next);
              return;
            }
            if (
              next.mode === 'unchanged' &&
              security.mode === 'unchanged'
            ) {
              return;
            }
            pushHistory(null);
            setSecurity(next);
            onNotice('Password protection will be updated when the PDF is saved.');
          }}
        />
      )}

      {pendingSecurity && (
        <ConfirmDialog
          busy={false}
          title="Remove password protection?"
          body={`"${record.name}" will be saved without encryption or password requirements. Anyone will be able to open the saved file.`}
          confirmLabel="Remove protection"
          onCancel={() => setPendingSecurity(null)}
          onConfirm={() => {
            const next = pendingSecurity;
            setPendingSecurity(null);
            pushHistory(null);
            setSecurity(next);
            onNotice('Protection will be removed when the PDF is saved.');
          }}
        />
      )}

      {certSignOpen && (
        <PdfCertificateSignatureDialog
          name={record.name}
          pages={plan.map((page, index) => ({
            key: page.key,
            page: index + 1,
          }))}
          initialPageKey={entry?.key ?? plan[0]?.key ?? ''}
          encrypted={encryptionActive}
          existing={existingSignatures}
          pending={certificateSignatures[0] ?? null}
          busy={busy}
          onCancel={() => setCertSignOpen(false)}
          onSign={(request) => {
            pushHistory(null);
            setCertificateSignatures([request]);
            onNotice(
              'Certificate signature queued. Save or export this PDF to apply it.',
            );
          }}
          onRemovePending={() => {
            pushHistory(null);
            setCertificateSignatures([]);
          }}
        />
      )}
    </div>
  );
}

type SearchHighlightLayerProps = {
  viewport: PageViewport;
  hits: PdfSearchHit[];
  activeHit: PdfSearchHit | null;
};

function SearchHighlightLayer({
  viewport,
  hits,
  activeHit,
}: SearchHighlightLayerProps) {
  return (
    <div className="pdf-search-layer" aria-hidden="true">
      {hits.map((hit, index) => {
        const box = rectToViewport(viewport, hit.rect);
        return (
          <span
            key={`${hit.page}-${hit.lineKey}-${hit.matchStart}-${index}`}
            className={
              activeHit === hit
                ? 'pdf-search-hit is-active'
                : 'pdf-search-hit'
            }
            style={{
              left: box.left,
              top: box.top,
              width: Math.max(2, box.width),
              height: Math.max(2, box.height),
            }}
          />
        );
      })}
    </div>
  );
}

type TextEditLayerProps = {
  viewport: PageViewport;
  lines: PdfTextLine[];
  selectedKey: string | null;
  draft: string;
  onSelect: (line: PdfTextLine) => void;
  onDraftChange: (value: string) => void;
  onApply: () => void;
  onCancel: () => void;
};

function TextEditLayer({
  viewport,
  lines,
  selectedKey,
  draft,
  onSelect,
  onDraftChange,
  onApply,
  onCancel,
}: TextEditLayerProps) {
  return (
    <div className="pdf-text-layer" aria-label="Editable text lines">
      {lines.map((line) => {
        const box = rectToViewport(viewport, line.rect);
        const geometry = textLineGeometry(viewport, line);
        const edited = line.editId !== undefined;
        const selected = selectedKey === line.key;
        const textWidth =
          measureTextWidth(line.text, line.size) * viewport.scale;

        if (selected) {
          return (
            <input
              key={line.key}
              type="text"
              className="pdf-text-line-input"
              style={{
                left: box.left,
                top: box.top,
                width: Math.max(64, box.width, textWidth),
                height: Math.max(18, box.height, geometry.fontSize * 1.2),
                fontSize: Math.max(8, geometry.fontSize),
              }}
              value={draft}
              onChange={(event) => onDraftChange(event.target.value)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === 'Enter') {
                  event.preventDefault();
                  onApply();
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  onCancel();
                }
              }}
              onBlur={onApply}
              onFocus={(event) => event.currentTarget.select()}
              aria-label={`Replacement text for: ${line.before ?? line.text}`}
              placeholder="Replacement text"
              autoFocus
            />
          );
        }

        return (
          <button
            key={line.key}
            type="button"
            className={[
              'pdf-text-line',
              edited ? 'is-edited' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            style={{
              left: box.left,
              top: box.top,
              width: Math.max(4, box.width, edited ? textWidth : 0),
              height: Math.max(4, box.height),
              backgroundColor: edited ? line.background : undefined,
            }}
            onClick={() => onSelect(line)}
            title={`Edit line: ${line.text || '(empty)'}`}
            aria-label={`Edit line: ${line.text || '(empty)'}`}
          >
            {edited && (
              <span
                className="pdf-text-line-copy"
                style={{
                  left: geometry.left - box.left,
                  top: geometry.top - box.top,
                  fontSize: Math.max(1, geometry.fontSize),
                  color: line.color,
                  transform: `rotate(${geometry.angle}rad) translateY(-0.8em)`,
                }}
              >
                {line.text || ' '}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

type InlineTextEditorProps = {
  value: string;
  fontSize: number;
  color: string;
  style: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
  onChange: (value: string) => void;
};

function InlineTextEditor({
  value,
  fontSize,
  color,
  style,
  onChange,
}: InlineTextEditorProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const initialRef = useRef(value);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, []);

  return (
    <textarea
      ref={inputRef}
      className="pdf-annotation-inline-editor"
      style={{ ...style, fontSize: Math.max(8, fontSize), color }}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          if (value !== initialRef.current) onChange(initialRef.current);
          event.currentTarget.blur();
        }
      }}
      aria-label="Text box contents"
      placeholder="Type in this box…"
    />
  );
}

type AnnotationLayerProps = {
  viewport: PageViewport;
  annotations: DisplayAnnotation[];
  tool: AnnotationTool;
  readOnly: boolean;
  selectedId: string | null;
  onAddNote: (point: [number, number]) => void;
  onAddMarkup: (
    kind: MarkupKind,
    start: { x: number; y: number },
    end: { x: number; y: number },
  ) => void;
  onAddInk: (path: number[]) => void;
  onAddText: (
    start: { x: number; y: number },
    end: { x: number; y: number },
  ) => void;
  onAddSignature: (point: [number, number]) => void;
  onSelect: (id: string | null) => void;
  onMoveAnnotation: (id: string, dx: number, dy: number) => void;
  onResizeAnnotation: (id: string, geometry: PdfGeometry) => void;
  onEditText: (id: string, contents: string) => void;
};

type ResizeCorner = 'nw' | 'ne' | 'sw' | 'se';

function oppositeAnchor(
  box: { left: number; top: number; width: number; height: number },
  corner: ResizeCorner,
) {
  return {
    x:
      corner === 'nw' || corner === 'sw'
        ? box.left + box.width
        : box.left,
    y:
      corner === 'nw' || corner === 'ne'
        ? box.top + box.height
        : box.top,
  };
}

function AnnotationLayer({
  viewport,
  annotations,
  tool,
  readOnly,
  selectedId,
  onAddNote,
  onAddMarkup,
  onAddInk,
  onAddText,
  onAddSignature,
  onSelect,
  onMoveAnnotation,
  onResizeAnnotation,
  onEditText,
}: AnnotationLayerProps) {
  const layerRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{
    start: { x: number; y: number };
    end: { x: number; y: number };
  } | null>(null);
  const [inkStroke, setInkStroke] = useState<
    Array<{ x: number; y: number }> | null
  >(null);
  const inkRef = useRef<Array<{ x: number; y: number }> | null>(null);
  const moveRef = useRef<{
    id: string;
    lastX: number;
    lastY: number;
  } | null>(null);
  const resizeRef = useRef<{
    id: string;
    corner: ResizeCorner;
    anchor: { x: number; y: number };
    startBox: { left: number; top: number; width: number; height: number };
    quads: DisplayAnnotation['quads'];
    rects: DisplayAnnotation['rects'];
  } | null>(null);

  function pointOf(event: ReactPointerEvent) {
    const rect = layerRef.current?.getBoundingClientRect();
    const left = rect?.left ?? 0;
    const top = rect?.top ?? 0;
    return {
      x: Math.min(viewport.width, Math.max(0, event.clientX - left)),
      y: Math.min(viewport.height, Math.max(0, event.clientY - top)),
    };
  }

  function boxOf(annotation: DisplayAnnotation) {
    const boxes = annotation.rects.map((rect) =>
      rectToViewport(viewport, rect),
    );
    if (boxes.length === 0) return null;

    const left = Math.min(...boxes.map((box) => box.left));
    const top = Math.min(...boxes.map((box) => box.top));
    const right = Math.max(...boxes.map((box) => box.left + box.width));
    const bottom = Math.max(...boxes.map((box) => box.top + box.height));
    return { left, top, width: right - left, height: bottom - top };
  }

  function startMove(
    event: ReactPointerEvent,
    annotation: DisplayAnnotation,
  ) {
    if (event.button !== 0 || readOnly) return;
    event.stopPropagation();
    onSelect(annotation.id);

    if (tool !== 'select') return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    moveRef.current = {
      id: annotation.id,
      lastX: event.clientX,
      lastY: event.clientY,
    };
  }

  function movePointer(event: ReactPointerEvent) {
    const active = moveRef.current;
    if (!active) return;

    const annotation = annotations.find((item) => item.id === active.id);
    const box = annotation ? boxOf(annotation) : null;
    if (!box) {
      moveRef.current = null;
      return;
    }

    const rawX = event.clientX - active.lastX;
    const rawY = event.clientY - active.lastY;
    if (rawX === 0 && rawY === 0) return;

    const maxX = Math.max(0, viewport.width - box.left - box.width);
    const maxY = Math.max(0, viewport.height - box.top - box.height);
    const dx = Math.max(-box.left, Math.min(rawX, maxX));
    const dy = Math.max(-box.top, Math.min(rawY, maxY));
    active.lastX += dx;
    active.lastY += dy;
    if (dx === 0 && dy === 0) return;

    const [fromX, fromY] = viewport.convertToPdfPoint(0, 0);
    const [toX, toY] = viewport.convertToPdfPoint(dx, dy);
    onMoveAnnotation(active.id, toX - fromX, toY - fromY);
  }

  function endMove(event: ReactPointerEvent) {
    if (!moveRef.current) return;
    moveRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function startResize(
    event: ReactPointerEvent,
    annotation: DisplayAnnotation,
    corner: ResizeCorner,
  ) {
    if (event.button !== 0 || readOnly) return;
    event.stopPropagation();
    onSelect(annotation.id);

    if (
      tool !== 'select' ||
      (annotation.quads.length === 0 &&
        annotation.kind !== 'text' &&
        annotation.kind !== 'signature')
    ) {
      return;
    }
    const box = boxOf(annotation);
    if (!box || box.width <= 0 || box.height <= 0) return;

    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeRef.current = {
      id: annotation.id,
      corner,
      anchor: oppositeAnchor(box, corner),
      startBox: box,
      quads: annotation.quads,
      rects: annotation.rects,
    };
  }

  function resizePointer(event: ReactPointerEvent) {
    const active = resizeRef.current;
    if (!active) return;

    const point = pointOf(event);
    const minSize = 6;
    const { anchor, startBox, corner } = active;

    const width =
      corner === 'nw' || corner === 'sw'
        ? anchor.x - Math.min(point.x, anchor.x - minSize)
        : Math.max(point.x, anchor.x + minSize) - anchor.x;
    const height =
      corner === 'nw' || corner === 'ne'
        ? anchor.y - Math.min(point.y, anchor.y - minSize)
        : Math.max(point.y, anchor.y + minSize) - anchor.y;

    if (width <= 0 || height <= 0) return;

    onResizeAnnotation(
      active.id,
      active.quads.length > 0
        ? resizeQuads(
            viewport,
            active.quads,
            anchor,
            width / startBox.width,
            height / startBox.height,
          )
        : resizeRect(
            viewport,
            active.rects,
            anchor,
            width / startBox.width,
            height / startBox.height,
          ),
    );
  }

  function endResize(event: ReactPointerEvent) {
    if (!resizeRef.current) return;
    resizeRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || readOnly) return;
    const point = pointOf(event);

    if (tool === 'note') {
      event.preventDefault();
      const [x, y] = viewport.convertToPdfPoint(point.x, point.y);
      onAddNote([x, y]);
      return;
    }

    if (tool === 'signature') {
      event.preventDefault();
      const [x, y] = viewport.convertToPdfPoint(point.x, point.y);
      onAddSignature([x, y]);
      return;
    }

    if (tool === 'ink') {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      inkRef.current = [point];
      setInkStroke([point]);
      return;
    }

    if (tool !== 'select') {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      setDrag({ start: point, end: point });
      return;
    }

    onSelect(null);
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (inkRef.current) {
      const point = pointOf(event);
      const current = inkRef.current;
      const last = current[current.length - 1];
      if (
        last &&
        Math.hypot(point.x - last.x, point.y - last.y) < 1.5
      ) {
        return;
      }
      const next = [...current, point];
      inkRef.current = next;
      setInkStroke(next);
      return;
    }

    if (!drag) return;
    setDrag({ start: drag.start, end: pointOf(event) });
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (inkRef.current) {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }

      const points = inkRef.current;
      inkRef.current = null;
      setInkStroke(null);
      if (points.length >= 2) {
        const path: number[] = [];
        for (const point of points) {
          const [x, y] = viewport.convertToPdfPoint(point.x, point.y);
          path.push(x, y);
        }
        onAddInk(path);
      }
      return;
    }

    if (
      !drag ||
      tool === 'select' ||
      tool === 'note' ||
      tool === 'ink' ||
      tool === 'signature'
    ) {
      return;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    const end = pointOf(event);
    const start = drag.start;
    setDrag(null);

    const width = Math.abs(end.x - start.x);
    const height = Math.abs(end.y - start.y);
    if (tool === 'text') {
      // A text box needs both dimensions; a thin drag would be invisible.
      if (width >= 8 && height >= 8) onAddText(start, end);
    } else if (width >= 4 || height >= 4) {
      onAddMarkup(tool, start, end);
    }
  }

  const drawing = tool !== 'select';
  const dragRect = drag
    ? {
        left: Math.min(drag.start.x, drag.end.x),
        top: Math.min(drag.start.y, drag.end.y),
        width: Math.abs(drag.end.x - drag.start.x),
        height: Math.abs(drag.end.y - drag.start.y),
      }
    : null;
  const dragLine = dragRect
    ? {
        x1: dragRect.left,
        y1:
          dragRect.top +
          (tool === 'strikeout' ? dragRect.height / 2 : dragRect.height),
        x2: dragRect.left + dragRect.width,
        y2:
          dragRect.top +
          (tool === 'strikeout' ? dragRect.height / 2 : dragRect.height),
      }
    : null;

  function markupLines(annotation: DisplayAnnotation) {
    if (annotation.quads.length > 0) {
      const position = annotation.kind === 'strikeout' ? 0.5 : 1;
      return annotation.quads.map((quad) =>
        quadToViewportLine(viewport, quad, position),
      );
    }

    return annotation.rects.map((rect) => {
      const box = rectToViewport(viewport, rect);
      const y =
        annotation.kind === 'strikeout'
          ? box.top + box.height / 2
          : box.top + box.height;
      return {
        x1: box.left,
        y1: y,
        x2: box.left + box.width,
        y2: y,
      };
    });
  }

  return (
    <div
      ref={layerRef}
      className={`pdf-annotation-layer${
        readOnly ? ' is-readonly' : drawing ? ' is-drawing' : ' is-selecting'
      }`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        setDrag(null);
        inkRef.current = null;
        setInkStroke(null);
      }}
    >
      {annotations.map((annotation) => {
        const rect = annotation.rects[0];
        if (!rect) return null;

        if (annotation.kind === 'text') {
          const box = rectToViewport(viewport, rect);
          return (
            <div
              key={annotation.id}
              className={[
                'pdf-annotation-textbox',
                annotation.id === selectedId ? 'is-selected' : '',
                annotation.draft ? 'is-draft' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={{
                left: box.left,
                top: box.top,
                width: box.width,
                height: box.height,
                fontSize:
                  (annotation.fontSize ?? TEXT_FONT_SIZE) * viewport.scale,
              }}
            >
              {annotation.contents || (
                <span className="pdf-annotation-textbox-empty">
                  Empty text box
                </span>
              )}
            </div>
          );
        }

        if (annotation.kind === 'signature') {
          const source = annotation.signature;
          if (!source) return null;
          const box = rectToViewport(viewport, rect);
          const hasDate = !!annotation.signatureDate;
          const contentBox = rectToViewport(
            viewport,
            signatureContentRect(rect, hasDate),
          );
          let typedSize = 0;
          if (source.type === 'typed') {
            const text = normalizeSignatureText(source.text);
            const widthAtOne =
              Math.max(1, measureSignatureTextWidth(text, 100)) / 100;
            typedSize = Math.max(
              4,
              Math.min(
                contentBox.width / widthAtOne,
                contentBox.height / 1.25,
              ),
            );
          }

          return (
            <div
              key={annotation.id}
              className={[
                'pdf-signature-overlay',
                annotation.id === selectedId ? 'is-selected' : '',
                annotation.draft ? 'is-draft' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={{
                left: box.left,
                top: box.top,
                width: box.width,
                height: box.height,
              }}
            >
              <div
                className="pdf-signature-content"
                style={{
                  left: contentBox.left - box.left,
                  top: contentBox.top - box.top,
                  width: contentBox.width,
                  height: contentBox.height,
                }}
              >
                {source.type === 'image' ? (
                  <img src={source.dataUrl} alt="" draggable={false} />
                ) : (
                  <span
                    className="pdf-signature-text"
                    style={{
                      fontSize: typedSize,
                      color: annotation.color,
                    }}
                  >
                    {normalizeSignatureText(source.text)}
                  </span>
                )}
              </div>
              {annotation.signatureDate && (
                <span
                  className="pdf-signature-date"
                  style={{
                    fontSize: SIGNATURE_DATE_FONT_SIZE * viewport.scale,
                  }}
                >
                  {annotation.signatureDate}
                </span>
              )}
            </div>
          );
        }

        return null;
      })}

      <svg
        className="pdf-annotation-svg"
        width={viewport.width}
        height={viewport.height}
        aria-hidden="true"
      >
        {annotations.map((annotation) => {
          if (
            annotation.kind === 'note' ||
            annotation.kind === 'text' ||
            annotation.kind === 'signature'
          ) {
            return null;
          }
          const selected = annotation.id === selectedId;
          const className = [
            'pdf-annotation-markup',
            selected ? 'is-selected' : '',
          ]
            .filter(Boolean)
            .join(' ');

          if (annotation.kind === 'ink') {
            return annotation.inkLists.map((path, index) => (
              <polyline
                key={`${annotation.id}-${index}`}
                points={inkToViewportPoints(viewport, path)}
                fill="none"
                stroke={annotation.color}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                className={className}
              />
            ));
          }

          if (annotation.kind === 'highlight') {
            if (annotation.quads.length > 0) {
              return annotation.quads.map((quad, index) => (
                <polygon
                  key={`${annotation.id}-${index}`}
                  points={quadToSvgPoints(viewport, quad)}
                  fill={annotation.color}
                  className={className}
                />
              ));
            }

            return annotation.rects.map((rect, index) => {
              const box = rectToViewport(viewport, rect);
              return (
                <rect
                  key={`${annotation.id}-${index}`}
                  x={box.left}
                  y={box.top}
                  width={box.width}
                  height={box.height}
                  rx={2}
                  fill={annotation.color}
                  className={className}
                />
              );
            });
          }

          return markupLines(annotation).map((line, index) =>
            annotation.kind === 'squiggly' ? (
              <polyline
                key={`${annotation.id}-${index}`}
                points={squigglyPoints(line)}
                stroke={annotation.color}
                className={className}
              />
            ) : (
              <line
                key={`${annotation.id}-${index}`}
                x1={line.x1}
                y1={line.y1}
                x2={line.x2}
                y2={line.y2}
                stroke={annotation.color}
                className={className}
              />
            ),
          );
        })}

        {!readOnly &&
          tool === 'select' &&
          [...annotations]
            .sort(
              (a, b) =>
                Number(a.id === selectedId) - Number(b.id === selectedId),
            )
            .map((annotation) => {
              if (annotation.kind === 'note') return null;
              if (annotation.kind === 'ink') {
                return annotation.inkLists.map((path, index) => (
                  <polyline
                    key={`hit-${annotation.id}-${index}`}
                    className="pdf-annotation-ink-hit"
                    points={inkToViewportPoints(viewport, path)}
                    onPointerDown={(event) => startMove(event, annotation)}
                    onPointerMove={movePointer}
                    onPointerUp={endMove}
                    onPointerCancel={endMove}
                  />
                ));
              }
              return annotation.rects.map((rect, index) => {
                const box = rectToViewport(viewport, rect);
                const pad = 5;
                return (
                  <rect
                    key={`hit-${annotation.id}-${index}`}
                    className="pdf-annotation-hit"
                    x={box.left - pad}
                    y={box.top - pad}
                    width={box.width + pad * 2}
                    height={box.height + pad * 2}
                    rx={3}
                    onPointerDown={(event) => startMove(event, annotation)}
                    onPointerMove={movePointer}
                    onPointerUp={endMove}
                    onPointerCancel={endMove}
                  />
                );
              });
            })}

        {!readOnly &&
          tool === 'select' &&
          annotations.map((annotation) => {
            if (annotation.id !== selectedId) return null;
            if (
              annotation.quads.length === 0 &&
              annotation.kind !== 'text' &&
              annotation.kind !== 'signature'
            ) {
              return null;
            }
            const box = boxOf(annotation);
            if (!box) return null;

            const size = 9;
            const corners = [
              ['nw', box.left, box.top],
              ['ne', box.left + box.width, box.top],
              ['sw', box.left, box.top + box.height],
              ['se', box.left + box.width, box.top + box.height],
            ] as const;

            return corners.map(([corner, x, y]) => (
              <rect
                key={`resize-${annotation.id}-${corner}`}
                className="pdf-annotation-resize"
                data-corner={corner}
                x={x - size / 2}
                y={y - size / 2}
                width={size}
                height={size}
                rx={2}
                onPointerDown={(event) =>
                  startResize(event, annotation, corner)
                }
                onPointerMove={resizePointer}
                onPointerUp={endResize}
                onPointerCancel={endResize}
              />
            ));
          })}

        {inkStroke && inkStroke.length >= 2 && (
          <polyline
            className="pdf-annotation-drag-line"
            points={inkStroke.map((point) => `${point.x},${point.y}`).join(' ')}
            fill="none"
            style={{ stroke: INK_COLOR }}
          />
        )}

        {dragRect && (tool === 'highlight' || tool === 'text') && (
          <rect
            className="pdf-annotation-drag"
            x={dragRect.left}
            y={dragRect.top}
            width={dragRect.width}
            height={dragRect.height}
            rx={2}
          />
        )}

        {dragLine &&
          (tool === 'underline' ||
            tool === 'strikeout' ||
            tool === 'squiggly') &&
          (tool === 'squiggly' ? (
            <polyline
              className="pdf-annotation-drag-line"
              points={squigglyPoints(dragLine)}
              style={{ stroke: MARKUP_COLORS[tool] }}
            />
          ) : (
            <line
              className="pdf-annotation-drag-line"
              x1={dragLine.x1}
              y1={dragLine.y1}
              x2={dragLine.x2}
              y2={dragLine.y2}
              style={{ stroke: MARKUP_COLORS[tool] }}
            />
          ))}
      </svg>

      {!readOnly &&
        tool === 'select' &&
        annotations.map((annotation) => {
          if (annotation.kind !== 'text') return null;
          if (annotation.id !== selectedId) return null;
          const rect = annotation.rects[0];
          if (!rect) return null;

          const box = rectToViewport(viewport, rect);
          return (
            <InlineTextEditor
              key={`editor-${annotation.id}`}
              value={annotation.contents}
              fontSize={(annotation.fontSize ?? TEXT_FONT_SIZE) * viewport.scale}
              color={annotation.color}
              style={{
                left: box.left + 5,
                top: box.top + 5,
                width: Math.max(24, box.width - 10),
                height: Math.max(20, box.height - 10),
              }}
              onChange={(contents) => onEditText(annotation.id, contents)}
            />
          );
        })}

      {annotations.map((annotation) => {
        if (annotation.kind !== 'note') return null;
        const rect = annotation.rects[0];
        if (!rect) return null;

        const box = rectToViewport(viewport, rect);
        const size = Math.min(30, Math.max(18, box.width));

        return (
          <button
            key={annotation.id}
            type="button"
            className={[
              'pdf-annotation-note',
              annotation.id === selectedId ? 'is-selected' : '',
              annotation.draft ? 'is-draft' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            style={{
              left: Math.max(0, Math.min(box.left, viewport.width - size)),
              top: Math.max(0, Math.min(box.top, viewport.height - size)),
              width: size,
              height: size,
            }}
            onClick={(event) => {
              event.stopPropagation();
              if (!readOnly) onSelect(annotation.id);
            }}
            onPointerDown={(event) => startMove(event, annotation)}
            onPointerMove={movePointer}
            onPointerUp={endMove}
            onPointerCancel={endMove}
            title={annotation.contents || 'Note'}
            aria-label={annotation.contents || 'Note'}
            disabled={readOnly}
          >
            ✎
          </button>
        );
      })}
    </div>
  );
}

type RedactionLayerProps = {
  viewport: PageViewport;
  marks: PdfRedactionMark[];
  insertedPage: boolean;
  busy: boolean;
  onAdd: (rect: PdfRect) => void;
};

function RedactionLayer({
  viewport,
  marks,
  insertedPage,
  busy,
  onAdd,
}: RedactionLayerProps) {
  const layerRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{
    start: { x: number; y: number };
    end: { x: number; y: number };
  } | null>(null);

  function pointOf(event: ReactPointerEvent) {
    const rect = layerRef.current?.getBoundingClientRect();
    const left = rect?.left ?? 0;
    const top = rect?.top ?? 0;
    return {
      x: Math.min(viewport.width, Math.max(0, event.clientX - left)),
      y: Math.min(viewport.height, Math.max(0, event.clientY - top)),
    };
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (busy || insertedPage || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = pointOf(event);
    setDrag({ start: point, end: point });
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!drag) return;
    setDrag({ start: drag.start, end: pointOf(event) });
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (!drag) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const start = drag.start;
    const end = pointOf(event);
    setDrag(null);
    if (Math.abs(end.x - start.x) < 4 || Math.abs(end.y - start.y) < 4) return;
    const rect = viewportRectToPdf(viewport, start, end);
    if (isValidRect(rect)) onAdd(rect);
  }

  const dragBox = drag
    ? {
        left: Math.min(drag.start.x, drag.end.x),
        top: Math.min(drag.start.y, drag.end.y),
        width: Math.abs(drag.end.x - drag.start.x),
        height: Math.abs(drag.end.y - drag.start.y),
      }
    : null;

  return (
    <div
      ref={layerRef}
      className={`pdf-redaction-layer${
        insertedPage || busy ? ' is-disabled' : ''
      }`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => setDrag(null)}
    >
      {marks.map((mark, index) => {
        const box = rectToViewport(viewport, mark.rect);
        return (
          <div
            key={mark.id}
            className="pdf-redaction-box"
            style={{
              left: box.left,
              top: box.top,
              width: Math.max(2, box.width),
              height: Math.max(2, box.height),
            }}
          >
            <span className="pdf-redaction-box-index">{index + 1}</span>
          </div>
        );
      })}
      {dragBox && (
        <div
          className="pdf-redaction-box is-drag"
          style={{
            left: dragBox.left,
            top: dragBox.top,
            width: dragBox.width,
            height: dragBox.height,
          }}
        />
      )}
      {insertedPage && (
        <p className="pdf-redaction-inserted-note">
          Save the inserted page first, then mark redactions on it.
        </p>
      )}
    </div>
  );
}

type ThumbnailProps = {
  pdf: PDFDocumentProxy | null;
  entry: PageEntry;
};

function PageThumbnail({ pdf, entry }: ThumbnailProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((value) => value.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '240px' },
    );

    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!pdf || !visible || entry.insert) return;

    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    let task: RenderTask | null = null;

    void (async () => {
      const page = await pdf.getPage(entry.source + 1);
      if (cancelled) return;

      const rotation = pageRotation(page, entry);
      const base = page.getViewport({ scale: 1, rotation });
      const scale = Math.min(
        THUMB_MAX_WIDTH / base.width,
        THUMB_MAX_HEIGHT / base.height,
      );
      const viewport = page.getViewport({ scale, rotation });
      const ratio = Math.min(window.devicePixelRatio || 1, 2);

      canvas.width = Math.floor(viewport.width * ratio);
      canvas.height = Math.floor(viewport.height * ratio);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;

      task = page.render({
        canvas,
        viewport,
        transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
      });
      await task.promise;
    })().catch((cause) => {
      if (cancelled) return;
      const name = (cause as { name?: string } | null)?.name;
      if (name === 'RenderingCancelledException') return;
      // A broken thumbnail should not replace the document with an error.
      console.warn('Could not render PDF thumbnail', cause);
    });

    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [pdf, entry.source, entry.rotation, entry.insert, visible]);

  if (entry.insert) {
    const size = insertPageSize(entry);
    const scale = Math.min(
      THUMB_MAX_WIDTH / size.width,
      THUMB_MAX_HEIGHT / size.height,
    );
    return (
      <div
        className="pdf-thumb pdf-thumb-insert"
        style={{ width: size.width * scale, height: size.height * scale }}
      >
        <InsertPagePreview entry={entry} scale={scale} />
      </div>
    );
  }

  return <canvas ref={canvasRef} className="pdf-thumb" />;
}

/** External PDFs inserted as pages are decoded once per byte array. */
const insertedDocuments = new WeakMap<
  Uint8Array,
  { generation: number; promise: Promise<PDFDocumentProxy> }
>();
let insertedGeneration = 0;
const loadedInsertedTasks = new Set<
  ReturnType<typeof pdfjs.getDocument>
>();

function loadInsertedPdf(data: Uint8Array): Promise<PDFDocumentProxy> {
  const cached = insertedDocuments.get(data);
  if (cached && cached.generation === insertedGeneration) return cached.promise;
  const task = pdfjs.getDocument({ data: data.slice() });
  const promise = task.promise;
  insertedDocuments.set(data, { generation: insertedGeneration, promise });
  loadedInsertedTasks.add(task);
  return promise;
}

/** Release preview documents when the viewer closes. */
function destroyInsertedDocuments() {
  insertedGeneration += 1;
  for (const task of loadedInsertedTasks) {
    void task.destroy().catch(() => undefined);
  }
  loadedInsertedTasks.clear();
}

/**
 * Preview a page that does not belong to the open PDF: a blank sheet, a page
 * borrowed from an external PDF, or an image fitted into a page box.
 */
function InsertPagePreview({
  entry,
  scale,
}: {
  entry: PageEntry;
  scale: number;
}) {
  const insert = entry.insert;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageUrl = useMemo(() => {
    if (insert?.kind !== 'image') return null;
    return URL.createObjectURL(
      new Blob([insert.data.slice()], {
        type: insert.format === 'png' ? 'image/png' : 'image/jpeg',
      }),
    );
  }, [insert]);

  useEffect(
    () => () => {
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    },
    [imageUrl],
  );

  useEffect(() => {
    if (insert?.kind !== 'pdf') return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    let task: RenderTask | null = null;

    void (async () => {
      const source = await loadInsertedPdf(insert.data);
      if (cancelled) return;
      const page = await source.getPage(insert.pageIndex + 1);
      if (cancelled) return;

      const rotation = page.rotate + entry.rotation;
      const viewport = page.getViewport({ scale, rotation });
      const ratio = Math.min(window.devicePixelRatio || 1, 2);

      canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
      canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;

      task = page.render({
        canvas,
        viewport,
        transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
      });
      await task.promise;
    })().catch((cause) => {
      if (cancelled) return;
      const name = (cause as { name?: string } | null)?.name;
      if (name === 'RenderingCancelledException') return;
      console.warn('Could not render inserted PDF page', cause);
    });

    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [insert, entry.rotation, scale]);

  if (!insert) return null;

  if (insert.kind === 'blank') {
    return <span className="pdf-insert-blank" aria-label="Blank page" />;
  }

  if (insert.kind === 'pdf') {
    return <canvas ref={canvasRef} className="pdf-insert-canvas" />;
  }

  if (!imageUrl) return null;
  const box = insertPageSize(entry);
  const width = insert.width * scale;
  const height = insert.height * scale;
  return (
    <img
      className="pdf-insert-image"
      src={imageUrl}
      alt=""
      draggable={false}
      style={{
        width,
        height,
        left: (box.width * scale - width) / 2,
        top: (box.height * scale - height) / 2,
        transform: `rotate(${entry.rotation}deg)`,
      }}
    />
  );
}
