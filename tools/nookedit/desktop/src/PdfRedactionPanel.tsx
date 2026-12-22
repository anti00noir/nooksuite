import type { PdfRedactionMark } from './lib/pdf-redaction';

type Item = {
  mark: PdfRedactionMark;
  /** One-based page number in the current plan, or null if the page is gone. */
  page: number | null;
};

type Props = {
  items: Item[];
  currentPage: number;
  busy: boolean;
  onGoToPage: (index: number) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
  onClose: () => void;
};

/**
 * Sidebar for pending redaction areas. Redactions remove content when the PDF
 * is saved or exported, so the irreversible-action warning stays visible while
 * the tool is open.
 */
export function PdfRedactionPanel({
  items,
  currentPage,
  busy,
  onGoToPage,
  onRemove,
  onClear,
  onClose,
}: Props) {
  return (
    <aside
      className="pdf-annotation-panel pdf-redaction-panel"
      aria-label="PDF redactions"
    >
      <header className="pdf-annotation-header">
        <h2>Redact</h2>
        <button
          type="button"
          className="ghost pdf-annotation-close"
          onClick={onClose}
          aria-label="Close redaction tool"
          title="Close redaction tool"
          disabled={busy}
        >
          Done
        </button>
      </header>

      <div className="pdf-annotation-tools-block">
        <p className="pdf-redaction-warning" role="note">
          Redaction permanently removes the content under each area, not just
          the visible pixels. Applying redactions cannot be undone after saving.
        </p>
        <p className="pdf-annotation-hint">
          Drag on page {currentPage} to mark an area. Pending areas are drawn
          in red; saved areas become black and the content beneath them is
          deleted.
        </p>
        {items.length > 0 && (
          <button
            type="button"
            className="ghost danger pdf-redaction-clear"
            onClick={onClear}
            disabled={busy}
          >
            Clear all ({items.length})
          </button>
        )}
      </div>

      <div className="pdf-text-panel-scroll">
        {items.length === 0 ? (
          <p className="pdf-annotation-empty">
            No redaction areas yet. Drag a box over text, an image, or an
            annotation to remove it.
          </p>
        ) : (
          <section className="pdf-redaction-list" aria-label="Pending redactions">
            <h3>Pending areas ({items.length})</h3>
            {items.map(({ mark, page }, index) => (
              <div className="pdf-redaction-item" key={mark.id}>
                <button
                  type="button"
                  className="ghost pdf-redaction-item-page"
                  onClick={() => {
                    if (page !== null) onGoToPage(page - 1);
                  }}
                  disabled={page === null || busy}
                  title={
                    page === null ? 'Page removed' : `Go to page ${page}`
                  }
                >
                  {page === null ? 'Removed page' : `Page ${page}`}
                </button>
                <span className="pdf-redaction-item-coords">
                  {Math.round(mark.rect[0])},{Math.round(mark.rect[1])}{' '}
                  {Math.round(mark.rect[2])}×{Math.round(mark.rect[3])}
                </span>
                <button
                  type="button"
                  className="ghost danger pdf-annotation-remove"
                  onClick={() => onRemove(mark.id)}
                  disabled={busy}
                  aria-label={`Remove redaction ${index + 1}`}
                  title="Remove this pending redaction area"
                >
                  ×
                </button>
              </div>
            ))}
          </section>
        )}
      </div>
    </aside>
  );
}
