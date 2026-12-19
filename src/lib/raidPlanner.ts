import { computeObjectivePoint, distanceMeters } from "./mapProjection";
import {
  objectiveBelongsToMap,
  taskBelongsToMap,
} from "./questEngine";
import { filterDisplayBosses } from "./spawnLabels";
import type {
  BossSpawn,
  BossSpawnLocation,
  CatalogMap,
  CatalogTask,
  NamedRef,
  QuestPinOverride,
  QuestProgress,
  QuestStatus,
  RaidSide,
  Vec3,
} from "../types/models";

export interface RaidChecklistKey {
  name: string;
  questNames: string[];
  focusPos: Vec3 | null;
  floorName: string | null;
}

export interface RaidChecklistItem {
  name: string;
  count: number;
  questNames: string[];
  focusPos: Vec3 | null;
  floorName: string | null;
}

export interface RaidChecklist {
  keys: RaidChecklistKey[];
  items: RaidChecklistItem[];
  cash: string;
}

export function checklistToken(row: RaidChecklistKey | RaidChecklistItem) {
  return "count" in row ? `i:${row.count}:${row.name}` : `k:${row.name}`;
}

export interface RaidObjective {
  task: CatalogTask;
  objective: CatalogTask["objectives"][number];
}

// The share picker includes unpinned objectives, independently of the sidebar search.
export function raidObjectives(
  mapKey: string, tasks: CatalogTask[], statuses: ReadonlyMap<string, QuestStatus>, progress: QuestProgress,
) {
  const done = new Set(progress.completedObjectiveIds);
  const result: RaidObjective[] = [];
  for (const task of tasks) {
    if (statuses.get(task.id) !== "active") continue;
    for (const objective of task.objectives) {
      if (!done.has(objective.id) && objectiveBelongsToMap(objective, task, mapKey)) result.push({ task, objective });
    }
  }
  return result;
}

function alternativeNames(items?: NamedRef[]) {
  if (!items?.length) return "";
  if (items.length === 1) return items[0].name || items[0].id || "";
  const options = new Map<string, string>();
  for (const item of items) {
    const name = item.name || item.id;
    if (name) options.set(item.id || name, name);
  }
  return [...options.keys()].sort().map(id => options.get(id)).join(" / ");
}

function checklistItemName(obj: CatalogTask["objectives"][number]) {
  if (obj.markerItem?.name) return obj.markerItem.name;
  if (obj.type !== "plantItem" && obj.type !== "mark") return "";
  const name = alternativeNames(obj.items);
  if (name || obj.type !== "plantItem") return name;
  // В старом офлайн-каталоге у закладок есть только описание и количество.
  // Камера может быть и ориентиром, поэтому проверяем само действие.
  const description = obj.description.trim();
  if (/^(?:Установить (?:(?:первую|вторую|третью|четвертую) )?WI-FI Камеру|Plant the (?:first|second|third) Wi-Fi Camera)(?: |$)/i.test(description)) {
    return "WI-FI Камера";
  }
  if (/Маркером MS2000(?: |$)/i.test(description)) return "Маркер MS2000";
  return description || "Закладка без описания";
}

export interface RaidRouteStop {
  order: number;
  taskId: string;
  taskName: string;
  traderName: string;
  objectiveId: string;
  description: string;
  pos: Vec3;
  floorName: string | null;
}

export interface RaidRouteExtract {
  id: string;
  name: string;
  faction: string;
  pos: Vec3;
  needsSwitch: boolean;
  switchNames: string[];
}

export interface RaidRoute {
  stops: RaidRouteStop[];
  extract: RaidRouteExtract | null;
  polylinePoints: Vec3[];
  totalMeters: number;
  nextStop: RaidRouteStop | null;
  nextStopDistMeters: number | null;
  extractDistMeters: number | null;
}

export interface BossHpProfile {
  head: number;
  thorax: number;
  total: number;
  guards?: string;
}

export interface BossCardInfo {
  name: string;
  spawnChance: number;
  locations: BossSpawnLocation[];
  hp: BossHpProfile | null;
}

function findMatchingLockPos(
  mapData: CatalogMap,
  keyLabel: string
): Vec3 | null {
  const parts = keyLabel
    .split("/")
    .map((p) => p.trim().toLowerCase())
    .filter((p) => p.length >= 3);
  if (parts.length === 0) return null;

  for (const lk of mapData.locks) {
    if (!lk.position || !lk.key?.name) continue;
    const lkName = lk.key.name.toLowerCase();
    if (parts.some((p) => lkName.includes(p) || p.includes(lkName))) {
      return lk.position;
    }
  }
  return null;
}

export function buildRaidChecklist(
  mapData: CatalogMap,
  tasks: CatalogTask[],
  statuses: Map<string, QuestStatus>,
  progress: QuestProgress,
  pinOverrides: Record<string, QuestPinOverride>
): RaidChecklist {
  const completedObj = new Set(progress.completedObjectiveIds);
  const keyMap = new Map<string, RaidChecklistKey>();
  const itemMap = new Map<string, RaidChecklistItem>();

  for (const task of tasks) {
    if (statuses.get(task.id) !== "active") continue;
    if (!taskBelongsToMap(task, mapData.normalizedName)) continue;

    for (const obj of task.objectives) {
      if (completedObj.has(obj.id)) continue;
      if (!objectiveBelongsToMap(obj, task, mapData.normalizedName)) continue;

      const ov = pinOverrides[`${task.id}:${obj.id}`];
      let focusPos: Vec3 | null = null;
      let floorName: string | null = null;
      if (ov && ov.mapKey === mapData.normalizedName) {
        focusPos = { x: ov.x, y: ov.y, z: ov.z };
        floorName = ov.floorName ?? null;
      } else {
        const pt = computeObjectivePoint(obj, mapData.normalizedName);
        if (pt) {
          focusPos = pt.pos;
          floorName = pt.floorName;
        }
      }

      for (const group of obj.requiredKeys ?? []) {
        const kName = alternativeNames(group);
        if (!kName) continue;
        const existing = keyMap.get(kName);
        const lockPos = findMatchingLockPos(mapData, kName) ?? focusPos;
        if (existing) {
          if (!existing.questNames.includes(task.name)) {
            existing.questNames.push(task.name);
          }
          if (!existing.focusPos && lockPos) {
            existing.focusPos = lockPos;
            existing.floorName = floorName;
          }
        } else {
          keyMap.set(kName, {
            name: kName,
            questNames: [task.name],
            focusPos: lockPos,
            floorName,
          });
        }
      }

      const iName = checklistItemName(obj);
      if (iName) {
        const qty = obj.count && Number.isSafeInteger(obj.count) && obj.count > 0 ? obj.count : 1;
        const existing = itemMap.get(iName);
        if (existing) {
          existing.count += qty;
          if (!existing.questNames.includes(task.name)) {
            existing.questNames.push(task.name);
          }
          if (!existing.focusPos && focusPos) {
            existing.focusPos = focusPos;
            existing.floorName = floorName;
          }
        } else {
          itemMap.set(iName, {
            name: iName,
            count: qty,
            questNames: [task.name],
            focusPos,
            floorName,
          });
        }
      }
    }
  }

  return {
    cash: "Рубли, если планируете автовыход или поездку на БТР",
    keys: [...keyMap.values()].sort((a, b) => a.name.localeCompare(b.name, "ru")),
    items: [...itemMap.values()].sort((a, b) => a.name.localeCompare(b.name, "ru")),
  };
}

function stepCost(a: { pos: Vec3; floorName: string | null }, b: { pos: Vec3; floorName: string | null }): number {
  const floorPenalty = (a.floorName ?? null) !== (b.floorName ?? null) ? 25 : 0;
  return distanceMeters(a.pos, b.pos) + floorPenalty;
}

function runTwoOpt(
  ordered: RaidRouteStop[],
  startPoint: { pos: Vec3; floorName: string | null } | null
): RaidRouteStop[] {
  if (ordered.length < 3) return ordered;
  const route = [...ordered];
  let improved = true;
  let guard = 0;

  while (improved && guard < 40) {
    improved = false;
    guard += 1;
    const minI = startPoint ? 0 : 1;
    for (let i = minI; i < route.length - 1; i += 1) {
      const prevA = i === 0 ? startPoint! : route[i - 1];
      for (let k = i + 1; k < route.length; k += 1) {
        const afterK = k + 1 < route.length ? route[k + 1] : null;
        const beforeDist =
          stepCost(prevA, route[i]) +
          (afterK ? stepCost(route[k], afterK) : 0);
        const afterDist =
          stepCost(prevA, route[k]) +
          (afterK ? stepCost(route[i], afterK) : 0);

        if (afterDist + 0.01 < beforeDist) {
          const slice = route.slice(i, k + 1).reverse();
          route.splice(i, k - i + 1, ...slice);
          improved = true;
        }
      }
    }
  }
  return route;
}

function greedyOrderStops(
  stops: RaidRouteStop[],
  startAnchor: { pos: Vec3; floorName: string | null } | null
): RaidRouteStop[] {
  if (stops.length <= 1) return [...stops];
  const remaining = [...stops];
  const ordered: RaidRouteStop[] = [];
  let cur = startAnchor;

  while (remaining.length > 0) {
    let bestIdx = 0;
    if (cur) {
      let bestDist = Infinity;
      for (let i = 0; i < remaining.length; i += 1) {
        const d = stepCost(cur, remaining[i]);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
    }
    const [picked] = remaining.splice(bestIdx, 1);
    ordered.push(picked);
    cur = picked;
  }

  return runTwoOpt(ordered, startAnchor);
}

export function buildOptimalRaidRoute(
  mapData: CatalogMap,
  tasks: CatalogTask[],
  statuses: Map<string, QuestStatus>,
  progress: QuestProgress,
  pinOverrides: Record<string, QuestPinOverride>,
  playerPos: Vec3 | null,
  activeFloor: string | null = null,
  eligibleExtractIds?: ReadonlySet<string> | null,
  raidSide: RaidSide | "all" = "all"
): RaidRoute {
  const completedObj = new Set(progress.completedObjectiveIds);
  const rawStops: RaidRouteStop[] = [];

  for (const task of tasks) {
    if (statuses.get(task.id) !== "active") continue;
    if (!taskBelongsToMap(task, mapData.normalizedName)) continue;

    for (const obj of task.objectives) {
      if (completedObj.has(obj.id)) continue;
      if (!objectiveBelongsToMap(obj, task, mapData.normalizedName)) continue;

      const ov = pinOverrides[`${task.id}:${obj.id}`];
      let pos: Vec3 | null = null;
      let floorName: string | null = null;
      if (ov && ov.mapKey === mapData.normalizedName) {
        pos = { x: ov.x, y: ov.y, z: ov.z };
        floorName = ov.floorName ?? null;
      } else {
        const pt = computeObjectivePoint(obj, mapData.normalizedName);
        if (pt) {
          pos = pt.pos;
          floorName = pt.floorName;
        }
      }
      if (!pos) continue;

      rawStops.push({
        order: 0,
        taskId: task.id,
        taskName: task.name,
        traderName: task.trader.name,
        objectiveId: obj.id,
        description: obj.description,
        pos,
        floorName,
      });
    }
  }

  let ordered: RaidRouteStop[] = [];
  if (rawStops.length > 0) {
    if (playerPos) {
      ordered = greedyOrderStops(rawStops, { pos: playerPos, floorName: activeFloor });
    } else {
      let bestCost = Infinity;
      for (let startIdx = 0; startIdx < rawStops.length; startIdx += 1) {
        const head = rawStops[startIdx];
        const rest = rawStops.filter((_, idx) => idx !== startIdx);
        const tail = greedyOrderStops(rest, head);
        const candidate = [head, ...tail];
        let cost = 0;
        for (let i = 1; i < candidate.length; i += 1) {
          cost += stepCost(candidate[i - 1], candidate[i]);
        }
        if (cost < bestCost) {
          bestCost = cost;
          ordered = candidate;
        }
      }
    }
  }

  const finalStops = ordered.map((s, idx) => ({ ...s, order: idx + 1 }));

  const anchorForExtract =
    finalStops.length > 0
      ? finalStops[finalStops.length - 1].pos
      : playerPos;

  const candidateExtracts = mapData.extracts.filter((ex) => {
    if (!ex.position) return false;
    if (eligibleExtractIds != null) { // Empty means OCR recognized no exits (e.g. transits only).
      return eligibleExtractIds.has(ex.id);
    }
    const f = ex.faction.toLowerCase();
    if (raidSide === "scav") {
      return f !== "pmc";
    }
    return f !== "scav";
  });

  let chosenExtract: RaidRouteExtract | null = null;
  if (candidateExtracts.length > 0) {
    let bestEx = candidateExtracts[0];
    if (anchorForExtract) {
      let bestD = Infinity;
      for (const ex of candidateExtracts) {
        if (!ex.position) continue;
        const d = distanceMeters(anchorForExtract, ex.position);
        if (d < bestD) {
          bestD = d;
          bestEx = ex;
        }
      }
    }
    if (bestEx.position) {
      const switchNames = (bestEx.switches ?? [])
        .map((s) => s.name)
        .filter(Boolean);
      chosenExtract = {
        id: bestEx.id,
        name: bestEx.name,
        faction: bestEx.faction,
        pos: bestEx.position,
        needsSwitch: switchNames.length > 0,
        switchNames,
      };
    }
  }

  const polylinePoints: Vec3[] = [
    ...(playerPos ? [playerPos] : []),
    ...finalStops.map((s) => s.pos),
    ...(chosenExtract ? [chosenExtract.pos] : []),
  ];

  let totalMeters = 0;
  for (let i = 1; i < polylinePoints.length; i += 1) {
    totalMeters += distanceMeters(polylinePoints[i - 1], polylinePoints[i]);
  }

  const nextStop = finalStops[0] ?? null;
  const nextStopDistMeters =
    playerPos && nextStop
      ? Math.round(distanceMeters(playerPos, nextStop.pos))
      : null;
  const extractDistMeters =
    playerPos && chosenExtract
      ? Math.round(distanceMeters(playerPos, chosenExtract.pos))
      : null;

  return {
    stops: finalStops,
    extract: chosenExtract,
    polylinePoints,
    totalMeters: Math.round(totalMeters),
    nextStop,
    nextStopDistMeters,
    extractDistMeters,
  };
}

const BOSS_HP_TABLE: Array<[string, BossHpProfile]> = [
  ["решала", { head: 62, thorax: 130, total: 752, guards: "4 охр." }],
  ["reshala", { head: 62, thorax: 130, total: 752, guards: "4 охр." }],
  ["штурман", { head: 62, thorax: 180, total: 812, guards: "2 охр." }],
  ["shturman", { head: 62, thorax: 180, total: 812, guards: "2 охр." }],
  ["тень тагиллы", { head: 100, thorax: 320, total: 1220 }],
  ["shadow of tagilla", { head: 100, thorax: 320, total: 1220 }],
  ["тагилла", { head: 100, thorax: 320, total: 1220 }],
  ["tagilla", { head: 100, thorax: 320, total: 1220 }],
  ["килла", { head: 70, thorax: 210, total: 890 }],
  ["killa", { head: 70, thorax: 210, total: 890 }],
  ["глухарь", { head: 70, thorax: 220, total: 1010, guards: "6 охр." }],
  ["glukhar", { head: 70, thorax: 220, total: 1010, guards: "6 охр." }],
  ["санитар", { head: 70, thorax: 360, total: 1270, guards: "2 охр." }],
  ["sanitar", { head: 70, thorax: 360, total: 1270, guards: "2 охр." }],
  ["кабан", { head: 70, thorax: 340, total: 1310, guards: "снайп. + охр." }],
  ["kaban", { head: 70, thorax: 340, total: 1310, guards: "снайп. + охр." }],
  ["коллонтай", { head: 70, thorax: 260, total: 1085, guards: "4 охр." }],
  ["kollontay", { head: 70, thorax: 260, total: 1085, guards: "4 охр." }],
  ["партизан", { head: 65, thorax: 210, total: 950 }],
  ["partisan", { head: 65, thorax: 210, total: 950 }],
  ["knight", { head: 80, thorax: 220, total: 1120, guards: "Трио (Big Pipe, Birdeye)" }],
  ["отступники", { head: 80, thorax: 220, total: 1120, guards: "Трио (Big Pipe, Birdeye)" }],
  ["зрячий", { head: 150, thorax: 280, total: 1225, guards: "2 сектанта" }],
  ["zryachiy", { head: 150, thorax: 280, total: 1225, guards: "2 сектанта" }],
  ["сектант жрец", { head: 65, thorax: 220, total: 920, guards: "3–5 воинов" }],
  ["cultist priest", { head: 65, thorax: 220, total: 920, guards: "3–5 воинов" }],
  ["чёрный дивизион", { head: 70, thorax: 200, total: 850, guards: "отряд" }],
];

function lookupBossHp(boss: BossSpawn["boss"]): BossHpProfile | null {
  const haystack = `${boss.name ?? ""} ${boss.id ?? ""}`.toLowerCase();
  for (const [needle, profile] of BOSS_HP_TABLE) {
    if (haystack.includes(needle)) return profile;
  }
  return null;
}

export function getBossCardsForMap(mapData: CatalogMap): BossCardInfo[] {
  const filtered = filterDisplayBosses(mapData.bosses);
  return filtered
    .map((b) => {
      const seen = new Set<string>();
      const locations = [...b.spawnLocations]
        .sort((x, y) => (y.chance ?? 0) - (x.chance ?? 0))
        .filter((loc) => {
          const key = loc.name.trim().toLowerCase();
          if (!key || seen.has(key)) return false;
          seen.add(key);
          return true;
        });

      return {
        name: b.boss.name,
        spawnChance: b.spawnChance ?? 0,
        locations,
        hp: lookupBossHp(b.boss),
      };
    })
    .sort((a, b) => b.spawnChance - a.spawnChance);
}
