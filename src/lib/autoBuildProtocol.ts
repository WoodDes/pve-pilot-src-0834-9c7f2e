import { solveGunsmith, type GunsmithRequest } from "./gunsmithSolver";
import { validateBuild } from "./buildValidator";
/**
 * v0.6.3: auto-build request/response protocol shared by the Web Worker, the synchronous
 * fallback and the UI. Pure TS — no DOM / React / Tauri imports (also used by unit tests).
 */
import type { WeaponCatalog } from "../types/models";
import type { AvailabilityProfile, SightMode } from "./buildRules";
import {
  type AutoBuildGoal,
  type AutoBuildResult,
  type WeaponCatalogIndex,
  autoBuildWeaponDetailed,
} from "./weaponBuilder";

export interface AutoBuildRequest {
  weaponId: string;
  goal: AutoBuildGoal;
  budgetRub: number;
  practical: boolean;
  sightMode: SightMode;
  allowExpensive: boolean;
  availability: AvailabilityProfile | null;
  gunsmith?:GunsmithRequest;
}

export type SolverCatalog = Pick<WeaponCatalog, "schemaVersion" | "weapons" | "mods" | "ammos" | "presets">;
export function solverCatalog({schemaVersion, weapons, mods, ammos, presets}: SolverCatalog): SolverCatalog {
  return {schemaVersion, weapons, mods, ammos, presets};
}

export type AutoBuildWorkerIn =
  | { type: "init"; catalogKey: string; catalog: SolverCatalog }
  | { type: "build"; requestId: number; catalogKey: string; req: AutoBuildRequest };

export type AutoBuildWorkerOut =
  | { type: "result"; requestId: number; result: AutoBuildResult }
  | { type: "error"; requestId: number; message: string };

/** Single entry point used by both the worker and the synchronous fallback. */
export function runAutoBuildRequest(index: WeaponCatalogIndex, req: AutoBuildRequest): AutoBuildResult {
  if(req.gunsmith){const gunsmith=solveGunsmith(index,req.gunsmith,req.availability);return {gunsmith,weaponId:req.weaponId,goal:req.goal,budgetRub:req.budgetRub,slots:gunsmith.slots,status:gunsmith.status==="available"?"ok":"infeasible",totalPrice:gunsmith.price??0,minCost:gunsmith.price,rawErgo:0,recoilPct:0,objective:0,sightRequirement:null,sightFallback:false,magazineMinCapacity:null,validation:validateBuild(index,req.weaponId,gunsmith.slots),elapsedMs:0,notes:gunsmith.manual}}
  return autoBuildWeaponDetailed(index, req.weaponId, req.goal, req.budgetRub, {
    practical: req.practical,
    sightMode: req.sightMode,
    allowExpensive: req.allowExpensive,
    availability: req.availability,
  });
}

/** Budget limits accepted by the UI field (₽). */
export const BUDGET_MIN_RUB = 1_000;
export const BUDGET_MAX_RUB = 100_000_000;

/**
 * Parses the budget field: «150000», «150 000», «150k», «150к», «1.5м», «1,2m».
 * Returns null for empty / invalid / out-of-range input (the UI then keeps the previous value
 * and shows a hint instead of silently forcing 10 000 ₽ as 0.6.2 did).
 */
export function parseBudgetInput(raw: string): number | null {
  if (typeof raw !== "string") return null;
  const s = raw
    .trim()
    .toLowerCase()
    .replace(/[\s\u00a0\u202f_']/g, "")
    .replace(/₽|руб\.?|р\.?$/g, "");
  if (!s) return null;
  const m = /^(\d+(?:[.,]\d+)?)(k|к|т|тыс|m|м|млн)?$/.exec(s);
  if (!m) return null;
  let value = Number(m[1].replace(",", "."));
  const suf = m[2];
  if (suf === "k" || suf === "к" || suf === "т" || suf === "тыс") value *= 1_000;
  else if (suf === "m" || suf === "м" || suf === "млн") value *= 1_000_000;
  if (!Number.isFinite(value)) return null;
  value = Math.round(value);
  if (value < BUDGET_MIN_RUB || value > BUDGET_MAX_RUB) return null;
  return value;
}

/** Availability profile for the auto-builder from PMC level + trader LL settings. */
export function buildAvailabilityProfile(
  playerLevel: number | null | undefined,
  traderLevels: Record<string, number> | null | undefined,
  allowQuestLocked?: boolean
): AvailabilityProfile {
  const lvl = Math.max(1, Math.min(79, Math.round(Number(playerLevel) || 1)));
  const tl: Record<string, number> = {};
  for (const [k, v] of Object.entries(traderLevels ?? {})) {
    const n = Math.round(Number(v));
    if (k && n >= 1 && n <= 4) tl[k] = n;
  }
  return allowQuestLocked === false
    ? { playerLevel: lvl, traderLevels: tl, allowQuestLocked: false }
    : { playerLevel: lvl, traderLevels: tl };
}
