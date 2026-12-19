import type {
  CatalogTask, ItemCount, ItemProject, ItemRef, ItemStock, MarketItem, QuestStatus, TarkovCatalog,
} from "../types/models";

type SourceKind = "active" | "available" | "module" | "craft";
interface Source extends ItemCount {
  kind: SourceKind;
  name: string;
}

export interface NeededRow extends ItemRef {
  required: ItemCount;
  missing: ItemCount;
  stock: ItemCount;
  sources: Source[];
  fleaPrice: number | null;
  searchText: string;
}

interface Choice {
  key: string;
  task: string;
  items: ItemRef[];
  count: number;
}

interface Selection {
  choices?: Record<string, string>;
  levels?: Record<string, number>;
  craftId?: string;
}

function stationLevel(id: string) {
  const match = /^([^:]+):([1-3])$/.exec(id);
  return match ? { station: match[1], level: Number(match[2]) } : null;
}

export function hideoutStations(projects: ItemProject[] = []) {
  const names = new Map<string, string>();
  for (const project of projects) {
    const upgrade = stationLevel(project.id);
    if (upgrade && !names.has(upgrade.station)) names.set(upgrade.station, project.name.replace(/ · ур\. \d+$/, ""));
  }
  return Array.from(names, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "ru"));
}

export interface NeededFilters {
  query?: string;
  firOnly?: boolean;
  activeOnly?: boolean;
  missingOnly?: boolean;
}

const zero = (): ItemCount => ({ fir: 0, regular: 0 });
const total = (count: ItemCount) => count.fir + count.regular;

function shortage(required: ItemCount, stock: ItemCount): ItemCount {
  const spareFir = Math.max(0, stock.fir - required.fir);
  return {
    fir: Math.max(0, required.fir - stock.fir),
    regular: Math.max(0, required.regular - stock.regular - spareFir),
  };
}

interface Batch {
  items: ItemRef[];
  finds: { count: number; fir: boolean }[];
  transfers: { count: number; fir: boolean; done: boolean }[];
  other: ItemCount;
}

// Pair the search and hand-in phases only within one task and one exact set
// of eligible items. Distinct transfers are additive, including mixed FiR.
export function batchDemand(batch: Batch): ItemCount {
  const remaining = batch.finds.slice();
  const other = { ...batch.other };
  const find = zero();
  const give = zero();
  let given = 0;
  // Match open hand-ins before completed ones, even when only the completed
  // batch has the same FiR flag as the outstanding search.
  for (const done of [false, true]) {
    let transfers = batch.transfers.filter(t => t.done === done);
    for (const matchFir of [true, false]) {
      transfers = transfers.filter(transfer => {
        const index = remaining.findIndex(search =>
          search.count === transfer.count && (!matchFir || search.fir === transfer.fir));
        if (index < 0) return true;
        const [search] = remaining.splice(index, 1);
        if (!done) other[transfer.fir || search.fir ? "fir" : "regular"] += transfer.count;
        return false;
      });
    }
    for (const transfer of transfers) {
      if (done) given += transfer.count;
      else give[transfer.fir ? "fir" : "regular"] += transfer.count;
    }
  }
  for (const search of remaining) find[search.fir ? "fir" : "regular"] += search.count;
  // A single search may also be handed in over several smaller objectives.
  const required = Math.max(total(give), total(find) - given);
  const fir = Math.max(give.fir, find.fir - given);
  return { fir: fir + other.fir, regular: required - fir + other.regular };
}

export function taskBatches(task: CatalogTask, completed: Set<string>) {
  const groups = new Map<string, Batch>();
  let missing = 0;
  for (const objective of task.objectives) {
    const { type, optional, markerItem } = objective;
    const done = completed.has(objective.id);
    if (optional || (done && type !== "giveItem")) continue;
    if (!["findItem", "giveItem", "plantItem", "useItem", "sellItem", "mark"].includes(type)) continue;
    const count = objective.count ?? 1;
    if (!Number.isSafeInteger(count) || count <= 0) continue;
    const refs = type === "mark" && markerItem?.id
      ? [{ id: markerItem.id, name: markerItem.name }]
      : objective.items ?? [];
    const byId = new Map(refs.filter(ref => ref.id?.trim()).map(item => [item.id, item]));
    if (!byId.size) {
      if (!done) missing++;
      continue;
    }
    const key = JSON.stringify([task.id, ...Array.from(byId.keys()).sort()]);
    let group = groups.get(key);
    if (!group) {
      group = { items: [...byId.values()], finds: [], transfers: [], other: zero() };
      groups.set(key, group);
    }
    const fir = !!objective.foundInRaid;
    if (type === "giveItem") group.transfers.push({ count, fir, done });
    else if (type === "findItem") group.finds.push({ count, fir });
    else group.other[fir ? "fir" : "regular"] += count;
  }
  return { groups, missing };
}

export function buildNeededItems(
  catalog: TarkovCatalog, statuses: ReadonlyMap<string, QuestStatus>, completedIds: string[],
  market: MarketItem[], stock: ItemStock, selection: Selection = {},
) {
  const completed = new Set(completedIds);
  const prices = new Map(market.map(item => [item.id, item]));
  const byId = new Map<string, NeededRow>();
  const choices: Choice[] = [];
  let missingObjectives = 0;

  function add(item: ItemRef, source: Source) {
    const { id } = item;
    let row = byId.get(id);
    if (!row) {
      const price = prices.get(id);
      row = {
        id, name: price?.name || item.name || id, fleaPrice: price?.fleaPrice ?? null,
        stock: Object.hasOwn(stock, id) ? stock[id] : zero(),
        required: zero(), missing: zero(), sources: [],
        searchText: [id, item.name, price?.name, price?.shortName, price?.enSlug].join(" ").toLowerCase(),
      };
      byId.set(id, row);
    }
    row.sources.push(source);
    row.required.fir += source.fir;
    row.required.regular += source.regular;
    row.searchText += " " + source.name.toLowerCase();
  }

  for (const task of catalog.tasks) {
    const kind = statuses.get(task.id);
    if (kind !== "active" && kind !== "available") continue;
    const { groups, missing } = taskBatches(task, completed);
    missingObjectives += missing;
    for (const [key, batch] of groups) {
      const demand = batchDemand(batch);
      if (!total(demand)) continue;
      let item = batch.items[0];
      if (batch.items.length > 1) {
        choices.push({ key, task: task.name, items: batch.items, count: total(demand) });
        const selected = batch.items.find(ref => ref.id === selection.choices?.[key]);
        if (!selected) continue;
        item = selected;
      }
      add(item, { ...demand, kind, name: task.name });
    }
  }

  function addProject(project: ItemProject, kind: "module" | "craft") {
    for (const { item, count, foundInRaid } of project.requirements) {
      if (!item.id.trim() || !Number.isSafeInteger(count) || count <= 0) continue;
      add(item, { kind, name: project.name, fir: foundInRaid ? count : 0, regular: foundInRaid ? 0 : count });
    }
  }
  for (const project of catalog.hideout ?? []) {
    const upgrade = stationLevel(project.id);
    if (upgrade && selection.levels && Object.hasOwn(selection.levels, upgrade.station)) {
      const built = selection.levels[upgrade.station];
      if (Number.isInteger(built) && built <= 3 && built >= upgrade.level) continue;
    }
    addProject(project, "module");
  }
  const craft = catalog.crafts?.find(recipe => recipe.id === selection.craftId);
  if (craft) addProject(craft, "craft");

  const rows = Array.from(byId.values());
  for (const row of rows) row.missing = shortage(row.required, row.stock);
  rows.sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || a.name.localeCompare(b.name, "ru"));
  return { rows, choices, missingObjectives };
}

const isActive = (row: NeededRow) => row.sources.some(s => s.kind === "active");

export function filterNeededItems(rows: NeededRow[], filters: NeededFilters) {
  const terms = filters.query?.trim().toLowerCase().split(/\s+/) ?? [];
  return rows.filter(row =>
    (!filters.firOnly || row.required.fir > 0) &&
    (!filters.activeOnly || isActive(row)) &&
    (!filters.missingOnly || total(row.missing) > 0) &&
    terms.every(term => row.searchText.includes(term)));
}
