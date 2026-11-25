/** US-17 scanner (FR-DOC-005/006): a page's four corners, in the photo's own pixels. */
export interface Point {
  x: number;
  y: number;
}
/** Top-left, top-right, bottom-right, bottom-left: the order the perspective warp and the handles use. */
export type Corners = [Point, Point, Point, Point];

/**
 * Four points in reading order (top-left, top-right, bottom-right, bottom-left), whatever order they came in. For
 * a page photographed at up to about 45°: top-left has the smallest x + y, bottom-right the largest; top-right
 * the largest x − y, bottom-left the smallest.
 */
export function orderCorners(points: Point[]): Corners {
  const by = (f: (p: Point) => number, pick: "min" | "max") =>
    points.reduce((a, b) => ((pick === "min" ? f(b) < f(a) : f(b) > f(a)) ? b : a));
  return [
    by((p) => p.x + p.y, "min"),
    by((p) => p.x - p.y, "max"),
    by((p) => p.x + p.y, "max"),
    by((p) => p.x - p.y, "min"),
  ];
}

/** FR-DOC-005: the fallback outline when no page is found: the whole photo. */
export const fullFrame = (width: number, height: number): Corners => [
  { x: 0, y: 0 },
  { x: width, y: 0 },
  { x: width, y: height },
  { x: 0, y: height },
];

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** The long edge of a straightened page: about 170 dpi on A4, sharp enough to read, small enough to upload. */
export const PAGE_LONG_PX = 2000;

/**
 * FR-DOC-009: the straightened page's size in pixels, always A4-shaped (1 : √2), portrait or landscape the way
 * the page was photographed, and never larger than the photo showed it.
 */
export function a4Size(corners: Corners, longPx = PAGE_LONG_PX) {
  const [tl, tr, br, bl] = corners;
  const across = Math.max(dist(tl, tr), dist(bl, br));
  const down = Math.max(dist(tl, bl), dist(tr, br));
  const long = Math.round(Math.min(longPx, Math.max(across, down, 1)));
  const short = Math.round(long / Math.SQRT2);
  return down >= across ? { width: short, height: long } : { width: long, height: short };
}
