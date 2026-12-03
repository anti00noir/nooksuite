import { useEffect, useState } from 'react';

import { HtmlPreview } from './HtmlPreview';
import { Alert, EmptyState, LoadingState, Toolbar, ToolbarGroup } from './ui';
import { FileIcon } from './ui/icons';
import { api, type DocumentRecord } from './lib/api';
import { describeError } from './lib/errors';
import {
  MAX_OFFICE_BYTES,
  officePreviewHtml,
  renderOfficeHtml,
  type OfficeKind,
} from './lib/office';
import {
  MAX_COLUMNS,
  MAX_ROWS,
  renderSpreadsheet,
  type SpreadsheetRender,
} from './lib/spreadsheet';

type Props = {
  root: string;
  record: DocumentRecord;
  kind: OfficeKind;
  onError: (message: string | null) => void;
};

// Read-only previews. DOCX and ODT are converted to HTML, XLSX becomes a
// capped sheet table, and both render inside the same empty-sandbox iframe as
// HTML documents. Nothing is written back to the library.
export function OfficePreview({ root, record, kind, onError }: Props) {
  const [loading, setLoading] = useState(true);
  const [html, setHtml] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SpreadsheetRender | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [active, setActive] = useState(0);

  useEffect(() => {
    let cancelled = false;

    setLoading(true);
    setHtml(null);
    setSheet(null);
    setWarnings([]);
    setActive(0);

    void api
      .readDocumentBytes(root, record.id)
      .then(async (buffer) => {
        if (cancelled) return;

        const bytes = new Uint8Array(buffer);
        if (bytes.byteLength > MAX_OFFICE_BYTES) {
          throw new Error(
            `"${record.name}" is larger than the ${
              MAX_OFFICE_BYTES / (1024 * 1024)
            } MB preview limit. Export a copy to open it in another app.`,
          );
        }

        if (kind === 'xlsx') {
          const rendered = await renderSpreadsheet(bytes);
          if (cancelled) return;
          setSheet(rendered);
          setWarnings(rendered.warnings);
        } else {
          const rendered = await renderOfficeHtml(kind, bytes);
          if (cancelled) return;
          setHtml(rendered.html);
          setWarnings(rendered.warnings);
        }
      })
      .catch((cause) => {
        if (!cancelled) onError(describeError(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [root, record.id, record.name, kind, onError]);

  if (loading) {
    return <LoadingState label={`Reading ${record.name}`} />;
  }

  if (!sheet && html === null) {
    return (
      <EmptyState
        icon={<FileIcon />}
        title="Preview unavailable"
        body={`${record.name} could not be rendered. Export a copy to open it in another app.`}
      />
    );
  }

  const current = sheet?.sheets[active] ?? sheet?.sheets[0] ?? null;
  const body = sheet ? (current?.html ?? '') : (html ?? '');
  const truncated = current?.truncated ?? false;

  return (
    <div className="office-view">
      <Toolbar className="office-toolbar" label="Office preview">
        {sheet && sheet.sheets.length > 1 ? (
          <ToolbarGroup>
            <div className="office-tabs" role="tablist" aria-label="Sheets">
              {sheet.sheets.map((view, index) => (
                <button
                  key={`${view.name}-${index}`}
                  type="button"
                  role="tab"
                  aria-selected={index === active}
                  className={
                    index === active ? 'office-tab active' : 'office-tab'
                  }
                  onClick={() => setActive(index)}
                >
                  {view.name}
                </button>
              ))}
            </div>
          </ToolbarGroup>
        ) : sheet ? (
          <span className="office-title">{sheet.sheets[0]?.name}</span>
        ) : null}

        <span className="office-note">
          Read-only preview. Export copies the original file.
        </span>
      </Toolbar>

      {(truncated || warnings.length > 0) && (
        <Alert tone="warning">
          {truncated &&
            `Showing the first ${MAX_ROWS} rows and ${MAX_COLUMNS} columns. `}
          {warnings.slice(0, 2).join(' ')}
          {warnings.length > 2
            ? ` (${warnings.length - 2} more warnings.)`
            : ''}
        </Alert>
      )}

      <HtmlPreview source={officePreviewHtml(body, kind === 'xlsx')} />
    </div>
  );
}
