import { useEffect, useRef, useState } from 'react';

import {
  normalizePdfMetadata,
  PDF_METADATA_FIELDS,
  pdfMetadataError,
  type PdfMetadata,
} from './lib/pdf-metadata';

type Props = {
  metadata: PdfMetadata;
  busy: boolean;
  onCancel: () => void;
  onApply: (metadata: PdfMetadata) => void;
};

export function PdfMetadataDialog({
  metadata,
  busy,
  onCancel,
  onApply,
}: Props) {
  const [draft, setDraft] = useState<PdfMetadata>({ ...metadata });
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !busy) onCancel();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onCancel]);

  function update(key: keyof PdfMetadata, value: string) {
    setDraft((current) => ({ ...current, [key]: value }));
    setError(null);
  }

  function submit() {
    const invalid = pdfMetadataError(draft);
    if (invalid) {
      setError(invalid);
      return;
    }
    onApply(normalizePdfMetadata(draft));
  }

  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div
        className="dialog dialog-form dialog-settings"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pdf-metadata-title"
      >
        <h2 id="pdf-metadata-title">Document properties</h2>
        <p>
          Edit the PDF Info dictionary and catalog XMP together. Blank fields
          are removed when the document is saved.
        </p>

        <div className="settings-grid">
          {PDF_METADATA_FIELDS.map((field) => (
            <label className="dialog-field" key={field.key}>
              {field.label}
              <input
                type="text"
                value={draft[field.key]}
                placeholder={field.placeholder}
                onChange={(event) => update(field.key, event.target.value)}
                disabled={busy}
              />
            </label>
          ))}
        </div>

        <div className="dialog-row settings-dates">
          <label>
            Creation date (UTC)
            <span className="settings-date-input">
              <input
                type="datetime-local"
                step={60}
                value={draft.creationDate}
                onChange={(event) => update('creationDate', event.target.value)}
                disabled={busy}
              />
              <button
                type="button"
                className="ghost"
                onClick={() => update('creationDate', '')}
                disabled={busy || !draft.creationDate}
              >
                Clear
              </button>
            </span>
          </label>
          <label>
            Modification date (UTC)
            <span className="settings-date-input">
              <input
                type="datetime-local"
                step={60}
                value={draft.modificationDate}
                onChange={(event) =>
                  update('modificationDate', event.target.value)
                }
                disabled={busy}
              />
              <button
                type="button"
                className="ghost"
                onClick={() => update('modificationDate', '')}
                disabled={busy || !draft.modificationDate}
              >
                Clear
              </button>
            </span>
          </label>
        </div>

        {error && (
          <p className="dialog-error" role="alert">
            {error}
          </p>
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
            Apply properties
          </button>
        </div>
      </div>
    </div>
  );
}
