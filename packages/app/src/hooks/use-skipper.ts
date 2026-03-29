import { useCallback, useRef } from "react";

/**
 * Prevents TanStack Table from auto-resetting page index
 * during the current render cycle (e.g. after row deletion).
 */
export function useSkipper(): [boolean, () => void] {
  const shouldSkipRef = useRef(true);
  const shouldSkip = shouldSkipRef.current;

  const skip = useCallback(() => {
    shouldSkipRef.current = false;
    requestAnimationFrame(() => {
      shouldSkipRef.current = true;
    });
  }, []);

  return [shouldSkip, skip];
}
