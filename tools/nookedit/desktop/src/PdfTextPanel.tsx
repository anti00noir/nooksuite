import { Button } from './ui';
import type { PdfTextEdit, PdfTextLine } from './lib/pdf-text';

type Props = {
  selected: PdfTextLine | null;
  edit: PdfTextEdit | undefined;
  value: string;
  edits: PdfTextEdit[];
  busy: boolean;
  onChange: (value: string) => void;
  onApply: () => void;
  onCancel: () => void;
  onRevert: (edit: PdfTextEdit) => void;
  onClose: () => void;
};

export function PdfTextPanel({
  selected,
  edit,
  value,
  edits,
  busy,
  onChange,
  onApply,
  onCancel,
  onRevert,
  onClose,
}: Props) {
  return (
    <aside
      className="pdf-annotation-panel pdf-text-panel"
      aria-label="PDF text editing"
    >
      <header className="pdf-annotation-header">
        <h2>Edit text</h2>
        <button
          type="button"
          className="ghost pdf-annotation-close"
          onClick={onClose}
          aria-label="Close text editing"
          title="Close text editing"
        >
          ✕
        </button>
      </header>

      <div className="pdf-annotation-tools-block">
        <p className="pdf-annotation-hint">
          Click a line on the page to change it. The line is redrawn in place;
          longer text shrinks to fit. The original text stays under a cover in
          the saved PDF.
        </p>
      </div>

      <div className="pdf-text-panel-scroll">
        {selected ? (
          <form
            className="pdf-text-form"
            onSubmit={(event) => {
              event.preventDefault();
              onApply();
            }}
          >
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
            <label className="pdf-text-label" htmlFor="pdf-text-input">
              Replacement
            </label>
            <input
              id="pdf-text-input"
              className="pdf-text-input"
              value={value}
              onChange={(event) => onChange(event.target.value)}
              placeholder="Type the new line"
              autoFocus
              disabled={busy}
            />
            <div className="pdf-text-actions">
              <Button variant="primary" onClick={onApply} disabled={busy}>
                Apply
              </Button>
              <Button
                variant="ghost"
                onClick={onCancel}
                disabled={busy}
              >
                Cancel
              </Button>
            </div>
          </form>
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
                  ✕
                </button>
              </div>
            ))}
          </section>
        )}
      </div>
    </aside>
  );
}
