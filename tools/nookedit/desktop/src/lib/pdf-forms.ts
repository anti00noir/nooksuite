import type { PDFDocumentProxy } from 'pdfjs-dist';

import type { PdfRect } from './pdf-annotations';

/** A value pdf.js can store for a form widget. */
export type FormValue = string | boolean | string[];

export type FormChoice = { value: string; label: string };

/** One widget rectangle, in PDF user space. */
export type FormWidget = {
  /** pdf.js annotation id, matching the id used in annotationStorage. */
  id: string;
  /** Zero-based page index in the source PDF. */
  page: number;
  /** PDF-space rectangle [x, y, width, height]. */
  rect: PdfRect;
};

export type FormButton = {
  id: string;
  value: string;
  label: string;
  /** Where this radio button is drawn, when pdf.js exposes a rectangle. */
  widget?: FormWidget;
};

/**
 * A fillable widget as the viewer presents it. Text fields with several
 * widgets share one entry, because PDF treats them as one field.
 */
export type FormField = {
  key: string;
  name: string;
  kind: 'text' | 'checkbox' | 'radio' | 'choice';
  /** Zero-based page index of the first widget. */
  page: number;
  readOnly: boolean;
  value: FormValue;
  /** Widget annotation ids that pdf.js writes through annotationStorage. */
  ids: string[];
  /** Every widget rectangle, so the viewer can fill the field on the page. */
  widgets: FormWidget[];
  multiline?: boolean;
  maxLength?: number;
  /** True when a choice field accepts more than one selected option. */
  multiple?: boolean;
  choices?: FormChoice[];
  buttons?: FormButton[];
};

type WidgetData = {
  id?: string;
  subtype?: string;
  fieldType?: string;
  fieldName?: string;
  fieldValue?: unknown;
  exportValue?: string;
  buttonValue?: string;
  checkBox?: boolean;
  radioButton?: boolean;
  pushButton?: boolean;
  hidden?: boolean;
  readOnly?: boolean;
  multiLine?: boolean;
  multiSelect?: boolean;
  maxLen?: number | null;
  rect?: number[];
  rotation?: number;
  options?: { exportValue?: string; displayValue?: string }[];
};

function asString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.length > 0 ? String(value[0]) : '';
  return '';
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string') return [value];
  return [];
}

/** Normalize a pdf.js annotation rect to [x, y, width, height]. */
function widgetOf(
  annotation: WidgetData,
  page: number,
  id: string,
): FormWidget | null {
  const rect = annotation.rect;
  if (!rect || rect.length < 4) return null;
  const values = rect.slice(0, 4).map(Number);
  if (!values.every(Number.isFinite)) return null;

  const x = Math.min(values[0], values[2]);
  const y = Math.min(values[1], values[3]);
  const width = Math.abs(values[2] - values[0]);
  const height = Math.abs(values[3] - values[1]);
  if (width <= 0 || height <= 0) return null;

  return { id, page, rect: [x, y, width, height] };
}

/**
 * Collect the fillable widgets on every page.
 *
 * pdf.js keeps field values in `AnnotationStorage`, keyed by the widget id.
 * `saveDocument()` then writes those values into an incremental update, so the
 * rest of the PDF (pages, metadata, outlines) is left alone.
 */
export async function readFormFields(
  pdf: PDFDocumentProxy,
): Promise<FormField[]> {
  const fields: FormField[] = [];
  const radios = new Map<string, FormField>();
  const texts = new Map<string, FormField>();

  for (let pageIndex = 0; pageIndex < pdf.numPages; pageIndex += 1) {
    const page = await pdf.getPage(pageIndex + 1);
    const annotations = (await page.getAnnotations()) as WidgetData[];

    for (const annotation of annotations) {
      if (
        annotation.subtype !== 'Widget' ||
        annotation.pushButton ||
        annotation.hidden ||
        !annotation.id
      ) {
        continue;
      }

      const id = annotation.id;
      const name = annotation.fieldName || 'Untitled field';
      const widget = widgetOf(annotation, pageIndex, id);

      if (annotation.radioButton) {
        let field = radios.get(name);
        if (!field) {
          field = {
            key: `radio:${name}`,
            name,
            kind: 'radio',
            page: pageIndex,
            readOnly: !!annotation.readOnly,
            value: '',
            ids: [],
            widgets: [],
            buttons: [],
          };
          radios.set(name, field);
          fields.push(field);
        }

        field.ids.push(id);
        if (widget) field.widgets.push(widget);
        field.buttons?.push({
          id,
          value: annotation.buttonValue ?? '',
          label: annotation.buttonValue ?? '',
          ...(widget ? { widget } : {}),
        });
        if (annotation.fieldValue && annotation.fieldValue !== 'Off') {
          field.value = String(annotation.fieldValue);
        }
        continue;
      }

      if (annotation.checkBox) {
        const raw = annotation.fieldValue;
        fields.push({
          key: `check:${id}`,
          name,
          kind: 'checkbox',
          page: pageIndex,
          readOnly: !!annotation.readOnly,
          value: annotation.exportValue
            ? raw === annotation.exportValue
            : raw !== 'Off',
          ids: [id],
          widgets: widget ? [widget] : [],
        });
        continue;
      }

      if (annotation.fieldType === 'Ch') {
        const values = asStringArray(annotation.fieldValue);
        const multiple = !!annotation.multiSelect;
        fields.push({
          key: id,
          name,
          kind: 'choice',
          page: pageIndex,
          readOnly: !!annotation.readOnly,
          value: multiple ? values : (values[0] ?? ''),
          ids: [id],
          widgets: widget ? [widget] : [],
          multiple,
          choices: (annotation.options ?? []).map((option) => ({
            value: option.exportValue ?? '',
            label: option.displayValue ?? option.exportValue ?? '',
          })),
        });
        continue;
      }

      if (annotation.fieldType === 'Tx') {
        let field = texts.get(name);
        if (!field) {
          field = {
            key: `text:${name}`,
            name,
            kind: 'text',
            page: pageIndex,
            readOnly: !!annotation.readOnly,
            value: asString(annotation.fieldValue),
            ids: [],
            widgets: [],
            multiline: !!annotation.multiLine,
            maxLength: annotation.maxLen ?? undefined,
          };
          texts.set(name, field);
          fields.push(field);
        }
        field.ids.push(id);
        if (widget) field.widgets.push(widget);
      }
    }
  }

  return fields;
}

function copyValue(value: FormValue): FormValue {
  return Array.isArray(value) ? [...value] : value;
}

function valuesEqual(left: FormValue, right: FormValue): boolean {
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return false;
    return (
      left.length === right.length &&
      left.every((value, index) => value === right[index])
    );
  }

  return left === right;
}

/** Snapshot the current values, keyed by `FormField.key`. */
export function formValuesOf(
  fields: FormField[],
): Record<string, FormValue> {
  const values: Record<string, FormValue> = {};
  for (const field of fields) values[field.key] = copyValue(field.value);
  return values;
}

export function cloneFormValues(
  values: Record<string, FormValue>,
): Record<string, FormValue> {
  const copy: Record<string, FormValue> = {};
  for (const [key, value] of Object.entries(values)) {
    copy[key] = copyValue(value);
  }
  return copy;
}

export function formValuesEqual(
  left: Record<string, FormValue>,
  right: Record<string, FormValue>,
): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);

  for (const key of keys) {
    if (!valuesEqual(left[key], right[key])) return false;
  }

  return true;
}

/** Push one field's value into pdf.js so `saveDocument()` sees it. */
export function applyFormValue(
  pdf: PDFDocumentProxy,
  field: FormField,
  value: FormValue,
): void {
  switch (field.kind) {
    case 'radio': {
      const selected = typeof value === 'string' ? value : '';
      for (const button of field.buttons ?? []) {
        pdf.annotationStorage.setValue(button.id, {
          value: button.value === selected,
        });
      }
      return;
    }
    case 'text': {
      const text = typeof value === 'string' ? value : '';
      for (const id of field.ids) {
        pdf.annotationStorage.setValue(id, { value: text });
      }
      return;
    }
    case 'checkbox': {
      for (const id of field.ids) {
        pdf.annotationStorage.setValue(id, { value: value === true });
      }
      return;
    }
    case 'choice': {
      const selected = Array.isArray(value) ? value : String(value ?? '');
      for (const id of field.ids) {
        pdf.annotationStorage.setValue(id, { value: selected });
      }
    }
  }
}

/** Restore every field in `values` to a saved snapshot. */
export function applyFormValues(
  pdf: PDFDocumentProxy,
  fields: FormField[],
  values: Record<string, FormValue>,
): void {
  for (const field of fields) {
    const value = values[field.key];
    if (value !== undefined) applyFormValue(pdf, field, value);
  }
}

/**
 * Write only the fields that differ from `baseline` into pdf.js.
 *
 * Values that were changed back to their original are removed from the
 * storage so the saved PDF does not grow with edits the user discarded.
 */
export function applyFormChanges(
  pdf: PDFDocumentProxy,
  fields: FormField[],
  values: Record<string, FormValue>,
  baseline: Record<string, FormValue>,
): void {
  for (const field of fields) {
    const value = values[field.key];
    if (value === undefined) continue;

    if (valuesEqual(value, baseline[field.key])) {
      for (const id of field.ids) pdf.annotationStorage.remove(id);
    } else {
      applyFormValue(pdf, field, value);
    }
  }
}

/** Drop every pending widget value so pdf.js shows the on-disk form again. */
export function resetFormValues(
  pdf: PDFDocumentProxy,
  fields: FormField[],
): void {
  for (const field of fields) {
    for (const id of field.ids) pdf.annotationStorage.remove(id);
  }
}
