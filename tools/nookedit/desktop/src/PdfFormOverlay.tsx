import type { CSSProperties } from 'react';
import type { PageViewport } from 'pdfjs-dist';

import { rectToViewport } from './lib/pdf-annotations';
import type {
  FormField,
  FormValue,
  FormWidget,
} from './lib/pdf-forms';

type Props = {
  viewport: PageViewport;
  fields: FormField[];
  /** Zero-based source page whose widgets should be drawn. */
  sourcePage: number;
  values: Record<string, FormValue>;
  busy: boolean;
  onChange: (field: FormField, value: FormValue) => void;
};

/** Smallest and largest CSS font size for a text widget, in screen pixels. */
const MIN_FONT = 8;
const MAX_FONT = 18;

function boxStyle(viewport: PageViewport, widget: FormWidget): CSSProperties {
  const box = rectToViewport(viewport, widget.rect);
  return {
    left: box.left,
    top: box.top,
    width: Math.max(4, box.width),
    height: Math.max(4, box.height),
  };
}

function fontSizeFor(height: number): number {
  return Math.min(MAX_FONT, Math.max(MIN_FONT, height * 0.52));
}

/**
 * Fill AcroForm widgets directly on the page.
 *
 * The overlay only draws widgets whose source page is currently shown. Values
 * flow through the same `changeFormValue` callback as the side panel, so undo,
 * redo, dirty tracking, and saving behave identically.
 */
export function PdfFormOverlay({
  viewport,
  fields,
  sourcePage,
  values,
  busy,
  onChange,
}: Props) {
  const controls: React.ReactNode[] = [];

  for (const field of fields) {
    const value = values[field.key] ?? field.value;
    const disabled = busy || field.readOnly;

    if (field.kind === 'radio') {
      for (const button of field.buttons ?? []) {
        const widget = button.widget;
        if (!widget || widget.page !== sourcePage) continue;
        const style = boxStyle(viewport, widget);
        controls.push(
          <input
            key={`${field.key}:${button.id}`}
            type="radio"
            className="pdf-form-widget pdf-form-widget-check"
            name={`pdf-inline-${field.key}`}
            checked={value === button.value}
            disabled={disabled}
            aria-label={button.label || field.name}
            title={button.label || field.name}
            style={style}
            onChange={() => onChange(field, button.value)}
          />,
        );
      }
      continue;
    }

    for (const widget of field.widgets) {
      if (widget.page !== sourcePage) continue;
      const style = boxStyle(viewport, widget);
      const size = fontSizeFor(style.height as number);

      if (field.kind === 'checkbox') {
        controls.push(
          <input
            key={`${field.key}:${widget.id}`}
            type="checkbox"
            className="pdf-form-widget pdf-form-widget-check"
            checked={value === true}
            disabled={disabled}
            aria-label={field.name}
            title={field.name}
            style={style}
            onChange={(event) => onChange(field, event.target.checked)}
          />,
        );
        continue;
      }

      if (field.kind === 'choice') {
        const selected = Array.isArray(value)
          ? value
          : String(value ?? '');
        controls.push(
          <select
            key={`${field.key}:${widget.id}`}
            className="pdf-form-widget pdf-form-widget-choice"
            value={selected}
            multiple={field.multiple}
            disabled={disabled}
            aria-label={field.name}
            title={field.name}
            style={{ ...style, fontSize: size }}
            onChange={(event) => {
              if (field.multiple) {
                const next = Array.from(
                  event.target.selectedOptions,
                  (option) => option.value,
                );
                onChange(field, next);
              } else {
                onChange(field, event.target.value);
              }
            }}
          >
            {!field.multiple &&
              !(field.choices ?? []).some(
                (choice) => choice.value === selected,
              ) && <option value="">—</option>}
            {(field.choices ?? []).map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label || choice.value || '—'}
              </option>
            ))}
          </select>,
        );
        continue;
      }

      const text = typeof value === 'string' ? value : '';
      if (field.multiline) {
        controls.push(
          <textarea
            key={`${field.key}:${widget.id}`}
            className="pdf-form-widget pdf-form-widget-text"
            value={text}
            maxLength={field.maxLength}
            disabled={disabled}
            aria-label={field.name}
            title={field.name}
            style={{ ...style, fontSize: size }}
            onChange={(event) => onChange(field, event.target.value)}
          />,
        );
      } else {
        controls.push(
          <input
            key={`${field.key}:${widget.id}`}
            className="pdf-form-widget pdf-form-widget-text"
            value={text}
            maxLength={field.maxLength}
            disabled={disabled}
            aria-label={field.name}
            title={field.name}
            style={{ ...style, fontSize: size }}
            onChange={(event) => onChange(field, event.target.value)}
          />,
        );
      }
    }
  }

  if (controls.length === 0) return null;

  return (
    <div className="pdf-form-overlay" aria-label="Fillable form fields">
      {controls}
    </div>
  );
}
