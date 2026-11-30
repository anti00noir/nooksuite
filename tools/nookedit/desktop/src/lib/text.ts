import type { LineEnding, TextEncoding } from './api';

export const ENCODING_OPTIONS: { value: TextEncoding; label: string }[] = [
  { value: 'utf8', label: 'UTF-8' },
  { value: 'utf8Bom', label: 'UTF-8 with BOM' },
  { value: 'utf16Le', label: 'UTF-16 LE' },
  { value: 'utf16Be', label: 'UTF-16 BE' },
  { value: 'windows1252', label: 'Windows-1252' },
];

export const LINE_ENDING_OPTIONS: { value: LineEnding; label: string }[] = [
  { value: 'lf', label: 'LF' },
  { value: 'crlf', label: 'CRLF' },
  { value: 'cr', label: 'CR' },
];

export const ENCODING_LABELS: Record<TextEncoding, string> = Object.fromEntries(
  ENCODING_OPTIONS.map((option) => [option.value, option.label]),
) as Record<TextEncoding, string>;

export const LINE_ENDING_LABELS: Record<LineEnding, string> = Object.fromEntries(
  LINE_ENDING_OPTIONS.map((option) => [option.value, option.label]),
) as Record<LineEnding, string>;
