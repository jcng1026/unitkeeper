import opencv from "@techstark/opencv-js";

/**
 * Loaded only through `import()` in cv.ts, so OpenCV (about 10 MB) is fetched when the scanner opens. It goes
 * through this module because OpenCV's own exports include `then`: a dynamic import of it directly resolves to
 * a "thenable" namespace, and awaiting that never ends. This module exports only a function.
 */
export const getOpenCv = () => opencv;
