import {blockedBranches} from "../data/questForks";
import type {
  CatalogTask,
  QuestProgress,
  QuestStatus,
  TaskObjective,
} from "../types/models";
import { swapKeyboardLayout } from "./marketUtils";

// Old catalogs use an empty status list for a completion prerequisite.
// QuestProgress has no persisted failure evidence. An inactive task, a lock
// or even a recorded fork choice is not evidence that a task failed in EFT.
function allowsCompletion(statuses: readonly string[]) {
  return statuses.length === 0 || statuses.includes("complete");
}

export function computeQuestStatuses(
  tasks: readonly CatalogTask[],
  progress: QuestProgress
): Map<string, QuestStatus> {
  const completed = new Set(progress.completedQuestIds);
  const active = new Set(progress.activeQuestIds);
  const lockedOverrides = new Set(progress.lockedOverrideIds ?? []);
  const blocked = blockedBranches(progress.forkChoices);
  const statuses = new Map<string, QuestStatus>();

  for (const task of tasks) {
    if (completed.has(task.id)) {
      statuses.set(task.id, "completed");
      continue;
    }
    if (blocked.has(task.id)) { statuses.set(task.id,"locked"); continue; }
    if (active.has(task.id)) {
      statuses.set(task.id, "active");
      continue;
    }
    if (lockedOverrides.has(task.id)) {
      statuses.set(task.id, "locked");
      continue;
    }

    const levelOk = (progress.playerLevel || 1) >= (task.minPlayerLevel || 1);
    const reqsOk = task.taskRequirements.every((req) => {
      if (completed.has(req.task.id)) return allowsCompletion(req.status);
      return active.has(req.task.id) && req.status.includes("active");
    });

    statuses.set(task.id, levelOk && reqsOk ? "available" : "locked");
  }

  return statuses;
}

export function setQuestStatus(
  progress: QuestProgress,
  taskId: string,
  nextStatus: QuestStatus
): QuestProgress {
  const completed = new Set(progress.completedQuestIds);
  const active = new Set(progress.activeQuestIds);
  const lockedOverrides = new Set(progress.lockedOverrideIds ?? []);

  completed.delete(taskId);
  active.delete(taskId);
  lockedOverrides.delete(taskId);

  if (nextStatus === "completed") {
    completed.add(taskId);
  } else if (nextStatus === "active") {
    active.add(taskId);
  } else if (nextStatus === "locked") {
    lockedOverrides.add(taskId);
  }

  return {
    ...progress,
    completedQuestIds: [...completed],
    activeQuestIds: [...active],
    lockedOverrideIds: [...lockedOverrides],
  };
}

/**
 * Recursively collects all prerequisite task IDs required before `targetTaskId`
 * and marks both them and `targetTaskId` as completed (fast PvE catch-up).
 */
export function completeWithPrerequisites(
  targetTaskId: string,
  tasks: CatalogTask[],
  progress: QuestProgress
): QuestProgress {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const toComplete = new Set<string>();
  const stack = [targetTaskId];
  const active = new Set(progress.activeQuestIds);

  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (toComplete.has(cur)) continue;
    toComplete.add(cur);
    const t = byId.get(cur);
    if (!t) continue;
    for (const req of t.taskRequirements) {
      // Only a mandatory success is evidence. Legacy empty lists mean complete.
      if (req.status.every(status => status === "complete")) {
        stack.push(req.task.id);
      }
    }
  }

  const completed = new Set(progress.completedQuestIds);
  const lockedOverrides = new Set(progress.lockedOverrideIds ?? []);

  for (const qid of toComplete) {
    completed.add(qid);
    active.delete(qid);
    lockedOverrides.delete(qid);
  }

  return {
    ...progress,
    completedQuestIds: [...completed],
    activeQuestIds: [...active],
    lockedOverrideIds: [...lockedOverrides],
  };
}

export function toggleObjectiveCompleted(
  progress: QuestProgress,
  objectiveId: string
): QuestProgress {
  const set = new Set(progress.completedObjectiveIds);
  if (set.has(objectiveId)) {
    set.delete(objectiveId);
  } else {
    set.add(objectiveId);
  }
  return {
    ...progress,
    completedObjectiveIds: [...set],
  };
}

export function taskBelongsToMap(task: CatalogTask, mapKey: string): boolean {
  if (task.map?.normalizedName === mapKey) return true;
  return task.objectives.some(
    (obj) =>
      obj.maps.some((m) => m.normalizedName === mapKey) ||
      (obj.zones ?? []).some((z) => z.map?.normalizedName === mapKey)
  );
}

export function objectiveBelongsToMap(
  obj: TaskObjective,
  task: CatalogTask,
  mapKey: string
): boolean {
  if (obj.maps.some((m) => m.normalizedName === mapKey)) return true;
  if ((obj.zones ?? []).some((z) => z.map?.normalizedName === mapKey)) {
    return true;
  }
  if (obj.maps.length === 0 && task.map?.normalizedName === mapKey) {
    return true;
  }
  return false;
}

export function extractObjectiveKeys(obj: TaskObjective): string[] {
  const out: string[] = [];
  for (const group of obj.requiredKeys ?? []) {
    if (group.length === 0) continue;
    out.push(group.map((k) => k.name).join(" / "));
  }
  return out;
}

const searchableTasks = new WeakMap<CatalogTask, string>();
const questAliases = new Map([
  ["прапорщик", "прапор"], ["мирник", "миротворец"], ["терапевтка", "терапевт"],
  ["скиер", "лыжник"], ["ягер", "егерь"], ["барахол", "барахольщик"],
  ["таможка", "таможня"], ["кастомс", "таможня"], ["фабрика", "завод"],
  ["резик", "резерв"], ["стритс", "улицы таркова"], ["лаба", "лаборатория"],
]);

function queryTerms(text: string) {
  return text.replaceAll("ё", "е").split(/\s+/).map(word => ({ word, alias: questAliases.get(word) }));
}

function matchesTerms(text: string, terms: ReturnType<typeof queryTerms>) {
  return terms.every(({ word, alias }) => text.includes(word) || (alias && text.includes(alias)));
}

function taskSearchText(task: CatalogTask) {
  let haystack = searchableTasks.get(task);
  if (haystack === undefined) {
    haystack = [
      task.name,
      task.trader.name,
      task.map?.name ?? "",
      ...task.objectives.flatMap((o) => [
        o.description,
        o.markerItem?.name ?? "",
        ...extractObjectiveKeys(o),
        ...o.maps.map((m) => m.name),
      ]),
    ]
      .join(" ")
      .toLowerCase()
      .replaceAll("ё", "е");
    searchableTasks.set(task, haystack);
  }
  return haystack;
}

export function searchTasks(tasks: CatalogTask[], query: string, limit = Infinity): CatalogTask[] {
  const q = query.trim().toLowerCase();
  if (limit <= 0) return [];
  if (!q) return limit >= tasks.length ? tasks : tasks.slice(0, limit);
  const qSwap = swapKeyboardLayout(q);
  const terms = queryTerms(q);
  const swapTerms = qSwap !== q ? queryTerms(qSwap) : null;
  const found: CatalogTask[] = [];
  for (const task of tasks) {
    const haystack = taskSearchText(task);
    if (matchesTerms(haystack, terms) || (swapTerms && matchesTerms(haystack, swapTerms))) {
      found.push(task);
      if (found.length >= limit) break;
    }
  }
  return found;
}
