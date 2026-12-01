import { useEffect, useRef, useState } from 'react';

import {
  eachPageRange,
  normalizeRange,
  rangePageCount,
  type PageRange,
} from './lib/pdf-compose';

type Props = {
  name: string;
  pageCount: number;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (ranges: PageRange[]) => void;
};

export function PdfSplitDialog({
  name,
  pageCount,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const [mode, setMode] = useState<'each' | 'range'>('each');
  const [from, setFrom] = useState('1');
  const [to, setTo] = useState(String(pageCount));
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !busy) onCancel();
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onCancel]);

  const range = normalizeRange(
    (Number(from) || 1) - 1,
    (Number(to) || pageCount) - 1,
    pageCount,
  );
  const count = rangePageCount(range);

  function submit() {
    onConfirm(mode === 'each' ? eachPageRange(pageCount) : [range]);
  }

  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div
        className="dialog dialog-form"
        role="dialog"
        aria-modal="true"
        aria-labelledby="split-title"
      >
        <h2 id="split-title">Split PDF</h2>
        <p>
          Create new library documents from “{name}”. The current page order,
          rotations, form values, and annotations are used; the original stays
          as it is.
        </p>

        <label className="dialog-choice">
          <input
            type="radio"
            name="split-mode"
            checked={mode === 'each'}
            onChange={() => setMode('each')}
            disabled={busy}
          />
          <span>
            One document per page
            <small>{pageCount} new documents</small>
          </span>
        </label>

        <label className="dialog-choice">
          <input
            type="radio"
            name="split-mode"
            checked={mode === 'range'}
            onChange={() => setMode('range')}
            disabled={busy}
          />
          <span>
            A single page range
            <small>
              {count} {count === 1 ? 'page' : 'pages'} in one new document
            </small>
          </span>
        </label>

        {mode === 'range' && (
          <div className="dialog-row">
            <label>
              From
              <input
                type="number"
                min={1}
                max={pageCount}
                value={from}
                onChange={(event) => setFrom(event.target.value)}
                disabled={busy}
              />
            </label>
            <label>
              To
              <input
                type="number"
                min={1}
                max={pageCount}
                value={to}
                onChange={(event) => setTo(event.target.value)}
                disabled={busy}
              />
            </label>
            <span className="dialog-hint">
              Page {range.from + 1}–{range.to + 1}
            </span>
          </div>
        )}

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
            disabled={busy}
          >
            {busy ? 'Splitting…' : 'Split'}
          </button>
        </div>
      </div>
    </div>
  );
}
