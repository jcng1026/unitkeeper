import sharp from "sharp";

/**
 * FR-DOC-012 (security design §4.4, architecture §6.3): photos are checked by content, then decoded and encoded
 * again by sharp. Only pixels survive: no EXIF (so no GPS location, NFR-PRIV-003), no embedded payloads. The
 * browser has already turned iPhone HEIC into JPEG (ADR-011: prebuilt sharp can't decode HEIC).
 */

const JPEG = Buffer.from([0xff, 0xd8, 0xff]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A JPEG or PNG by its first bytes, whatever the file was called. */
export const looksLikeImage = (bytes: Buffer) =>
  bytes.subarray(0, JPEG.length).equals(JPEG) || bytes.subarray(0, PNG.length).equals(PNG);

/** FR-DOC-012: the long edge of a stored photo, and of its thumbnail (architecture §6.3). */
export const PHOTO_MAX_PX = 2048;
export const THUMB_MAX_PX = 320;
export const MAX_INPUT_PIXELS = 100_000_000;

export interface NormalisedPhoto {
  jpeg: Buffer;
  width: number;
  height: number;
  thumb: Buffer;
}

/**
 * A photo as stored: turned upright (the EXIF orientation applied, then dropped), at most 2048 px on the long
 * edge, as JPEG, plus a 320 px thumbnail. Throws if the bytes can't be decoded as an image.
 */
export async function normalisePhoto(bytes: Buffer): Promise<NormalisedPhoto> {
  // failOn "error": a truncated or damaged file is refused rather than stored half grey.
  // At most 100 MP: more than any phone camera, but a small, flat 20 MB PNG can't claim gigabytes of memory.
  const upright = sharp(bytes, { failOn: "error", limitInputPixels: MAX_INPUT_PIXELS }).rotate();
  const fit = (px: number) => ({ width: px, height: px, fit: "inside" as const, withoutEnlargement: true });
  // sharp writes no metadata unless asked (withMetadata/keepExif), so EXIF and GPS are gone from both.
  const main = await upright
    .clone()
    .resize(fit(PHOTO_MAX_PX))
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer({ resolveWithObject: true });
  const thumb = await upright.clone().resize(fit(THUMB_MAX_PX)).jpeg({ quality: 75 }).toBuffer();
  return { jpeg: main.data, width: main.info.width, height: main.info.height, thumb };
}
