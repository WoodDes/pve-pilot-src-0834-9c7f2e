import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { CatalogTask } from "../types/models";

const GAP = 10;
const MIN_CARD_WIDTH = 360;

// Keep only the top quest and its relative offset when the tab is unmounted.
export interface JournalPosition {
  taskId: string | null;
  offset: number;
  focus: boolean;
}

interface Props {
  tasks: CatalogTask[];
  filterKey: string;
  position: JournalPosition;
  renderCard: (task: CatalogTask, index: number) => ReactNode;
}

export function JournalGrid({ tasks, filterKey, position, renderCard }: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(0);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const previousFilter = useRef(filterKey);
  const width = Math.max(1, columns);
  const focusedRow = focusedId === null ? -1 : Math.floor(tasks.findIndex(t => t.id === focusedId) / width);

  const rowKey = useCallback((index: number) => tasks[index * width].id, [tasks, width]);
  const rangeExtractor = useCallback((range: Range) => {
    const visible = defaultRangeExtractor(range);
    // Keep a focused checkbox mounted even when the user scrolls away with the mouse.
    if (focusedRow < 0 || visible.includes(focusedRow)) return visible;
    return [...visible, focusedRow].sort((a, b) => a - b);
  }, [focusedRow]);
  const rows = useVirtualizer({
    count: columns ? Math.ceil(tasks.length / columns) : 0,
    getScrollElement: () => viewport.current,
    getItemKey: rowKey,
    rangeExtractor,
    estimateSize: () => 260,
    gap: GAP,
    overscan: 2,
  });

  useLayoutEffect(() => {
    const el = viewport.current!;
    const resize = () => setColumns(Math.max(1, Math.floor((el.clientWidth + GAP) / (MIN_CARD_WIDTH + GAP))));
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const previousColumns = useRef(0);
  useLayoutEffect(() => {
    if (!columns) return;
    const reset = previousFilter.current !== filterKey;
    if (!reset && previousColumns.current === columns) return;
    previousFilter.current = filterKey;
    previousColumns.current = columns;
    // Retain measured heights for unchanged rows. ResizeObserver only reports
    // rows that were mounted or actually changed size after filtering.
    const index = reset ? -1 : tasks.findIndex(t => t.id === position.taskId);
    if (index < 0) {
      position.taskId = null;
      position.offset = 0;
      position.focus = false;
      rows.scrollToOffset(0);
      return;
    }
    const offset = position.offset;
    const focus = position.focus;
    const target = tasks[index].id;
    position.focus = false;
    rows.scrollToIndex(Math.floor(index / columns), {
      align: "start",
      onSettled(reached) {
        const el = viewport.current;
        if (!reached || !el) return;
        if (offset) el.scrollTop += offset;
        if (focus) {
          el.querySelector<HTMLElement>(`[data-task-id="${CSS.escape(target)}"]`)?.focus({ preventScroll: true });
        }
      },
    });
  }, [rows, columns, tasks, filterKey, position]);

  return (
    <div
      ref={viewport}
      className="journal-viewport"
      tabIndex={0}
      aria-label="Квесты"
      role="region"
      onScroll={e => {
        const top = e.currentTarget.scrollTop;
        const row = rows.getVirtualItemForOffset(top);
        position.taskId = row ? tasks[row.index * width]?.id ?? null : null;
        position.offset = row ? top - row.start : 0;
      }}
      onFocus={e => setFocusedId(e.target.closest<HTMLElement>("[data-task-id]")?.dataset.taskId ?? null)}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocusedId(null); }}
    >
      {tasks.length === 0 && <p role="status">Квестов по выбранным фильтрам нет.</p>}
      <div className="journal-grid" role="list" style={{ height: rows.getTotalSize() }}>
        {rows.getVirtualItems().map(row => {
          const start = row.index * width;
          return (
            <div
              className="journal-row"
              key={row.key}
              data-index={row.index}
              ref={rows.measureElement}
              role="presentation"
              style={{ top: row.start, gap: GAP, gridTemplateColumns: `repeat(${width}, minmax(0, 1fr))` }}
            >
              {tasks.slice(start, start + width).map((task, i) => renderCard(task, start + i))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
