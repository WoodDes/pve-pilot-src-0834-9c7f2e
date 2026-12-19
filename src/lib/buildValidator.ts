/**
 * Build invariant validator (v0.6.3). Called after every auto-build and in tests.
 *
 * Invariants (hard errors):
 *  - magazine installed (if the weapon has a magazine slot) with capacity ≥ the enforced minimum;
 *  - at least one allowed sight (if any allowed & purchasable sight can be mounted at all);
 *  - every installed mod is purchasable for the profile or comes with the default preset;
 *  - no flea-only price outliers (unless «разрешить дорогие»), no UBGL / thermal / NV in practical mode;
 *  - 0 conflicts, 0 empty required slots;
 *  - budget goal: total ≤ budget, or explicit status «infeasible» with minCost > budget.
 */
import type { WeaponSlotDef } from "../types/models";
import {
  type AvailabilityProfile,
  type SightCategory,
  type SightMode,
  ERGO_CAP,
  isFleaPriceOutlier,
  isMagazineSlot,
  isMountLike,
  isMountSlot,
  resolveModPrice,
  resolveWeaponPrice,
  sightPolicy,
} from "./buildRules";
import {
  type AutoBuildGoal,
  type WeaponCatalogIndex,
  collectSlotTree,
  computeWeaponStats,
  defaultPresetIdsFor,
  findConflicts,
  getSightCategory,
  isPrimarySight,
  listBuildConflicts,
  magazineMinCapacityFor,
  outlierAlternativePrices,
  pruneOrphanSlots,
} from "./weaponBuilder";

export type BuildIssueCode =
  | "missing_required"
  | "conflict"
  | "no_magazine"
  | "magazine_capacity"
  | "no_sight"
  | "sight_not_allowed"
  | "multiPrimary"
  | "emptyMount"
  | "incompleteIronPair"
  | "thermal_nv"
  | "launcher"
  | "unpriced_mod"
  | "unavailable_mod"
  | "price_outlier"
  | "over_budget"
  | "infeasible_budget"
  | "weapon_unavailable"
  | "integral_or_no_sight"
  | "ergo_over_cap";

export interface BuildIssue {
  code: BuildIssueCode;
  severity: "error" | "note";
  message: string;
  ids?: string[];
}

export interface BuildValidationFacts {
  hasMagazineSlot: boolean;
  magazineId: string | null;
  magazineCapacity: number | null;
  magazineMinCapacity: number | null;
  sights: Array<{ id: string; shortName: string; category: SightCategory }>;
  sightPossible: boolean;
  totalPrice: number;
  budgetRub: number | null;
  rawErgo: number;
  recoilPct: number;
  conflictPairs: Array<[string, string]>;
  missingRequired: number;
  unpricedIds: string[];
  unavailableIds: string[];
  outlierIds: string[];
  weaponAvailable: boolean;
}

export interface BuildValidation {
  ok: boolean;
  issues: BuildIssue[];
  facts: BuildValidationFacts | null;
}

export interface ValidateOptions {
  goal?: AutoBuildGoal;
  budgetRub?: number;
  practical?: boolean;
  sightMode?: SightMode;
  availability?: AvailabilityProfile | null;
  allowExpensive?: boolean;
  status?: "ok" | "infeasible" | "no_weapon";
  minCost?: number | null;
  /** Optional override when budget mode used a relaxed magazine minimum. */
  magazineMinCapacity?: number | null;
}

const MAX_REACH_DEPTH = 9;

/** Allowed sight categories incl. every fallback category of the policy chain. */
export function allowedSightCategories(sightMode: SightMode, practical: boolean): Set<SightCategory> {
  const p = sightPolicy(sightMode, practical);
  const s = new Set<SightCategory>(p.allowed);
  for (const c of p.chain) for (const x of c) s.add(x);
  return s;
}

export function validateBuild(
  index: WeaponCatalogIndex,
  weaponId: string,
  rawSlots: Record<string, string>,
  opts: ValidateOptions = {}
): BuildValidation {
  const weapon = index.weaponsById.get(weaponId);
  if (!weapon) {
    return {
      ok: false,
      issues: [{ code: "missing_required", severity: "error", message: "Ствол не найден" }],
      facts: null,
    };
  }
  const practical = opts.practical ?? true;
  const sightMode = opts.sightMode ?? "collimator";
  const profile = opts.availability ?? null;
  const allowExpensive = opts.allowExpensive ?? false;
  const slots = pruneOrphanSlots(index, weaponId, rawSlots);
  const tree = collectSlotTree(index, weaponId, slots);
  const defIds = defaultPresetIdsFor(index, weapon);
  const issues: BuildIssue[] = [];
  const err = (code: BuildIssueCode, message: string, ids?: string[]) =>
    issues.push({ code, severity: "error", message, ids });
  const note = (code: BuildIssueCode, message: string, ids?: string[]) =>
    issues.push({ code, severity: "note", message, ids });

  // 1. Required slots & conflicts
  const missingRequired = tree.filter((n) => n.missingRequired).length;
  if (missingRequired > 0) err("missing_required", `Пустые обязательные слоты: ${missingRequired}`);
  const conflictPairs = listBuildConflicts(index, slots);
  if (conflictPairs.length > 0) {
    err("conflict", `Конфликты модулей: ${conflictPairs.length}`, conflictPairs.flat());
  }

  // 2. Magazine
  const magSlot = weapon.slots.find(isMagazineSlot) ?? null;
  const magPath = magSlot ? magSlot.id : null;
  const magId = magPath ? slots[magPath] ?? null : null;
  const magMod = magId ? index.modsById.get(magId) ?? null : null;
  const magMin = !magSlot
    ? null
    : opts.magazineMinCapacity !== undefined
      ? opts.magazineMinCapacity
      : magazineMinCapacityFor(index, weaponId, { practical, sightMode, availability: profile, allowExpensive });
  if (magSlot && !magMod) err("no_magazine", "Нет магазина");
  if (magMod && magMin !== null && (magMod.capacity ?? 0) < magMin) {
    err("magazine_capacity", `Магазин ${magMod.shortName} на ${magMod.capacity} < мин. ${magMin}`, [magMod.id]);
  }

  // 3. Purchasability / outliers / launchers / sights
  const unpricedIds: string[] = [];
  const unavailableIds: string[] = [];
  const outlierIds: string[] = [];
  const sights: BuildValidationFacts["sights"] = [];
  const sightNodes: Array<(typeof tree)[number]> = [];
  const primarySightIds: string[] = [];
  const policy = sightPolicy(sightMode, practical);
  let firstReachableTier: Set<SightCategory> | null = null;
  for (const tier of policy.chain) {
    const tierSet = new Set<SightCategory>(tier);
    const traversalAllowed = new Set<SightCategory>([...policy.allowed, ...tier]);
    if (
      canMountAllowedSight(index, weaponId, {
        practical,
        targetSights: tierSet,
        allowedSights: traversalAllowed,
        profile,
        allowExpensive,
        defIds,
      })
    ) {
      firstReachableTier = tierSet;
      break;
    }
  }
  const effectiveAllowedSights = new Set<SightCategory>(firstReachableTier ?? policy.allowed);
  if (policy.allowed.includes("iron")) effectiveAllowedSights.add("iron");

  let rawErgo = weapon.ergonomics;
  let recoilPct = 0;
  for (const n of tree) {
    const m = n.installedMod;
    if (!m) continue;
    rawErgo += m.ergonomicsModifier || 0;
    recoilPct += m.recoilModifier || 0;
    const inDef = defIds.has(m.id);
    const rp = resolveModPrice(m, profile);
    if (!inDef) {
      if (!rp.priceRub) unpricedIds.push(m.id);
      else if (!rp.available) unavailableIds.push(m.id);
      else if (!allowExpensive && rp.source === "flea") {
        if (isFleaPriceOutlier(rp, outlierAlternativePrices(index, n.slot, m, profile))) outlierIds.push(m.id);
      }
    }
    if (practical && n.slot.nameId === "mod_launcher" && !n.slot.required) {
      err("launcher", `Подствольный гранатомёт в боевой сборке: ${m.shortName}`, [m.id]);
    }
    const cat = getSightCategory(index, m);
    if (cat) {
      sights.push({ id: m.id, shortName: m.shortName, category: cat });
      sightNodes.push(n);
      if (isPrimarySight(index, m)) primarySightIds.push(m.id);
      if (practical && !n.slot.required) {
        if (cat === "thermal") err("thermal_nv", `Тепловизор/ПНВ в боевой сборке: ${m.shortName}`, [m.id]);
        else if (!effectiveAllowedSights.has(cat)) {
          err("sight_not_allowed", `Прицел ${m.shortName} (${cat}) не разрешён режимом «${sightMode}»`, [m.id]);
        }
      }
    }
  }
  if (unpricedIds.length) err("unpriced_mod", `Модули без цены (не из штатного пресета): ${unpricedIds.length}`, unpricedIds);
  if (unavailableIds.length) {
    err("unavailable_mod", `Недоступно по уровню/LL: ${unavailableIds.length}`, unavailableIds);
  }
  if (outlierIds.length) err("price_outlier", `Выбросы цены барахолки (>5× медианы слота): ${outlierIds.length}`, outlierIds);

  if (primarySightIds.length > 1) {
    err("multiPrimary", `Установлено более одного основного прицела: ${primarySightIds.length}`, primarySightIds);
  }

  // Empty mount check (recursive): an optional mount slot holding a mount-like mod with no functional leaf in its subtree.
  const emptyMountPaths: string[] = [];
  const emptyMountIds: string[] = [];
  for (const n of tree) {
    const m = n.installedMod;
    if (!m || n.slot.required || !isMountSlot(n.slot) || !isMountLike(m)) continue;
    if (emptyMountPaths.some((ep) => n.path.startsWith(`${ep}/`))) continue;
    const prefix = `${n.path}/`;
    const hasFunctionalLeaf = tree.some(
      (child) => child.path.startsWith(prefix) && child.installedMod !== null && !isMountLike(child.installedMod)
    );
    if (!hasFunctionalLeaf) {
      emptyMountPaths.push(n.path);
      emptyMountIds.push(m.id);
    }
  }
  if (emptyMountIds.length > 0) {
    err("emptyMount", `Пустые кронштейны/планки без полезной нагрузки: ${emptyMountIds.length}`, emptyMountIds);
  }

  // Incomplete iron sight pair check: only rear or only front installed when a compatible usable counterpart fits.
  if (sightNodes.length > 0 && sightNodes.every((n) => getSightCategory(index, n.installedMod!) === "iron")) {
    const hasRear = sightNodes.some((n) => n.slot.nameId.startsWith("mod_sight_rear"));
    const hasFront = sightNodes.some((n) => n.slot.nameId.startsWith("mod_sight_front"));
    if (hasRear !== hasFront) {
      const targetPrefix = hasRear ? "mod_sight_front" : "mod_sight_rear";
      let counterpartAvailable = false;
      for (const n of tree) {
        if (n.installedMod || !n.slot.nameId.startsWith(targetPrefix)) continue;
        for (const cid of n.slot.allowedItemIds) {
          const cm = index.modsById.get(cid);
          if (!cm || getSightCategory(index, cm) !== "iron") continue;
          if (!defIds.has(cid)) {
            const rp = resolveModPrice(cm, profile);
            if (!rp.available || !rp.priceRub) continue;
            if (!allowExpensive && rp.source === "flea") {
              if (isFleaPriceOutlier(rp, outlierAlternativePrices(index, n.slot, cm, profile))) continue;
            }
          }
          if (findConflicts(index, weaponId, slots, n.path, cid).length > 0) continue;
          counterpartAvailable = true;
          break;
        }
        if (counterpartAvailable) break;
      }
      if (counterpartAvailable) {
        err(
          "incompleteIronPair",
          hasRear ? "Установлен целик без доступной мушки" : "Установлена мушка без доступного целика",
          sightNodes.map((n) => n.installedMod!.id)
        );
      }
    }
  }

  const sightPossible = firstReachableTier !== null;
  if (sights.length === 0) {
    if (sightPossible) err("no_sight", "Нет прицельного приспособления");
    else note("integral_or_no_sight", "Прицельное не ставится (встроенная механика или нет доступных)");
  }

  // 4. Price & budget
  const stats = computeWeaponStats(index, weaponId, slots, null, profile);
  const totalPrice = stats.totalPrice;
  const budgetRub = opts.goal === "budget" ? opts.budgetRub ?? null : null;
  if (budgetRub !== null && totalPrice > budgetRub) {
    if (opts.status === "infeasible" && opts.minCost != null && opts.minCost > budgetRub) {
      note("infeasible_budget", `Бюджет недостижим, минимум ${opts.minCost} ₽`);
    } else {
      err("over_budget", `Перерасход: ${totalPrice} ₽ > ${budgetRub} ₽`);
    }
  }
  const wrp = resolveWeaponPrice(weapon, profile);
  if (profile && !wrp.available) note("weapon_unavailable", `Ствол недоступен: ${wrp.reason ?? "нет в продаже"}`);
  if (rawErgo > ERGO_CAP + 0.5) note("ergo_over_cap", `Эргономика сверх капа: ${Math.round(rawErgo * 10) / 10}`);

  return {
    ok: !issues.some((i) => i.severity === "error"),
    issues,
    facts: {
      hasMagazineSlot: Boolean(magSlot),
      magazineId: magMod?.id ?? null,
      magazineCapacity: magMod?.capacity ?? null,
      magazineMinCapacity: magMin,
      sights,
      sightPossible,
      totalPrice,
      budgetRub,
      rawErgo: Math.round(rawErgo * 10) / 10,
      recoilPct: Math.round(recoilPct * 10) / 10,
      conflictPairs,
      missingRequired,
      unpricedIds,
      unavailableIds,
      outlierIds,
      weaponAvailable: wrp.available,
    },
  };
}

/** Is there any allowed, purchasable sight reachable through purchasable parts (conflicts ignored)? */
function canMountAllowedSight(
  index: WeaponCatalogIndex,
  weaponId: string,
  o: {
    practical: boolean;
    targetSights: Set<SightCategory>;
    allowedSights: Set<SightCategory>;
    profile: AvailabilityProfile | null;
    allowExpensive: boolean;
    defIds: Set<string>;
  }
): boolean {
  const weapon = index.weaponsById.get(weaponId);
  if (!weapon) return false;
  const visited = new Set<string>();
  const usable = (sl: WeaponSlotDef, id: string): boolean => {
    const m = index.modsById.get(id);
    if (!m) return false;
    if (o.defIds.has(id)) return true;
    const rp = resolveModPrice(m, o.profile);
    if (!rp.available || !rp.priceRub) return false;
    if (!o.allowExpensive && rp.source === "flea") {
      if (isFleaPriceOutlier(rp, outlierAlternativePrices(index, sl, m, o.profile))) return false;
    }
    return true;
  };
  const walk = (slots: WeaponSlotDef[], depth: number): boolean => {
    if (depth > MAX_REACH_DEPTH) return false;
    for (const sl of slots) {
      if (o.practical && !sl.required && sl.nameId === "mod_launcher") continue;
      for (const id of sl.allowedItemIds) {
        if (!usable(sl, id)) continue;
        const m = index.modsById.get(id)!;
        const cat = getSightCategory(index, m);
        if (cat) {
          if (o.targetSights.has(cat)) return true;
          // Do not recurse through a disallowed sight (e.g., an optic with a backup iron/RDS mount).
          if (o.practical && !sl.required && !o.allowedSights.has(cat)) continue;
        }
        if (visited.has(id)) continue;
        visited.add(id);
        if (m.slots.length > 0 && walk(m.slots, depth + 1)) return true;
      }
    }
    return false;
  };
  return walk(weapon.slots, 0);
}
