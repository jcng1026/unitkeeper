import { type Corners, a4Size, orderCorners } from "./geometry.ts";
import type { PageFilter } from "./pages.ts";

/**
 * US-17 scanner (FR-DOC-005/008, ADR-012): finding the page and straightening it, with OpenCV.js, on the phone.
 * The method is jscanify's (edges → the largest four-sided outline → perspective warp), written against OpenCV
 * directly: the jscanify package needs a global `cv` in the browser and native `canvas` for Node.
 */

export type Cv = typeof import("@techstark/opencv-js");

/** Pixels as a canvas gives them (RGBA); a plain object in tests. */
export interface Pixels {
  data: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
}

let loading: Promise<{ cv: Cv }> | undefined;

/**
 * NFR-PERF-003: OpenCV (about 10 MB) is loaded only when the scanner opens, then kept. OpenCV is an Emscripten
 * module that is also a "thenable" resolving to itself: a promise resolved *with* it never settles. So it is
 * handed over inside `{ cv }`, never as a promise's value, and reached through opencv-entry.ts.
 */
export function loadCv(): Promise<{ cv: Cv }> {
  loading ??= import("./opencv-entry.ts")
    .then(
      ({ getOpenCv }) =>
        new Promise<{ cv: Cv }>((resolve) => {
          // Emscripten's own then(): calls back with the ready module (at once if it is ready already).
          const module = getOpenCv() as unknown as { then(ready: (cv: Cv) => void): unknown };
          module.then((cv) => resolve({ cv }));
        }),
    )
    .catch((err: unknown) => {
      loading = undefined; // a failed download can be tried again
      throw err;
    });
  return loading;
}

/** Detection works on a copy at most this large: quicker, and the outline is just as clear. */
const DETECT_PX = 800;
/** A "page" smaller than this share of the photo is more likely a label or a shadow. */
const MIN_PAGE_SHARE = 0.2;
/** How far (px, at detection size) the outline is pulled in, so no table shows along the page's edge. */
const INSET = 3;

/**
 * FR-DOC-005: the paper's four corners in the photo, or null when no page-like outline is found (then the whole
 * photo is used and the user can drag the corners, FR-DOC-006).
 */
export function detectCorners(cv: Cv, photo: Pixels): Corners | null {
  const mats: { delete(): void }[] = [];
  const keep = <T extends { delete(): void }>(m: T) => (mats.push(m), m);
  try {
    const src = keep(cv.matFromImageData(photo as ImageData));
    const gray = keep(new cv.Mat());
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    const scale = Math.min(1, DETECT_PX / Math.max(photo.width, photo.height));
    const small = keep(new cv.Mat());
    cv.resize(gray, small, new cv.Size(0, 0), scale, scale, cv.INTER_AREA);
    cv.GaussianBlur(small, small, new cv.Size(5, 5), 0);
    const edges = keep(new cv.Mat());
    cv.Canny(small, edges, 50, 150);
    // Closes small gaps in the paper's edge (a finger, a fold) so the outline stays one shape.
    const kernel = keep(cv.Mat.ones(3, 3, cv.CV_8U));
    cv.dilate(edges, edges, kernel);
    const contours = keep(new cv.MatVector());
    const hierarchy = keep(new cv.Mat());
    cv.findContours(edges, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);

    let best: number[] | null = null;
    let bestArea = MIN_PAGE_SHARE * small.rows * small.cols;
    for (let i = 0; i < contours.size(); i++) {
      const contour = keep(contours.get(i));
      const outline = keep(new cv.Mat());
      cv.approxPolyDP(contour, outline, 0.02 * cv.arcLength(contour, true), true);
      const area = cv.contourArea(outline);
      if (outline.rows === 4 && cv.isContourConvex(outline) && area > bestArea) {
        bestArea = area;
        best = Array.from(outline.data32S);
      }
    }
    if (!best) return null;
    const outline = [0, 2, 4, 6].map((i) => ({ x: best[i]!, y: best[i + 1]! }));
    // The thickened edges put the outline 1–2 px outside the paper, which shows as a dark line along the page:
    // each corner moves INSET px towards the middle (at detection size) before scaling back to the photo.
    const mid = { x: outline.reduce((s, p) => s + p.x, 0) / 4, y: outline.reduce((s, p) => s + p.y, 0) / 4 };
    const points = outline.map((p) => {
      const d = Math.hypot(mid.x - p.x, mid.y - p.y) || 1;
      return {
        x: (p.x + ((mid.x - p.x) / d) * INSET) / scale,
        y: (p.y + ((mid.y - p.y) / d) * INSET) / scale,
      };
    });
    return orderCorners(points);
  } finally {
    for (const m of mats) m.delete();
  }
}

/**
 * FR-DOC-005/008: the page inside `corners`, flattened into an A4-shaped rectangle, with its filter applied.
 * Document: black text on white, evened out across shadows (adaptive threshold); Greyscale; Original colour.
 */
export function straighten(cv: Cv, photo: Pixels, corners: Corners, filter: PageFilter): Pixels {
  const mats: { delete(): void }[] = [];
  const keep = <T extends { delete(): void }>(m: T) => (mats.push(m), m);
  try {
    const { width, height } = a4Size(corners);
    const src = keep(cv.matFromImageData(photo as ImageData));
    const from = keep(
      cv.matFromArray(
        4,
        1,
        cv.CV_32FC2,
        corners.flatMap((p) => [p.x, p.y]),
      ),
    );
    const to = keep(cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, width, 0, width, height, 0, height]));
    const transform = keep(cv.getPerspectiveTransform(from, to));
    const page = keep(new cv.Mat());
    cv.warpPerspective(
      src,
      page,
      transform,
      new cv.Size(width, height),
      cv.INTER_LINEAR,
      cv.BORDER_CONSTANT,
      new cv.Scalar(255, 255, 255, 255),
    );
    let out = page;
    if (filter !== "colour") {
      const gray = keep(new cv.Mat());
      cv.cvtColor(page, gray, cv.COLOR_RGBA2GRAY);
      if (filter === "document") {
        cv.GaussianBlur(gray, gray, new cv.Size(3, 3), 0);
        // Each pixel against its neighbourhood: shadows and uneven light don't turn into grey patches.
        cv.adaptiveThreshold(gray, gray, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY, 31, 15);
      }
      out = keep(new cv.Mat());
      cv.cvtColor(gray, out, cv.COLOR_GRAY2RGBA);
    }
    return { data: new Uint8ClampedArray(out.data), width: out.cols, height: out.rows };
  } finally {
    for (const m of mats) m.delete();
  }
}
