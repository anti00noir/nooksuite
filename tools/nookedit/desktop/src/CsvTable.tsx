import { useMemo, useState } from 'react';

import { Alert, Toolbar, ToolbarGroup } from './ui';
import {
  DELIMITERS,
  columnLabel,
  delimiterLabel,
  parseDelimited,
  type Delimiter,
} from './lib/csv';

// A table view is useful well before it is worth building a virtualized grid.
// These caps keep the first slice responsive; Raw still exposes every row.
const MAX_ROWS = 1000;
const MAX_COLUMNS = 60;

type Props = {
  text: string;
};

export function CsvTable({ text }: Props) {
  const [choice, setChoice] = useState<Delimiter | 'auto'>('auto');
  const parsed = useMemo(
    () => parseDelimited(text, choice === 'auto' ? undefined : choice),
    [text, choice],
  );

  const rows = parsed.rows.slice(0, MAX_ROWS);
  const columns = Math.min(parsed.columnCount, MAX_COLUMNS);
  const truncatedRows = parsed.rowCount > MAX_ROWS;
  const truncatedColumns = parsed.columnCount > MAX_COLUMNS;
  const empty = parsed.rowCount === 0;

  // Size columns from a sample so wide text is readable but a single long
  // field cannot push every other column off screen.
  const widths = useMemo(() => {
    const sample = parsed.rows.slice(0, 200);
    return Array.from({ length: columns }, (_, column) => {
      let longest = columnLabel(column).length;
      for (const row of sample) {
        longest = Math.max(longest, (row[column] ?? '').length);
      }
      return Math.min(48, Math.max(8, longest + 2));
    });
  }, [parsed.rows, columns]);

  return (
    <section className="csv-view">
      <Toolbar className="csv-toolbar" label="CSV table">
        <ToolbarGroup>
          <span>
            {parsed.rowCount} {parsed.rowCount === 1 ? 'row' : 'rows'}
          </span>
          <span>
            {parsed.columnCount}{' '}
            {parsed.columnCount === 1 ? 'column' : 'columns'}
          </span>
        </ToolbarGroup>

        <ToolbarGroup>
          <label className="csv-field">
            Delimiter
            <select
              value={choice}
              onChange={(event) =>
                setChoice(event.target.value as Delimiter | 'auto')
              }
            >
              <option value="auto">
                Auto ({delimiterLabel(parsed.delimiter)})
              </option>
              {DELIMITERS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        </ToolbarGroup>

        <span className="csv-note">Read-only. Switch to Raw to edit.</span>
      </Toolbar>

      {(truncatedRows || truncatedColumns) && (
        <Alert tone="warning">
          Showing {rows.length.toLocaleString()} of{' '}
          {parsed.rowCount.toLocaleString()} rows
          {truncatedColumns
            ? ` and ${columns} of ${parsed.columnCount} columns`
            : ''}
          . Use Raw to see the rest.
        </Alert>
      )}

      {empty ? (
        <div className="csv-empty">This file is empty.</div>
      ) : (
        <div className="csv-scroll">
          <table className="csv-table">
            <colgroup>
              <col style={{ width: '56px' }} />
              {widths.map((width, column) => (
                <col key={column} style={{ width: `${width}ch` }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th className="csv-rownum" scope="col">
                  #
                </th>
                {Array.from({ length: columns }, (_, column) => (
                  <th key={column} scope="col">
                    {columnLabel(column)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index}>
                  <th className="csv-rownum" scope="row">
                    {index + 1}
                  </th>
                  {Array.from({ length: columns }, (_, column) => {
                    const value = row[column] ?? '';
                    return (
                      <td key={column} title={value}>
                        {value}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
