import type { CatalogMap, CatalogTask, UserMarker, Vec3 } from "../types/models";
import { objectiveBelongsToMap } from "./questEngine";
import type { RaidObjective, RaidRoute } from "./raidPlanner";

const maxBytes = 1024 * 1024;
const colorPattern = /^#[0-9a-f]{6}$/i;
type Stop = Vec3 & { taskId: string; objectiveId: string };
export interface SharedPlan {
  version: 1;
  mapKey: string;
  quests: { id: string; objectives: string[] }[];
  markers: (Vec3 & { color: string })[];
  route: { stops: Stop[]; extractId: string | null };
}

function check(condition: unknown, message = "Неверный формат плана рейда."): asserts condition {
  if (!condition) throw new Error(message);
}

function record(value: unknown, fields: string): asserts value is Record<string, unknown> {
  const keys = fields.split(" ");
  check(value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
}

function identifier(value: unknown): asserts value is string {
  check(typeof value === "string" && /^[a-z0-9_-]{1,128}$/i.test(value)
    && !["__proto__", "constructor", "prototype"].includes(value));
}

function point({ x, y, z }: Record<string, unknown> | Vec3): Vec3 {
  const valid = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && Math.abs(n) < 100000;
  check(valid(x) && valid(y) && valid(z), "Недопустимые координаты в плане рейда.");
  return { x, y, z };
}

export function makeRaidPlan(
  map: CatalogMap, selected: RaidObjective[], markers: UserMarker[], route: RaidRoute,
): SharedPlan {
  const mapKey = map.normalizedName;
  identifier(mapKey);
  const groups = new Map<string, Set<string>>();
  for (const { task, objective } of selected) {
    identifier(task.id);
    identifier(objective.id);
    check(objectiveBelongsToMap(objective, task, mapKey));
    const group = groups.get(task.id) ?? new Set<string>();
    group.add(objective.id);
    groups.set(task.id, group);
  }
  const stops: Stop[] = [];
  // polylinePoints may start with a player position that also holds a filename.
  for (const { taskId, objectiveId, pos } of route.stops) {
    if (groups.get(taskId)?.has(objectiveId)) stops.push({ taskId, objectiveId, ...point(pos) });
  }
  const extractId = route.extract?.id ?? null;
  if (extractId !== null) {
    identifier(extractId);
    check(map.extracts.some(e => e.id === extractId));
  }
  return {
    version: 1, mapKey,
    quests: Array.from(groups, ([id, objectives]) => ({ id, objectives: [...objectives] })),
    markers: markers.filter(m => m.mapKey === mapKey).map(m => ({
      ...point(m), color: colorPattern.test(m.color) ? m.color : "#e6b35a",
    })),
    route: { stops, extractId },
  };
}

export function validateRaidPlan(data: unknown, map: CatalogMap, tasks: CatalogTask[]): SharedPlan {
  record(data, "version mapKey quests markers route");
  check(data.version === 1);
  identifier(data.mapKey);
  check(data.mapKey === map.normalizedName, "План для другой карты. Откройте нужную карту и повторите импорт.");
  check(Array.isArray(data.quests) && Array.isArray(data.markers));
  const available = new Map(tasks.map(t => [t.id, t]));
  const selected = new Map<string, Set<string>>();
  for (const quest of data.quests) {
    record(quest, "id objectives");
    identifier(quest.id);
    const task = available.get(quest.id);
    check(task && !selected.has(quest.id) && Array.isArray(quest.objectives) && quest.objectives.length > 0);
    const possible = new Map(task.objectives.map(o => [o.id, o]));
    const ids = new Set<string>();
    for (const id of quest.objectives) {
      identifier(id);
      const obj = possible.get(id);
      check(obj && !ids.has(id) && objectiveBelongsToMap(obj, task, data.mapKey), "Неизвестная или повторная цель карты.");
      ids.add(id);
    }
    selected.set(quest.id, ids);
  }
  for (const marker of data.markers) {
    record(marker, "x y z color");
    point(marker);
    check(typeof marker.color === "string" && colorPattern.test(marker.color));
  }
  record(data.route, "stops extractId");
  const { stops, extractId } = data.route;
  check(Array.isArray(stops));
  for (const stop of stops) {
    record(stop, "taskId objectiveId x y z");
    identifier(stop.taskId);
    identifier(stop.objectiveId);
    check(selected.get(stop.taskId)?.delete(stop.objectiveId), "Лишняя или повторная точка маршрута.");
    point(stop);
  }
  if (extractId !== null) {
    identifier(extractId);
    check(map.extracts.some(e => e.id === extractId), "Выход отсутствует на этой карте.");
  }
  // All nested keys have been checked. Keep the parsed DTO instead of duplicating it.
  return data as unknown as SharedPlan;
}

export async function readRaidPlan(file: Blob, map: CatalogMap, tasks: CatalogTask[]) {
  check(file.size <= maxBytes, "Файл плана превышает 1 МиБ.");
  const bytes = await file.arrayBuffer();
  check(bytes.byteLength <= maxBytes, "Файл плана превышает 1 МиБ.");
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new Error("План должен быть в кодировке UTF-8."); }
  let value: unknown;
  try { value = JSON.parse(text); }
  catch { throw new Error("Не удалось прочитать JSON плана."); }
  return validateRaidPlan(value, map, tasks);
}

function markdownText(value: string) {
  return value
    .replace(/(?:[a-z]:[\\/]|\\\\|\/(?:home|Users|tmp|var|mnt|private|etc)\/|file:\/\/|%[^%]+%[\\/]).*/gi, "…")
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/@/g, "＠").replace(/</g, "‹").replace(/>/g, "›")
    .replace(/([\\*_~|[\]()#])/g, "\\$1")
    .replace(/\x60/g, "′");
}

export function raidMarkdown(plan: SharedPlan, map: CatalogMap, tasks: CatalogTask[]) {
  const lines = ["**План рейда · " + markdownText(map.name) + "**"];
  const byId = new Map(tasks.map(task => [task.id, task]));
  const numbers = new Map<string, number>();
  let next = 1;
  for (const quest of plan.quests) {
    const task = byId.get(quest.id);
    check(task);
    lines.push("**" + markdownText(task.name) + "**");
    const objectives = new Map(task.objectives.map(obj => [obj.id, obj.description]));
    for (const id of quest.objectives) {
      numbers.set(quest.id + ":" + id, next);
      lines.push("- Цель " + next++ + " · " + markdownText(objectives.get(id) ?? id));
    }
  }
  const coords = ({ x, y, z }: Vec3) => [x, y, z].map(n => Math.round(n * 10) / 10).join(", ");
  plan.markers.forEach((m, i) => lines.push("- Метка " + (i + 1) + " · " + coords(m)));
  if (plan.route.stops.length) lines.push("**Маршрут**");
  plan.route.stops.forEach((s, i) => lines.push((i + 1) + ". Цель " +
    numbers.get(s.taskId + ":" + s.objectiveId) + " · " + coords(s)));
  const exit = map.extracts.find(e => e.id === plan.route.extractId);
  if (exit) lines.push("Выход · " + markdownText(exit.name));
  return lines.join("\n");
}
