import { useMemo } from 'react';

import type {
  AnnotationTool,
  DisplayAnnotation,
} from './lib/pdf-annotations';

type Props = {
  annotations: DisplayAnnotation[];
  tool: AnnotationTool;
  selectedId: string | null;
  onToolChange: (tool: AnnotationTool) => void;
  onGoToPage: (page: number) => void;
  onSelect: (annotation: DisplayAnnotation) => void;
  onRemoveDraft: (id: string) => void;
  onChangeDraft: (id: string, contents: string) => void;
  onClose: () => void;
};

export function PdfAnnotationPanel({
  annotations,
  tool,
  selectedId,
  onToolChange,
  onGoToPage,
  onSelect,
  onRemoveDraft,
  onChangeDraft,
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

  return (
    <aside className="pdf-annotation-panel" aria-label="PDF annotations">
      <header className="pdf-annotation-header">
        <h2>Annotations</h2>
        <div className="pdf-annotation-tools">
          <button
            type="button"
            className="ghost"
            onClick={() => onToolChange(tool === 'note' ? 'select' : 'note')}
            aria-pressed={tool === 'note'}
            title="Add a note: pick this tool, then click the page"
          >
            Note
          </button>
          <button
            type="button"
            className="ghost"
            onClick={() =>
              onToolChange(tool === 'highlight' ? 'select' : 'highlight')
            }
            aria-pressed={tool === 'highlight'}
            title="Highlight: pick this tool, then drag over the page"
          >
            Highlight
          </button>
          <button
            type="button"
            className="ghost pdf-annotation-close"
            onClick={onClose}
            aria-label="Close annotations"
            title="Close annotations"
          >
            ✕
          </button>
        </div>
      </header>

      {tool !== 'select' && (
        <p className="pdf-annotation-hint">
          {tool === 'note'
            ? 'Click the page to place a note.'
            : 'Drag across the page to highlight an area.'}
        </p>
      )}

      <div className="pdf-annotation-scroll">
        {groups.length === 0 && (
          <p className="pdf-annotation-empty">
            No notes or highlights yet. Use Note or Highlight to add one.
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
                    {annotation.kind === 'note' ? 'Note' : 'Highlight'}
                  </span>
                  <span className="pdf-annotation-text">
                    {annotation.contents ||
                      (annotation.kind === 'note'
                        ? 'Empty note'
                        : 'Marked area')}
                  </span>
                  {annotation.title && (
                    <span className="pdf-annotation-author">
                      {annotation.title}
                    </span>
                  )}
                  {annotation.draft && (
                    <span className="pdf-annotation-draft">Unsaved</span>
                  )}
                </button>

                {annotation.draft && (
                  <button
                    type="button"
                    className="ghost danger pdf-annotation-remove"
                    onClick={() => onRemoveDraft(annotation.id)}
                    aria-label="Remove draft annotation"
                    title="Remove this unsaved annotation"
                  >
                    ✕
                  </button>
                )}

                {annotation.draft && annotation.kind === 'note' && (
                  <textarea
                    className="pdf-annotation-note-input"
                    value={annotation.contents}
                    onChange={(event) =>
                      onChangeDraft(annotation.id, event.target.value)
                    }
                    placeholder="Write a note…"
                    rows={2}
                    autoFocus={annotation.id === selectedId}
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
