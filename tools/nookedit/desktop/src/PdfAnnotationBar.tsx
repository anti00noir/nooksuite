import {
  annotationLabel,
  TEXT_FONT_SIZES,
  type DisplayAnnotation,
} from './lib/pdf-annotations';
import { SIGNATURE_COLORS } from './lib/pdf-signatures';

type Props = {
  annotation: DisplayAnnotation;
  textSize: number;
  onTextSizeChange: (size: number) => void;
  onColorChange: (color: string) => void;
  onDateChange: (date: string | undefined) => void;
  onRemove: (annotation: DisplayAnnotation) => void;
};

export function PdfAnnotationBar({
  annotation,
  textSize,
  onTextSizeChange,
  onColorChange,
  onDateChange,
  onRemove,
}: Props) {
  const sizes: number[] = Array.from(TEXT_FONT_SIZES);
  const selectedSize = annotation.fontSize ?? textSize;
  if (!sizes.includes(selectedSize)) sizes.push(selectedSize);
  sizes.sort((a, b) => a - b);

  return (
    <div
      className="pdf-annotation-bar"
      role="toolbar"
      aria-label="Selected annotation properties"
    >
      <span className="pdf-annotation-bar-kind">
        {annotationLabel(annotation.kind)}
      </span>
      <span className="pdf-annotation-bar-text" title={annotation.contents}>
        {annotation.kind === 'signature'
          ? annotation.contents || 'Signature'
          : annotation.contents || 'No comment'}
      </span>

      {annotation.kind === 'text' && (
        <label className="pdf-annotation-size">
          <span>Text size</span>
          <select
            value={selectedSize}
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

      {annotation.kind === 'signature' && (
        <>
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
              onChange={(event) => onDateChange(event.target.value || undefined)}
              aria-label="Signature date"
            />
          )}
        </>
      )}

      <button
        type="button"
        className="ghost danger pdf-annotation-bar-remove"
        onClick={() => onRemove(annotation)}
        title="Delete this annotation"
      >
        Delete
      </button>
    </div>
  );
}
