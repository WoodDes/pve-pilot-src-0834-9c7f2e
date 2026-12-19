import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { CatalogPayload, MarketCatalog, WeaponCatalog } from "../types/models";

/** Keep one read in flight across quick tab switches. A successful sync supersedes
 * both an older disk read and an already started seed fetch. */
export function useVisibleCatalog<T extends MarketCatalog | WeaponCatalog>(
  visible: boolean,
  empty: T,
  read: () => Promise<{ catalog: T | null; stale?: boolean }>,
  seed: () => Promise<T>,
  report: (text: string, isError: boolean) => void,
) {
  const [data, setData] = useState(empty);
  const [stale, setStale] = useState(false);
  const open = useRef(false);
  const pending = useRef<symbol | null>(null);

  const load = useCallback(async () => {
    if (!open.current || pending.current) return;
    const id = pending.current = Symbol();
    const current = () => open.current && pending.current === id;
    try {
      const snapshot = await read();
      if (!current()) return;
      const value = snapshot.catalog ?? await seed();
      if (!current()) return;
      setData(value);
      setStale(Boolean(snapshot.stale));
    } catch (error) {
      if (current()) report(String(error), true);
    } finally {
      if (pending.current === id) pending.current = null;
    }
  }, [read, seed, report]);

  useLayoutEffect(() => {
    open.current = visible;
    if (visible) void load();
    else setData(empty);
    return () => { open.current = false; };
  }, [visible, empty, load]);

  const publish = useCallback((payload: CatalogPayload<T>) => {
    pending.current = null;
    setStale(false);
    if (!open.current) return;
    if ("count" in payload) void load();
    else setData(payload);
  }, [load]);

  return { data, publish, stale };
}
