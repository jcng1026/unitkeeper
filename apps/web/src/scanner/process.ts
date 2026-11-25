import { type Cv, type Pixels, detectCorners, straighten } from "./cv.ts";
import { type Corners, fullFrame } from "./geometry.ts";
import type { PageFilter, ScanPage } from "./pages.ts";

/** A photo's pixels, upright (EXIF orientation applied), at most `maxPx` on the long edge. */
export async function readPhoto(photo: Blob, maxPx = Infinity): Promise<Pixels> {
  const bitmap = await createImageBitmap(photo, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, maxPx / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return ctx.getImageData(0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
}

/** Pixels → JPEG, through a canvas (also how a camera frame is kept). */
export async function toJpeg(source: Pixels | CanvasImageSource, size?: { width: number; height: number }) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  if ("data" in source) {
    canvas.width = source.width;
    canvas.height = source.height;
    ctx.putImageData(new ImageData(source.data, source.width, source.height), 0, 0);
  } else {
    canvas.width = size!.width;
    canvas.height = size!.height;
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  }
  const jpeg = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
  if (!jpeg) throw new Error("could not encode the page");
  return jpeg;
}

/** Photos are kept at most this large while scanning: plenty for A4 at about 170 dpi, and a phone's memory. */
export const PHOTO_PX = 2560;

/**
 * FR-DOC-005/006/008: one page from a photo: its corners found (or the ones the user dragged), straightened,
 * filtered, as a JPEG ready for the PDF. `id` keeps a retaken or adjusted page in its place.
 */
export async function makePage(
  cv: Cv,
  id: string,
  photo: Blob,
  options: { corners?: Corners; filter: PageFilter },
): Promise<ScanPage> {
  const pixels = await readPhoto(photo, PHOTO_PX);
  const found = options.corners ?? detectCorners(cv, pixels);
  const corners = found ?? fullFrame(pixels.width, pixels.height);
  const result = await toJpeg(straighten(cv, pixels, corners, options.filter));
  return {
    id,
    photo,
    width: pixels.width,
    height: pixels.height,
    corners,
    detected: !!found,
    filter: options.filter,
    result,
    url: URL.createObjectURL(result),
  };
}
