import { useMemo } from 'react';

import type { FormField, FormValue } from './lib/pdf-forms';

type Props = {
  fields: FormField[];
  values: Record<string, FormValue>;
  busy: boolean;
  onChange: (field: FormField, value: FormValue) => void;
  onGoToPage: (page: number) => void;
};

export function PdfFormPanel({
  fields,
  values,
  busy,
  onChange,
  onGoToPage,
}: Props) {
  const groups = useMemo(() => {
    const byPage = new Map<number, FormField[]>();
    for (const field of fields) {
      const list = byPage.get(field.page);
      if (list) list.push(field);
      else byPage.set(field.page, [field]);
    }
    return [...byPage.entries()].sort(([a], [b]) => a - b);
  }, [fields]);

  return (
    <aside className="pdf-form-panel" aria-label="PDF form">
      <header className="pdf-form-header">
        <h2>Form</h2>
        <span>
          {fields.length} {fields.length === 1 ? 'field' : 'fields'}
        </span>
      </header>

      <div className="pdf-form-scroll">
        {groups.map(([page, pageFields]) => (
          <section className="pdf-form-group" key={page}>
            <button
              type="button"
              className="pdf-form-page"
              onClick={() => onGoToPage(page)}
              title={`Open page ${page + 1}`}
            >
              Page {page + 1}
            </button>

            {pageFields.map((field) => (
              <FieldRow
                key={field.key}
                field={field}
                value={values[field.key] ?? field.value}
                busy={busy}
                onChange={onChange}
              />
            ))}
          </section>
        ))}
      </div>
    </aside>
  );
}

type RowProps = {
  field: FormField;
  value: FormValue;
  busy: boolean;
  onChange: (field: FormField, value: FormValue) => void;
};

function FieldRow({ field, value, busy, onChange }: RowProps) {
  const disabled = busy || field.readOnly;

  if (field.kind === 'checkbox') {
    return (
      <label className="pdf-form-row pdf-form-inline" title={field.name}>
        <input
          type="checkbox"
          checked={value === true}
          disabled={disabled}
          onChange={(event) => onChange(field, event.target.checked)}
        />
        <span>{field.name}</span>
      </label>
    );
  }

  if (field.kind === 'radio') {
    return (
      <fieldset className="pdf-form-row pdf-form-fieldset" disabled={disabled}>
        <legend title={field.name}>{field.name}</legend>
        {(field.buttons ?? []).map((button) => (
          <label className="pdf-form-inline" key={button.id}>
            <input
              type="radio"
              name={field.key}
              checked={value === button.value}
              disabled={disabled}
              onChange={() => onChange(field, button.value)}
            />
            <span>{button.label || 'Option'}</span>
          </label>
        ))}
      </fieldset>
    );
  }

  if (field.kind === 'choice') {
    return (
      <label className="pdf-form-row" title={field.name}>
        <span>{field.name}</span>
        <select
          value={Array.isArray(value) ? value : String(value ?? '')}
          multiple={field.multiple}
          disabled={disabled}
          size={field.multiple ? Math.min(6, (field.choices?.length ?? 0) || 2) : undefined}
          onChange={(event) => {
            if (field.multiple) {
              const selected = Array.from(
                event.target.selectedOptions,
                (option) => option.value,
              );
              onChange(field, selected);
            } else {
              onChange(field, event.target.value);
            }
          }}
        >
          {!field.multiple && !(field.choices ?? []).some((choice) => choice.value === value) && (
            <option value="">—</option>
          )}
          {(field.choices ?? []).map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label || choice.value || '—'}
            </option>
          ))}
        </select>
      </label>
    );
  }

  const text = typeof value === 'string' ? value : '';

  return (
    <label className="pdf-form-row" title={field.name}>
      <span>{field.name}</span>
      {field.multiline ? (
        <textarea
          value={text}
          maxLength={field.maxLength}
          disabled={disabled}
          rows={4}
          onChange={(event) => onChange(field, event.target.value)}
        />
      ) : (
        <input
          value={text}
          maxLength={field.maxLength}
          disabled={disabled}
          onChange={(event) => onChange(field, event.target.value)}
        />
      )}
    </label>
  );
}
