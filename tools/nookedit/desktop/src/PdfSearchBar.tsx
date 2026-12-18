import type { KeyboardEvent, Ref } from 'react';

import { IconButton } from './ui';
import {
  BackIcon,
  ChevronRightIcon,
  CloseIcon,
  SearchIcon,
} from './ui/icons';

type Props = {
  query: string;
  busy: boolean;
  index: number;
  count: number;
  inputRef?: Ref<HTMLInputElement>;
  onChange: (query: string) => void;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
};

export function PdfSearchBar({
  query,
  busy,
  index,
  count,
  inputRef,
  onChange,
  onPrev,
  onNext,
  onClose,
}: Props) {
  const hasQuery = query.trim().length > 0;
  const status = !hasQuery
    ? ''
    : busy
      ? 'Searching…'
      : count === 0
        ? 'No matches'
        : `${index + 1} of ${count}`;

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (event.shiftKey) onPrev();
      else onNext();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  }

  return (
    <div className="pdf-search-bar" role="search" aria-label="Find in PDF">
      <SearchIcon className="pdf-search-icon" />
      <input
        ref={inputRef}
        className="pdf-search-input"
        type="search"
        value={query}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Find text in this PDF"
        aria-label="Find text in this PDF"
        autoFocus
      />
      <span className="pdf-search-status" aria-live="polite">
        {status}
      </span>
      <IconButton
        label="Previous match"
        icon={<BackIcon />}
        onClick={onPrev}
        disabled={count === 0}
      />
      <IconButton
        label="Next match"
        icon={<ChevronRightIcon />}
        onClick={onNext}
        disabled={count === 0}
      />
      <IconButton
        label="Close search"
        icon={<CloseIcon />}
        onClick={onClose}
      />
    </div>
  );
}
