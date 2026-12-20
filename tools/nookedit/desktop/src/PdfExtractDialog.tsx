import { useEffect, useRef, useState } from 'react';

type Props = {
  name: string;
  pageCount: number;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (indices: number[]) => void;
};

export function PdfExtractDialog({
  name,
  pageCount,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const [selected, setSelected] = useState<Set<number>>(() => new Set());
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !busy) onCancel();
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onCancel]);

  function toggle(index: number) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  function choose(predicate: (index: number) => boolean) {
    setSelected(
      new Set(
        Array.from({ length: pageCount }, (_, index) => index).filter(predicate),
      ),
    );
  }

  function submit() {
    onConfirm([...selected].sort((a, b) => a - b));
  }

  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div
        className="dialog dialog-form dialog-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="extract-title"
      >
        <h2 id="extract-title">Extract pages</h2>
        <p>
          Create a new library document from pages of “{name}”. Pages keep the
          current order, rotations, and annotations, including pending edits;
          the original stays as it is. Outlines and AcroForm definitions are
          not copied into the new file.
        </p>

        <div className="extract-tools">
          <button
            type="button"
            className="ghost"
            onClick={() => choose(() => true)}
            disabled={busy}
          >
            All pages
          </button>
          <button
            type="button"
            className="ghost"
            onClick={() => choose(() => false)}
            disabled={busy}
          >
            None
          </button>
          <button
            type="button"
            className="ghost"
            onClick={() => choose((index) => index % 2 === 0)}
            disabled={busy}
          >
            Odd
          </button>
          <button
            type="button"
            className="ghost"
            onClick={() => choose((index) => index % 2 === 1)}
            disabled={busy}
          >
            Even
          </button>
          <span className="dialog-hint">
            {selected.size} of {pageCount} selected
          </span>
        </div>

        <div className="extract-pages" role="group" aria-label="Pages">
          {Array.from({ length: pageCount }, (_, index) => (
            <label key={index} className="extract-page">
              <input
                type="checkbox"
                checked={selected.has(index)}
                onChange={() => toggle(index)}
                disabled={busy}
              />
              <span>Page {index + 1}</span>
            </label>
          ))}
        </div>

        <div className="dialog-actions">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            disabled={busy}
          >
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            onClick={submit}
            disabled={busy || selected.size === 0}
          >
            {busy
              ? 'Extracting…'
              : `Extract ${selected.size} page${
                  selected.size === 1 ? '' : 's'
                }`}
          </button>
        </div>
      </div>
    </div>
  );
}
