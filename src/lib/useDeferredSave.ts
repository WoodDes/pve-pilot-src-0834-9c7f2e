import { useCallback, useEffect, useRef } from "react";

/** Keep the preview live and commit the final slider position even when leaving the view. */
export function useDeferredSave() {
  const pending = useRef<() => void>();
  const timer = useRef<number>();
  const cancel = useCallback(() => {
    window.clearTimeout(timer.current);
    pending.current = undefined;
  }, []);
  const flush = useCallback(() => {
    const save = pending.current;
    cancel();
    save?.();
  }, [cancel]);
  useEffect(() => {
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [flush]);
  const schedule = useCallback((save: () => void) => {
    cancel();
    pending.current = save;
    timer.current = window.setTimeout(flush, 300);
  }, [cancel, flush]);
  return { flush, cancel, schedule, handlers: { onPointerUp: flush, onPointerCancel: flush, onBlur: flush, onKeyUp: flush } };
}
