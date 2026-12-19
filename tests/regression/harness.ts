/**
 * Regression harness on the LIVE catalog snapshot (appdata «Обновить всё», 2026-12-10, schema v2).
 * Ports QA kit v1 (run/bud/st/echo) and v2 (t_auto/t_summary/t_bud/t_presets/t_search) into code that
 * evaluates ANY engine with the same metrics, so 0.6.2 and 0.6.3 are comparable.
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import type { MarketItem, WeaponCatalog } from "../../src/types/models";
import {
  type AvailabilityProfile,
  type SightMode,
  ERGO_CAP,
  budgetQuality,
  isMagazineSlot,
  isMountLike,
  isMountSlot,
} from "../../src/lib/buildRules";
import { validateBuild } from "../../src/lib/buildValidator";
import {
  type AutoBuildGoal,
  type WeaponCatalogIndex,
  autoBuildWeaponDetailed,
  collectSlotTree,
  computeWeaponStats,
  getSightCategory,
  indexWeaponCatalog,
} from "../../src/lib/weaponBuilder";

export const GOALS: AutoBuildGoal[] = ["min_recoil", "max_ergo", "balanced", "budget"];
export const MAIN_BUDGET = 150000;
export const BUDGET_GRID: number[] = Array.from({ length: 30 }, (_, i) => 20000 * (i + 1));
/** Reference profile of the regression: PMC level 15 (flea opens), all traders LL4. */
export const REF_PROFILE: AvailabilityProfile = { playerLevel: 15 };

function readGz(name: string): string {
  const url = new URL(`../fixtures/${name}`, import.meta.url);
  return new TextDecoder("utf-8").decode(gunzipSync(readFileSync(url)));
}

let catalogCache: WeaponCatalog | null = null;
export function loadLiveCatalog(): WeaponCatalog {
  if (!catalogCache) catalogCache = JSON.parse(readGz("weapon_catalog_20261210.json.gz")) as WeaponCatalog;
  return catalogCache;
}

let indexCache: WeaponCatalogIndex | null = null;
export function liveIndex(): WeaponCatalogIndex {
  if (!indexCache) indexCache = indexWeaponCatalog(loadLiveCatalog());
  return indexCache;
}

export function loadLiveMarket(): MarketItem[] {
  return (JSON.parse(readGz("market_cache_20261210.json.gz")) as { items: MarketItem[] }).items;
}

export interface EngineRun {
  slots: Record<string, string>;
  /** Price as the engine itself sees it (0.6.2: bestPrice; 0.6.3+: profile prices). */
  totalPrice: number;
  status: "ok" | "infeasible" | "no_weapon";
  minCost: number | null;
  magazineMinCapacity?: number | null;
  ms: number;
}

export interface Engine {
  name: string;
  run(index: WeaponCatalogIndex, weaponId: string, goal: AutoBuildGoal, budget: number, practical: boolean): EngineRun;
}

/** 0.6.4 engine for an arbitrary profile / sight mode (default: REF_PROFILE, collimator). */
export function makeEngine063(
  profile: AvailabilityProfile = REF_PROFILE,
  sightMode: SightMode = "collimator",
  name = "0.6.4"
): Engine {
  return {
    name,
    run(index, weaponId, goal, budget, practical) {
      const t = performance.now();
      const r = autoBuildWeaponDetailed(index, weaponId, goal, budget, {
        practical,
        sightMode,
        availability: profile,
      });
      return {
        slots: r.slots,
        totalPrice: r.totalPrice,
        status: r.status,
        minCost: r.minCost,
        magazineMinCapacity: r.magazineMinCapacity,
        ms: performance.now() - t,
      };
    },
  };
}

export const engine063: Engine = makeEngine063();

export interface RunEval {
  weaponId: string;
  shortName: string;
  goal: AutoBuildGoal;
  practical: boolean;
  budget: number | null;
  hasMagSlot: boolean;
  noMag: boolean;
  magBelowMin: boolean;
  noSight: boolean;
  thermalOrNv: boolean;
  launcher: boolean;
  multiPrimary: boolean;
  sightOutOfMode: boolean;
  unpricedIds: string[];
  unavailableIds: string[];
  outlierIds: string[];
  emptyMountIds: string[];
  conflicts: number;
  missingRequired: number;
  rawErgo: number;
  recoilPct: number;
  quality: number;
  totalPrice: number;
  overBudget: boolean;
  avoidableWaste: boolean;
  validatorOk: boolean;
  validatorErrors: string[];
  status: string;
  ms: number;
}

/** Engine-independent evaluation with the 0.6.3 rules (collimator mode, REF_PROFILE). */
export function evaluateRun(
  index: WeaponCatalogIndex,
  weaponId: string,
  goal: AutoBuildGoal,
  practical: boolean,
  budget: number | null,
  run: EngineRun,
  profile: AvailabilityProfile = REF_PROFILE,
  sightMode: SightMode = "collimator"
): RunEval {
  const weapon = index.weaponsById.get(weaponId)!;
  const v = validateBuild(index, weaponId, run.slots, {
    goal,
    budgetRub: budget ?? undefined,
    practical,
    sightMode,
    availability: profile,
    status: run.status,
    minCost: run.minCost,
    magazineMinCapacity: run.magazineMinCapacity,
  });
  const f = v.facts!;
  const codes = new Set(v.issues.filter((i) => i.severity === "error").map((i) => i.code));
  const tree = collectSlotTree(index, weaponId, run.slots);
  let primaries = 0;
  const emptyMountPaths: string[] = [];
  const emptyMountIds: string[] = [];
  const paths = Object.keys(run.slots);
  for (const n of tree) {
    const m = n.installedMod;
    if (!m) continue;
    const cat = getSightCategory(index, m);
    if (cat && cat !== "iron") primaries++;
    if (!n.slot.required && isMountSlot(n.slot) && isMountLike(m)) {
      if (!emptyMountPaths.some((ep) => n.path.startsWith(`${ep}/`))) {
        const prefix = `${n.path}/`;
        const hasFunctionalLeaf = tree.some(
          (child) => child.path.startsWith(prefix) && child.installedMod !== null && !isMountLike(child.installedMod)
        );
        if (!hasFunctionalLeaf) {
          emptyMountPaths.push(n.path);
          emptyMountIds.push(m.id);
        }
      }
    }
  }
  // Avoidable waste: over the cap AND some optional non-recoil leaf could simply be removed.
  let avoidableWaste = false;
  if (f.rawErgo > ERGO_CAP + 0.5) {
    const sightIds = f.sights.map((s) => s.id);
    // v0.6.3 fix #1: a complete rear+front iron pair (iron-only build) is ONE sighting device.
    const ironOnly = f.sights.length > 0 && f.sights.every((s) => s.category === "iron");
    const ironPairPaths = new Set<string>();
    if (ironOnly) {
      const ironNodes = tree.filter(
        (n) => n.installedMod && getSightCategory(index, n.installedMod) === "iron" && /^mod_sight_(front|rear)/.test(n.slot.nameId)
      );
      const hasFront = ironNodes.some((n) => n.slot.nameId.startsWith("mod_sight_front"));
      const hasRear = ironNodes.some((n) => n.slot.nameId.startsWith("mod_sight_rear"));
      if (hasFront && hasRear) for (const n of ironNodes) ironPairPaths.add(n.path);
    }
    for (const n of tree) {
      const m = n.installedMod;
      if (!m || n.slot.required || isMagazineSlot(n.slot)) continue;
      if (paths.some((p) => p.startsWith(`${n.path}/`))) continue;
      if ((m.recoilModifier || 0) < 0) continue;
      if (sightIds.length === 1 && sightIds[0] === m.id) continue;
      if (ironPairPaths.has(n.path)) continue;
      if (f.rawErgo - (m.ergonomicsModifier || 0) >= ERGO_CAP) {
        avoidableWaste = true;
        break;
      }
    }
  }
  return {
    weaponId,
    shortName: weapon.shortName,
    goal,
    practical,
    budget,
    hasMagSlot: f.hasMagazineSlot,
    noMag: codes.has("no_magazine"),
    magBelowMin: codes.has("magazine_capacity"),
    noSight: codes.has("no_sight"),
    thermalOrNv: codes.has("thermal_nv"),
    launcher: codes.has("launcher"),
    multiPrimary: codes.has("multiPrimary") || primaries > 1,
    sightOutOfMode: codes.has("sight_not_allowed"),
    unpricedIds: f.unpricedIds,
    unavailableIds: f.unavailableIds,
    outlierIds: f.outlierIds,
    emptyMountIds,
    conflicts: f.conflictPairs.length,
    missingRequired: f.missingRequired,
    rawErgo: f.rawErgo,
    recoilPct: f.recoilPct,
    quality: budgetQuality(f.recoilPct, f.rawErgo),
    totalPrice: run.totalPrice,
    overBudget: budget !== null && run.totalPrice > budget,
    avoidableWaste,
    validatorOk: v.ok,
    validatorErrors: v.issues.filter((i) => i.severity === "error").map((i) => `${i.code}: ${i.message}`),
    status: run.status,
    ms: run.ms,
  };
}

export interface SweepSummary {
  engine: string;
  runs: number;
  byPractical: Record<"ON" | "OFF", Record<string, number>>;
  examples: Record<string, string[]>;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  maxMsAt: string;
}

const COUNTERS = [
  "noMag",
  "magBelowMin",
  "noSight",
  "thermalOrNv",
  "launcher",
  "multiPrimary",
  "sightOutOfMode",
  "unpriced",
  "unavailable",
  "outlier",
  "emptyMount",
  "conflicts",
  "missingRequired",
  "overBudget150k",
  "ergoOver100",
  "avoidableWaste",
  "validatorFail",
] as const;

function bump(sum: SweepSummary, e: RunEval, key: (typeof COUNTERS)[number], detail: string) {
  const k = e.practical ? "ON" : "OFF";
  sum.byPractical[k][key] = (sum.byPractical[k][key] ?? 0) + 1;
  const ex = (sum.examples[key] ??= []);
  if (ex.length < 25) ex.push(`${k} ${e.shortName} [${e.weaponId}] ${e.goal}: ${detail}`);
}

/** All weapons × 4 goals × practical ON/OFF at 150k (QA kit t_auto/t_summary). */
export interface EvalContext {
  profile?: AvailabilityProfile;
  sightMode?: SightMode;
}

export function sweepAll(
  engine: Engine,
  index: WeaponCatalogIndex,
  catalog: WeaponCatalog,
  ctx: EvalContext = {}
): { summary: SweepSummary; evals: RunEval[] } {
  const summary: SweepSummary = {
    engine: engine.name,
    runs: 0,
    byPractical: { ON: { runs: 0 }, OFF: { runs: 0 } },
    examples: {},
    p50Ms: 0,
    p95Ms: 0,
    maxMs: 0,
    maxMsAt: "",
  };
  const evals: RunEval[] = [];
  const timings: number[] = [];
  for (const w of catalog.weapons) {
    for (const practical of [true, false]) {
      for (const goal of GOALS) {
        const budget = goal === "budget" ? MAIN_BUDGET : null;
        const run = engine.run(index, w.id, goal, MAIN_BUDGET, practical);
        const e = evaluateRun(index, w.id, goal, practical, budget, run, ctx.profile, ctx.sightMode);
        evals.push(e);
        timings.push(run.ms);
        summary.runs++;
        summary.byPractical[practical ? "ON" : "OFF"].runs++;
        if (run.ms > summary.maxMs) {
          summary.maxMs = run.ms;
          summary.maxMsAt = `${w.shortName} [${w.id}] ${goal} ${practical ? "ON" : "OFF"}`;
        }
        if (e.noMag) bump(summary, e, "noMag", "нет магазина");
        if (e.magBelowMin) bump(summary, e, "magBelowMin", e.validatorErrors.find((x) => x.startsWith("magazine_capacity")) ?? "");
        if (e.noSight) bump(summary, e, "noSight", "нет прицельного");
        if (e.thermalOrNv) bump(summary, e, "thermalOrNv", "тепловизор/ПНВ");
        if (e.launcher) bump(summary, e, "launcher", "UBGL");
        if (e.multiPrimary) bump(summary, e, "multiPrimary", ">1 основного прицела");
        if (e.sightOutOfMode) bump(summary, e, "sightOutOfMode", "прицел вне режима");
        if (e.unpricedIds.length) bump(summary, e, "unpriced", e.unpricedIds.join(","));
        if (e.unavailableIds.length) bump(summary, e, "unavailable", e.unavailableIds.join(","));
        if (e.outlierIds.length) bump(summary, e, "outlier", e.outlierIds.join(","));
        if (e.emptyMountIds.length) bump(summary, e, "emptyMount", e.emptyMountIds.join(","));
        if (e.conflicts) bump(summary, e, "conflicts", String(e.conflicts));
        if (e.missingRequired) bump(summary, e, "missingRequired", String(e.missingRequired));
        if (e.overBudget && (run.status !== "infeasible" || (run.minCost ?? 0) <= MAIN_BUDGET)) {
          bump(summary, e, "overBudget150k", `${Math.round(e.totalPrice)} ₽`);
        }
        if (e.rawErgo > ERGO_CAP + 0.5) bump(summary, e, "ergoOver100", `raw ${e.rawErgo}`);
        if (e.avoidableWaste) bump(summary, e, "avoidableWaste", `raw ${e.rawErgo}`);
        if (!e.validatorOk) bump(summary, e, "validatorFail", e.validatorErrors.join(" | "));
      }
    }
  }
  if (timings.length > 0) {
    timings.sort((a, b) => a - b);
    summary.p50Ms = Math.round(timings[Math.floor(timings.length * 0.5)] * 100) / 100;
    summary.p95Ms = Math.round(timings[Math.floor(timings.length * 0.95)] * 100) / 100;
    summary.maxMs = Math.round(summary.maxMs * 100) / 100;
  }
  return { summary, evals };
}

export interface BudgetGridSummary {
  engine: string;
  practical: boolean;
  runs: number;
  overBudget: number;
  overBudgetFeasible: number;
  nonMonotonic: number;
  ergoOver100: number;
  avoidableWaste: number;
  validatorFail: number;
  maxMs: number;
  maxMsAt: string;
  examples: string[];
}

/**
 * Budget grid 20k..600k (QA kit bud.mjs / t_bud.mjs). Monotonicity on q = min(100, ergo) − 2.2·recoil%;
 * «feasible» uses the engine's own minimum cost (0.6.2: budget=1 build; 0.6.3: result.minCost).
 */
export function budgetGrid(
  engine: Engine,
  index: WeaponCatalogIndex,
  catalog: WeaponCatalog,
  practical: boolean,
  minCostOf?: (weaponId: string) => number,
  ctx: EvalContext = {},
  grid: number[] = BUDGET_GRID
): BudgetGridSummary {
  const s: BudgetGridSummary = {
    engine: engine.name,
    practical,
    runs: 0,
    overBudget: 0,
    overBudgetFeasible: 0,
    nonMonotonic: 0,
    ergoOver100: 0,
    avoidableWaste: 0,
    validatorFail: 0,
    maxMs: 0,
    maxMsAt: "",
    examples: [],
  };
  for (const w of catalog.weapons) {
    let best: { b: number; q: number; magMinCap: number | null } | null = null;
    const ownMin = minCostOf ? minCostOf(w.id) : null;
    for (const b of grid) {
      const run = engine.run(index, w.id, "budget", b, practical);
      const e = evaluateRun(index, w.id, "budget", practical, b, run, ctx.profile, ctx.sightMode);
      s.runs++;
      if (run.ms > s.maxMs) {
        s.maxMs = run.ms;
        s.maxMsAt = `${w.shortName} [${w.id}] @${b}`;
      }
      if (e.overBudget) {
        s.overBudget++;
        const minCost = run.minCost ?? ownMin;
        if (minCost !== null && minCost <= b) {
          s.overBudgetFeasible++;
          if (s.examples.length < 30) s.examples.push(`OVER ${w.shortName} [${w.id}] @${b}: ${Math.round(run.totalPrice)} ₽ (min ${Math.round(minCost)})`);
        }
      }
      if (e.rawErgo > ERGO_CAP + 0.5) s.ergoOver100++;
      if (e.avoidableWaste) s.avoidableWaste++;
      if (!e.validatorOk) s.validatorFail++;
      const curMagMin = run.magazineMinCapacity ?? null;
      // Only compare monotonicity within the same magazine-capacity tier (soft-fallback relaxed mag -> full mag is an intentional constraint tightening).
      if (best && best.magMinCap === curMagMin && e.quality < best.q - 0.5) {
        s.nonMonotonic++;
        if (s.examples.length < 30) {
          s.examples.push(`NONMONO ${w.shortName} [${w.id}] ${best.b}→${b}: q ${best.q.toFixed(1)}→${e.quality.toFixed(1)}`);
        }
      }
      if (!best || best.magMinCap !== curMagMin || e.quality > best.q) {
        best = { b, q: e.quality, magMinCap: curMagMin };
      }
    }
  }
  return s;
}

/** Preset reconstruction (QA kit echo.mjs / t_presets.mjs): unplaced items and conflicts. */
export function presetPrice062(index: WeaponCatalogIndex, weaponId: string, slots: Record<string, string>): number {
  return computeWeaponStats(index, weaponId, slots, null).totalPrice;
}
