import { useEffect, useRef, useState, type FormEvent } from 'react';

import { Button, Menu, type MenuItem } from './ui';
import { DeleteIcon, RenameIcon } from './ui/icons';
import type { DocumentRecord } from './lib/api';
import { badgeFor, formatDate, formatSize } from './lib/format';

type Props = {
  record: DocumentRecord;
  busy: boolean;
  selected: boolean;
  onSelect: (record: DocumentRecord, selected: boolean) => void;
  onOpen: (record: DocumentRecord) => void;
  onDelete: (record: DocumentRecord) => void;
  onRename: (id: string, name: string) => Promise<boolean>;
};

export function DocumentRow({
  record,
  busy,
  selected,
  onSelect,
  onOpen,
  onDelete,
  onRename,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(record.name);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) setDraft(record.name);
  }, [editing, record.name]);

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  function startEditing() {
    setDraft(record.name);
    setEditing(true);
  }

  function cancelEditing() {
    setDraft(record.name);
    setEditing(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();

    const name = draft.trim();
    if (!name || name === record.name) {
      cancelEditing();
      return;
    }

    if (await onRename(record.id, name)) setEditing(false);
  }

  if (editing) {
    return (
      <li className="doc-row editing">
        <span className="doc-badge" aria-hidden="true">
          {badgeFor(record)}
        </span>
        <form className="rename-form" onSubmit={submit}>
          <input
            ref={inputRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') cancelEditing();
            }}
            aria-label={`New name for ${record.name}`}
            disabled={busy}
          />
          <Button type="submit" variant="primary" disabled={busy}>
            Save
          </Button>
          <Button variant="ghost" onClick={cancelEditing} disabled={busy}>
            Cancel
          </Button>
        </form>
      </li>
    );
  }

  const actions: MenuItem[] = [
    {
      label: 'Rename',
      icon: <RenameIcon />,
      onSelect: startEditing,
      disabled: busy,
    },
    {
      label: 'Delete',
      icon: <DeleteIcon />,
      onSelect: () => onDelete(record),
      disabled: busy,
      danger: true,
    },
  ];

  return (
    <li className={selected ? 'doc-row is-selected' : 'doc-row'}>
      <input
        type="checkbox"
        className="doc-select"
        checked={selected}
        onChange={(event) => onSelect(record, event.target.checked)}
        aria-label={`Select ${record.name}`}
        disabled={busy}
      />

      <button
        type="button"
        className="doc-open"
        data-doc-open={record.id}
        onClick={() => onOpen(record)}
        disabled={busy}
      >
        <span className="doc-badge" aria-hidden="true">
          {badgeFor(record)}
        </span>
        <span className="doc-main">
          <span className="doc-name" title={record.name}>
            {record.name}
          </span>
          <span className="doc-meta">
            {formatSize(record.size)}
            <span aria-hidden="true"> · </span>
            {formatDate(record.updatedAt)}
          </span>
        </span>
      </button>

      <div className="doc-actions">
        <Menu
          iconOnly
          label={`Actions for ${record.name}`}
          items={actions}
        />
      </div>
    </li>
  );
}
