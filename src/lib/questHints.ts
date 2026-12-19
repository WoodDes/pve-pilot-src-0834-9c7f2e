import questHintsUrl from "../data/quest_hints_ru.json?url";
import type { CatalogTask, MapQuestHints, QuestHint } from "../types/models";
import { objectiveBelongsToMap, taskBelongsToMap } from "./questEngine";

// The pack (src/data/quest_hints_ru.json, schema in src/data/quest_hints_schema.json) is a
// separate Vite asset: importing this module fetches nothing and keeps 0 bytes of JSON in RAM.
// Only the slice for the map that is currently open stays referenced; the full parsed pack
// becomes garbage as soon as the slice is built, and the slice is dropped when the map closes.
interface QuestHintsTables {
  byTaskId: Record<string, QuestHint>;
  byObjectiveId: Record<string, QuestHint>;
}

interface QuestHintsPack extends QuestHintsTables {
  version: string;
  patch: string;
}

export const EMPTY_MAP_HINTS: MapQuestHints = { byTaskId: {}, byObjectiveId: {} };

let active: { mapKey: string; tasks: readonly CatalogTask[]; hints: MapQuestHints } | null = null;
let pending: Promise<QuestHintsPack | null> | null = null;
let generation = 0;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isHttpsUrl(value: unknown): value is string {
  return typeof value === "string" && /^https:\/\//i.test(value.trim());
}

function validHint(value: unknown): value is QuestHint {
  if (!isRecord(value)) return false;
  if (typeof value.badge !== "string" || !value.badge.trim()) return false;
  if (!Array.isArray(value.bullets) || value.bullets.length < 1 || value.bullets.length > 3) return false;
  if (!value.bullets.every((b) => typeof b === "string" && b.trim().length > 0)) return false;
  if (!Array.isArray(value.tags) || value.tags.length < 1 || value.tags.length > 6) return false;
  if (!value.tags.every((t) => typeof t === "string" && t.trim().length > 0)) return false;
  if (!Array.isArray(value.sourceUrls) || value.sourceUrls.length < 1 || value.sourceUrls.length > 4) return false;
  if (!value.sourceUrls.every(isHttpsUrl)) return false;
  return true;
}

function cloneHint(hint: QuestHint): QuestHint {
  return {
    badge: hint.badge,
    bullets: [...hint.bullets],
    tags: [...hint.tags],
    sourceUrls: [...hint.sourceUrls],
    ...(hint.confidence ? { confidence: hint.confidence } : {}),
  };
}

export function parseHintsPack(raw: unknown): QuestHintsPack | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.version !== "string" || typeof raw.patch !== "string") return null;
  if (!isRecord(raw.byTaskId) || !isRecord(raw.byObjectiveId)) return null;
  return {
    version: raw.version,
    patch: raw.patch,
    byTaskId: raw.byTaskId as Record<string, QuestHint>,
    byObjectiveId: raw.byObjectiveId as Record<string, QuestHint>,
  };
}

/** Extracts cloned hints for the tasks/objectives that belong to `mapKey` and nothing else. */
export function sliceHintsForMap(
  pack: QuestHintsTables,
  mapKey: string,
  tasks: readonly CatalogTask[],
): MapQuestHints {
  const byTaskId: Record<string, QuestHint> = {};
  const byObjectiveId: Record<string, QuestHint> = {};
  for (const task of tasks) {
    if (!taskBelongsToMap(task, mapKey)) continue;
    const taskHint = Object.hasOwn(pack.byTaskId, task.id) ? pack.byTaskId[task.id] : undefined;
    if (validHint(taskHint)) byTaskId[task.id] = cloneHint(taskHint);
    for (const obj of task.objectives) {
      if (!objectiveBelongsToMap(obj, task, mapKey)) continue;
      const objHint = Object.hasOwn(pack.byObjectiveId, obj.id) ? pack.byObjectiveId[obj.id] : undefined;
      if (validHint(objHint)) byObjectiveId[obj.id] = cloneHint(objHint);
    }
  }
  return { byTaskId, byObjectiveId };
}

/** Pin priority: the objective hint wins over the task hint. */
export function hintForPin(
  hints: MapQuestHints | null | undefined,
  taskId: string,
  objectiveId: string,
): QuestHint | undefined {
  if (!hints) return undefined;
  if (Object.hasOwn(hints.byObjectiveId, objectiveId)) return hints.byObjectiveId[objectiveId];
  if (Object.hasOwn(hints.byTaskId, taskId)) return hints.byTaskId[taskId];
  return undefined;
}

function fetchPack(): Promise<QuestHintsPack | null> {
  const request: Promise<QuestHintsPack | null> = fetch(questHintsUrl).then(async (response) => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const raw: unknown = await response.json();
    return parseHintsPack(raw);
  });
  pending = request;
  const release = () => {
    if (pending === request) pending = null;
  };
  void request.then(release, release);
  return request;
}

export async function loadMapHints(
  mapKey: string,
  tasks: readonly CatalogTask[],
): Promise<MapQuestHints> {
  if (!mapKey) return EMPTY_MAP_HINTS;
  if (active && active.mapKey === mapKey && active.tasks === tasks) return active.hints;
  const token = ++generation;
  try {
    const pack = await (pending ?? fetchPack());
    if (!pack) {
      console.warn("Подсказки квестов: пак не прошёл проверку формата.");
      return EMPTY_MAP_HINTS;
    }
    if (token !== generation) return EMPTY_MAP_HINTS;
    const hints = sliceHintsForMap(pack, mapKey, tasks);
    if (token !== generation) return EMPTY_MAP_HINTS;
    active = { mapKey, tasks, hints };
    return hints;
  } catch (error) {
    console.warn("Подсказки квестов недоступны:", error);
    return EMPTY_MAP_HINTS;
  }
}

/** Drops the active map slice (called when the map tab closes or the map changes). */
export function clearMapHints(): void {
  generation += 1;
  active = null;
}

export function getLoadedMapHints(): MapQuestHints | null {
  return active?.hints ?? null;
}
