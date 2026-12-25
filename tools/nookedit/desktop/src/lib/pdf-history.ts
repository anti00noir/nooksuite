import type { AnnotationDraft, PdfGeometry } from './pdf-annotations';
import type { FormValue } from './pdf-forms';
import type { PdfMetadata } from './pdf-metadata';
import type { PagePlan } from './pdf-pages';
import type { PdfRedactionMark } from './pdf-redaction';
import type { PdfSecuritySettings } from './pdf-security';
import type { PdfCertificateSignatureRequest } from './pdf-cert-signatures';
import type { PdfTextEdit } from './pdf-text';

export type AnnotationMove = { dx: number; dy: number };

/** Pending edits to annotations already stored in the PDF. */
export type AnnotationEditorState = {
  drafts: AnnotationDraft[];
  savedEdits: Record<string, string>;
  savedMoves: Record<string, AnnotationMove>;
  savedGeometry: Record<string, PdfGeometry>;
  savedFontSizes: Record<string, number>;
  removedSaved: string[];
  savedColors: Record<string, string>;
  savedDates: Record<string, string | null>;
};

export const EMPTY_ANNOTATION_EDITOR_STATE: AnnotationEditorState = {
  drafts: [],
  savedEdits: {},
  savedMoves: {},
  savedGeometry: {},
  savedFontSizes: {},
  removedSaved: [],
  savedColors: {},
  savedDates: {},
};

/**
 * Everything one undo or redo step restores in a PDF.
 *
 * Page order/rotation, form values, annotation edits, and in-place text edits
 * share one stack so Undo always reverses the last change regardless of which
 * surface made it.
 */
export type PdfEditorSnapshot = {
  plan: PagePlan;
  formValues: Record<string, FormValue>;
  annotations: AnnotationEditorState;
  textEdits: PdfTextEdit[];
  redactions: PdfRedactionMark[];
  metadata: PdfMetadata;
  security: PdfSecuritySettings;
  compression: boolean;
  certificateSignatures: PdfCertificateSignatureRequest[];
};

export type PdfHistoryEntry = {
  snapshot: PdfEditorSnapshot;
  tag: string | null;
  at: number;
};

export type PdfHistory = {
  past: PdfHistoryEntry[];
  future: PdfEditorSnapshot[];
};

export const EMPTY_PDF_HISTORY: PdfHistory = { past: [], future: [] };

const MAX_HISTORY = 100;
// Consecutive changes with the same tag (typing, dragging, resizing) collapse
// into one undo step, matching how the slice 1 annotation history behaved.
const COALESCE_MS = 1200;

/**
 * Record the state before a change. Returns the same history when a tagged
 * change coalesces into the previous step.
 */
export function recordPdfHistory(
  history: PdfHistory,
  snapshot: PdfEditorSnapshot,
  tag: string | null,
  now: number = Date.now(),
): PdfHistory {
  const last = history.past[history.past.length - 1];
  if (tag && last && last.tag === tag && now - last.at <= COALESCE_MS) {
    const past = [...history.past];
    past[past.length - 1] = { ...last, at: now };
    return { past, future: [] };
  }

  const past = [...history.past, { snapshot, tag, at: now }];
  if (past.length > MAX_HISTORY) past.shift();
  return { past, future: [] };
}

export function undoPdfHistory(
  history: PdfHistory,
  current: PdfEditorSnapshot,
):
  | { history: PdfHistory; snapshot: PdfEditorSnapshot }
  | null {
  const entry = history.past[history.past.length - 1];
  if (!entry) return null;

  const future = [...history.future, current];
  if (future.length > MAX_HISTORY) future.shift();

  return {
    history: {
      past: history.past.slice(0, -1),
      future,
    },
    snapshot: entry.snapshot,
  };
}

export function redoPdfHistory(
  history: PdfHistory,
  current: PdfEditorSnapshot,
  now: number = Date.now(),
):
  | { history: PdfHistory; snapshot: PdfEditorSnapshot }
  | null {
  const snapshot = history.future[history.future.length - 1];
  if (!snapshot) return null;

  const past = [
    ...history.past,
    { snapshot: current, tag: null, at: now },
  ];
  if (past.length > MAX_HISTORY) past.shift();

  return {
    history: {
      past,
      future: history.future.slice(0, -1),
    },
    snapshot,
  };
}
