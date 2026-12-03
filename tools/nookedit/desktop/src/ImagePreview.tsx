import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
} from 'react';

import { Alert, Button, LoadingState, Toolbar, ToolbarGroup } from './ui';
import {
  FlipHorizontalIcon,
  FlipVerticalIcon,
  ResetIcon,
  RotateLeftIcon,
  RotateRightIcon,
} from './ui/icons';
import { api, type DocumentRecord } from './lib/api';
import { describeError } from './lib/errors';
import {
  MAX_EDIT_PIXELS,
  drawTransformed,
  encodeCanvas,
  imageOutputFor,
  renderTransformed,
  withExtension,
  type ImageOutput,
  type ImageTransform,
} from './lib/image';

export type ImagePreviewHandle = {
  isDirty: () => boolean;
  buildBytes: () => Promise<Uint8Array>;
  output: () => ImageOutput;
  outputName: () => string;
};

type Props = {
  root: string;
  record: DocumentRecord;
  onError: (message: string | null) => void;
  onDirtyChange: (dirty: boolean) => void;
  ref?: Ref<ImagePreviewHandle>;
};

const PREVIEW_MAX_SIZE = 1600;
const IDENTITY: ImageTransform = { rotation: 0, flipX: false, flipY: false };

function isIdentity(transform: ImageTransform): boolean {
  return (
    transform.rotation === 0 && !transform.flipX && !transform.flipY
  );
}

export function ImagePreview({
  root,
  record,
  onError,
  onDirtyChange,
  ref,
}: Props) {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [transform, setTransform] = useState<ImageTransform>(IDENTITY);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const output = imageOutputFor(record.mediaType);
  const dirty = !isIdentity(transform);
  const pixels = image
    ? (image.naturalWidth || image.width) * (image.naturalHeight || image.height)
    : 0;
  const tooLarge = pixels > MAX_EDIT_PIXELS;

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    let disposed = false;
    let objectUrl: string | null = null;

    setLoading(true);
    setImage(null);
    setTransform(IDENTITY);

    void api
      .readDocumentBytes(root, record.id)
      .then((buffer) => {
        if (disposed) return;

        objectUrl = URL.createObjectURL(
          new Blob([buffer], { type: record.mediaType }),
        );

        const next = new Image();
        next.decoding = 'async';
        next.onload = () => {
          if (disposed) return;
          setImage(next);
          setLoading(false);
        };
        next.onerror = () => {
          if (disposed) return;
          setLoading(false);
          onError(`Could not decode "${record.name}" as an image.`);
        };
        next.src = objectUrl;
      })
      .catch((cause) => {
        if (!disposed) {
          setLoading(false);
          onError(describeError(cause));
        }
      });

    return () => {
      disposed = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [root, record.id, record.name, record.mediaType, onError]);

  // Draw the same transform the export will use, just at display resolution.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !image) return;

    try {
      renderTransformed(
        canvas,
        image,
        transform,
        output.mimeType,
        PREVIEW_MAX_SIZE,
      );
    } catch (cause) {
      onError(describeError(cause));
    }
  }, [image, transform, output.mimeType, onError]);

  const buildBytes = useCallback(async () => {
    if (!image) throw new Error('The image is still loading.');
    if (tooLarge) {
      throw new Error(
        'This image is too large to transform in the viewer. Export the original instead.',
      );
    }
    return encodeCanvas(
      drawTransformed(image, transform, output.mimeType),
      output.mimeType,
    );
  }, [image, tooLarge, transform, output.mimeType]);

  useImperativeHandle(
    ref,
    () => ({
      isDirty: () => !isIdentity(transform),
      buildBytes,
      output: () => output,
      outputName: () => withExtension(record.name, output.extension),
    }),
    [transform, buildBytes, output, record.name],
  );

  function rotate(delta: number) {
    setTransform((current) => ({
      ...current,
      rotation: ((current.rotation + delta) % 360 + 360) % 360,
    }));
  }

  return (
    <div className="image-view">
      <Toolbar className="image-toolbar" label="Image transforms">
        <ToolbarGroup>
          <Button
            variant="ghost"
            icon={<RotateLeftIcon />}
            onClick={() => rotate(-90)}
            disabled={!image || tooLarge}
          >
            Rotate left
          </Button>
          <Button
            variant="ghost"
            icon={<RotateRightIcon />}
            onClick={() => rotate(90)}
            disabled={!image || tooLarge}
          >
            Rotate right
          </Button>
          <Button
            variant="ghost"
            icon={<FlipHorizontalIcon />}
            onClick={() =>
              setTransform((current) => ({ ...current, flipX: !current.flipX }))
            }
            disabled={!image || tooLarge}
            aria-pressed={transform.flipX}
          >
            Flip horizontal
          </Button>
          <Button
            variant="ghost"
            icon={<FlipVerticalIcon />}
            onClick={() =>
              setTransform((current) => ({ ...current, flipY: !current.flipY }))
            }
            disabled={!image || tooLarge}
            aria-pressed={transform.flipY}
          >
            Flip vertical
          </Button>
          <Button
            variant="ghost"
            icon={<ResetIcon />}
            onClick={() => setTransform(IDENTITY)}
            disabled={!dirty}
          >
            Reset
          </Button>
        </ToolbarGroup>

        <span className="image-note">
          {dirty
            ? `Export saves a ${output.label} copy; the original stays unchanged.`
            : 'Rotate or flip, then Export to save a copy.'}
        </span>
      </Toolbar>

      {tooLarge && (
        <Alert tone="warning">
          This image is {Math.round(pixels / 1_000_000)} megapixels; transforms
          are disabled above {MAX_EDIT_PIXELS / 1_000_000} megapixels to protect
          memory. You can still export the original.
        </Alert>
      )}

      <div className="image-stage">
        {loading ? (
          <LoadingState label="Loading image" compact />
        ) : image ? (
          <canvas ref={canvasRef} aria-label={record.name} />
        ) : null}
      </div>
    </div>
  );
}
