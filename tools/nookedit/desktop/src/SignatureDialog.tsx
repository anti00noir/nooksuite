import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';

import { describeError } from './lib/errors';
import {
  DEFAULT_SIGNATURE_COLOR,
  SIGNATURE_COLORS,
  SIGNATURE_FONT_FAMILY,
  TYPED_SIGNATURE_FONT,
  TYPED_SIGNATURE_FONT_SIZE,
  cloneSignatureSource,
  isValidSignatureSource,
  normalizeSignatureText,
  signatureLabel,
  todayIsoDate,
  type SavedSignature,
  type SignatureSource,
} from './lib/pdf-signatures';

type Props = {
  saved: SavedSignature[];
  name?: string;
  onCancel: () => void;
  onPlace: (
    source: SignatureSource,
    color: string,
    date: string | undefined,
    savedId?: string,
  ) => void;
  onSave: (signature: SavedSignature) => Promise<SavedSignature | void>;
  onDelete: (id: string) => Promise<void>;
};

let signatureIdCounter = 0;
function nextSavedSignatureId(): string {
  signatureIdCounter += 1;
  return `sig_${Date.now().toString(36)}_${signatureIdCounter}`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the image.'));
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('The image is not a data URL.'));
    };
    reader.readAsDataURL(file);
  });
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The image could not be decoded.'));
    image.src = url;
  });
}

async function normalizeUploadedImage(file: File): Promise<SignatureSource> {
  if (!/^image\/(png|jpeg|jpg)$/i.test(file.type)) {
    throw new Error('Use a PNG or JPEG image for the signature.');
  }
  const dataUrl = await readFileAsDataUrl(file);
  const match = /^data:image\/(png|jpeg|jpg);base64,(.+)$/i.exec(dataUrl);
  if (!match) throw new Error('Use a PNG or JPEG image for the signature.');
  const image = await loadImage(dataUrl);
  const maxSide = 1600;
  let width = image.naturalWidth;
  let height = image.naturalHeight;
  if (width <= 0 || height <= 0) {
    throw new Error('The image has no dimensions.');
  }
  let finalUrl = dataUrl;
  if (width > maxSide || height > maxSide || dataUrl.length > 3_500_000) {
    const scale = Math.min(1, maxSide / Math.max(width, height));
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not prepare the signature image.');
    context.drawImage(image, 0, 0, width, height);
    let encoded = canvas.toDataURL('image/png');
    if (encoded.length > 3_500_000) {
      encoded = canvas.toDataURL('image/jpeg', 0.9);
    }
    finalUrl = encoded;
  }
  const source: SignatureSource = {
    type: 'image',
    dataUrl: finalUrl,
    width,
    height,
  };
  if (!isValidSignatureSource(source)) {
    throw new Error('The signature image is too large.');
  }
  return source;
}

export function SignatureDialog({
  saved,
  name,
  onCancel,
  onPlace,
  onSave,
  onDelete,
}: Props) {
  const [mode, setMode] = useState<'saved' | 'type' | 'draw' | 'upload'>(
    saved.length > 0 ? 'saved' : 'type',
  );
  const [typed, setTyped] = useState(name ? '' : '');
  const [typedSize, setTypedSize] = useState(TYPED_SIGNATURE_FONT_SIZE);
  const [color, setColor] = useState(DEFAULT_SIGNATURE_COLOR);
  const [useDate, setUseDate] = useState(false);
  const [date, setDate] = useState(todayIsoDate());
  const [drawn, setDrawn] = useState<SignatureSource | null>(null);
  const [uploaded, setUploaded] = useState<SignatureSource | null>(null);
  const [saveName, setSaveName] = useState(name ? `${name} signature` : 'My signature');
  const [showSave, setShowSave] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement>(null);
  const drawStrokeRef = useRef<{
    active: boolean;
    lastX: number;
    lastY: number;
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    moved: boolean;
  } | null>(null);
  const colorRef = useRef(color);
  colorRef.current = color;

  useEffect(() => {
    dialogRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !busy) onCancel();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onCancel]);

  useEffect(() => {
    const canvas = drawCanvasRef.current;
    if (!canvas || mode !== 'draw') return;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.lineCap = 'round';
    context.lineJoin = 'round';
    setDrawn(null);
  }, [mode]);

  const typedText = normalizeSignatureText(typed);
  const typedSource: SignatureSource | null = typedText
    ? {
        type: 'typed',
        text: typedText,
        font: TYPED_SIGNATURE_FONT,
        fontSize: typedSize,
      }
    : null;
  const generated: SignatureSource | null =
    mode === 'draw'
      ? drawn
      : mode === 'upload'
        ? uploaded
        : mode === 'type'
          ? typedSource
          : null;

  function canvasPoint(event: ReactPointerEvent<HTMLCanvasElement>) {
    const canvas = drawCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
      y: ((event.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
    };
  }

  function startDraw(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0) return;
    const canvas = drawCanvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    const point = canvasPoint(event);
    context.strokeStyle = colorRef.current;
    context.fillStyle = colorRef.current;
    context.lineWidth = 2.6;
    context.beginPath();
    context.arc(point.x, point.y, 1.3, 0, Math.PI * 2);
    context.fill();
    drawStrokeRef.current = {
      active: true,
      lastX: point.x,
      lastY: point.y,
      minX: point.x,
      minY: point.y,
      maxX: point.x,
      maxY: point.y,
      moved: false,
    };
  }

  function moveDraw(event: ReactPointerEvent<HTMLCanvasElement>) {
    const stroke = drawStrokeRef.current;
    const canvas = drawCanvasRef.current;
    const context = canvas?.getContext('2d');
    if (!stroke?.active || !canvas || !context) return;
    const point = canvasPoint(event);
    context.strokeStyle = colorRef.current;
    context.lineWidth = 2.6;
    context.beginPath();
    context.moveTo(stroke.lastX, stroke.lastY);
    context.lineTo(point.x, point.y);
    context.stroke();
    stroke.lastX = point.x;
    stroke.lastY = point.y;
    stroke.minX = Math.min(stroke.minX, point.x);
    stroke.minY = Math.min(stroke.minY, point.y);
    stroke.maxX = Math.max(stroke.maxX, point.x);
    stroke.maxY = Math.max(stroke.maxY, point.y);
    stroke.moved = true;
  }

  function finishDraw(event: ReactPointerEvent<HTMLCanvasElement>) {
    const stroke = drawStrokeRef.current;
    const canvas = drawCanvasRef.current;
    if (!stroke?.active || !canvas) return;
    stroke.active = false;
    if (canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
    if (!stroke.moved) return;
    const pad = 8;
    const left = Math.max(0, Math.floor(stroke.minX - pad));
    const top = Math.max(0, Math.floor(stroke.minY - pad));
    const right = Math.min(canvas.width, Math.ceil(stroke.maxX + pad));
    const bottom = Math.min(canvas.height, Math.ceil(stroke.maxY + pad));
    const width = Math.max(4, right - left);
    const height = Math.max(4, bottom - top);
    const output = document.createElement('canvas');
    output.width = width;
    output.height = height;
    const context = output.getContext('2d');
    if (!context) return;
    context.drawImage(canvas, left, top, width, height, 0, 0, width, height);
    const dataUrl = output.toDataURL('image/png');
    const source: SignatureSource = { type: 'image', dataUrl, width, height };
    if (isValidSignatureSource(source)) setDrawn(source);
  }

  function clearDraw() {
    const canvas = drawCanvasRef.current;
    const context = canvas?.getContext('2d');
    if (canvas && context) context.clearRect(0, 0, canvas.width, canvas.height);
    drawStrokeRef.current = null;
    setDrawn(null);
  }

  async function chooseUpload(file: File | null) {
    if (!file) return;
    setError(null);
    try {
      setUploaded(await normalizeUploadedImage(file));
    } catch (cause) {
      setUploaded(null);
      setError(describeError(cause));
    }
  }

  function place(source: SignatureSource, placeColor: string, savedId?: string) {
    onPlace(
      cloneSignatureSource(source),
      placeColor,
      useDate ? date || todayIsoDate() : undefined,
      savedId,
    );
  }

  function placeGenerated() {
    if (!generated || busy) return;
    place(generated, color);
  }

  async function saveGenerated() {
    if (!generated || busy) return;
    setBusy(true);
    setError(null);
    try {
      const signature: SavedSignature = {
        id: nextSavedSignatureId(),
        name: saveName.trim() || signatureLabel(generated),
        source: cloneSignatureSource(generated),
        color,
        savedAt: new Date().toISOString(),
      };
      await onSave(signature);
      setShowSave(false);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function deleteSaved(id: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onDelete(id);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  }

  const savedPreview = (signature: SavedSignature) => (
    <span
      className="signature-preview signature-preview-small"
      aria-hidden="true"
    >
      {signature.source.type === 'image' ? (
        <img src={signature.source.dataUrl} alt="" />
      ) : (
        <span
          className="signature-typed"
          style={{
            color: signature.color,
            fontSize: Math.min(28, signature.source.fontSize),
            fontFamily: `'${SIGNATURE_FONT_FAMILY}', cursive`,
          }}
        >
          {signature.source.text}
        </span>
      )}
    </span>
  );

  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        className="dialog dialog-signature"
        role="dialog"
        aria-modal="true"
        aria-labelledby="signature-title"
        tabIndex={-1}
      >
        <h2 id="signature-title">Signature</h2>
        <p className="dialog-hint">
          Signatures are saved as editable annotations. Flatten them only when
          you export a copy.
        </p>

        <div className="signature-tabs" role="tablist" aria-label="Signature source">
          {(
            [
              ['saved', `Saved (${saved.length})`],
              ['type', 'Type'],
              ['draw', 'Draw'],
              ['upload', 'Upload'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={mode === value}
              className={mode === value ? 'primary' : 'ghost'}
              onClick={() => {
                setMode(value);
                setError(null);
              }}
              disabled={busy || (value === 'saved' && saved.length === 0)}
            >
              {label}
            </button>
          ))}
        </div>

        {mode === 'saved' && (
          <div className="signature-saved-list" aria-label="Saved signatures">
            {saved.length === 0 ? (
              <p className="pdf-annotation-empty">No saved signatures yet.</p>
            ) : (
              saved.map((signature) => (
                <div className="signature-saved-row" key={signature.id}>
                  <span className="signature-saved-name">
                    {savedPreview(signature)}
                    <span>{signature.name}</span>
                  </span>
                  <span className="signature-saved-actions">
                    <button
                      type="button"
                      className="primary"
                      onClick={() =>
                        place(signature.source, signature.color, signature.id)
                      }
                      disabled={busy}
                    >
                      Use
                    </button>
                    <button
                      type="button"
                      className="ghost danger"
                      onClick={() => void deleteSaved(signature.id)}
                      disabled={busy}
                      aria-label={`Delete saved signature ${signature.name}`}
                      title="Delete saved signature"
                    >
                      ✕
                    </button>
                  </span>
                </div>
              ))
            )}
          </div>
        )}

        {mode === 'type' && (
          <div className="signature-type-block">
            <label>
              Your name
              <input
                type="text"
                value={typed}
                maxLength={120}
                placeholder="Type your name"
                onChange={(event) => setTyped(event.target.value)}
                disabled={busy}
                autoFocus
              />
            </label>
            <label className="signature-size">
              Size
              <select
                value={typedSize}
                onChange={(event) => setTypedSize(Number(event.target.value))}
                disabled={busy}
              >
                {[28, 36, 44, 56].map((size) => (
                  <option key={size} value={size}>
                    {size} pt
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        {mode === 'draw' && (
          <div className="signature-draw-block">
            <canvas
              ref={drawCanvasRef}
              className="signature-draw-canvas"
              width={600}
              height={180}
              onPointerDown={startDraw}
              onPointerMove={moveDraw}
              onPointerUp={finishDraw}
              onPointerCancel={finishDraw}
              aria-label="Draw your signature"
            />
            <div className="signature-draw-hint">
              <span>Draw with the pointer or a pen.</span>
              <button
                type="button"
                className="ghost"
                onClick={clearDraw}
                disabled={!drawn || busy}
              >
                Clear
              </button>
            </div>
          </div>
        )}

        {mode === 'upload' && (
          <div className="signature-upload-block">
            <input
              type="file"
              accept="image/png,image/jpeg"
              onChange={(event) => {
                void chooseUpload(event.target.files?.[0] ?? null);
                event.currentTarget.value = '';
              }}
              disabled={busy}
              aria-label="Upload a signature image"
            />
            <p className="dialog-hint">PNG or JPEG. Transparent backgrounds look best.</p>
          </div>
        )}

        {mode !== 'saved' && generated && (
          <div className="signature-generated-preview">
            <span className="signature-preview-label">Preview</span>
            <span className="signature-preview">
              {generated.type === 'image' ? (
                <img src={generated.dataUrl} alt="Signature preview" />
              ) : (
                <span
                  className="signature-typed"
                  style={{
                    color,
                    fontSize: Math.min(52, generated.fontSize),
                    fontFamily: `'${SIGNATURE_FONT_FAMILY}', cursive`,
                  }}
                >
                  {generated.text}
                </span>
              )}
            </span>
          </div>
        )}

        <div className="signature-options">
          {mode !== 'saved' && (
            <>
              <span className="signature-option-label">Ink</span>
              <div
                className="signature-colors"
                role="group"
                aria-label="Signature color"
              >
                {SIGNATURE_COLORS.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    className="signature-color"
                    style={{ backgroundColor: swatch }}
                    aria-label={`Signature color ${swatch}`}
                    aria-pressed={color === swatch}
                    onClick={() => setColor(swatch)}
                    disabled={busy}
                  />
                ))}
              </div>
            </>
          )}
          <label className="signature-date-toggle">
            <input
              type="checkbox"
              checked={useDate}
              onChange={(event) => setUseDate(event.target.checked)}
              disabled={busy}
            />
            Date stamp
          </label>
          {useDate && (
            <input
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
              aria-label="Signature date"
              disabled={busy}
            />
          )}
        </div>

        {mode !== 'saved' && generated && (
          <div className="signature-save-block">
            {showSave ? (
              <>
                <input
                  type="text"
                  value={saveName}
                  maxLength={80}
                  onChange={(event) => setSaveName(event.target.value)}
                  placeholder="Name for this saved signature"
                  aria-label="Saved signature name"
                  disabled={busy}
                />
                <button
                  type="button"
                  className="primary"
                  onClick={() => void saveGenerated()}
                  disabled={busy || !saveName.trim()}
                >
                  {busy ? 'Saving…' : 'Save signature'}
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => setShowSave(false)}
                  disabled={busy}
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                className="ghost"
                onClick={() => setShowSave(true)}
                disabled={busy}
              >
                Save for reuse…
              </button>
            )}
          </div>
        )}

        {error && <p className="dialog-error" role="alert">{error}</p>}

        <div className="dialog-actions">
          <button type="button" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          {mode !== 'saved' && (
            <button
              type="button"
              className="primary"
              onClick={placeGenerated}
              disabled={!generated || busy}
            >
              Place on page
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
