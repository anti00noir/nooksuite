export type ImageTransform = {
  rotation: number;
  flipX: boolean;
  flipY: boolean;
};

export type ImageOutput = {
  mimeType: string;
  extension: string;
  label: string;
};

// A full-resolution canvas for a very large photo can exhaust the webview.
// Above this, the viewer still displays the image but disables transforms.
export const MAX_EDIT_PIXELS = 40_000_000;

export function imageOutputFor(mediaType: string): ImageOutput {
  switch (mediaType) {
    case 'image/png':
      return { mimeType: 'image/png', extension: 'png', label: 'PNG' };
    case 'image/jpeg':
      return { mimeType: 'image/jpeg', extension: 'jpg', label: 'JPEG' };
    case 'image/webp':
      return { mimeType: 'image/webp', extension: 'webp', label: 'WebP' };
    default:
      // GIF, SVG, AVIF, BMP, and anything else the canvas cannot encode are
      // exported as a static PNG.
      return { mimeType: 'image/png', extension: 'png', label: 'PNG' };
  }
}

export function withExtension(name: string, extension: string): string {
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  return `${base}.${extension}`;
}

function outputSize(
  image: HTMLImageElement,
  transform: ImageTransform,
): { width: number; height: number } {
  const swap = transform.rotation % 180 === 90;
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  return swap ? { width: height, height: width } : { width, height };
}

// Draw the image with rotation and flips into an existing canvas. `maxSize`
// limits the preview canvas; export passes no limit so it stays full resolution.
export function renderTransformed(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  transform: ImageTransform,
  mimeType: string,
  maxSize?: number,
): void {
  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  const size = outputSize(image, transform);
  const scale = maxSize
    ? Math.min(1, maxSize / Math.max(size.width, size.height))
    : 1;

  canvas.width = Math.max(1, Math.round(size.width * scale));
  canvas.height = Math.max(1, Math.round(size.height * scale));

  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not create a canvas context.');

  // JPEG has no alpha channel; paint white instead of the default black.
  if (mimeType === 'image/jpeg') {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
  }

  context.scale(scale, scale);
  context.translate(size.width / 2, size.height / 2);
  context.rotate((transform.rotation * Math.PI) / 180);
  context.scale(transform.flipX ? -1 : 1, transform.flipY ? -1 : 1);
  context.drawImage(
    image,
    -sourceWidth / 2,
    -sourceHeight / 2,
    sourceWidth,
    sourceHeight,
  );
}

export function drawTransformed(
  image: HTMLImageElement,
  transform: ImageTransform,
  mimeType: string,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  renderTransformed(canvas, image, transform, mimeType);
  return canvas;
}

export async function encodeCanvas(
  canvas: HTMLCanvasElement,
  mimeType: string,
): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, mimeType, 0.92);
  });

  if (!blob) {
    throw new Error(`Could not encode the image as ${mimeType}.`);
  }

  return new Uint8Array(await blob.arrayBuffer());
}
