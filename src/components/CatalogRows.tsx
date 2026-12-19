import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

interface Group<T> {
  className: string;
  items: T[];
}

interface GridProps<T> {
  groups: Group<T>[];
  children: ReactNode;
  renderCard: (item: T) => ReactNode;
}

// Include each group heading with its first row so it can never be left on its own.
export function CatalogRows<T extends { id: string }>({ groups, children, renderCard }: GridProps<T>) {
  const viewport = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState({ columns: 1, margin: 0 });
  const [focused, setFocused] = useState<string | null>(null);
  const { columns, margin } = layout;
  useLayoutEffect(() => {
    const el = viewport.current!;
    const grid = content.current!;
    const measure = () => {
      const width = grid.clientWidth;
      const columns = Math.max(1, Math.floor((width + 10) / (225 + 10)));
      const margin = grid.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
      setLayout(prev => prev.columns === columns && prev.margin === margin ? prev : { columns, margin });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    observer.observe(header.current!);
    return () => observer.disconnect();
  }, []);

  const rows = useMemo(() => groups.flatMap(group => {
    const result = [];
    for (let start = 0; start < group.items.length; start += columns) {
      result.push({ group, start, key: group.items[start].id });
    }
    return result;
  }), [groups, columns]);
  const rowKey = useCallback((i: number) => rows[i].key, [rows]);
  const rangeExtractor = useCallback((range: Range) => {
    const visible = defaultRangeExtractor(range);
    const index = focused === null ? -1 : rows.findIndex(r => r.key === focused);
    return index === -1 || visible.includes(index) ? visible : [...visible, index].sort((a, b) => a - b);
  }, [rows, focused]);
  const list = useVirtualizer({
    count: rows.length, getScrollElement: () => viewport.current, getItemKey: rowKey,
    estimateSize: () => 204, scrollMargin: margin, gap: 10, overscan: 2, rangeExtractor,
  });
  useLayoutEffect(() => { viewport.current!.scrollTop = 0; }, [groups]);

  return (
    <div className="weapon-catalog-scroll" ref={viewport}>
      <div className="catalog-header" ref={header}>{children}</div>
      <div className="catalog-rows" ref={content} style={{ height: list.getTotalSize() }}>
        {!rows.length && <div className="panel-card" role="status">
          По заданным фильтрам оружие не найдено. Попробуйте сбросить класс или калибр.
        </div>}
        {list.getVirtualItems().map(row => {
          const { group, start, key } = rows[row.index];
          return (
            <div className="catalog-row" key={key} data-index={row.index} ref={list.measureElement}
              style={{ top: row.start - margin }} onFocus={() => setFocused(key)} onBlur={() => setFocused(null)}>
              {start === 0 && <div className="section-label">{group.className} ({group.items.length})</div>}
              <div className="weapon-grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
                {group.items.slice(start, start + columns).map(renderCard)}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface TableProps<T> {
  rows: T[];
  rowKey: (row: T) => string;
  renderRow: (row: T, index: number, measure: (el: HTMLTableRowElement | null) => void) => ReactNode;
}

export function CatalogTableBody<T>({ rows, rowKey, renderRow }: TableProps<T>) {
  const body = useRef<HTMLTableSectionElement>(null);
  const viewport = () => body.current?.closest(".weapon-modal-table-wrap") as HTMLDivElement | null;
  const list = useVirtualizer({
    count: rows.length, getScrollElement: viewport, getItemKey: i => rowKey(rows[i]),
    estimateSize: () => 57, overscan: 5,
  });
  useLayoutEffect(() => {
    const el = viewport();
    if (el) el.scrollTop = 0;
  }, [rows]);
  const visible = list.getVirtualItems();
  const spacer = (height: number) => height > 0 && (
    <tr aria-hidden="true" style={{ height, border: 0 }}><td colSpan={12} style={{ padding: 0 }} /></tr>
  );
  return (
    <tbody ref={body}>
      {spacer(visible[0]?.start ?? 0)}
      {visible.map(row => renderRow(rows[row.index], row.index, list.measureElement))}
      {spacer(list.getTotalSize() - (visible.at(-1)?.end ?? 0))}
    </tbody>
  );
}
