import type { PdfTextEdit, PdfTextLine } from './lib/pdf-text';

type Props = {
  selected: PdfTextLine | null;
  edit: PdfTextEdit | undefined;
  edits: PdfTextEdit[];
  busy: boolean;
  onRevert: (edit: PdfTextEdit) => void;
  onClose: () => void;
};

/**
 * Sidebar for reviewing in-place text changes. Typing happens on the page or
 * in the shared properties bar; this lists what will be written on save.
 */
export function PdfTextPanel({
  selected,
  edit,
  edits,
  busy,
  onRevert,
  onClose,
}: Props) {
  return (
    <aside
      className="pdf-annotation-panel pdf-text-panel"
      aria-label="PDF text changes"
    >
      <header className="pdf-annotation-header">
        <h2>Text changes</h2>
        <button
          type="button"
          className="ghost pdf-annotation-close"
          onClick={onClose}
          aria-label="Close text editing"
          title="Close text editing"
        >
          ×
        </button>
      </header>

      <div className="pdf-annotation-tools-block">
        <p className="pdf-annotation-hint">
          Click a line on the page and type directly, or use the properties
          bar. The line is redrawn in place; longer text shrinks to fit. The
          original text stays under a cover in the saved PDF.
        </p>
      </div>

      <div className="pdf-text-panel-scroll">
        {selected ? (
          <div className="pdf-text-form">
            <div className="pdf-text-heading">
              <span>Selected line</span>
              {edit && <span className="pdf-annotation-draft">Unsaved</span>}
              {!edit && selected.editId && (
                <span className="pdf-annotation-edited">Saved edit</span>
              )}
            </div>
            <p className="pdf-text-original" title={selected.text}>
              {selected.text || 'Empty line'}
            </p>
            <p className="pdf-annotation-hint">
              Type the replacement on the page or in the properties bar, then
              press Enter to apply.
            </p>
          </div>
        ) : (
          <p className="pdf-annotation-empty">
            Pick a line on the page to edit its text. Rotated and vertical text
            stays read-only.
          </p>
        )}

        {edits.length > 0 && (
          <section className="pdf-text-changes" aria-label="Pending text edits">
            <h3>Pending changes ({edits.length})</h3>
            {edits.map((item) => (
              <div className="pdf-text-change" key={item.id}>
                <div className="pdf-text-change-copy">
                  <span className="pdf-text-change-before">{item.before}</span>
                  <span className="pdf-text-change-after">
                    {item.text || 'Empty'}
                  </span>
                </div>
                <button
                  type="button"
                  className="ghost danger pdf-annotation-remove"
                  onClick={() => onRevert(item)}
                  aria-label="Discard this text edit"
                  title="Discard this unsaved text edit"
                  disabled={busy}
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
