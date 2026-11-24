import { useEffect, useState } from "react";

/** The desktop layout starts here (app.css uses the same 900 px breakpoint). */
const WIDE = "(min-width: 900px)";

const media = () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia(WIDE) : null);

/**
 * True on a desktop-width screen. For the few places where phone and desktop show different elements, not just
 * different styles (CR-009: the Units table). Tests have no `matchMedia`, so they get the phone layout.
 */
export function useWide() {
  const [wide, setWide] = useState(() => media()?.matches ?? false);
  useEffect(() => {
    const query = media();
    if (!query) return;
    const update = () => setWide(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
}
