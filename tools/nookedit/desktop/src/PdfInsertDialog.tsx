import { useEffect, useRef, useState } from 'react';

import { pdfjs } from './lib/pdf';
import {
  parsePageRangeList,
} from './lib/pdf-compose';
import type { PageInsert } from './lib/pdf-pages';

type Props = {
  pageCount: number;
  /** One-based page currently open. */
  currentPage: number;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (inserts: PageInsert[], position: number) => void;
};

type Mode = 'blank' | 'pdf' | 'image';
type Position = 'after' | 'before' | 'start' | 'end';

const LETTER_WIDTH = 612;
const LETTER_HEIGHT = 792;

/** Fit an image into a letter-sized page box while keeping its aspect ratio. */
function imagePageBox(width: number, height: number): [number, number] {
  const max = Math.max(width, height, 1);
  const scale = Math.min(LETTER_WIDTH, LETTER_HEIGHT) / max;
  return [
    Math.max(36, Math.round(width * scale)),
    Math.max(36, Math.round(height * scale)),
  ];
}

function insertPosition(
  position: Position,
  currentPage: number,
  pageCount: number,
): number {
  switch (position) {
    case 'start':
      return 0;
    case 'end':
      return pageCount;
    case 'before':
      return Math.max(0, currentPage - 1);
    case 'after':
    default:
      return Math.min(pageCount, currentPage);
  }
}

function readFileBytes(file: File): Promise<Uint8Array> {
  return file.arrayBuffer().then((buffer) => new Uint8Array(buffer));
}

function imageFormat(file: File): 'png' | 'jpg' | null {
  const type = file.type.toLowerCase();
  if (type === 'image/png') return 'png';
  if (type === 'image/jpeg' || type === 'image/jpg') return 'jpg';
  const name = file.name.toLowerCase();
  if (name.endsWith('.png')) return 'png';
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'jpg';
  return null;
}

async function imageSize(
  bytes: Uint8Array,
  format: 'png' | 'jpg',
): Promise<[number, number]> {
  const blob = new Blob([bytes.slice()], {
    type: format === 'png' ? 'image/png' : 'image/jpeg',
  });
  const url = URL.createObjectURL(blob);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const next = new Image();
      next.onload = () => resolve(next);
      next.onerror = () => reject(new Error('Could not read the image.'));
      next.src = url;
    });
    return [
      image.naturalWidth || image.width,
      image.naturalHeight || image.height,
    ];
  } finally {
    URL.revokeObjectURL(url);
  }
}

type PdfSource = {
  name: string;
  data: Uint8Array;
  pages: number;
  sizes: Array<[number, number]>;
};

export function PdfInsertDialog({
  pageCount,
  currentPage,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const [mode, setMode] = useState<Mode>('blank');
  const [position, setPosition] = useState<Position>('after');
  const [width, setWidth] = useState(String(LETTER_WIDTH));
  const [height, setHeight] = useState(String(LETTER_HEIGHT));
  const [count, setCount] = useState('1');
  const [pdfSource, setPdfSource] = useState<PdfSource | null>(null);
  const [pdfRange, setPdfRange] = useState('');
  const [images, setImages] = useState<
    Array<{ name: string; data: Uint8Array; format: 'png' | 'jpg'; width: number; height: number }>
  >([]);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !busy && !reading) onCancel();
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, reading, onCancel]);

  async function choosePdf(file: File | undefined) {
    if (!file) return;
    setError(null);
    setReading(true);
    try {
      const data = await readFileBytes(file);
      const task = pdfjs.getDocument({ data: data.slice() });
      try {
        const document = await task.promise;
        const sizes: Array<[number, number]> = [];
        for (let index = 0; index < document.numPages; index += 1) {
          const page = await document.getPage(index + 1);
          const viewport = page.getViewport({
            scale: 1,
            rotation: page.rotate,
          });
          sizes.push([viewport.width, viewport.height]);
        }
        setPdfSource({
          name: file.name,
          data,
          pages: document.numPages,
          sizes,
        });
        setPdfRange('');
      } finally {
        await task.destroy();
      }
    } catch (cause) {
      setPdfSource(null);
      setError(
        cause instanceof Error ? cause.message : 'Could not read the PDF.',
      );
    } finally {
      setReading(false);
    }
  }

  async function chooseImages(list: FileList | null) {
    if (!list || list.length === 0) return;
    setError(null);
    setReading(true);
    try {
      const next: typeof images = [];
      for (const file of Array.from(list)) {
        const format = imageFormat(file);
        if (!format) {
          throw new Error(`${file.name} is not a PNG or JPEG image.`);
        }
        const data = await readFileBytes(file);
        const [imageWidth, imageHeight] = await imageSize(data, format);
        const [boxWidth, boxHeight] = imagePageBox(imageWidth, imageHeight);
        next.push({
          name: file.name,
          data,
          format,
          width: boxWidth,
          height: boxHeight,
        });
      }
      setImages(next);
    } catch (cause) {
      setImages([]);
      setError(
        cause instanceof Error ? cause.message : 'Could not read the images.',
      );
    } finally {
      setReading(false);
    }
  }

  function build(): { inserts: PageInsert[]; position: number } | null {
    const index = insertPosition(position, currentPage, pageCount);

    if (mode === 'blank') {
      const boxWidth = Math.max(36, Math.min(2000, Number(width) || 0));
      const boxHeight = Math.max(36, Math.min(2000, Number(height) || 0));
      const copies = Math.max(1, Math.min(50, Number(count) || 1));
      return {
        position: index,
        inserts: Array.from({ length: copies }, () => ({
          kind: 'blank' as const,
          width: boxWidth,
          height: boxHeight,
        })),
      };
    }

    if (mode === 'pdf') {
      if (!pdfSource) return null;
      const indices = parsePageRangeList(pdfRange, pdfSource.pages);
      return {
        position: index,
        inserts: indices.map((pageIndex) => ({
          kind: 'pdf' as const,
          data: pdfSource.data,
          pageIndex,
          width: pdfSource.sizes[pageIndex]?.[0] ?? LETTER_WIDTH,
          height: pdfSource.sizes[pageIndex]?.[1] ?? LETTER_HEIGHT,
        })),
      };
    }

    if (images.length === 0) return null;
    return {
      position: index,
      inserts: images.map((image) => ({
        kind: 'image' as const,
        data: image.data,
        format: image.format,
        width: image.width,
        height: image.height,
      })),
    };
  }

  let summary = '';
  try {
    if (mode === 'pdf' && pdfSource) {
      const indices = parsePageRangeList(pdfRange, pdfSource.pages);
      summary = `${indices.length} page${
        indices.length === 1 ? '' : 's'
      } selected`;
    } else if (mode === 'image') {
      summary = `${images.length} image${images.length === 1 ? '' : 's'}`;
    } else {
      const copies = Math.max(1, Math.min(50, Number(count) || 1));
      summary = `${copies} blank page${copies === 1 ? '' : 's'}`;
    }
  } catch (cause) {
    summary = cause instanceof Error ? cause.message : 'Invalid page range.';
  }

  function submit() {
    try {
      const request = build();
      if (!request) return;
      onConfirm(request.inserts, request.position);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not insert pages.',
      );
    }
  }

  const canSubmit =
    !busy &&
    !reading &&
    (mode === 'blank' ||
      (mode === 'pdf' && !!pdfSource) ||
      (mode === 'image' && images.length > 0));

  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy && !reading) {
          onCancel();
        }
      }}
    >
      <div
        className="dialog dialog-form dialog-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="insert-title"
      >
        <h2 id="insert-title">Insert pages</h2>
        <p>
          Add pages without changing the original file on disk until you save.
          Inserted pages can be moved, rotated, duplicated, or deleted right
          away; text editing and annotations on them become available after
          Save.
        </p>

        <div className="insert-modes" role="tablist" aria-label="Page source">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'blank'}
            className={mode === 'blank' ? 'is-active' : 'ghost'}
            onClick={() => setMode('blank')}
            disabled={busy}
          >
            Blank page
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'pdf'}
            className={mode === 'pdf' ? 'is-active' : 'ghost'}
            onClick={() => setMode('pdf')}
            disabled={busy}
          >
            From PDF
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'image'}
            className={mode === 'image' ? 'is-active' : 'ghost'}
            onClick={() => setMode('image')}
            disabled={busy}
          >
            Images
          </button>
        </div>

        {mode === 'blank' && (
          <div className="dialog-row">
            <label>
              Width (pt)
              <input
                type="number"
                min={36}
                max={2000}
                value={width}
                onChange={(event) => setWidth(event.target.value)}
                disabled={busy}
              />
            </label>
            <label>
              Height (pt)
              <input
                type="number"
                min={36}
                max={2000}
                value={height}
                onChange={(event) => setHeight(event.target.value)}
                disabled={busy}
              />
            </label>
            <label>
              Pages
              <input
                type="number"
                min={1}
                max={50}
                value={count}
                onChange={(event) => setCount(event.target.value)}
                disabled={busy}
              />
            </label>
          </div>
        )}

        {mode === 'pdf' && (
          <div className="insert-source">
            <input
              ref={pdfInputRef}
              type="file"
              accept="application/pdf,.pdf"
              className="visually-hidden"
              onChange={(event) => {
                void choosePdf(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
            <div className="insert-file-row">
              <button
                type="button"
                className="ghost"
                onClick={() => pdfInputRef.current?.click()}
                disabled={busy || reading}
              >
                {reading ? 'Reading…' : 'Choose PDF…'}
              </button>
              <span className="dialog-hint">
                {pdfSource
                  ? `${pdfSource.name} · ${pdfSource.pages} pages`
                  : 'No PDF selected'}
              </span>
            </div>
            <label className="insert-range">
              Pages to insert
              <input
                type="text"
                value={pdfRange}
                placeholder="All pages, or e.g. 1-3, 6"
                onChange={(event) => setPdfRange(event.target.value)}
                disabled={busy || !pdfSource}
              />
            </label>
          </div>
        )}

        {mode === 'image' && (
          <div className="insert-source">
            <input
              ref={imageInputRef}
              type="file"
              accept="image/png,image/jpeg,.png,.jpg,.jpeg"
              multiple
              className="visually-hidden"
              onChange={(event) => {
                void chooseImages(event.target.files);
                event.target.value = '';
              }}
            />
            <div className="insert-file-row">
              <button
                type="button"
                className="ghost"
                onClick={() => imageInputRef.current?.click()}
                disabled={busy || reading}
              >
                {reading ? 'Reading…' : 'Choose images…'}
              </button>
              <span className="dialog-hint">
                {images.length > 0
                  ? images.map((image) => image.name).join(', ')
                  : 'No images selected'}
              </span>
            </div>
            <p className="dialog-hint">
              Each image becomes one page, fitted to a letter-sized page.
            </p>
          </div>
        )}

        <div className="dialog-row">
          <label>
            Position
            <select
              value={position}
              onChange={(event) =>
                setPosition(event.target.value as Position)
              }
              disabled={busy}
            >
              <option value="after">After page {currentPage}</option>
              <option value="before">Before page {currentPage}</option>
              <option value="start">At the start</option>
              <option value="end">At the end</option>
            </select>
          </label>
          <span className="dialog-hint">{summary}</span>
        </div>

        {error && <p className="dialog-error">{error}</p>}

        <div className="dialog-actions">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            disabled={busy || reading}
          >
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            onClick={submit}
            disabled={!canSubmit}
          >
            {busy ? 'Inserting…' : 'Insert pages'}
          </button>
        </div>
      </div>
    </div>
  );
}
