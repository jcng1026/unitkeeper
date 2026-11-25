// @vitest-environment node
import { createRequire } from "node:module";
import { PDFDocument } from "pdf-lib";
import { beforeAll, describe, expect, test } from "vitest";
import { type Cv, type Pixels, detectCorners, straighten } from "./cv.ts";
import { landscapeJpeg, portraitJpeg } from "./fixtures.ts";
import { type Corners, type Point, a4Size, fullFrame, orderCorners } from "./geometry.ts";
import { type ScanPage, pagesReducer } from "./pages.ts";
import { A4_PT, buildPdf } from "./pdf.ts";

// US-17 scanner (FR-DOC-005 to -009) with the real OpenCV.js and pdf-lib, in Node: the same code the phone runs.

const permutations = <T>(xs: T[]): T[][] =>
  xs.length <= 1
    ? [xs]
    : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));

describe("corners", () => {
  // Pages as photographed: straight, slanted either way, a trapezoid (phone tilted back), nearly 45°.
  const quads: Corners[] = [
    [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 140 },
      { x: 0, y: 140 },
    ],
    [
      { x: 420, y: 150 },
      { x: 1250, y: 230 },
      { x: 1350, y: 1080 },
      { x: 300, y: 1000 },
    ],
    [
      { x: 300, y: 260 },
      { x: 1100, y: 120 },
      { x: 1250, y: 1050 },
      { x: 380, y: 1150 },
    ],
    [
      { x: 500, y: 100 },
      { x: 900, y: 100 },
      { x: 1200, y: 900 },
      { x: 200, y: 900 },
    ],
    [
      { x: 400, y: 80 },
      { x: 900, y: 400 },
      { x: 560, y: 1000 },
      { x: 60, y: 620 },
    ],
  ];

  test("TC-DOC-005.2 four corners come back top-left, top-right, bottom-right, bottom-left in any input order", () => {
    for (const quad of quads) {
      for (const order of permutations<Point>(quad)) expect(orderCorners(order)).toEqual(quad);
    }
  });

  test("TC-DOC-009.2 a straightened page is A4-shaped, in the orientation photographed, at most 2000 px", () => {
    // 100 × 140: portrait, as tall as photographed.
    expect(a4Size(quads[0]!)).toEqual({ width: 99, height: 140 });
    // The slanted page is wider (1053 px along its bottom edge) than tall (858 px): landscape.
    expect(a4Size(quads[1]!)).toEqual({ width: 1053, height: 745 });
    expect(a4Size(fullFrame(4000, 3000))).toEqual({ width: 2000, height: 1414 });
    expect(a4Size(fullFrame(1, 1))).toEqual({ width: 1, height: 1 });
  });
});

describe("FR-DOC-007 page list", () => {
  const page = (id: string, filter: ScanPage["filter"] = "document") =>
    ({ id, filter, url: `blob:${id}` }) as ScanPage;
  const ids = (pages: ScanPage[]) => pages.map((p) => p.id);
  const four = ["1", "2", "3", "4"].map((id) => page(id));

  test("TC-DOC-007.2 page 4 dragged to position 1, then page 3 deleted: three pages in the new order", () => {
    const moved = pagesReducer(four, { type: "move", from: 3, to: 0 });
    expect(ids(moved)).toEqual(["4", "1", "2", "3"]);
    expect(ids(pagesReducer(moved, { type: "remove", id: "3" }))).toEqual(["4", "1", "2"]);
  });

  test("TC-DOC-007.3 a retake replaces its page in the same position; a filter change touches only that page", () => {
    const retaken = pagesReducer(four, { type: "replace", id: "2", page: page("2", "colour") });
    expect(ids(retaken)).toEqual(["1", "2", "3", "4"]);
    expect(retaken.map((p) => p.filter)).toEqual(["document", "colour", "document", "document"]);
    // Moves outside the list change nothing.
    expect(pagesReducer(four, { type: "move", from: 0, to: -1 })).toBe(four);
    expect(pagesReducer(four, { type: "move", from: 3, to: 4 })).toBe(four);
  });
});

describe("OpenCV: find and straighten the page", () => {
  let cv: Cv;
  beforeAll(async () => {
    // Loaded with require: Vitest awaits an imported module's namespace, and OpenCV's has a `then` that never
    // settles. The browser loads it through loadCv (opencv-entry.ts), checked in the running app.
    const opencv = createRequire(import.meta.url)("@techstark/opencv-js") as {
      then(ready: (cv: Cv) => void): unknown;
    };
    ({ cv } = await new Promise<{ cv: Cv }>((resolve) => opencv.then((ready) => resolve({ cv: ready }))));
  }, 60_000);

  /** A photo of a white sheet (the quad) on a brown table. */
  const photo = (quad: Corners | null, width = 1600, height = 1200): Pixels => {
    const mat = new cv.Mat(height, width, cv.CV_8UC4, new cv.Scalar(110, 90, 70, 255));
    if (quad) {
      const points = cv.matFromArray(
        4,
        1,
        cv.CV_32SC2,
        quad.flatMap((p) => [p.x, p.y]),
      );
      const shapes = new cv.MatVector();
      shapes.push_back(points);
      cv.fillPoly(mat, shapes, new cv.Scalar(245, 245, 240, 255));
      // A line of "text" on it.
      cv.line(mat, new cv.Point(600, 500), new cv.Point(1000, 520), new cv.Scalar(20, 20, 20, 255), 8);
      points.delete();
      shapes.delete();
    }
    const out = { data: new Uint8ClampedArray(mat.data), width, height };
    mat.delete();
    return out;
  };
  const slanted: Corners = [
    { x: 420, y: 150 },
    { x: 1250, y: 230 },
    { x: 1350, y: 1080 },
    { x: 300, y: 1000 },
  ];

  test("TC-DOC-005 a page photographed at an angle: its four corners are found just inside the paper, in ≤ 3 s", () => {
    const started = performance.now();
    const found = detectCorners(cv, photo(slanted));
    const page = straighten(cv, photo(slanted), found!, "document");
    expect(performance.now() - started).toBeLessThan(3000); // NFR-PERF-003, on a laptop: a bound, not a benchmark
    expect(found).not.toBeNull();
    // Within 8 px of each true corner, and nearer the middle than it: no strip of table along the page's edge.
    const mid = { x: 830, y: 615 };
    const far = (p: Point) => Math.hypot(p.x - mid.x, p.y - mid.y);
    found!.forEach((p, i) => {
      expect(Math.hypot(p.x - slanted[i]!.x, p.y - slanted[i]!.y)).toBeLessThanOrEqual(8);
      expect(far(p)).toBeLessThan(far(slanted[i]!));
    });
    expect(page.width / page.height).toBeCloseTo(Math.SQRT2, 2); // wider than tall: landscape A4
  });

  test("TC-DOC-005.3 no page in the photo (or too small to be one): nothing is found, the whole photo is used", () => {
    expect(detectCorners(cv, photo(null))).toBeNull();
    const label: Corners = [
      { x: 100, y: 100 },
      { x: 300, y: 100 },
      { x: 300, y: 250 },
      { x: 100, y: 250 },
    ];
    expect(detectCorners(cv, photo(label))).toBeNull();
  });

  test("TC-DOC-008 Document is pure black and white; Greyscale has no colour; Original colour keeps it", () => {
    const shot = photo(slanted);
    const channels = (px: Pixels) => {
      let grey = true;
      const values = new Set<number>();
      for (let i = 0; i < px.data.length; i += 4) {
        if (px.data[i] !== px.data[i + 1] || px.data[i] !== px.data[i + 2]) grey = false;
        values.add(px.data[i]!);
      }
      return { grey, values };
    };
    const doc = channels(straighten(cv, shot, slanted, "document"));
    expect(doc.grey).toBe(true);
    expect([...doc.values].sort((a, b) => a - b)).toEqual([0, 255]);
    expect(channels(straighten(cv, shot, slanted, "grey")).grey).toBe(true);
    // The brown table shows in the corners of an outline dragged wider than the page.
    const wide = fullFrame(1600, 1200);
    expect(channels(straighten(cv, shot, wide, "colour")).grey).toBe(false);
  });
});

describe("FR-DOC-009 PDF", () => {
  test("TC-DOC-009 the pages become one PDF, in order, each on an A4 sheet in its own orientation", async () => {
    const bytes = await buildPdf([portraitJpeg(), landscapeJpeg(), portraitJpeg()]);
    expect(new TextDecoder().decode(bytes.subarray(0, 5))).toBe("%PDF-");
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
    expect(pdf.getPageCount()).toBe(3);
    const sizes = pdf.getPages().map((p) => p.getSize());
    expect(sizes[0]).toEqual(A4_PT);
    expect(sizes[1]).toEqual({ width: A4_PT.height, height: A4_PT.width });
    expect(sizes[2]).toEqual(A4_PT);
    // Nothing about the renter in the file's properties.
    expect(pdf.getTitle()).toBeUndefined();
    expect(pdf.getAuthor()).toBeUndefined();
    expect(pdf.getProducer()).toBe("UnitKeeper");
  });
});
