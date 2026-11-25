import type { Corners } from "./geometry.ts";

/** FR-DOC-008: Document (high-contrast black and white, the default), Greyscale or Original colour. */
export type PageFilter = "document" | "grey" | "colour";
export const FILTERS: PageFilter[] = ["document", "grey", "colour"];

/** One scanned page, kept in memory only while scanning (no page leaves the phone before the PDF, FR-DOC-009). */
export interface ScanPage {
  id: string;
  /** The photo as taken (JPEG), to straighten again after the corners or filter change. */
  photo: Blob;
  width: number;
  height: number;
  corners: Corners;
  /** False when no page was found and the corners are the whole photo (FR-DOC-005): worth adjusting. */
  detected: boolean;
  filter: PageFilter;
  /** The straightened, filtered page (JPEG) and a URL to show it. */
  result: Blob;
  url: string;
}

export type PagesAction =
  | { type: "add"; page: ScanPage }
  | { type: "replace"; id: string; page: ScanPage }
  | { type: "remove"; id: string }
  | { type: "move"; from: number; to: number }
  | { type: "clear" };

/**
 * FR-DOC-007: the page list. Retake replaces a page in its place; delete and move keep the others in order.
 * Object URLs of pages that leave the list are released by the screen (it knows when they stop showing).
 */
export function pagesReducer(pages: ScanPage[], action: PagesAction): ScanPage[] {
  switch (action.type) {
    case "add":
      return [...pages, action.page];
    case "replace":
      return pages.map((p) => (p.id === action.id ? action.page : p));
    case "remove":
      return pages.filter((p) => p.id !== action.id);
    case "move": {
      const { from, to } = action;
      if (from === to || from < 0 || from >= pages.length || to < 0 || to >= pages.length) return pages;
      const next = [...pages];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved!);
      return next;
    }
    case "clear":
      return [];
  }
}
