import {
  annotationLabel,
  TEXT_FONT_SIZES,
  type DisplayAnnotation,
} from './lib/pdf-annotations';
import { SIGNATURE_COLORS } from './lib/pdf-signatures';
import type { PdfTextLine } from './lib/pdf-text';
import { CloseIcon } from './ui/icons';

type Props = {
  annotation: DisplayAnnotation | null;
  textLine: PdfTextLine | null;
  textValue: string;
  textEdited: boolean;
  textSize: number;
  onAnnotationContentsChange: (value: string) => void;
  onTextValueChange: (value: string) => void;
  onApplyText: () => void;
  onCancelText: () => void;
  onTextSizeChange: (size: number) => void;
  onColorChange: (color: string) => void;
  onDateChange: (date: string | undefined) => void;
  onRemoveAnnotation: (annotation: DisplayAnnotation) => void;
  onClose: () => void;
};

/**
 * One properties bar for whatever is selected: an annotation or a line of
 * document text. Keeping both here means selection always shows the same
 * surface, and the bar mirrors what inline typing on the page changes.
 */
export function PdfPropertiesBar({
  annotation,
  textLine,
  textValue,
  textEdited,
  textSize,
  onAnnotationContentsChange,
  onTextValueChange,
  onApplyText,
  onCancelText,
  onTextSizeChange,
  onColorChange,
  onDateChange,
  onRemoveAnnotation,
  onClose,
}: Props) {
  if (!annotation && !textLine) return null;

  const sizes: number[] = Array.from(TEXT_FONT_SIZES);
  if (annotation) {
    const selectedSize = annotation.fontSize ?? textSize;
    if (!sizes.includes(selectedSize)) sizes.push(selectedSize);
    sizes.sort((a, b) => a - b);
  }

  return (
    <div
      className="pdf-annotation-bar pdf-properties-bar"
      role="toolbar"
      aria-label={
        annotation ? 'Selected annotation properties' : 'Selected text'
      }
    >
      <span className="pdf-annotation-bar-kind">
        {annotation ? annotationLabel(annotation.kind) : 'Text line'}
      </span>

      {annotation && annotation.kind !== 'signature' && (
        <input
          type="text"
          className="pdf-annotation-bar-input pdf-properties-input"
          value={annotation.contents}
          onChange={(event) =>
            onAnnotationContentsChange(event.target.value)
          }
          placeholder={
            annotation.kind === 'note'
              ? 'Write a note…'
              : annotation.kind === 'text'
                ? 'Type in this box…'
                : 'Add a comment…'
          }
          aria-label={
            annotation.kind === 'note'
              ? 'Note text'
              : annotation.kind === 'text'
                ? 'Text box text'
                : 'Annotation comment'
          }
        />
      )}

      {annotation?.kind === 'text' && (
        <label className="pdf-annotation-size">
          <span>Text size</span>
          <select
            value={annotation.fontSize ?? textSize}
            onChange={(event) =>
              onTextSizeChange(Number(event.target.value))
            }
            aria-label="Text box font size"
          >
            {sizes.map((size) => (
              <option key={size} value={size}>
                {size} pt
              </option>
            ))}
          </select>
        </label>
      )}

      {annotation &&
        annotation.kind !== 'note' &&
        annotation.kind !== 'signature' && (
          <label className="pdf-properties-color">
            <span>Color</span>
            <input
              type="color"
              value={annotation.color}
              onChange={(event) => onColorChange(event.target.value)}
              aria-label="Annotation color"
            />
          </label>
        )}

      {annotation?.kind === 'signature' && (
        <>
          <span
            className="pdf-annotation-bar-text"
            title={annotation.contents}
          >
            {annotation.contents || 'Signature'}
          </span>
          <div
            className="signature-colors"
            role="group"
            aria-label="Signature color"
          >
            {SIGNATURE_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                className="signature-color"
                style={{ backgroundColor: color }}
                aria-label={`Signature color ${color}`}
                aria-pressed={
                  annotation.color.toLowerCase() === color.toLowerCase()
                }
                onClick={() => onColorChange(color)}
              />
            ))}
          </div>
          <label className="signature-date-toggle pdf-annotation-bar-date">
            <input
              type="checkbox"
              checked={!!annotation.signatureDate}
              onChange={(event) =>
                onDateChange(
                  event.target.checked
                    ? new Date().toISOString().slice(0, 10)
                    : undefined,
                )
              }
            />
            Date
          </label>
          {annotation.signatureDate && (
            <input
              type="date"
              className="pdf-annotation-bar-input"
              value={annotation.signatureDate}
              onChange={(event) =>
                onDateChange(event.target.value || undefined)
              }
              aria-label="Signature date"
            />
          )}
        </>
      )}

      {annotation && (
        <button
          type="button"
          className="ghost danger pdf-annotation-bar-remove"
          onClick={() => onRemoveAnnotation(annotation)}
          title="Delete this annotation"
        >
          Delete
        </button>
      )}

      {!annotation && textLine && (
        <>
          <input
            type="text"
            className="pdf-annotation-bar-input pdf-properties-input"
            value={textValue}
            onChange={(event) => onTextValueChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                onApplyText();
              } else if (event.key === 'Escape') {
                event.preventDefault();
                onCancelText();
              }
            }}
            placeholder="Replacement text"
            aria-label="Replacement text for this line"
          />
          {textEdited && (
            <span
              className="pdf-properties-before"
              title={textLine.before}
            >
              was: {textLine.before}
            </span>
          )}
          <button
            type="button"
            className="ui-button ghost"
            onClick={onApplyText}
          >
            Apply
          </button>
          <button
            type="button"
            className="ui-button ghost"
            onMouseDown={(event) => {
              // Commit runs on input blur; cancel before that blur resolves.
              event.preventDefault();
              onCancelText();
            }}
            onClick={onCancelText}
          >
            Cancel
          </button>
        </>
      )}

      <button
        type="button"
        className="ghost pdf-properties-close"
        onClick={onClose}
        aria-label="Clear selection"
        title="Clear selection"
      >
        <CloseIcon size={14} />
      </button>
    </div>
  );
}
