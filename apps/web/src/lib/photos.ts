/**
 * FR-DOC-012, NFR-CMP-002 (ADR-011): a photo made ready on the phone before it is sent. iPhone HEIC becomes JPEG
 * here (heic2any, loaded only when a HEIC is chosen: prebuilt sharp on the server can't read HEIC), and big
 * photos are shrunk to 2048 px so 20 photos upload quickly. The server checks and re-encodes everything again
 * and removes all metadata (GPS included), so nothing here is a safety check.
 */

/** FR-DOC-012: the long edge the server keeps; anything larger is shrunk here first. */
export const PHOTO_MAX_PX = 2048;
/** FR-DOC-012: each photo as sent is at most 20 MB. */
export const MAX_PHOTO_BYTES = 20 * 1024 * 1024;

export const isHeic = (file: File) => /^image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);

export class PhotoPrepError extends Error {
  constructor(readonly code: "HEIC_FAILED" | "PAYLOAD_TOO_LARGE") {
    super(code);
  }
}

export async function preparePhoto(file: File): Promise<Blob> {
  let photo: Blob = file;
  if (isHeic(file)) {
    try {
      const { default: heic2any } = await import("heic2any");
      const out = await heic2any({ blob: file, toType: "image/jpeg", quality: 0.9 });
      photo = Array.isArray(out) ? out[0]! : out;
    } catch {
      throw new PhotoPrepError("HEIC_FAILED");
    }
  }
  photo = await shrink(photo);
  if (photo.size > MAX_PHOTO_BYTES) throw new PhotoPrepError("PAYLOAD_TOO_LARGE");
  return photo;
}

/**
 * A photo over 2048 px redrawn at 2048 px as JPEG, upright (the EXIF orientation applied). Where the browser
 * can't (no createImageBitmap, or a format it can't draw), the photo goes as it is: the server shrinks it.
 */
async function shrink(photo: Blob): Promise<Blob> {
  if (typeof createImageBitmap !== "function") return photo;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(photo, { imageOrientation: "from-image" });
  } catch {
    return photo;
  }
  try {
    const scale = PHOTO_MAX_PX / Math.max(bitmap.width, bitmap.height);
    if (scale >= 1) return photo;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.88));
    return jpeg ?? photo;
  } finally {
    bitmap.close();
  }
}
