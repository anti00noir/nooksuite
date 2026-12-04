import type { DocumentRecord } from './api';
import { documentFormat } from './documents';

export type LibraryFilter = 'all' | 'text' | 'pdf' | 'image' | 'office';
export type LibrarySort = 'updated' | 'name' | 'size' | 'type';

export type LibraryViewState = {
  query: string;
  filter: LibraryFilter;
  sort: LibrarySort;
  selected: string[];
  scrollY: number;
  lastOpenedId: string | null;
};

export const DEFAULT_LIBRARY_VIEW: LibraryViewState = {
  query: '',
  filter: 'all',
  sort: 'updated',
  selected: [],
  scrollY: 0,
  lastOpenedId: null,
};

export const LIBRARY_FILTERS: ReadonlyArray<{
  value: LibraryFilter;
  label: string;
}> = [
  { value: 'all', label: 'All' },
  { value: 'text', label: 'Text' },
  { value: 'pdf', label: 'PDF' },
  { value: 'image', label: 'Images' },
  { value: 'office', label: 'Office' },
];

export const LIBRARY_SORTS: ReadonlyArray<{
  value: LibrarySort;
  label: string;
}> = [
  { value: 'updated', label: 'Recently updated' },
  { value: 'name', label: 'Name A–Z' },
  { value: 'size', label: 'Largest first' },
  { value: 'type', label: 'Type' },
];

const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

export function matchesLibraryFilter(
  record: DocumentRecord,
  filter: LibraryFilter,
): boolean {
  if (filter === 'all') return true;

  const format = documentFormat(record);

  if (filter === 'text') return format.editable;
  return format.preview === filter;
}

export function matchesLibraryQuery(
  record: DocumentRecord,
  query: string,
): boolean {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;

  const haystack = [
    record.name,
    record.mediaType,
    documentFormat(record).label,
  ]
    .join(' ')
    .toLowerCase();

  return terms.every((term) => haystack.includes(term));
}

function compareRecords(
  a: DocumentRecord,
  b: DocumentRecord,
  sort: LibrarySort,
): number {
  switch (sort) {
    case 'name':
      return collator.compare(a.name, b.name);
    case 'size':
      return b.size - a.size || collator.compare(a.name, b.name);
    case 'type': {
      const byType = collator.compare(
        documentFormat(a).label,
        documentFormat(b).label,
      );
      return byType || collator.compare(a.name, b.name);
    }
    default:
      return (
        b.updatedAt.localeCompare(a.updatedAt) ||
        collator.compare(a.name, b.name)
      );
  }
}

export function selectLibraryRecords(
  records: readonly DocumentRecord[],
  state: Pick<LibraryViewState, 'query' | 'filter' | 'sort'>,
): DocumentRecord[] {
  return records
    .filter(
      (record) =>
        matchesLibraryFilter(record, state.filter) &&
        matchesLibraryQuery(record, state.query),
    )
    .sort((a, b) => compareRecords(a, b, state.sort));
}
