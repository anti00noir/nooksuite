import { useMemo } from 'react';

import {
  annotationLabel,
  TEXT_FONT_SIZES,
  type AnnotationTool,
  type DisplayAnnotation,
} from './lib/pdf-annotations';

type Props = {
  annotations: DisplayAnnotation[];
  tool: AnnotationTool;
  selectedId: string | null;
  textSize: number;
  onToolChange: (tool: AnnotationTool) => void;
  onTextSizeChange: (size: number) => void;
  onGoToPage: (page: number) => void;
  onSelect: (annotation: DisplayAnnotation) => void;
  onRemoveDraft: (id: string) => void;
  onChangeDraft: (id: string, contents: string) => void;
  onRemoveSaved: (id: string) => void;
  onChangeSaved: (id: string, contents: string) => void;
  onRequestSignature: () => void;
  onClose: () => void;
};

const TOOLS: Array<{
  value: Exclude<AnnotationTool, 'select'>;
  title: string;
  hint: string;
}> = [
  {
    value: 'note',
    title: 'Add a note: pick this tool, then click the page',
    hint: 'Click the page to place a note.',
  },
  {
    value: 'highlight',
    title: 'Highlight: pick this tool, then drag across the page',
    hint: 'Drag across the page to highlight an area.',
  },
  {
    value: 'underline',
    title: 'Underline: pick this tool, then drag across the page',
    hint: 'Drag across the page to underline an area.',
  },
  {
    value: 'strikeout',
    title: 'Strikeout: pick this tool, then drag across the page',
    hint: 'Drag across the page to strike out an area.',
  },
  {
    value: 'squiggly',
    title: 'Squiggly: pick this tool, then drag across the page',
    hint: 'Drag across the page to add a squiggly underline.',
  },
  {
    value: 'ink',
    title: 'Draw: pick this tool, then draw on the page',
    hint: 'Draw freely on the page with the pointer.',
  },
  {
    value: 'text',
    title: 'Text box: pick this tool, then drag to place a text box',
    hint: 'Drag to place a text box, then type in the panel.',
  },
  {
    value: 'signature',
    title: 'Signature: pick a saved or new signature, then click the page',
    hint: 'Click the page to place the signature. Drag to move it, or drag a corner to resize.',
  },
];

export function PdfAnnotationPanel({
  annotations,
  tool,
  selectedId,
  textSize,
  onToolChange,
  onTextSizeChange,
  onGoToPage,
  onSelect,
  onRemoveDraft,
  onChangeDraft,
  onRemoveSaved,
  onChangeSaved,
  onRequestSignature,
  onClose,
}: Props) {
  const groups = useMemo(() => {
    const byPage = new Map<number, DisplayAnnotation[]>();
    for (const annotation of annotations) {
      const list = byPage.get(annotation.page);
      if (list) list.push(annotation);
      else byPage.set(annotation.page, [annotation]);
    }
    return [...byPage.entries()].sort(([a], [b]) => a - b);
  }, [annotations]);

  const activeTool = TOOLS.find((item) => item.value === tool);
  const selectedText =
    annotations.find(
      (annotation) => annotation.id === selectedId && annotation.kind === 'text',
    ) ?? null;
  const showTextSize = tool === 'text' || !!selectedText;
  const textSizeValue = selectedText?.fontSize ?? textSize;
  const textSizes: number[] = Array.from(TEXT_FONT_SIZES);
  if (!textSizes.includes(textSizeValue)) textSizes.push(textSizeValue);
  textSizes.sort((a, b) => a - b);

  return (
    <aside className="pdf-annotation-panel" aria-label="PDF annotations">
      <header className="pdf-annotation-header">
        <h2>Annotations</h2>
        <button
          type="button"
          className="ghost pdf-annotation-close"
          onClick={onClose}
          aria-label="Close annotations"
          title="Close annotations"
        >
          ✕
        </button>
      </header>

      <div className="pdf-annotation-tools-block">
        <div
          className="pdf-annotation-tools"
          role="toolbar"
          aria-label="Annotation tools"
        >
          {TOOLS.map((item) => (
            <button
              key={item.value}
              type="button"
              className="ghost"
              onClick={() =>
                item.value === 'signature'
                  ? onRequestSignature()
                  : onToolChange(tool === item.value ? 'select' : item.value)
              }
              aria-pressed={tool === item.value}
              title={item.title}
            >
              {annotationLabel(item.value)}
            </button>
          ))}
        </div>

        {activeTool ? (
          <p className="pdf-annotation-hint">{activeTool.hint}</p>
        ) : (
          <p className="pdf-annotation-hint">
            Select an annotation to edit its comment, drag it to move, or
            delete it. Drag a corner to resize markup or a text box.
          </p>
        )}

        {showTextSize && (
          <label className="pdf-annotation-size">
            <span>Text size</span>
            <select
              value={textSizeValue}
              onChange={(event) =>
                onTextSizeChange(Number(event.target.value))
              }
              aria-label="Text box font size"
            >
              {textSizes.map((size) => (
                <option key={size} value={size}>
                  {size} pt
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="pdf-annotation-scroll">
        {groups.length === 0 && (
          <p className="pdf-annotation-empty">
            No annotations yet. Pick a tool above, then use the page.
          </p>
        )}

        {groups.map(([page, pageAnnotations]) => (
          <section className="pdf-annotation-group" key={page}>
            <button
              type="button"
              className="pdf-annotation-page"
              onClick={() => onGoToPage(page)}
              title={`Open page ${page + 1}`}
            >
              Page {page + 1}
            </button>

            {pageAnnotations.map((annotation) => (
              <div
                className="pdf-annotation-row"
                key={annotation.id}
                data-selected={annotation.id === selectedId ? 'true' : undefined}
              >
                <button
                  type="button"
                  className="pdf-annotation-open"
                  onClick={() => {
                    onGoToPage(page);
                    onSelect(annotation);
                  }}
                  title={annotation.contents || annotation.kind}
                >
                  <span className="pdf-annotation-kind">
                    {annotationLabel(annotation.kind)}
                  </span>
                  <span className="pdf-annotation-text">
                    {annotation.contents ||
                      (annotation.kind === 'note'
                        ? 'Empty note'
                        : annotation.kind === 'text'
                          ? 'Empty text box'
                          : 'Marked area')}
                  </span>
                  {annotation.title && (
                    <span className="pdf-annotation-author">
                      {annotation.title}
                    </span>
                  )}
                  {annotation.draft ? (
                    <span className="pdf-annotation-draft">Unsaved</span>
                  ) : (
                    annotation.edited && (
                      <span className="pdf-annotation-edited">Edited</span>
                    )
                  )}
                </button>

                <button
                  type="button"
                  className="ghost danger pdf-annotation-remove"
                  onClick={() =>
                    annotation.draft
                      ? onRemoveDraft(annotation.id)
                      : onRemoveSaved(annotation.id)
                  }
                  aria-label={
                    annotation.draft
                      ? 'Remove draft annotation'
                      : 'Delete annotation'
                  }
                  title={
                    annotation.draft
                      ? 'Remove this unsaved annotation'
                      : 'Delete this annotation when the PDF is saved'
                  }
                >
                  ✕
                </button>

                {(annotation.kind !== 'signature' &&
                  (annotation.draft || annotation.id === selectedId)) && (
                  <textarea
                    className="pdf-annotation-note-input"
                    value={annotation.contents}
                    onChange={(event) =>
                      annotation.draft
                        ? onChangeDraft(annotation.id, event.target.value)
                        : onChangeSaved(annotation.id, event.target.value)
                    }
                    placeholder={
                      annotation.kind === 'note'
                        ? 'Write a note…'
                        : annotation.kind === 'text'
                          ? 'Write text…'
                          : 'Add a comment…'
                    }
                    aria-label={
                      annotation.kind === 'note'
                        ? 'Note text'
                        : annotation.kind === 'text'
                          ? 'Text box text'
                          : 'Annotation comment'
                    }
                    rows={2}
                    autoFocus={annotation.draft && annotation.id === selectedId}
                  />
                )}
              </div>
            ))}
          </section>
        ))}
      </div>
    </aside>
  );
}
