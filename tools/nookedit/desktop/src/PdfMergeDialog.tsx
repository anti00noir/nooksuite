import { useEffect, useRef, useState } from 'react';

import type { DocumentRecord } from './lib/api';
import { formatSize } from './lib/format';

/** One source chosen by the merge dialog, with an optional page range. */
export type PdfMergeSelection = {
  id: string;
  /** Human range list such as `1-3, 5`; empty selects every page. */
  ranges: string;
};

type Props = {
  records: DocumentRecord[];
  initialSelected?: string[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: (parts: PdfMergeSelection[]) => void;
};

export function PdfMergeDialog({
  records,
  initialSelected,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const [order, setOrder] = useState(() => records.map((record) => record.id));
  const [selected, setSelected] = useState<Set<string>>(() => {
    const available = new Set(records.map((record) => record.id));
    return new Set(
      (initialSelected ?? []).filter((id) => available.has(id)),
    );
  });
  const [ranges, setRanges] = useState<Record<string, string>>({});
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !busy) onCancel();
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onCancel]);

  const byId = new Map(records.map((record) => [record.id, record]));
  const ordered = order
    .map((id) => byId.get(id))
    .filter((record): record is DocumentRecord => Boolean(record));

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function move(id: string, delta: number) {
    setOrder((current) => {
      const index = current.indexOf(id);
      const target = index + delta;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function submit() {
    onConfirm(
      order
        .filter((id) => selected.has(id))
        .map((id) => ({ id, ranges: (ranges[id] ?? '').trim() })),
    );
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
        aria-labelledby="merge-title"
      >
        <h2 id="merge-title">Merge PDFs</h2>
        <p>
          Pick at least two PDFs. They are combined in the order shown; leave a
          page field empty for every page, or enter ranges such as 1-3, 5. The
          originals stay as they are. Outlines and AcroForm definitions are not
          copied into the merged file.
        </p>

        <ul className="merge-list">
          {ordered.map((record, index) => (
            <li key={record.id}>
              <label className="merge-pick">
                <input
                  type="checkbox"
                  checked={selected.has(record.id)}
                  onChange={() => toggle(record.id)}
                  disabled={busy}
                />
                <span className="merge-name" title={record.name}>
                  {record.name}
                </span>
                <span className="merge-size">{formatSize(record.size)}</span>
              </label>
              <input
                className="merge-range"
                type="text"
                value={ranges[record.id] ?? ''}
                placeholder="All pages"
                aria-label={`Pages from ${record.name}`}
                title="Pages to include, e.g. 1-3, 5"
                onChange={(event) =>
                  setRanges((current) => ({
                    ...current,
                    [record.id]: event.target.value,
                  }))
                }
                disabled={busy || !selected.has(record.id)}
              />
              <div className="merge-order">
                <button
                  type="button"
                  className="ghost"
                  onClick={() => move(record.id, -1)}
                  disabled={index === 0 || busy}
                  aria-label={`Move ${record.name} up`}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => move(record.id, 1)}
                  disabled={index === ordered.length - 1 || busy}
                  aria-label={`Move ${record.name} down`}
                >
                  ↓
                </button>
              </div>
            </li>
          ))}
        </ul>

        <div className="dialog-actions">
          <span className="dialog-hint">
            {selected.size} selected
          </span>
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
            disabled={busy || selected.size < 2}
          >
            {busy ? 'Merging…' : 'Merge'}
          </button>
        </div>
      </div>
    </div>
  );
}
