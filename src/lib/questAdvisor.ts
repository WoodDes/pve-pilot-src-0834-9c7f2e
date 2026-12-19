import type {
  CatalogTask, ItemCount, ItemStock, MapRef, MarketItem, QuestProgress, QuestStatus, TaskObjective,
} from "../types/models";
import { batchDemand, taskBatches } from "./neededItems";
import { computeQuestStatuses, extractObjectiveKeys } from "./questEngine";

export type RaidPriority = "all" | "kappa" | "lightkeeper";

interface SuggestedTask {
  id: string;
  name: string;
  status: "active" | "available";
  objectives: number;
  stocked: ItemCount;
  buyable: number;
}

export interface RaidRecommendation {
  mapKey: string;
  mapName: string;
  tasks: SuggestedTask[];
  objectives: number;
  unlocks: string[];
  requiredKeys: string[];
  priorityGoals: Record<Exclude<RaidPriority, "all">, number>;
  score: number;
  reason: string;
}

const byId = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
// Done outside a raid: hand-ins, trader/level checks and conversations.
const outsideRaid = new Set([
  "giveItem", "giveQuestItem", "sellItem", "traderStanding", "traderLevel", "skill",
  "experience", "buildWeapon", "dialogue", "globalVariable",
]);
// Completing another quest is never guaranteed by finishing this raid, so it
// stays in the remaining goals without being attributed to the task's map.
const questDependency = "taskStatus";

function goalMaps(obj: TaskObjective, task: CatalogTask) {
  const refs = [...(obj.maps ?? []), ...(obj.zones ?? []).map(z => z.map)]
    .filter((ref): ref is MapRef => !!ref?.normalizedName);
  if (!refs.length && task.map?.normalizedName) refs.push(task.map);
  return refs;
}

interface Candidate {
  task: CatalogTask;
  status: SuggestedTask["status"];
  objectives: number;
  canFinishHere: boolean;
}

function groupByMap(tasks: CatalogTask[], statuses: ReadonlyMap<string, QuestStatus>, done: Set<string>) {
  const groups = new Map<string, { map: MapRef; candidates: Candidate[]; requiredKeys: Set<string> }>();
  for (const task of tasks) {
    const status = statuses.get(task.id);
    if (status !== "active" && status !== "available") continue;
    const remaining = new Set<string>();
    const perMap = new Map<string, Set<string>>();
    for (const obj of task.objectives) {
      if (obj.optional || done.has(obj.id) || outsideRaid.has(obj.type)) continue;
      remaining.add(obj.id);
      if (obj.type === questDependency) continue;
      const keys = obj.requiredKeys?.length ? extractObjectiveKeys(obj) : null;
      for (const map of goalMaps(obj, task)) {
        const key = map.normalizedName;
        const ids = perMap.get(key) ?? new Set<string>();
        ids.add(obj.id);
        perMap.set(key, ids);
        let group = groups.get(key);
        if (!group) {
          group = { map, candidates: [], requiredKeys: new Set() };
          groups.set(key, group);
        } else if (map.name < group.map.name) group.map = map;
        if (keys) for (const label of keys) if (label.trim()) group.requiredKeys.add(label);
      }
    }
    for (const [key, goals] of perMap) {
      groups.get(key)!.candidates.push({
        task, status, objectives: goals.size, canFinishHere: goals.size === remaining.size,
      });
    }
  }
  return groups;
}

// Only first-generation unlocks count. Reuse the journal's interpretation of
// mixed requirement statuses, level and manual locks, without editing progress.
function unlocksAfter(
  candidates: Candidate[], byTask: Map<string, CatalogTask>, locked: CatalogTask[], progress: QuestProgress,
) {
  const finishing = candidates.filter(c => c.canFinishHere).map(c => c.task.id);
  if (!finishing.length) return [];
  // A manual active override can break a cycle in the source graph. A quest
  // already required by this group cannot be its own continuation.
  const ancestors = new Set<string>();
  const stack = [...finishing];
  while (stack.length) {
    const id = stack.pop()!;
    if (ancestors.has(id)) continue;
    ancestors.add(id);
    for (const req of byTask.get(id)?.taskRequirements ?? []) stack.push(req.task.id);
  }
  const after = computeQuestStatuses(locked, {
    ...progress, completedQuestIds: [...progress.completedQuestIds, ...finishing],
  });
  return locked.filter(t => after.get(t.id) === "available" && !ancestors.has(t.id)
    && t.taskRequirements.every(r => byTask.has(r.task.id))).map(t => t.id).sort();
}

const countForm = (n: number, one: string, few: string, many: string) =>
  n % 100 >= 11 && n % 100 <= 14 ? many : n % 10 === 1 ? one : n % 10 >= 2 && n % 10 <= 4 ? few : many;

function explain(tasks: SuggestedTask[], objectives: number, unlocks: number, level: number) {
  const have = tasks.reduce((sum, t) => sum + t.stocked.fir + t.stocked.regular, 0);
  const buyable = tasks.reduce((sum, t) => sum + t.buyable, 0);
  const reasons = [
    objectives + " " + countForm(objectives, "цель", "цели", "целей") + " на карте",
    tasks.length + " " + countForm(tasks.length, "квест", "квеста", "квестов"),
    "ЧВК ур. " + level,
  ];
  if (unlocks) reasons.push("после сдачи откроется ещё " + unlocks);
  if (have) reasons.push("в схроне " + have + " шт.");
  if (buyable) reasons.push("можно докупить " + buyable + " шт.");
  return reasons.join(" · ");
}

export function recommendRaids(
  tasks: CatalogTask[], statuses: ReadonlyMap<string, QuestStatus>, progress: QuestProgress,
  stock: ItemStock | null, market: MarketItem[], traderLevels: Record<string, number> = {},
  priority: RaidPriority = "all",
): RaidRecommendation[] {
  const done = new Set(progress.completedObjectiveIds);
  const byTask = new Map(tasks.map(task => [task.id, task]));
  const locked = tasks.filter(task => statuses.get(task.id) === "locked");
  const offers = new Map(market.map(item => [item.id, item.buyFromTrader]));
  const groups = groupByMap([...byTask.values()], statuses, done);
  const raids: RaidRecommendation[] = [];
  const level = progress.playerLevel || 1;

  for (const [mapKey, { map, candidates, requiredKeys }] of groups) {
    candidates.sort((a, b) => Number(b.status === "active") - Number(a.status === "active")
      || byId(a.task.id, b.task.id));
    const unlocks = unlocksAfter(candidates, byTask, locked, progress);
    const suggestions: SuggestedTask[] = candidates.map(({ task, status, objectives }) => ({
      id: task.id, name: task.name, status, objectives, stocked: { fir: 0, regular: 0 }, buyable: 0,
    }));
    // Different maps are alternatives. Each gets its own copy of the relevant
    // stock, spent first on FiR across all tasks, then on ordinary requirements.
    const remaining = new Map<string, ItemCount>();
    const required = candidates.map(() => 0);
    const demands = candidates.flatMap(({ task }, i) => {
      const { groups } = taskBatches(task, done);
      return [...groups.values()].filter(b => b.items.length === 1).map(batch => {
        const id = batch.items[0].id;
        const demand = batchDemand(batch);
        required[i] += demand.fir + demand.regular;
        if (!remaining.has(id)) remaining.set(id, stock && Object.hasOwn(stock, id)
          ? { ...stock[id] } : { fir: 0, regular: 0 });
        return { id, demand, suggestion: suggestions[i] };
      });
    });
    for (const { id, demand, suggestion } of demands) {
      const left = remaining.get(id)!;
      const taken = Math.min(left.fir, demand.fir);
      left.fir -= taken;
      suggestion.stocked.fir += taken;
    }
    for (const { id, demand, suggestion } of demands) {
      const left = remaining.get(id)!;
      const regular = Math.min(left.regular, demand.regular);
      const excess = Math.min(left.fir, demand.regular - regular);
      left.regular -= regular;
      left.fir -= excess;
      suggestion.stocked.regular += regular + excess;
      const offer = offers.get(id);
      if (!stock || !offer || offer.taskUnlock || !Object.hasOwn(traderLevels, offer.traderName)) continue;
      const ll = traderLevels[offer.traderName];
      if (Number.isInteger(ll) && ll >= 1 && ll <= 4 && offer.minTraderLevel >= 1 && ll >= offer.minTraderLevel) {
        suggestion.buyable += demand.regular - regular - excess;
      }
    }

    const objectives = suggestions.reduce((sum, s) => sum + s.objectives, 0);
    // Fixed weights. Rates keep a single bulk delivery from dominating a raid.
    let score = 4 * objectives + 6 * (suggestions.length - 1) + 3 * unlocks.length;
    const priorityGoals = { kappa: 0, lightkeeper: 0 };
    suggestions.forEach((s, i) => {
      if (candidates[i].task.kappaRequired) priorityGoals.kappa += s.objectives;
      if (candidates[i].task.lightkeeperRequired) priorityGoals.lightkeeper += s.objectives;
      if (s.status === "active") score += 2;
      if (level >= (candidates[i].task.minPlayerLevel || 1)) score++;
      if (required[i]) score += Math.ceil((6 * (s.stocked.fir + s.stocked.regular) + 3 * s.buyable) / required[i]);
    });
    raids.push({
      mapKey, mapName: map.name || mapKey, tasks: suggestions, objectives, unlocks, score,
      requiredKeys: [...requiredKeys].sort(), priorityGoals,
      reason: explain(suggestions, objectives, unlocks.length, level),
    });
  }
  raids.sort((a, b) => b.score - a.score || byId(a.mapKey, b.mapKey));
  return prioritizeRaids(raids, priority);
}

// Reuse the base ranking for ties and for offline catalogs without the selected flag.
export function prioritizeRaids(raids: RaidRecommendation[], priority: RaidPriority): RaidRecommendation[] {
  if (priority === "all" || !raids.some(raid => raid.priorityGoals[priority])) return raids;
  const label = priority === "kappa" ? "Каппа" : "Смотритель";
  return raids.map(raid => {
    const count = raid.priorityGoals[priority];
    return count ? { ...raid, reason: `${label} · целей ${count} · ${raid.reason}` } : raid;
  }).sort((a, b) => b.priorityGoals[priority] - a.priorityGoals[priority]);
}
