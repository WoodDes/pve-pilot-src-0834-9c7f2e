/**
 * Shared, pure rules for the weapon auto-builder and the build invariant validator (v0.6.3).
 *
 * Everything here is data-driven from the tarkov.dev PvE catalog (schema v2) and has no
 * dependency on React/Tauri, so it runs in Node (tests), the UI thread and the Web Worker.
 */
import type {
  ModPriceOption,
  WeaponBase,
  WeaponMod,
  WeaponSlotDef,
} from "../types/models";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** EFT caps ergonomics at 100; anything above is wasted money. */
export const ERGO_CAP = 100;
/** Default trader loyalty level when the profile does not specify one. */
export const DEFAULT_TRADER_LEVEL = 4;
/** PvE flea market unlock level (items may require more via minFleaLevel). */
export const FLEA_MARKET_MIN_LEVEL = 15;
/** Flea-only price above OUTLIER_PRICE_FACTOR × median of slot alternatives → excluded. */
export const OUTLIER_PRICE_FACTOR = 5;
/** Recoil weight in the budget objective  min(100, ergo) − k·recoil%. */
export const BUDGET_RECOIL_WEIGHT = 2.2;
/** Recoil weight in the balanced objective. */
export const BALANCED_RECOIL_WEIGHT = 2.8;

export const TRADER_NAMES: readonly string[] = [
  "Прапор",
  "Терапевт",
  "Лыжник",
  "Миротворец",
  "Механик",
  "Барахольщик",
  "Егерь",
  "Реф",
];

// ---------------------------------------------------------------------------
// Sights
// ---------------------------------------------------------------------------

export type SightMode = "iron" | "collimator" | "optic" | "any";
export type SightCategory = "iron" | "collimator" | "optic" | "optic_high" | "thermal";

export const SIGHT_MODES: readonly SightMode[] = ["iron", "collimator", "optic", "any"];

export const SIGHT_MODE_LABELS: Record<SightMode, string> = {
  iron: "Механика",
  collimator: "Коллиматор",
  optic: "Оптика 1–6×",
  any: "Любой",
};

export const SIGHT_CATEGORY_LABELS: Record<SightCategory, string> = {
  iron: "механика",
  collimator: "коллиматор",
  optic: "оптика 1–6×",
  optic_high: "оптика >6×",
  thermal: "тепловизор/ПНВ",
};

/** Thermal / night-vision devices (case-insensitive part). Note: «ИК» is NOT used — it matches «Целик». */
const THERMAL_NV_RE = /тепловиз|ночн(ой|ого)\s+(прицел|видени)|thermal|night\s*vision/i;
/** Case-sensitive abbreviations (NV/NVG/IR as separate tokens, ПНВ). */
const THERMAL_NV_RE_CS = /(^|[^A-Za-z])(NV|NVG|IR)([^A-Za-z]|$)|ПНВ/;
/** Iron sights by name when not discoverable from mod_sight_front/rear slots (incl. carry handles). */
const IRON_NAME_RE =
  /целик|мушк|iron\s*sight|rear\s*sight|front\s*sight|ghost\s*ring|carry\s*handle|рукоятк[аи]\s+для\s+переноски|ручк[аи]\s+для\s+переноски/i;

export function modHasZoom(mod: WeaponMod): boolean {
  return Array.isArray(mod.zoomLevels) && mod.zoomLevels.flat().some((z) => typeof z === "number" && z > 0);
}

export function minZoomOf(mod: WeaponMod): number {
  const zs = (mod.zoomLevels ?? []).flat().filter((z) => typeof z === "number" && z > 0);
  return zs.length > 0 ? Math.min(...zs) : 0;
}

export function maxZoomOf(mod: WeaponMod): number {
  const zs = (mod.zoomLevels ?? []).flat().filter((z) => typeof z === "number" && z > 0);
  return zs.length > 0 ? Math.max(...zs) : 0;
}

export function isThermalOrNightVision(mod: WeaponMod): boolean {
  const text = `${mod.name ?? ""} ${mod.shortName ?? ""}`;
  return THERMAL_NV_RE.test(text) || THERMAL_NV_RE_CS.test(text);
}

/** Builds the set of mod ids that appear in any mod_sight_front / mod_sight_rear slot. */
export function collectIronSightIds(
  weapons: Iterable<WeaponBase>,
  mods: Iterable<WeaponMod>
): Set<string> {
  const out = new Set<string>();
  const visit = (slots: WeaponSlotDef[]) => {
    for (const s of slots) {
      if (/^mod_sight_(front|rear)/.test(s.nameId)) {
        for (const id of s.allowedItemIds) out.add(id);
      }
    }
  };
  for (const w of weapons) visit(w.slots);
  for (const m of mods) visit(m.slots);
  return out;
}

/**
 * Classifies a sighting device. Returns null for non-sights (no zoomLevels).
 * Iron sights and collimators BOTH carry zoomLevels [[1]] in tarkov.dev data, which is why
 * the 0.6.2 «zoomLevels.length > 0» filter removed every sight in practical mode.
 */
export function classifySight(mod: WeaponMod, ironIds: Set<string>): SightCategory | null {
  if (!modHasZoom(mod)) return null;
  if (isThermalOrNightVision(mod)) return "thermal";
  if (ironIds.has(mod.id) || IRON_NAME_RE.test(mod.name ?? "")) return "iron";
  const mx = maxZoomOf(mod);
  if (mx <= 1) return "collimator";
  const mn = minZoomOf(mod);
  if (mx <= 4 || (mn === 1 && mx <= 6)) return "optic";
  return "optic_high";
}

export interface SightPolicy {
  /** Sight categories that may be installed at all. */
  allowed: SightCategory[];
  /**
   * Requirement chain: try to satisfy chain[0] (≥1 sight of one of these categories),
   * then chain[1], … An exhausted chain means «no sight requirement» (integral sights).
   */
  chain: SightCategory[][];
}

export function sightPolicy(mode: SightMode, practical: boolean): SightPolicy {
  if (!practical) {
    const all: SightCategory[] = ["iron", "collimator", "optic", "optic_high", "thermal"];
    return { allowed: all, chain: [all] };
  }
  switch (mode) {
    case "iron":
      return { allowed: ["iron"], chain: [["iron"], ["collimator"], ["optic"]] };
    case "optic":
      return {
        allowed: ["iron", "collimator", "optic"],
        chain: [["optic"], ["collimator"], ["iron"]],
      };
    case "any":
      return {
        allowed: ["iron", "collimator", "optic", "optic_high"],
        chain: [["iron", "collimator", "optic", "optic_high"]],
      };
    case "collimator":
    default:
      return {
        allowed: ["iron", "collimator"],
        chain: [["collimator"], ["iron"], ["optic"]],
      };
  }
}

// ---------------------------------------------------------------------------
// Magazines
// ---------------------------------------------------------------------------

export function isMagazineSlot(sl: WeaponSlotDef): boolean {
  return sl.nameId === "mod_magazine";
}

const AUTO_CLASSES = new Set(["assault-rifles", "assault-carbines", "machine-guns", "submachine-guns"]);

/**
 * Capacity thresholds tried in order (product decision v0.6.3):
 *  - automatic rifles / carbines / MGs and all SMGs: ≥30, else ≥20, else the largest;
 *  - marksman rifles and semi-auto rifles/carbines: ≥20, else the largest;
 *  - pistols: ≥ stock (default preset) magazine;
 *  - bolt-action rifles, shotguns and everything else: stock magazine or larger.
 */
export function magazineCapacityTargets(weapon: WeaponBase, stockCapacity: number | null): number[] {
  const modes = (weapon.fireModes ?? []).map((m) => m.toLowerCase());
  const automatic = modes.includes("fullauto") || modes.includes("burst");
  const is762x51 =
    weapon.caliber === "Caliber762x51" || /7\.?62\s*[x×]\s*51/i.test(weapon.caliberLabel ?? "");
  if (weapon.classKey === "submachine-guns") return [30, 20];
  if (AUTO_CLASSES.has(weapon.classKey) && automatic) return is762x51 ? [20] : [30, 20];
  if (weapon.classKey === "marksman-rifles") return [20];
  if (AUTO_CLASSES.has(weapon.classKey)) return [20];
  return stockCapacity && stockCapacity > 0 ? [stockCapacity] : [];
}

/**
 * Resolves the minimum magazine capacity given the capacities of magazines that can actually
 * be used (purchasable / from the stock preset). Returns null when there are no candidates.
 */
export function resolveMagazineMinCapacity(
  weapon: WeaponBase,
  candidateCapacities: number[],
  stockCapacity: number | null
): number | null {
  const caps = candidateCapacities.filter((c) => Number.isFinite(c) && c > 0);
  if (caps.length === 0) return null;
  const maxCap = Math.max(...caps);
  for (const t of magazineCapacityTargets(weapon, stockCapacity)) {
    if (caps.some((c) => c >= t)) return t;
  }
  const targets = magazineCapacityTargets(weapon, stockCapacity);
  // No candidate meets any threshold → «the largest available» (for stock-based targets: the largest too).
  return targets.length > 0 ? maxCap : Math.min(...caps);
}

// ---------------------------------------------------------------------------
// Availability & prices
// ---------------------------------------------------------------------------

export interface AvailabilityProfile {
  /** PMC level (quest_progress.json → playerLevel). */
  playerLevel: number;
  /** Trader loyalty levels by RU trader name; missing traders use defaultTraderLevel. */
  traderLevels?: Record<string, number>;
  defaultTraderLevel?: number;
  /**
   * Offers unlocked by quests (taskUnlock). The catalog does not link offers to quests, so they are
   * treated as available by default (same as 0.6.2, shown with «· квест»); set false to exclude them.
   */
  allowQuestLocked?: boolean;
}

export interface ResolvedPrice {
  /** Cheapest AVAILABLE price, or the cheapest known price when nothing is available. */
  priceRub: number | null;
  option: ModPriceOption | null;
  available: boolean;
  source: "trader" | "barter" | "flea" | null;
  /** Human-readable lock reason when not available (RU). */
  reason: string | null;
}

export function traderLevelFor(profile: AvailabilityProfile, traderName?: string | null): number {
  const def = profile.defaultTraderLevel ?? DEFAULT_TRADER_LEVEL;
  if (!traderName) return def;
  const v = profile.traderLevels?.[traderName];
  return typeof v === "number" && v > 0 ? v : def;
}

function normSource(t: string | null | undefined): "trader" | "barter" | "flea" | null {
  if (t === "flea" || t === "barter" || t === "trader") return t;
  return t ? "trader" : null;
}

export function priceOptionLock(opt: ModPriceOption, profile: AvailabilityProfile): string | null {
  const src = normSource(opt.sourceType);
  if (src === "flea") {
    const need = Math.max(FLEA_MARKET_MIN_LEVEL, opt.minFleaLevel ?? FLEA_MARKET_MIN_LEVEL);
    return profile.playerLevel >= need ? null : `Барахолка с ${need} ур.`;
  }
  const need = opt.traderLevel ?? 1;
  const have = traderLevelFor(profile, opt.traderName);
  const who = opt.traderName || "Торговец";
  if (need > have) return `${who} LL${need}`;
  if (opt.taskUnlock && profile.allowQuestLocked === false) return `${who} LL${need} · квест`;
  return null;
}

/**
 * Resolves the effective price of an item for a player profile.
 * profile === null keeps the 0.6.2 semantics (bestPrice, no level/LL restrictions).
 */
export function resolvePrice(
  allPrices: ModPriceOption[] | null | undefined,
  bestPrice: ModPriceOption | null | undefined,
  profile: AvailabilityProfile | null | undefined
): ResolvedPrice {
  const opts = (allPrices && allPrices.length > 0 ? allPrices : bestPrice ? [bestPrice] : []).filter(
    (o) => o && typeof o.priceRub === "number" && o.priceRub > 0
  );
  if (!profile) {
    const p = bestPrice && bestPrice.priceRub > 0 ? bestPrice : opts[0] ?? null;
    return {
      priceRub: p ? p.priceRub : null,
      option: p,
      available: Boolean(p),
      source: p ? normSource(p.sourceType) : null,
      reason: p ? null : "Нет в продаже",
    };
  }
  let best: ModPriceOption | null = null;
  let cheapestLocked: { opt: ModPriceOption; reason: string } | null = null;
  for (const o of opts) {
    const lock = priceOptionLock(o, profile);
    if (lock === null) {
      if (!best || o.priceRub < best.priceRub) best = o;
    } else if (!cheapestLocked || o.priceRub < cheapestLocked.opt.priceRub) {
      cheapestLocked = { opt: o, reason: lock };
    }
  }
  if (best) {
    return { priceRub: best.priceRub, option: best, available: true, source: normSource(best.sourceType), reason: null };
  }
  if (cheapestLocked) {
    return {
      priceRub: cheapestLocked.opt.priceRub,
      option: cheapestLocked.opt,
      available: false,
      source: normSource(cheapestLocked.opt.sourceType),
      reason: cheapestLocked.reason,
    };
  }
  return { priceRub: null, option: null, available: false, source: null, reason: "Нет в продаже" };
}

export function resolveModPrice(mod: WeaponMod, profile: AvailabilityProfile | null | undefined): ResolvedPrice {
  return resolvePrice(mod.allPrices, mod.bestPrice, profile);
}

/** Resolves weapon price from allPrices when available, falling back to bestPrice + fleaPrice. */
export function resolveWeaponPrice(
  weapon: WeaponBase,
  profile: AvailabilityProfile | null | undefined
): ResolvedPrice {
  if (weapon.allPrices && weapon.allPrices.length > 0) {
    return resolvePrice(weapon.allPrices, weapon.bestPrice ?? null, profile);
  }
  const opts: ModPriceOption[] = [];
  if (weapon.bestPrice && weapon.bestPrice.priceRub > 0) opts.push(weapon.bestPrice);
  if (
    weapon.fleaPrice &&
    weapon.fleaPrice > 0 &&
    !(weapon.bestPrice && weapon.bestPrice.sourceType === "flea")
  ) {
    opts.push({
      priceRub: weapon.fleaPrice,
      sourceType: "flea",
      minFleaLevel: weapon.minFleaLevel ?? null,
    });
  }
  return resolvePrice(opts, weapon.bestPrice ?? null, profile);
}

export function median(values: number[]): number | null {
  const a = values.filter((v) => Number.isFinite(v)).sort((x, y) => x - y);
  if (a.length === 0) return null;
  const h = a.length >> 1;
  return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2;
}

/** «Flea-only and > 5× the median of slot alternatives» (product decision v0.6.3). */
export function isFleaPriceOutlier(price: ResolvedPrice, alternativePrices: number[]): boolean {
  if (!price.available || price.source !== "flea" || !price.priceRub) return false;
  const med = median(alternativePrices);
  if (med === null || med <= 0) return false;
  return price.priceRub > OUTLIER_PRICE_FACTOR * med;
}

const SUPPRESSOR_NAME_RE = /глушител|suppressor|silencer|sound\s*suppressor|пбс|тгп-?а/i;

export function isSuppressor(mod: WeaponMod): boolean {
  if ((mod.loudness || 0) < 0) return true;
  return SUPPRESSOR_NAME_RE.test(`${mod.name ?? ""} ${mod.shortName ?? ""}`);
}

/** Functional kind used to pick «alternatives» for the outlier median within one slot. */
export function modKind(mod: WeaponMod): "sight" | "magazine" | "suppressor" | "part" {
  if (modHasZoom(mod)) return "sight";
  if (mod.capacity != null && mod.capacity > 0) return "magazine";
  if (isSuppressor(mod)) return "suppressor";
  return "part";
}

// ---------------------------------------------------------------------------
// Objective (min(100, ergo) in every goal — product decision v0.6.3)
// ---------------------------------------------------------------------------

export type BuildGoal = "min_recoil" | "max_ergo" | "balanced" | "budget";

export function cappedErgo(rawErgo: number): number {
  return Math.min(ERGO_CAP, rawErgo);
}

/** Budget-quality metric used for the monotonicity invariant: min(100, ergo) − 2.2·recoil%. */
export function budgetQuality(recoilPct: number, rawErgo: number): number {
  return cappedErgo(rawErgo) - BUDGET_RECOIL_WEIGHT * recoilPct;
}

/**
 * True objective of a finished build (higher is better). recoilPct = Σ recoil modifiers of mods (%),
 * rawErgo = weapon ergonomics + Σ mod ergonomics (uncapped), cost = mods + weapon (₽).
 */
export function trueObjective(goal: BuildGoal, recoilPct: number, rawErgo: number, cost: number): number {
  const e = cappedErgo(rawErgo);
  switch (goal) {
    case "min_recoil":
      return -recoilPct * 100000 + e * 10 - cost * 0.002;
    case "max_ergo":
      return e * 100000 - recoilPct * 10 - cost * 0.002;
    case "budget":
      return budgetQuality(recoilPct, rawErgo) * 1000 - cost * 0.000001;
    case "balanced":
    default:
      return (-recoilPct * BALANCED_RECOIL_WEIGHT + e) * 1000 - cost * 0.015;
  }
}

/** Mount-like container: holds other parts, gives no recoil/zoom/capacity of its own. */
export function isMountLike(mod: WeaponMod): boolean {
  return (
    mod.slots.length > 0 &&
    !modHasZoom(mod) &&
    (mod.recoilModifier || 0) === 0 &&
    (mod.capacity == null || mod.capacity <= 0)
  );
}

/** Slots where an empty mount makes no sense (rails / scope / tactical positions). */
export function isMountSlot(sl: WeaponSlotDef): boolean {
  return /^mod_(mount|scope|tactical)/.test(sl.nameId);
}
