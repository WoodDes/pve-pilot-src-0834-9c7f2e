import { gunsmithTaskIds } from "../data/gunsmithTaskIds";
import type { CatalogTask, ItemStock, QuestProgress } from "../types/models";

export const COLLECTOR = "5c51aac186f77432ea65c552";
export const CRISIS = "60e71c48c1bfa3050473b8e5";
export const gunsmith = gunsmithTaskIds.slice(0,22);
export function collectorRunway(tasks: readonly CatalogTask[], progress: QuestProgress, stock: ItemStock | null) {
  const collector = tasks.find(t => t.id === COLLECTOR);
  if (!collector) return null;
  const rows = collector.objectives.filter(o => !o.optional && o.foundInRaid && o.type === "giveItem").map(o => ({
    id: o.id, label: o.description, items: o.items ?? [], required: Math.max(1, o.count ?? 1), owned: 0,
    done: progress.completedQuestIds.includes(COLLECTOR) || progress.completedObjectiveIds.includes(o.id),
  }));
  // Integral max flow, allocated only while this panel is open. Rerouting reserves scarce
  // alternatives for other rows. A completed row represents handover, not stock to consume.
  type Edge = { to: number; back: number; cap: number };
  const ids = [...new Set(rows.flatMap(r => r.items.map(i => i.id)))];
  const sink = 1 + ids.length + rows.length;
  const g: Edge[][] = Array.from({ length: sink + 1 }, () => []);
  function add(a: number, b: number, cap: number) {
    const f = { to: b, back: g[b].length, cap };
    g[b].push({ to: a, back: g[a].length, cap: 0 }); g[a].push(f);
    return f;
  }
  ids.forEach((id,i) => add(0, i+1, Math.max(0, Math.floor(stock?.[id]?.fir ?? 0))));
  const edges = rows.map((r,i) => {
    const n = ids.length + 1 + i;
    if (!r.done) for (const id of new Set(r.items.map(item => item.id))) add(1 + ids.indexOf(id), n, r.required);
    return add(n, sink, r.done ? 0 : r.required);
  });
  function augment(v: number, flow: number, seen: Set<number>): number {
    if (v === sink) return flow;
    seen.add(v);
    for (const e of g[v]) if (e.cap > 0 && !seen.has(e.to)) {
      const n = augment(e.to, Math.min(e.cap,flow), seen);
      if (n) { e.cap -= n; g[e.to][e.back].cap += n; return n; }
    }
    return 0;
  }
  while (augment(0, Number.MAX_SAFE_INTEGER, new Set())) { /* saturate */ }
  rows.forEach((r,i) => { r.owned = r.done ? 0 : r.required - edges[i].cap; });
  return rows;
}
