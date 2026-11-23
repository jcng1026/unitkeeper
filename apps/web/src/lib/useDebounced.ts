import { useEffect, useState } from "react";

/** Wait until typing pauses (300 ms) before asking the server, instead of one request per key press. */
export function useDebounced(value: string, ms = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}
