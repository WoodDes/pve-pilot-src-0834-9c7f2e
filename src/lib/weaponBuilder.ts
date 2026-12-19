import type {
  ModPriceOption,
  WeaponAmmo,
  WeaponBase,
  WeaponCatalog,
  WeaponMod,
  WeaponPreset,
  WeaponSlotDef,
} from "../types/models";
import {
  type AvailabilityProfile,
  type ResolvedPrice,
  type SightCategory,
  type SightMode,
  budgetQuality,
  classifySight,
  collectIronSightIds,
  ERGO_CAP,
  isMagazineSlot,
  isMountLike,
  isMountSlot,
  isFleaPriceOutlier,
  modKind,
  resolveMagazineMinCapacity,
  resolveModPrice,
  resolveWeaponPrice,
  sightPolicy,
  trueObjective,
} from "./buildRules";
import { type BuildValidation, validateBuild } from "./buildValidator";

export interface WeaponCatalogIndex {
  weaponsById: Map<string, WeaponBase>;
  modsById: Map<string, WeaponMod>;
  ammosById: Map<string, WeaponAmmo>;
  presetsById: Map<string, WeaponPreset>;
  presetsByWeapon: Map<string, WeaponPreset[]>;
  symConfItems: Map<string, Set<string>>;
}

export interface SlotTreeNode {
  path: string;
  depth: number;
  parentName: string;
  slot: WeaponSlotDef;
  installedMod: WeaponMod | null;
  missingRequired: boolean;
}

export interface ModRowMetrics {
  priceRub: number | null;
  ergo: number;
  pricePerErgo: number | null;
  recoil: number;
  pricePerRecoil: number | null;
  accuracy: number;
  velocity: number;
  loudness: number;
  weight: number;
  slotsCount: number;
  sightingRange: number;
  zoomLabel: string;
}

export interface WeaponComputedStats {
  ergonomics: number;
  recoilPct: number;
  /** Vertical recoil WITH the selected ammo (ammo recoil modifier applied multiplicatively). */
  recoilVertical: number;
  recoilHorizontal: number;
  /** MOA WITH the selected ammo accuracy modifier. */
  moa: number;
  /** «Оружие (как tarkov.dev)»: weapon + mods only, ammo modifiers NOT applied. */
  recoilVerticalWeapon: number;
  recoilHorizontalWeapon: number;
  moaWeapon: number;
  accuracyModPct: number;
  velocityModPct: number;
  muzzleVelocity: number;
  loudness: number;
  weight: number;
  sightingRange: number;
  effectiveDistance: number;
  fireRate: number;
  fireModesLabel: string;
  totalPrice: number;
  modsPrice: number;
  weaponPrice: number;
  missingPriceCount: number;
  missingRequiredSlots: number;
  /** Mods that are priced but not purchasable for the given profile (0 when no profile is passed). */
  unavailableCount: number;
}

export interface ShoppingListEntry {
  id: string;
  name: string;
  shortName: string;
  count: number;
  unitPrice: number;
  totalPrice: number;
  bestPrice: ModPriceOption | null;
  isBaseWeapon: boolean;
  /** Purchasable for the profile (trader LL / flea level). Always true-ish without a profile when priced. */
  available: boolean;
  /** RU lock reason, e.g. «Барахолка с 25 ур.» / «Прапор LL3». */
  lockReason: string | null;
  /** Part of the default preset (comes with the weapon). */
  fromDefaultPreset: boolean;
}

export type AutoBuildGoal = "min_recoil" | "max_ergo" | "balanced" | "budget";

export interface AutoBuildOptions {
  /**
   * «Боевая сборка» (default true): no UBGL / thermal / NV, sights limited by sightMode.
   * Magazine (with min capacity) and a sight are mandatory in BOTH modes.
   */
  practical?: boolean;
  /** Sight mode for the practical build. Default "collimator". */
  sightMode?: SightMode;
  /** PMC level + trader LL. null/undefined = no restrictions (0.6.2 price semantics). */
  availability?: AvailabilityProfile | null;
  /** Allow flea-only items priced > 5× the slot median («разрешить дорогие»). Default false. */
  allowExpensive?: boolean;
  /** Skip optional rails/mounts that would stay empty (P1). Default true. */
  skipEmptyMounts?: boolean;
}

export type AutoBuildStatus = "ok" | "infeasible" | "no_weapon";

export interface AutoBuildResult {
  gunsmith?: import("./gunsmithSolver").GameBuildResult;
  weaponId: string;
  goal: AutoBuildGoal;
  budgetRub: number;
  slots: Record<string, string>;
  status: AutoBuildStatus;
  /** Weapon + mods for the profile (₽). */
  totalPrice: number;
  /** Cheapest valid build found (₽, includes weapon) — set for budget goal and for infeasible results. */
  minCost: number | null;
  rawErgo: number;
  recoilPct: number;
  objective: number;
  /** Categories that satisfied the sight requirement (null = no sight could be required). */
  sightRequirement: SightCategory[] | null;
  /** True if the requested sight mode could not be satisfied and a fallback category was used. */
  sightFallback: boolean;
  magazineMinCapacity: number | null;
  validation: BuildValidation;
  elapsedMs: number;
  notes: string[];
}

export function indexWeaponCatalog(catalog: Pick<WeaponCatalog, "schemaVersion" | "weapons" | "mods" | "ammos" | "presets">): WeaponCatalogIndex {
  const weaponsById = new Map<string, WeaponBase>();
  const modsById = new Map<string, WeaponMod>();
  const ammosById = new Map<string, WeaponAmmo>();
  const presetsById = new Map<string, WeaponPreset>();
  const presetsByWeapon = new Map<string, WeaponPreset[]>();
  const symConfItems = new Map<string, Set<string>>();

  for (const w of catalog.weapons) {
    weaponsById.set(w.id, w);
  }
  for (const m of catalog.mods) {
    modsById.set(m.id, m);
    symConfItems.set(m.id, new Set());
  }
  for (const m of catalog.mods) {
    const sa = symConfItems.get(m.id)!;
    for (const cid of m.conflictingItemIds || []) {
      sa.add(cid);
      const sb = symConfItems.get(cid);
      if (sb) sb.add(m.id);
    }
  }
  const needsAmmoScale = (catalog.schemaVersion ?? 1) < 2;
  for (const a of catalog.ammos) {
    if (needsAmmoScale) {
      const rec =
        Math.abs(a.recoilModifier || 0) > 0 && Math.abs(a.recoilModifier || 0) <= 2.5
          ? Math.round((a.recoilModifier || 0) * 1000) / 10
          : a.recoilModifier || 0;
      const acc =
        Math.abs(a.accuracyModifier || 0) > 0 && Math.abs(a.accuracyModifier || 0) <= 2.5
          ? Math.round((a.accuracyModifier || 0) * 1000) / 10
          : a.accuracyModifier || 0;
      ammosById.set(a.id, { ...a, recoilModifier: rec, accuracyModifier: acc });
    } else {
      ammosById.set(a.id, a);
    }
  }
  for (const p of catalog.presets) {
    presetsById.set(p.id, p);
    const arr = presetsByWeapon.get(p.baseWeaponId) ?? [];
    arr.push(p);
    presetsByWeapon.set(p.baseWeaponId, arr);
  }

  return { weaponsById, modsById, ammosById, presetsById, presetsByWeapon, symConfItems };
}

export function pruneOrphanSlots(
  index: WeaponCatalogIndex,
  weaponId: string,
  slots: Record<string, string>
): Record<string, string> {
  const weapon = index.weaponsById.get(weaponId);
  if (!weapon) return {};
  const next: Record<string, string> = {};

  const walk = (slotDefs: WeaponSlotDef[], prefix: string) => {
    for (const sl of slotDefs) {
      const path = prefix ? `${prefix}/${sl.id}` : sl.id;
      const modId = slots[path];
      if (!modId) continue;
      if (sl.allowedItemIds.length > 0 && !sl.allowedItemIds.includes(modId)) {
        continue;
      }
      const mod = index.modsById.get(modId);
      if (!mod) continue;
      next[path] = modId;
      if (mod.slots.length > 0) {
        walk(mod.slots, path);
      }
    }
  };

  walk(weapon.slots, "");
  return next;
}

export function collectSlotTree(
  index: WeaponCatalogIndex,
  weaponId: string,
  slots: Record<string, string>
): SlotTreeNode[] {
  const weapon = index.weaponsById.get(weaponId);
  if (!weapon) return [];
  const out: SlotTreeNode[] = [];

  const walk = (slotDefs: WeaponSlotDef[], prefix: string, depth: number, parentName: string) => {
    for (const sl of slotDefs) {
      const path = prefix ? `${prefix}/${sl.id}` : sl.id;
      const modId = slots[path];
      const mod = modId ? index.modsById.get(modId) ?? null : null;
      out.push({
        path,
        depth,
        parentName,
        slot: sl,
        installedMod: mod,
        missingRequired: sl.required && !mod,
      });
      if (mod && mod.slots.length > 0) {
        walk(mod.slots, path, depth + 1, mod.shortName || mod.name);
      }
    }
  };

  walk(weapon.slots, "", 0, weapon.shortName || weapon.name);
  return out;
}

export function buildFromPreset(
  index: WeaponCatalogIndex,
  weaponId: string,
  presetId: string
): Record<string, string> {
  const preset = index.presetsById.get(presetId);
  const weapon = index.weaponsById.get(weaponId);
  if (!preset || !weapon || preset.baseWeaponId !== weaponId) return {};

  const pool = preset.itemIds.filter(
    (id) => index.modsById.has(id) && !index.ammosById.has(id)
  );
  if (pool.length === 0) return {};

  const getOpenSlots = (slots: Record<string, string>) => {
    const out: Array<{ path: string; slot: WeaponSlotDef }> = [];
    const walk = (slotDefs: WeaponSlotDef[], prefix: string) => {
      for (const sl of slotDefs) {
        const path = prefix ? `${prefix}/${sl.id}` : sl.id;
        const mid = slots[path];
        if (mid) {
          const m = index.modsById.get(mid);
          if (m && m.slots.length > 0) walk(m.slots, path);
        } else {
          out.push({ path, slot: sl });
        }
      }
    };
    walk(weapon.slots, "");
    return out;
  };

  let bestSlots: Record<string, string> = {};
  let bestPlaced = -1;
  let steps = 0;
  const MAX_STEPS = 400;

  const dfs = (slots: Record<string, string>, rem: string[]): boolean => {
    const placed = pool.length - rem.length;
    if (placed > bestPlaced) {
      bestPlaced = placed;
      bestSlots = { ...slots };
    }
    if (rem.length === 0) return true;
    if (steps >= MAX_STEPS) return false;
    steps++;

    const open = getOpenSlots(slots);
    const futureSlots: WeaponSlotDef[] = [];
    for (const rid of rem) {
      const rm = index.modsById.get(rid);
      if (rm) {
        for (const sl of rm.slots) futureSlots.push(sl);
      }
    }

    const candidates: Array<{
      idx: number;
      id: string;
      openMatches: Array<{ path: string; slot: WeaponSlotDef }>;
      totalWays: number;
      opensChildren: number;
    }> = [];

    for (let i = 0; i < rem.length; i++) {
      const id = rem[i];
      const openMatches = open.filter((o) => o.slot.allowedItemIds.includes(id));
      if (openMatches.length === 0) continue;
      let futureCount = 0;
      for (const fs of futureSlots) {
        if (fs.allowedItemIds.includes(id)) futureCount++;
      }
      const opensChildren = (index.modsById.get(id)?.slots.length ?? 0) > 0 ? 1 : 0;
      candidates.push({
        idx: i,
        id,
        openMatches,
        totalWays: openMatches.length + futureCount,
        opensChildren,
      });
    }
    if (candidates.length === 0) return false;

    candidates.sort(
      (a, b) => a.totalWays - b.totalWays || b.opensChildren - a.opensChildren
    );
    const chosen = candidates[0];

    chosen.openMatches.sort((a, b) => {
      let ca = 0;
      let cb = 0;
      for (const r of rem) {
        if (a.slot.allowedItemIds.includes(r)) ca++;
        if (b.slot.allowedItemIds.includes(r)) cb++;
      }
      return ca - cb;
    });

    const nextRem = rem.slice();
    nextRem.splice(chosen.idx, 1);

    for (const om of chosen.openMatches) {
      slots[om.path] = chosen.id;
      if (dfs(slots, nextRem)) return true;
      delete slots[om.path];
      if (steps >= MAX_STEPS) break;
    }
    return false;
  };

  dfs({}, pool);
  return pruneOrphanSlots(index, weaponId, bestSlots);
}

export function findConflicts(
  index: WeaponCatalogIndex,
  _weaponId: string,
  slots: Record<string, string>,
  targetPath: string,
  candidateModId: string
): string[] {
  const cand = index.modsById.get(candidateModId);
  if (!cand) return [];
  const targetSlotId = targetPath.split("/").pop() ?? "";
  const candConfItems = new Set(cand.conflictingItemIds);
  const candConfSlots = new Set(cand.conflictingSlotIds);
  const conflicts: string[] = [];

  for (const [path, otherId] of Object.entries(slots)) {
    if (path === targetPath || path.startsWith(`${targetPath}/`)) continue;
    const other = index.modsById.get(otherId);
    if (!other) continue;
    const otherSlotId = path.split("/").pop() ?? "";

    const itemConflict =
      candConfItems.has(otherId) || other.conflictingItemIds.includes(candidateModId);
    const slotConflict =
      candConfSlots.has(otherSlotId) || other.conflictingSlotIds.includes(targetSlotId);

    if (itemConflict || slotConflict) {
      conflicts.push(other.shortName || other.name);
    }
  }
  return Array.from(new Set(conflicts));
}

function translateFireModes(modes: string[]): string {
  const map: Record<string, string> = {
    single: "Одиночный",
    fullauto: "Автомат.",
    burst: "Отсечка",
    doublet: "Дуплет",
    doubleaction: "Самовзвод",
  };
  if (!modes || modes.length === 0) return "Одиночный";
  return modes.map((m) => map[m.toLowerCase()] ?? m).join(" / ");
}


export function computeModRowMetrics(mod: WeaponMod): ModRowMetrics {
  const priceRub = mod.bestPrice?.priceRub ?? null;
  const ergo = Number(mod.ergonomicsModifier || 0);
  const recoil = Number(mod.recoilModifier || 0);
  const accuracy = Number(mod.accuracyModifier || 0);
  const velocity = Number(mod.velocityModifier || 0);
  const loudness = Number(mod.loudness || 0);
  const weight = Number(mod.weight || 0);

  // P1 (0.6.3): «цена за эрго» only makes sense for a positive ergonomics bonus.
  const pricePerErgo =
    priceRub !== null && ergo > 0.001 ? Math.round(priceRub / ergo) : null;
  const pricePerRecoil =
    priceRub !== null && recoil < -0.001
      ? Math.round(priceRub / Math.abs(recoil))
      : null;

  const flatZooms = (mod.zoomLevels ?? [])
    .flat()
    .filter((z) => typeof z === "number" && z > 0);
  const zoomLabel =
    flatZooms.length > 0
      ? flatZooms.length === 1 || Math.min(...flatZooms) === Math.max(...flatZooms)
        ? `${flatZooms[0]}×`
        : `${Math.min(...flatZooms)}–${Math.max(...flatZooms)}×`
      : "";

  return {
    priceRub,
    ergo,
    pricePerErgo,
    recoil,
    pricePerRecoil,
    accuracy,
    velocity,
    loudness,
    weight,
    slotsCount: mod.slots.length,
    sightingRange: mod.sightingRange || 0,
    zoomLabel,
  };
}

/** Ids of the default (stock) preset of a weapon — these parts come with the weapon. */
export function defaultPresetIdsFor(index: WeaponCatalogIndex, weapon: WeaponBase): Set<string> {
  const presetsForW = index.presetsByWeapon.get(weapon.id) ?? [];
  const defPreset =
    (weapon.defaultPresetId ? index.presetsById.get(weapon.defaultPresetId) : undefined) ??
    presetsForW.find((p) => p.isDefault) ??
    presetsForW[0];
  return new Set(defPreset?.itemIds ?? []);
}

const sightIndexCache = new WeakMap<
  WeaponCatalogIndex,
  { ironIds: Set<string>; cats: Map<string, SightCategory | null> }
>();

function sightIndexOf(index: WeaponCatalogIndex) {
  let si = sightIndexCache.get(index);
  if (!si) {
    si = {
      ironIds: collectIronSightIds(index.weaponsById.values(), index.modsById.values()),
      cats: new Map(),
    };
    sightIndexCache.set(index, si);
  }
  return si;
}

/** Sight category of a mod (null = not a sighting device). Cached per catalog index. */
export function getSightCategory(index: WeaponCatalogIndex, mod: WeaponMod): SightCategory | null {
  const si = sightIndexOf(index);
  if (si.cats.has(mod.id)) return si.cats.get(mod.id) ?? null;
  const c = classifySight(mod, si.ironIds);
  si.cats.set(mod.id, c);
  return c;
}

/**
 * Display/budget price of an installed mod for a profile:
 * available → its cheapest available price; unavailable but in the default preset → 0
 * (comes with the weapon); otherwise the (locked) price or 0 if unpriced.
 */
function displayModPrice(
  rp: ResolvedPrice,
  inDefaultPreset: boolean,
  outlier = false
): { price: number; unavailable: boolean; unpriced: boolean } {
  if (rp.available && rp.priceRub && !(outlier && inDefaultPreset)) {
    return { price: rp.priceRub, unavailable: false, unpriced: false };
  }
  if (inDefaultPreset) return { price: 0, unavailable: false, unpriced: false };
  if (rp.priceRub) return { price: rp.priceRub, unavailable: true, unpriced: false };
  return { price: 0, unavailable: false, unpriced: true };
}

export function computeWeaponStats(
  index: WeaponCatalogIndex,
  weaponId: string,
  rawSlots: Record<string, string>,
  ammoId?: string | null,
  profile?: AvailabilityProfile | null
): WeaponComputedStats {
  const weapon = index.weaponsById.get(weaponId);
  if (!weapon) {
    return {
      ergonomics: 0,
      recoilPct: 0,
      recoilVertical: 0,
      recoilHorizontal: 0,
      moa: 0,
      recoilVerticalWeapon: 0,
      recoilHorizontalWeapon: 0,
      moaWeapon: 0,
      accuracyModPct: 0,
      velocityModPct: 0,
      muzzleVelocity: 0,
      loudness: 0,
      weight: 0,
      sightingRange: 0,
      effectiveDistance: 0,
      fireRate: 0,
      fireModesLabel: "",
      totalPrice: 0,
      modsPrice: 0,
      weaponPrice: 0,
      missingPriceCount: 0,
      missingRequiredSlots: 0,
      unavailableCount: 0,
    };
  }

  const slots = pruneOrphanSlots(index, weaponId, rawSlots);
  const tree = collectSlotTree(index, weaponId, slots);
  const missingRequiredSlots = tree.filter((n) => n.missingRequired).length;
  const defIds = profile ? defaultPresetIdsFor(index, weapon) : null;

  let ergoDelta = 0;
  let recoilPct = 0;
  let accModPct = 0;
  let velModPct = 0;
  let loudness = 0;
  let barrelCoi = 0;
  let modsWeight = 0;
  let sightingRange = weapon.sightingRange || 0;
  let modsPrice = 0;
  let unavailableCount = 0;
  const weaponRp = profile ? resolveWeaponPrice(weapon, profile) : null;
  let missingPriceCount = (profile ? weaponRp?.priceRub : weapon.bestPrice) ? 0 : 1;

  for (const node of tree) {
    const m = node.installedMod;
    if (!m) continue;
    ergoDelta += m.ergonomicsModifier || 0;
    recoilPct += m.recoilModifier || 0;
    accModPct += m.accuracyModifier || 0;
    velModPct += m.velocityModifier || 0;
    loudness += m.loudness || 0;
    barrelCoi += m.centerOfImpact || 0;
    modsWeight += m.weight || 0;
    if ((m.sightingRange || 0) > sightingRange) {
      sightingRange = m.sightingRange;
    }
    if (profile && defIds) {
      const rp = resolveModPrice(m, profile);
      const inDef = defIds.has(m.id);
      const outlier =
        inDef &&
        rp.source === "flea" &&
        isFleaPriceOutlier(rp, outlierAlternativePrices(index, node.slot, m, profile));
      const d = displayModPrice(rp, inDef, outlier);
      modsPrice += d.price;
      if (d.unavailable) unavailableCount += 1;
      if (d.unpriced) missingPriceCount += 1;
    } else if (m.bestPrice?.priceRub) {
      modsPrice += m.bestPrice.priceRub;
    } else {
      missingPriceCount += 1;
    }
  }

  const ammo =
    (ammoId ? index.ammosById.get(ammoId) : undefined) ??
    (weapon.defaultAmmoId ? index.ammosById.get(weapon.defaultAmmoId) : undefined) ??
    null;

  const ammoRecoilMod = ammo?.recoilModifier ?? 0;
  const ammoAccMod = ammo?.accuracyModifier ?? 0;
  const modRecoilFactor = Math.max(0.05, 1 + recoilPct / 100);
  const ammoRecoilFactor = Math.max(0.1, 1 + ammoRecoilMod / 100);
  const totalRecoilFactor = Math.max(0.05, modRecoilFactor * ammoRecoilFactor);

  const ergonomics = Math.round(Math.max(0, Math.min(100, weapon.ergonomics + ergoDelta)) * 10) / 10;
  const recoilVertical = Math.max(1, Math.round(weapon.recoilVertical * totalRecoilFactor));
  const recoilHorizontal = Math.max(1, Math.round(weapon.recoilHorizontal * totalRecoilFactor));
  const recoilVerticalWeapon = Math.max(1, Math.round(weapon.recoilVertical * modRecoilFactor));
  const recoilHorizontalWeapon = Math.max(1, Math.round(weapon.recoilHorizontal * modRecoilFactor));

  const coi = Math.max(0.001, (weapon.centerOfImpact || 0) + barrelCoi);
  const modAccFactor = Math.max(0.1, 1 - accModPct / 100);
  const ammoAccFactor =
    ammoAccMod >= 0 ? 1 / (1 + ammoAccMod / 100) : 1 + Math.abs(ammoAccMod) / 100;
  const moaBase = ((coi * 100) / 2.9089) * modAccFactor;
  const moa = Math.round(moaBase * ammoAccFactor * 100) / 100;
  const moaWeapon = Math.round(moaBase * 100) / 100;

  const baseSpeed = ammo?.initialSpeed && ammo.initialSpeed > 0 ? ammo.initialSpeed : 580;
  const muzzleVelocity = Math.round(baseSpeed * (1 + velModPct / 100));
  const weight = Math.round((weapon.weight + modsWeight) * 1000) / 1000;
  const weaponPrice = profile ? weaponRp?.priceRub ?? 0 : weapon.bestPrice?.priceRub ?? 0;

  return {
    ergonomics,
    recoilPct: Math.round(recoilPct * 10) / 10,
    recoilVertical,
    recoilHorizontal,
    moa,
    recoilVerticalWeapon,
    recoilHorizontalWeapon,
    moaWeapon,
    accuracyModPct: Math.round(accModPct * 10) / 10,
    velocityModPct: Math.round(velModPct * 10) / 10,
    muzzleVelocity,
    loudness: Math.round(loudness * 10) / 10,
    weight,
    sightingRange: Math.round(sightingRange),
    effectiveDistance: weapon.effectiveDistance || 0,
    fireRate: weapon.fireRate || 600,
    fireModesLabel: translateFireModes(weapon.fireModes),
    totalPrice: weaponPrice + modsPrice,
    modsPrice,
    weaponPrice,
    missingPriceCount,
    missingRequiredSlots,
    unavailableCount,
  };
}

// ---------------------------------------------------------------------------
// Auto-builder (v0.6.3)
// ---------------------------------------------------------------------------

interface BuildContext {
  index: WeaponCatalogIndex;
  weapon: WeaponBase;
  practical: boolean;
  sightMode: SightMode;
  profile: AvailabilityProfile | null;
  allowExpensive: boolean;
  skipEmptyMounts: boolean;
  defaultPresetIds: Set<string>;
  hasMagSlot: boolean;
  magMinCap: number | null;
  priceCache: Map<string, ResolvedPrice>;
  costCache: Map<string, number | null>;
  candCache: Map<WeaponSlotDef, SlotCandidate[]>;
}

function priceOf(ctx: BuildContext, mod: WeaponMod): ResolvedPrice {
  let rp = ctx.priceCache.get(mod.id);
  if (!rp) {
    rp = resolveModPrice(mod, ctx.profile);
    ctx.priceCache.set(mod.id, rp);
  }
  return rp;
}

/** Minimum number of same-kind alternatives in a slot before the catalog-wide fallback is used. */
export const MIN_SLOT_ALTERNATIVES = 3;

class RecentEntries<V> extends Map<string, V> {
  constructor(private readonly limit: number) { super(); }
  override get(key: string): V | undefined {
    const value = super.get(key);
    if (value !== undefined) { super.delete(key); super.set(key, value); }
    return value;
  }
  override set(key: string, value: V): this {
    super.delete(key);
    super.set(key, value);
    if (this.size > this.limit) super.delete(this.keys().next().value!);
    return this;
  }
}

const outlierBaseCache = new WeakMap<WeaponCatalogIndex, Map<string, Array<[string, number]>>>();

function slotTypeKey(sl: WeaponSlotDef): string {
  return sl.nameId.replace(/_\d+$/, "").replace(/^mod_pistolgrip$/, "mod_pistol_grip");
}

/**
 * Prices used as «alternatives of the slot» for the flea outlier rule:
 * other mods of the same kind in this slot; if there are fewer than MIN_SLOT_ALTERNATIVES of them,
 * all mods of the same kind that fit ANY slot of the same type in the catalog (e.g. every mod_handguard).
 * Prices are cheapest available prices for the profile.
 */
export function outlierAlternativePrices(
  index: WeaponCatalogIndex,
  sl: WeaponSlotDef,
  mod: WeaponMod,
  profile: AvailabilityProfile | null
): number[] {
  const kind = modKind(mod);
  let byKey = outlierBaseCache.get(index);
  if (!byKey) {
    byKey = new RecentEntries(256);
    outlierBaseCache.set(index, byKey);
  }
  const pk = JSON.stringify(profile ?? null);
  const slotKey = `s|${sl.id}|${kind}|${pk}`;
  let list = byKey.get(slotKey);
  if (!list) {
    list = [];
    for (const id of sl.allowedItemIds) {
      const m = index.modsById.get(id);
      if (!m || modKind(m) !== kind) continue;
      const rp = resolveModPrice(m, profile);
      if (rp.available && rp.priceRub) list.push([id, rp.priceRub]);
    }
    byKey.set(slotKey, list);
  }
  let own = list.filter(([id]) => id !== mod.id);
  if (own.length >= MIN_SLOT_ALTERNATIVES) return own.map(([, p]) => p);
  const typeKey = `t|${slotTypeKey(sl)}|${kind}|${pk}`;
  let glob = byKey.get(typeKey);
  if (!glob) {
    const ids = new Set<string>();
    const want = slotTypeKey(sl);
    const visit = (slots: WeaponSlotDef[]) => {
      for (const s of slots) if (slotTypeKey(s) === want) for (const id of s.allowedItemIds) ids.add(id);
    };
    for (const w of index.weaponsById.values()) visit(w.slots);
    for (const m of index.modsById.values()) visit(m.slots);
    glob = [];
    for (const id of ids) {
      const m = index.modsById.get(id);
      if (!m || modKind(m) !== kind) continue;
      const rp = resolveModPrice(m, profile);
      if (rp.available && rp.priceRub) glob.push([id, rp.priceRub]);
    }
    byKey.set(typeKey, glob);
  }
  own = glob.filter(([id]) => id !== mod.id);
  return own.map(([, p]) => p);
}

/**
 * ₽ cost of putting `mod` into `sl`, or null when the mod may not be used:
 *  - priced & available for the profile → price (flea-only outliers > 5× slot median → null);
 *  - default-preset part that is unpriced / locked for the profile / a flea price outlier → 0
 *    («в комплекте штатного пресета»: the preset price ≈ base + normal part prices in tarkov.dev data);
 *  - otherwise → null (0.6.3: unpriced/unavailable mods are forbidden, no 250k «penalty»).
 */
function costOf(ctx: BuildContext, sl: WeaponSlotDef, mod: WeaponMod): number | null {
  const key = `${sl.id}|${mod.id}`;
  if (ctx.costCache.has(key)) return ctx.costCache.get(key)!;
  const rp = priceOf(ctx, mod);
  const inDef = ctx.defaultPresetIds.has(mod.id);
  let cost: number | null;
  if (rp.available && rp.priceRub) {
    cost = rp.priceRub;
    if (
      rp.source === "flea" &&
      (inDef || !ctx.allowExpensive) &&
      isFleaPriceOutlier(rp, outlierAlternativePrices(ctx.index, sl, mod, ctx.profile))
    ) {
      // Stock parts with a bogus flea price come with the default preset; others are excluded.
      cost = inDef ? 0 : null;
    }
  } else {
    cost = inDef ? 0 : null;
  }
  ctx.costCache.set(key, cost);
  return cost;
}

function createBuildContext(
  index: WeaponCatalogIndex,
  weapon: WeaponBase,
  options?: AutoBuildOptions
): BuildContext {
  const ctx: BuildContext = {
    index,
    weapon,
    practical: options?.practical ?? true,
    sightMode: options?.sightMode ?? "collimator",
    profile: options?.availability ?? null,
    allowExpensive: options?.allowExpensive ?? false,
    skipEmptyMounts: options?.skipEmptyMounts ?? true,
    defaultPresetIds: defaultPresetIdsFor(index, weapon),
    hasMagSlot: weapon.slots.some(isMagazineSlot),
    magMinCap: null,
    priceCache: new Map(),
    costCache: new Map(),
    candCache: new Map(),
  };
  ctx.magMinCap = computeMagazineMinCapacity(ctx);
  return ctx;
}

/** Capacity of the magazine in the default preset (stock magazine), if any. */
function stockMagazineCapacity(ctx: BuildContext): number | null {
  const magSlot = ctx.weapon.slots.find(isMagazineSlot);
  if (!magSlot) return null;
  let best: number | null = null;
  for (const id of magSlot.allowedItemIds) {
    if (!ctx.defaultPresetIds.has(id)) continue;
    const cap = ctx.index.modsById.get(id)?.capacity;
    if (cap && cap > 0) best = Math.max(best ?? 0, cap);
  }
  return best;
}

function computeMagazineMinCapacity(ctx: BuildContext): number | null {
  const magSlot = ctx.weapon.slots.find(isMagazineSlot);
  if (!magSlot) return null;
  const caps: number[] = [];
  for (const id of magSlot.allowedItemIds) {
    const m = ctx.index.modsById.get(id);
    if (!m || !(m.capacity && m.capacity > 0)) continue;
    if (costOf(ctx, magSlot, m) === null) continue;
    caps.push(m.capacity);
  }
  return resolveMagazineMinCapacity(ctx.weapon, caps, stockMagazineCapacity(ctx));
}

/** Public helper for UI/validator: the min magazine capacity the auto-builder enforces. */
export function magazineMinCapacityFor(
  index: WeaponCatalogIndex,
  weaponId: string,
  options?: AutoBuildOptions
): number | null {
  const weapon = index.weaponsById.get(weaponId);
  if (!weapon) return null;
  return createBuildContext(index, weapon, options).magMinCap;
}

interface SubtreeResult {
  feasible: boolean;
  score: number;
  recoil: number;
  ergo: number;
  cost: number;
  /** slotId -> chosen modId (null = left empty) */
  choice: Record<string, string | null>;
  /** slotId -> chosen child subtree result */
  children: Record<string, SubtreeResult>;
  hitStack: boolean;
  /** At least one slot of this subtree is filled. */
  filled: boolean;
  /** At least one non-mount-like (functional) mod is installed in this subtree. */
  hasFunctional: boolean;
}

/**
 * Sight-state DP. A subtree result is kept per state s = p·2 + q where
 *   p ∈ {0,1} — number of PRIMARY sights (collimator / optic / thermal; iron sights are not primary),
 *              at most one primary sight per build (no «two collimators» builds);
 *   q ∈ {0,1} — the sight requirement is satisfied inside the subtree.
 */
type StateResults = [SubtreeResult | null, SubtreeResult | null, SubtreeResult | null, SubtreeResult | null];

interface DualResult {
  states: StateResults;
  hitStack: boolean;
}

interface OptimizeParams {
  goal: AutoBuildGoal;
  /** ₽ penalty weight used by budget mode (Lagrange multiplier). */
  lambda: number;
  /** Ergonomics weight multiplier (< 1 is used to explore builds when the 100 cap binds). */
  ergoWeight: number;
  bannedItems: Set<string>;
  bannedSlotIds: Set<string>;
  ctx: BuildContext;
  /** Sight categories that may be installed in optional slots. */
  allowedSights: Set<SightCategory>;
  /** ≥1 sight of these categories is required (null = no requirement). */
  sightReq: Set<SightCategory> | null;
}

interface WeaponOptimizeOutput {
  feasible: boolean;
  slots: Record<string, string>;
  result: SubtreeResult;
  slotDefByPath: Map<string, WeaponSlotDef>;
}

type BuildConflict =
  | { type: "slot"; modPath: string; modId: string; slotId: string }
  | { type: "item"; pa: string; ida: string; pb: string; idb: string };

const MAX_SUBTREE_DEPTH = 9;

function emptySubtree(): SubtreeResult {
  return {
    feasible: true,
    score: 0,
    recoil: 0,
    ergo: 0,
    cost: 0,
    choice: {},
    children: {},
    hitStack: false,
    filled: false,
    hasFunctional: false,
  };
}

function infeasibleSubtree(hitStack = false): SubtreeResult {
  return {
    feasible: false,
    score: -Infinity,
    recoil: 0,
    ergo: 0,
    cost: 0,
    choice: {},
    children: {},
    hitStack,
    filled: false,
    hasFunctional: false,
  };
}

function infeasibleDual(hitStack: boolean): DualResult {
  return { states: [null, null, null, null], hitStack };
}

/** Linear DP score (additive over slots). The true objective with min(100, ergo) is applied on finished builds. */
function scoreOf(
  goal: AutoBuildGoal,
  recoil: number,
  ergo: number,
  cost: number,
  lambda: number,
  ergoWeight = 1
): number {
  const e = ergo * ergoWeight;
  switch (goal) {
    case "min_recoil":
      // Recoil strictly dominates even on 0.1% differences; ergonomics breaks ties (~5 000 ₽ per +1 ergo); price is last.
      return -recoil * 100000 + e * 10 - cost * 0.002;
    case "max_ergo":
      return e * 100000 - recoil * 10 - cost * 0.002;
    case "budget":
      return (-recoil * 2.2 + e) * 1000 - cost * lambda - cost * 0.000001;
    default:
      return (-recoil * 2.8 + e) * 1000 - cost * 0.015;
  }
}

function isSlotAllowed(sl: WeaponSlotDef, ctx: BuildContext): boolean {
  if (!ctx.practical || sl.required) return true;
  // UBGL / launchers are never part of a practical build. Scope slots are NOT excluded any more
  // (0.6.2 closed mod_scope entirely, which removed every collimator and most rails).
  return sl.nameId !== "mod_launcher";
}

function isSlotRequired(sl: WeaponSlotDef, ctx: BuildContext, depth: number): boolean {
  if (sl.required) return true;
  // Magazine is mandatory for every firearm that has a magazine slot (data has required=false).
  return depth === 0 && ctx.hasMagSlot && isMagazineSlot(sl);
}

/** Precomputed usable candidate of a slot (price/availability/outlier/magazine rules applied once). */
interface SlotCandidate {
  id: string;
  mod: WeaponMod;
  cost: number;
  cat: SightCategory | null;
  primary: boolean;
  mountLike: boolean;
}

function slotCandidates(ctx: BuildContext, sl: WeaponSlotDef): SlotCandidate[] {
  let list = ctx.candCache.get(sl);
  if (list) return list;
  list = [];
  const magCap = isMagazineSlot(sl) ? ctx.magMinCap : null;
  for (const id of sl.allowedItemIds) {
    const mod = ctx.index.modsById.get(id);
    if (!mod) continue;
    if (magCap !== null && !(mod.capacity && mod.capacity >= magCap)) continue;
    const cost = costOf(ctx, sl, mod);
    if (cost === null) continue;
    const cat = getSightCategory(ctx.index, mod);
    list.push({ id, mod, cost, cat, primary: cat !== null && cat !== "iron", mountLike: isMountLike(mod) });
  }
  ctx.candCache.set(sl, list);
  return list;
}

function isModAllowed(sl: WeaponSlotDef, cm: WeaponMod, params: OptimizeParams): boolean {
  const ctx = params.ctx;
  if (isMagazineSlot(sl) && ctx.magMinCap !== null) {
    if (!(cm.capacity && cm.capacity >= ctx.magMinCap)) return false;
  }
  if (sl.required) return true;
  const cat = getSightCategory(ctx.index, cm);
  if (cat !== null && !params.allowedSights.has(cat)) return false;
  return true;
}

function isQualifyingSight(cm: WeaponMod, params: OptimizeParams): boolean {
  if (!params.sightReq) return false;
  const cat = getSightCategory(params.ctx.index, cm);
  return cat !== null && params.sightReq.has(cat);
}

export function isPrimarySight(index: WeaponCatalogIndex, cm: WeaponMod): boolean {
  const cat = getSightCategory(index, cm);
  return cat !== null && cat !== "iron";
}

interface SlotOption {
  id: string;
  sub: SubtreeResult;
  recoil: number;
  ergo: number;
  cost: number;
  score: number;
  hasFunctional: boolean;
}

function addSlotOption(base: SubtreeResult, slotId: string, opt: SlotOption | null, params: OptimizeParams): SubtreeResult {
  const r: SubtreeResult = {
    feasible: true,
    score: 0,
    recoil: base.recoil,
    ergo: base.ergo,
    cost: base.cost,
    choice: { ...base.choice, [slotId]: opt ? opt.id : null },
    children: opt ? { ...base.children, [slotId]: opt.sub } : base.children,
    hitStack: base.hitStack,
    filled: base.filled || Boolean(opt),
    hasFunctional: base.hasFunctional || Boolean(opt?.hasFunctional),
  };
  if (opt) {
    r.recoil += opt.recoil;
    r.ergo += opt.ergo;
    r.cost += opt.cost;
  }
  r.score = scoreOf(params.goal, r.recoil, r.ergo, r.cost, params.lambda, params.ergoWeight);
  return r;
}

/**
 * Recursively optimizes a list of slots with feasibility checks and banned items/slots.
 * Every candidate is evaluated together with the best possible subtree it unlocks, so 0-stat
 * adapters, rails, gas blocks, and multi-stage muzzle adapters are chosen when they unlock better children.
 * The sight state (see StateResults) enforces «≥1 required sight» and «≤1 primary sight» exactly.
 */
function optimizeSlots(
  slotDefs: WeaponSlotDef[],
  params: OptimizeParams,
  memo: Map<string, DualResult>,
  stack: Set<string>,
  depth: number
): DualResult {
  const ctx = params.ctx;
  const req = params.sightReq;
  let hitStack = false;
  let cur: StateResults = [emptySubtree(), null, null, null];

  for (const sl of slotDefs) {
    if (!isSlotAllowed(sl, ctx) || (params.bannedSlotIds.has(sl.id) && !isSlotRequired(sl, ctx, depth))) {
      for (let s = 0; s < 4; s++) {
        const c = cur[s];
        if (c) c.choice[sl.id] = null;
      }
      continue;
    }
    const required = isSlotRequired(sl, ctx, depth);
    if (params.bannedSlotIds.has(sl.id)) return infeasibleDual(hitStack);

    // Best option per resulting state contributed by this slot.
    const best: Array<SlotOption | null> = [null, null, null, null];
    for (const cand of slotCandidates(ctx, sl)) {
      const cid = cand.id;
      if (params.bannedItems.has(cid)) continue;
      if (stack.has(cid)) {
        hitStack = true;
        continue;
      }
      if (!sl.required && cand.cat !== null && !params.allowedSights.has(cand.cat)) continue;
      const cm = cand.mod;
      const sub = evaluateMod(cm, params, memo, stack, depth + 1);
      if (sub.hitStack) hitStack = true;
      const pOwn = cand.primary ? 1 : 0;
      const qOwn = req !== null && cand.cat !== null && req.has(cand.cat) ? 1 : 0;
      const baseRecoil = cm.recoilModifier || 0;
      const baseErgo = cm.ergonomicsModifier || 0;
      for (let ss = 0; ss < 4; ss++) {
        const subRes = sub.states[ss];
        if (!subRes) continue;
        const p = pOwn + (ss >> 1);
        if (p > 1) continue;
        if (
          ss === 0 &&
          ctx.skipEmptyMounts &&
          !required &&
          cand.mountLike &&
          !subRes.hasFunctional &&
          isMountSlot(sl)
        ) {
          continue; // empty rail/mount (even with child mount/ring adapters) only for its own ergo bonus
        }
        const hasFunctional = !cand.mountLike || subRes.hasFunctional;
        const q = qOwn | (ss & 1);
        const s = p * 2 + q;
        const recoil = baseRecoil + subRes.recoil;
        const ergo = baseErgo + subRes.ergo;
        const cost = cand.cost + subRes.cost;
        const score = scoreOf(params.goal, recoil, ergo, cost, params.lambda, params.ergoWeight);
        const b = best[s];
        if (!b || score > b.score) best[s] = { id: cid, sub: subRes, recoil, ergo, cost, score, hasFunctional };
      }
    }

    const next: StateResults = [null, null, null, null];
    for (let s1 = 0; s1 < 4; s1++) {
      const base = cur[s1];
      if (!base) continue;
      if (!required) {
        // keep the slot empty
        const k = next[s1];
        if (!k || base.score > k.score) next[s1] = addSlotOption(base, sl.id, null, params);
      }
      for (let s2 = 0; s2 < 4; s2++) {
        const opt = best[s2];
        if (!opt) continue;
        const p = (s1 >> 1) + (s2 >> 1);
        if (p > 1) continue;
        const s = p * 2 + ((s1 & 1) | (s2 & 1));
        const score = base.score + opt.score;
        const k = next[s];
        if (!k || score > k.score + 1e-9) next[s] = addSlotOption(base, sl.id, opt, params);
      }
    }
    if (!next.some(Boolean)) return infeasibleDual(hitStack);
    cur = next;
  }
  for (const r of cur) if (r) r.hitStack = hitStack;
  return { states: cur, hitStack };
}

function evaluateMod(
  mod: WeaponMod,
  params: OptimizeParams,
  memo: Map<string, DualResult>,
  stack: Set<string>,
  depth: number
): DualResult {
  if (mod.slots.length === 0 || depth > MAX_SUBTREE_DEPTH) {
    return { states: [emptySubtree(), null, null, null], hitStack: false };
  }
  const cached = memo.get(mod.id);
  if (cached) return cached;
  stack.add(mod.id);
  const r = optimizeSlots(mod.slots, params, memo, stack, depth);
  stack.delete(mod.id);
  if (!r.hitStack) {
    memo.set(mod.id, r);
  }
  return r;
}

function pickRootState(dual: DualResult, needSight: boolean): SubtreeResult | null {
  let best: SubtreeResult | null = null;
  for (let s = 0; s < 4; s++) {
    if (needSight && (s & 1) === 0) continue;
    const r = dual.states[s];
    if (r && (!best || r.score > best.score)) best = r;
  }
  return best;
}

function optimizeWeapon(params: OptimizeParams): WeaponOptimizeOutput {
  const { index, weapon } = params.ctx;
  const memo = new Map<string, DualResult>();
  const rootDual = optimizeSlots(weapon.slots, params, memo, new Set(), 0);
  const root = pickRootState(rootDual, params.sightReq !== null);
  if (!root || !root.feasible) {
    return {
      feasible: false,
      slots: {},
      result: root ?? infeasibleSubtree(),
      slotDefByPath: new Map(),
    };
  }

  const slots: Record<string, string> = {};
  const slotDefByPath = new Map<string, WeaponSlotDef>();

  const expand = (
    slotDefs: WeaponSlotDef[],
    nodeRes: SubtreeResult,
    prefix: string,
    stack: Set<string>
  ) => {
    for (const sl of slotDefs) {
      const modId = nodeRes.choice[sl.id];
      if (!modId) continue;
      const path = prefix ? `${prefix}/${sl.id}` : sl.id;
      slots[path] = modId;
      slotDefByPath.set(path, sl);
      const cm = index.modsById.get(modId);
      const sub = nodeRes.children[sl.id];
      if (cm && sub && !stack.has(modId)) {
        stack.add(modId);
        expand(cm.slots, sub, path, stack);
        stack.delete(modId);
      }
    }
  };
  expand(weapon.slots, root, "", new Set());
  return {
    feasible: true,
    slots: pruneOrphanSlots(index, weapon.id, slots),
    result: root,
    slotDefByPath,
  };
}

/** Returns all conflicting pairs (modIds) inside a finished build. */
export function listBuildConflicts(
  index: WeaponCatalogIndex,
  slots: Record<string, string>
): Array<[string, string]> {
  const entries = Object.entries(slots);
  const pairs: Array<[string, string]> = [];
  for (let i = 0; i < entries.length; i++) {
    const [pa, ida] = entries[i];
    const a = index.modsById.get(ida);
    if (!a) continue;
    const slotA = pa.split("/").pop() ?? "";
    const confA = index.symConfItems.get(ida);
    for (let j = i + 1; j < entries.length; j++) {
      const [pb, idb] = entries[j];
      if (pb.startsWith(`${pa}/`) || pa.startsWith(`${pb}/`)) continue;
      const b = index.modsById.get(idb);
      if (!b) continue;
      const slotB = pb.split("/").pop() ?? "";
      const conflict =
        Boolean(confA?.has(idb)) ||
        a.conflictingSlotIds.includes(slotB) ||
        b.conflictingSlotIds.includes(slotA);
      if (conflict) pairs.push([ida, idb]);
    }
  }
  return pairs;
}

function findBestConflict(
  index: WeaponCatalogIndex,
  slots: Record<string, string>
): BuildConflict | null {
  const entries = Object.entries(slots);
  const degree = new Map<string, number>();
  const list: BuildConflict[] = [];

  for (let i = 0; i < entries.length; i++) {
    const [pa, ida] = entries[i];
    const a = index.modsById.get(ida);
    if (!a) continue;
    const slotA = pa.split("/").pop() ?? "";
    const confA = index.symConfItems.get(ida);
    for (let j = i + 1; j < entries.length; j++) {
      const [pb, idb] = entries[j];
      if (pb.startsWith(`${pa}/`) || pa.startsWith(`${pb}/`)) continue;
      const b = index.modsById.get(idb);
      if (!b) continue;
      const slotB = pb.split("/").pop() ?? "";
      if (a.conflictingSlotIds.includes(slotB)) {
        list.push({ type: "slot", modPath: pa, modId: ida, slotId: slotB });
        continue;
      }
      if (b.conflictingSlotIds.includes(slotA)) {
        list.push({ type: "slot", modPath: pb, modId: idb, slotId: slotA });
        continue;
      }
      if (confA?.has(idb)) {
        degree.set(ida, (degree.get(ida) ?? 0) + 1);
        degree.set(idb, (degree.get(idb) ?? 0) + 1);
        list.push({ type: "item", pa, ida, pb, idb });
      }
    }
  }

  if (list.length === 0) return null;
  list.sort((x, y) => {
    const wx =
      x.type === "slot"
        ? 1e9
        : Math.max(degree.get(x.ida) ?? 0, degree.get(x.idb) ?? 0) * 1000 +
          Math.max(
            index.symConfItems.get(x.ida)?.size ?? 0,
            index.symConfItems.get(x.idb)?.size ?? 0
          );
    const wy =
      y.type === "slot"
        ? 1e9
        : Math.max(degree.get(y.ida) ?? 0, degree.get(y.idb) ?? 0) * 1000 +
          Math.max(
            index.symConfItems.get(y.ida)?.size ?? 0,
            index.symConfItems.get(y.idb)?.size ?? 0
          );
    return wy - wx;
  });
  return list[0];
}

function intersectConflictSets(
  symConfItems: Map<string, Set<string>>,
  ids: string[]
): string[] {
  if (ids.length === 0) return [];
  const first = symConfItems.get(ids[0]);
  if (!first || first.size === 0) return [];
  const out: string[] = [];
  for (const cand of first) {
    let ok = true;
    for (let i = 1; i < ids.length; i++) {
      if (!symConfItems.get(ids[i])?.has(cand)) {
        ok = false;
        break;
      }
    }
    if (ok) out.push(cand);
  }
  return out;
}

function computeSplit(
  index: WeaponCatalogIndex,
  conf: BuildConflict,
  sol: WeaponOptimizeOutput,
  bannedItems: Set<string>,
  bannedSlotIds: Set<string>
): Array<[Set<string>, Set<string>]> {
  if (conf.type === "slot") {
    const slDef = sol.slotDefByPath.get(conf.modPath);
    const b1Items = new Set(bannedItems);
    if (slDef) {
      for (const x of slDef.allowedItemIds) {
        if (index.modsById.get(x)?.conflictingSlotIds.includes(conf.slotId)) {
          b1Items.add(x);
        }
      }
    } else {
      b1Items.add(conf.modId);
    }
    const b2Slots = new Set(bannedSlotIds).add(conf.slotId);
    return [
      [b1Items, new Set(bannedSlotIds)],
      [new Set(bannedItems), b2Slots],
    ];
  }

  const { pa, ida, pb, idb } = conf;
  const slA = sol.slotDefByPath.get(pa);
  const slB = sol.slotDefByPath.get(pb);
  const itemsA = (slA ? slA.allowedItemIds : [ida]).filter((x) => !bannedItems.has(x));
  const itemsB = (slB ? slB.allowedItemIds : [idb]).filter((y) => !bannedItems.has(y));

  const confB = index.symConfItems.get(idb);
  const u1 = itemsA.filter((x) => confB?.has(x));
  if (!u1.includes(ida)) u1.push(ida);
  const v1 = intersectConflictSets(index.symConfItems, u1);
  if (!v1.includes(idb)) v1.push(idb);

  const confA = index.symConfItems.get(ida);
  const v2 = itemsB.filter((y) => confA?.has(y));
  if (!v2.includes(idb)) v2.push(idb);
  const u2 = intersectConflictSets(index.symConfItems, v2);
  if (!u2.includes(ida)) u2.push(ida);

  const cands: Array<[string[], string[]]> = [
    [u1, v1],
    [u2, v2],
    [[ida], Array.from(confA ?? [idb])],
    [Array.from(confB ?? [ida]), [idb]],
  ];
  cands.sort((p, q) => {
    const sp = p[0].length + p[1].length + Math.min(p[0].length, p[1].length) * 2;
    const sq = q[0].length + q[1].length + Math.min(q[0].length, q[1].length) * 2;
    return sq - sp;
  });
  const [uBest, vBest] = cands[0];

  const b1Items = new Set(bannedItems);
  for (const x of uBest) b1Items.add(x);
  const b2Items = new Set(bannedItems);
  for (const y of vBest) b2Items.add(y);

  return [
    [b1Items, new Set(bannedSlotIds)],
    [b2Items, new Set(bannedSlotIds)],
  ];
}


function solveBnB(
  base: OptimizeParams,
  maxExpansions = 80
): { slots: Record<string, string>; score: number; feasible: boolean } {
  const { index } = base.ctx;
  const withBans = (bannedItems: Set<string>, bannedSlotIds: Set<string>): OptimizeParams => ({
    ...base,
    bannedItems,
    bannedSlotIds,
  });
  const root = optimizeWeapon(withBans(new Set(), new Set()));
  if (!root.feasible) return { slots: {}, score: -Infinity, feasible: false };

  interface BnBNode {
    sol: WeaponOptimizeOutput;
    bannedItems: Set<string>;
    bannedSlotIds: Set<string>;
  }

  const queue: BnBNode[] = [
    { sol: root, bannedItems: new Set(), bannedSlotIds: new Set() },
  ];
  let expansions = 0;

  while (queue.length > 0 && expansions < maxExpansions) {
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i].sol.result.score > queue[bestIdx].sol.result.score) {
        bestIdx = i;
      }
    }
    const node = queue.splice(bestIdx, 1)[0];
    const conf = findBestConflict(index, node.sol.slots);
    if (!conf) {
      return { slots: node.sol.slots, score: node.sol.result.score, feasible: true };
    }
    expansions++;

    for (const [bi, bs] of computeSplit(
      index,
      conf,
      node.sol,
      node.bannedItems,
      node.bannedSlotIds
    )) {
      const childSol = optimizeWeapon(withBans(bi, bs));
      if (childSol.feasible) {
        queue.push({ sol: childSol, bannedItems: bi, bannedSlotIds: bs });
      }
    }
  }

  // Fallback if expansion cap hit: greedy biclique elimination from best remaining node
  let cur: BnBNode | undefined = queue[0];
  if (!cur) return { slots: {}, score: -Infinity, feasible: false };
  for (let i = 0; i < 40; i++) {
    const conf = findBestConflict(index, cur.sol.slots);
    if (!conf) return { slots: cur.sol.slots, score: cur.sol.result.score, feasible: true };
    const [[b1i, b1s], [b2i, b2s]] = computeSplit(
      index,
      conf,
      cur.sol,
      cur.bannedItems,
      cur.bannedSlotIds
    );
    const s1 = optimizeWeapon(withBans(b1i, b1s));
    const s2 = optimizeWeapon(withBans(b2i, b2s));
    if (s1.feasible && (!s2.feasible || s1.result.score >= s2.result.score)) {
      cur = { sol: s1, bannedItems: b1i, bannedSlotIds: b1s };
    } else if (s2.feasible) {
      cur = { sol: s2, bannedItems: b2i, bannedSlotIds: b2s };
    } else {
      break;
    }
  }
  // Could not reach a conflict-free build: report infeasible instead of returning conflicts.
  const left = findBestConflict(index, cur.sol.slots);
  if (left) return { slots: {}, score: -Infinity, feasible: false };
  return { slots: cur.sol.slots, score: cur.sol.result.score, feasible: true };
}

interface BuildMeasure {
  recoil: number;
  rawErgo: number;
  cost: number;
}

function slotDefsByPath(index: WeaponCatalogIndex, weaponId: string, slots: Record<string, string>) {
  const map = new Map<string, WeaponSlotDef>();
  for (const n of collectSlotTree(index, weaponId, slots)) map.set(n.path, n.slot);
  return map;
}

function measureBuild(ctx: BuildContext, slots: Record<string, string>): BuildMeasure {
  const defs = slotDefsByPath(ctx.index, ctx.weapon.id, slots);
  let recoil = 0;
  let ergo = ctx.weapon.ergonomics;
  let cost = resolveWeaponPrice(ctx.weapon, ctx.profile).priceRub ?? 0;
  for (const [path, id] of Object.entries(slots)) {
    const m = ctx.index.modsById.get(id);
    if (!m) continue;
    recoil += m.recoilModifier || 0;
    ergo += m.ergonomicsModifier || 0;
    const sl = defs.get(path);
    const c = sl ? costOf(ctx, sl, m) : null;
    cost += c ?? (priceOf(ctx, m).priceRub ?? 0);
  }
  return { recoil, rawErgo: ergo, cost };
}

function countQualifyingSights(
  ctx: BuildContext,
  slots: Record<string, string>,
  req: Set<SightCategory> | null
): number {
  if (!req) return 0;
  let n = 0;
  for (const id of Object.values(slots)) {
    const m = ctx.index.modsById.get(id);
    const c = m ? getSightCategory(ctx.index, m) : null;
    if (c && req.has(c)) n++;
  }
  return n;
}

function countPrimarySights(ctx: BuildContext, slots: Record<string, string>): number {
  let n = 0;
  for (const id of Object.values(slots)) {
    const m = ctx.index.modsById.get(id);
    if (m && isPrimarySight(ctx.index, m)) n++;
  }
  return n;
}

/** Iron-sight half of a front/rear pair: "mod_sight_front" | "mod_sight_rear" | null. */
function ironSightSide(index: WeaponCatalogIndex, sl: WeaponSlotDef, mod: WeaponMod): "front" | "rear" | null {
  if (getSightCategory(index, mod) !== "iron") return null;
  if (sl.nameId.startsWith("mod_sight_front")) return "front";
  if (sl.nameId.startsWith("mod_sight_rear")) return "rear";
  return null;
}

/**
 * Paths of iron sights that form a complete rear+front pair in an iron-only build (v0.6.3 fix #1).
 * trimOverCapErgo must never break such a pair (it used to drop one half when rawErgo > 100).
 */
function protectedIronPairPaths(ctx: BuildContext, slots: Record<string, string>): Set<string> {
  const out = new Set<string>();
  const tree = collectSlotTree(ctx.index, ctx.weapon.id, slots);
  const fronts: string[] = [];
  const rears: string[] = [];
  for (const n of tree) {
    const m = n.installedMod;
    if (!m) continue;
    const cat = getSightCategory(ctx.index, m);
    if (!cat) continue;
    if (cat !== "iron") return out; // a real sight is present → iron halves are not the primary sight
    const side = ironSightSide(ctx.index, n.slot, m);
    if (side === "front") fronts.push(n.path);
    else if (side === "rear") rears.push(n.path);
  }
  if (fronts.length > 0 && rears.length > 0) {
    for (const p of [...fronts, ...rears]) out.add(p);
  }
  return out;
}

/**
 * Post-pass for EVERY goal (0.6.3): once the 100 ergonomics cap is reached, drop or downgrade
 * leaf parts that only add wasted ergonomics. Never removes the magazine or the last qualifying
 * sight, never raises recoil, never introduces conflicts or forbidden/unavailable parts.
 */
function trimOverCapErgo(params: OptimizeParams, initialSlots: Record<string, string>): Record<string, string> {
  const ctx = params.ctx;
  const { index, weapon } = ctx;
  const curSlots = { ...initialSlots };
  let uncappedErgo = weapon.ergonomics;
  for (const id of Object.values(curSlots)) {
    uncappedErgo += index.modsById.get(id)?.ergonomicsModifier || 0;
  }
  if (uncappedErgo <= ERGO_CAP) return curSlots;

  for (let pass = 0; pass < 3 && uncappedErgo > ERGO_CAP; pass++) {
    let changed = false;
    const ironPair = protectedIronPairPaths(ctx, curSlots);
    const paths = Object.keys(curSlots);
    const leafSet = new Set(
      paths.filter((p) => !paths.some((other) => other.startsWith(`${p}/`)))
    );
    const tree = collectSlotTree(index, weapon.id, curSlots).filter(
      (n) => leafSet.has(n.path) && n.installedMod !== null
    );
    const nodeCost = (n: SlotTreeNode) => costOf(ctx, n.slot, n.installedMod!) ?? 0;
    tree.sort((a, b) => nodeCost(b) - nodeCost(a));

    for (const node of tree) {
      if (uncappedErgo <= ERGO_CAP) break;
      if (curSlots[node.path] !== node.installedMod!.id) continue;
      const curMod = node.installedMod!;
      const curCost = nodeCost(node);
      const curRec = curMod.recoilModifier || 0;
      const curErg = curMod.ergonomicsModifier || 0;
      const required = isSlotRequired(node.slot, ctx, node.depth);
      const isQual = isQualifyingSight(curMod, params);
      const lastSight = isQual && countQualifyingSights(ctx, curSlots, params.sightReq) <= 1;
      // Fix #1: a complete rear+front iron pair is one sighting device → keep both halves.
      const pairedIron = ironPair.has(node.path);

      if (!required && !lastSight && !pairedIron && curRec >= 0 && uncappedErgo - curErg >= ERGO_CAP) {
        delete curSlots[node.path];
        uncappedErgo -= curErg;
        changed = true;
        continue;
      }

      let bestAlt: { id: string; cost: number; ergo: number } | null = null;
      for (const cid of node.slot.allowedItemIds) {
        if (cid === curMod.id) continue;
        const cm = index.modsById.get(cid);
        if (!cm) continue;
        if (!isModAllowed(node.slot, cm, params)) continue;
        if (lastSight && !isQualifyingSight(cm, params)) continue;
        if (pairedIron && ironSightSide(index, node.slot, cm) === null) continue;
        if (ctx.skipEmptyMounts && isMountSlot(node.slot) && isMountLike(cm)) continue;
        if (
          isPrimarySight(index, cm) &&
          !isPrimarySight(index, curMod) &&
          countPrimarySights(ctx, curSlots) >= 1
        ) {
          continue;
        }
        const candCost = costOf(ctx, node.slot, cm);
        if (candCost === null || candCost >= curCost) continue;
        if ((cm.recoilModifier || 0) > curRec) continue;
        const nextErgo = uncappedErgo - curErg + (cm.ergonomicsModifier || 0);
        if (nextErgo < ERGO_CAP) continue;
        if (findConflicts(index, weapon.id, curSlots, node.path, cm.id).length > 0) continue;

        if (!bestAlt || candCost < bestAlt.cost) {
          bestAlt = { id: cid, cost: candCost, ergo: cm.ergonomicsModifier || 0 };
        }
      }

      if (bestAlt) {
        curSlots[node.path] = bestAlt.id;
        uncappedErgo = uncappedErgo - curErg + bestAlt.ergo;
        changed = true;
      }
    }

    if (!changed) break;
  }

  return pruneOrphanSlots(index, weapon.id, curSlots);
}

/** Removes optional rails/mounts that ended up holding no functional leaf (incl. multi-level empty rings/adapters). */
function removeEmptyMounts(ctx: BuildContext, slots: Record<string, string>): Record<string, string> {
  if (!ctx.skipEmptyMounts) return slots;
  let cur = { ...slots };
  for (let guard = 0; guard < 6; guard++) {
    let changed = false;
    const tree = collectSlotTree(ctx.index, ctx.weapon.id, cur);
    for (const n of tree) {
      const m = n.installedMod;
      if (!m || n.slot.required || !isMountSlot(n.slot) || !isMountLike(m)) continue;
      const prefix = `${n.path}/`;
      const hasFunctionalChild = tree.some(
        (child) => child.path.startsWith(prefix) && child.installedMod !== null && !isMountLike(child.installedMod)
      );
      if (!hasFunctionalChild) {
        delete cur[n.path];
        changed = true;
      }
    }
    cur = pruneOrphanSlots(ctx.index, ctx.weapon.id, cur);
    if (!changed) break;
  }
  return cur;
}

/**
 * If the only sights are iron sights, try to complete the pair (rear ↔ front) when the build
 * exposes an open front/rear sight slot (AR flat-top + rear MBUS without a front sight, etc.).
 */
function completeIronSights(params: OptimizeParams, slots: Record<string, string>): Record<string, string> {
  const ctx = params.ctx;
  const { index, weapon } = ctx;
  const tree = collectSlotTree(index, weapon.id, slots);
  const sights = tree.filter((n) => n.installedMod && getSightCategory(index, n.installedMod) !== null);
  if (sights.length === 0) return slots;
  if (sights.some((n) => getSightCategory(index, n.installedMod!) !== "iron")) return slots;
  const hasRear = sights.some((n) => n.slot.nameId.startsWith("mod_sight_rear"));
  const hasFront = sights.some((n) => n.slot.nameId.startsWith("mod_sight_front"));
  if (hasRear === hasFront) return slots;
  const target = hasRear ? "mod_sight_front" : "mod_sight_rear";
  for (const n of tree) {
    if (n.installedMod || !n.slot.nameId.startsWith(target)) continue;
    let best: { id: string; cost: number } | null = null;
    for (const cid of n.slot.allowedItemIds) {
      const cm = index.modsById.get(cid);
      if (!cm || getSightCategory(index, cm) !== "iron") continue;
      if (!isModAllowed(n.slot, cm, params)) continue;
      const c = costOf(ctx, n.slot, cm);
      if (c === null) continue;
      if (findConflicts(index, weapon.id, slots, n.path, cid).length > 0) continue;
      if (!best || c < best.cost) best = { id: cid, cost: c };
    }
    if (best) {
      return pruneOrphanSlots(index, weapon.id, { ...slots, [n.path]: best.id });
    }
  }
  return slots;
}

function finalizeBuild(params: OptimizeParams, raw: Record<string, string>): Record<string, string> {
  // v0.6.3 fix #1: trim FIRST, complete the iron pair AFTER the trim. Previously the pair was
  // completed before trimOverCapErgo, which then dropped one half when rawErgo > 100 (iron mode).
  // Budget mode: the completed build is re-measured in toCandidate() and budget selection only
  // accepts candidates with cost ≤ budget, so the extra rear/front sight can never overspend.
  let s = removeEmptyMounts(params.ctx, raw);
  s = trimOverCapErgo(params, s);
  s = completeIronSights(params, s);
  s = removeEmptyMounts(params.ctx, s);
  // Guard: post-passes must never break the sight requirement or introduce conflicts.
  if (params.sightReq && countQualifyingSights(params.ctx, s, params.sightReq) === 0) return raw;
  if (listBuildConflicts(params.ctx.index, s).length > 0) return raw;
  if (countPrimarySights(params.ctx, s) > 1) return raw;
  return pruneOrphanSlots(params.ctx.index, params.ctx.weapon.id, s);
}

interface Candidate {
  slots: Record<string, string>;
  m: BuildMeasure;
  objective: number;
}

function toCandidate(goal: AutoBuildGoal, ctx: BuildContext, slots: Record<string, string>): Candidate {
  const m = measureBuild(ctx, slots);
  return { slots, m, objective: trueObjective(goal, m.recoil, m.rawErgo, m.cost) };
}

function better(a: Candidate, b: Candidate | null): boolean {
  if (!b) return true;
  if (a.objective > b.objective + 1e-9) return true;
  if (Math.abs(a.objective - b.objective) <= 1e-9 && a.m.cost < b.m.cost) return true;
  return false;
}

const ERGO_WEIGHTS: Record<AutoBuildGoal, number[]> = {
  min_recoil: [0.01],
  max_ergo: [0.1, 0.01, 0.001, 0.0001],
  balanced: [0.5, 0.25, 0.1],
  budget: [0.3],
};

/** Fixed λ grid (independent of the budget) → the budget answer is monotone by construction. */
const BUDGET_LAMBDAS: number[] = (() => {
  const out = [0];
  for (let k = -8; k <= 4; k++) out.push(Math.pow(10, k / 2));
  out.push(1e6);
  return out;
})();

interface SightLevel {
  allowed: Set<SightCategory>;
  req: Set<SightCategory> | null;
  fallback: boolean;
}

function sightLevels(ctx: BuildContext): SightLevel[] {
  const policy = sightPolicy(ctx.sightMode, ctx.practical);
  const levels: SightLevel[] = policy.chain.map((cats, i) => ({
    allowed: new Set<SightCategory>([...policy.allowed, ...cats]),
    req: new Set<SightCategory>(cats),
    fallback: i > 0,
  }));
  levels.push({ allowed: new Set(policy.allowed), req: null, fallback: true });
  return levels;
}

function paramsFor(
  ctx: BuildContext,
  goal: AutoBuildGoal,
  level: SightLevel,
  lambda: number,
  ergoWeight: number
): OptimizeParams {
  return {
    goal,
    lambda,
    ergoWeight,
    bannedItems: new Set(),
    bannedSlotIds: new Set(),
    ctx,
    allowedSights: level.allowed,
    sightReq: level.req,
  };
}

function solveCandidate(
  ctx: BuildContext,
  goal: AutoBuildGoal,
  level: SightLevel,
  lambda: number,
  ergoWeight: number
): Candidate | null {
  const p = paramsFor(ctx, goal, level, lambda, ergoWeight);
  const r = solveBnB(p);
  if (!r.feasible) return null;
  return toCandidate(goal, ctx, finalizeBuild(p, r.slots));
}

function solveGoal(ctx: BuildContext, goal: AutoBuildGoal, level: SightLevel, first: Candidate): Candidate {
  let best = first;
  if (first.m.rawErgo > ERGO_CAP) {
    for (const w of ERGO_WEIGHTS[goal]) {
      const c = solveCandidate(ctx, goal, level, 0, w);
      if (c && better(c, best)) best = c;
    }
  }
  return best;
}

const budgetPoolCache = new WeakMap<WeaponCatalogIndex, Map<string, Candidate[]>>();

/** Drops the cached budget λ-pools of a catalog index (cold-timing measurements, tests). */
export function clearAutoBuildCache(index: WeaponCatalogIndex): void {
  budgetPoolCache.delete(index);
  outlierBaseCache.delete(index);
  sightIndexCache.delete(index);
}

function budgetPool(ctx: BuildContext, level: SightLevel, levelIdx: number, cheapest: Candidate): Candidate[] {
  const key = JSON.stringify([
    ctx.weapon.id,
    ctx.practical,
    ctx.sightMode,
    ctx.allowExpensive,
    ctx.skipEmptyMounts,
    ctx.magMinCap,
    ctx.profile?.allowQuestLocked ?? true,
    ctx.profile,
    levelIdx,
  ]);
  let byKey = budgetPoolCache.get(ctx.index);
  if (!byKey) {
    byKey = new RecentEntries(24);
    budgetPoolCache.set(ctx.index, byKey);
  }
  const hit = byKey.get(key);
  if (hit) return hit;
  const pool: Candidate[] = [cheapest];
  const seen = new Set<string>([JSON.stringify(cheapest.slots)]);
  const add = (c: Candidate | null) => {
    if (!c) return;
    const k = JSON.stringify(c.slots);
    if (seen.has(k)) return;
    seen.add(k);
    pool.push(c);
  };
  for (const lambda of BUDGET_LAMBDAS) {
    if (lambda === 1e6) continue;
    const c = solveCandidate(ctx, "budget", level, lambda, 1);
    add(c);
    if (c && c.m.rawErgo > ERGO_CAP) {
      for (const w of ERGO_WEIGHTS.budget) add(solveCandidate(ctx, "budget", level, lambda, w));
    }
  }
  byKey.set(key, pool);
  return pool;
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

/**
 * Full auto-build with status, min cost and invariant validation (v0.6.3).
 * The result is plain JSON (safe to post from a Web Worker).
 */
export function autoBuildWeaponDetailed(
  index: WeaponCatalogIndex,
  weaponId: string,
  goal: AutoBuildGoal,
  maxBudgetRub = 150000,
  options?: AutoBuildOptions
): AutoBuildResult {
  const t0 = nowMs();
  const weapon = index.weaponsById.get(weaponId);
  if (!weapon) {
    return {
      weaponId,
      goal,
      budgetRub: maxBudgetRub,
      slots: {},
      status: "no_weapon",
      totalPrice: 0,
      minCost: null,
      rawErgo: 0,
      recoilPct: 0,
      objective: -Infinity,
      sightRequirement: null,
      sightFallback: false,
      magazineMinCapacity: null,
      validation: { ok: false, issues: [], facts: null },
      elapsedMs: 0,
      notes: ["Ствол не найден в каталоге"],
    };
  }
  const ctx = createBuildContext(index, weapon, options);
  const notes: string[] = [];
  const levels = sightLevels(ctx);

  let activeCtx = ctx;
  const pickBudgetForCtx = (
    cCtx: BuildContext,
    cLevels: SightLevel[]
  ): {
    chosen: { level: SightLevel; idx: number; first: Candidate } | null;
    picked: Candidate | null;
    cheapest: Candidate | null;
    minCost: number | null;
  } => {
    let cChosen: { level: SightLevel; idx: number; first: Candidate } | null = null;
    for (let i = 0; i < cLevels.length; i++) {
      const probe = solveCandidate(cCtx, "budget", cLevels[i], 1e6, 1);
      if (probe) {
        cChosen = { level: cLevels[i], idx: i, first: probe };
        break;
      }
    }
    if (!cChosen) return { chosen: null, picked: null, cheapest: null, minCost: null };
    const pool = budgetPool(cCtx, cChosen.level, cChosen.idx, cChosen.first);
    let cheapest = pool[0];
    for (const c of pool) if (c.m.cost < cheapest.m.cost) cheapest = c;
    let bestInBudget: Candidate | null = null;
    for (const c of pool) {
      if (c.m.cost > maxBudgetRub) continue;
      if (better(c, bestInBudget)) bestInBudget = c;
    }
    return { chosen: cChosen, picked: bestInBudget, cheapest, minCost: cheapest.m.cost };
  };

  let chosen: { level: SightLevel; idx: number; first: Candidate } | null = null;
  let status: AutoBuildStatus = "ok";
  let slots: Record<string, string>;
  let minCost: number | null = null;
  let picked: Candidate | null = null;

  if (goal !== "budget") {
    for (let i = 0; i < levels.length; i++) {
      const probe = solveCandidate(ctx, goal, levels[i], 0, 1);
      if (probe) {
        chosen = { level: levels[i], idx: i, first: probe };
        break;
      }
    }
    if (!chosen) {
      status = "infeasible";
      notes.push("Нет допустимой сборки при текущих ограничениях — показан штатный пресет");
      const def =
        (weapon.defaultPresetId && index.presetsById.has(weapon.defaultPresetId)
          ? weapon.defaultPresetId
          : (index.presetsByWeapon.get(weapon.id) ?? [])[0]?.id) ?? null;
      slots = def ? buildFromPreset(index, weapon.id, def) : {};
      picked = toCandidate(goal, ctx, slots);
      minCost = null;
    } else {
      picked = solveGoal(ctx, goal, chosen.level, chosen.first);
      slots = picked.slots;
    }
  } else {
    let attempt = pickBudgetForCtx(ctx, levels);
    // BUG-09: soft fallback on magazine capacity in budget mode when strict magMinCap is infeasible or over budget.
    if (!attempt.picked && ctx.hasMagSlot && ctx.magMinCap !== null) {
      const stockCap = stockMagazineCapacity(ctx);
      const fallbackCaps: Array<number | null> = [];
      if (stockCap !== null && stockCap > 0 && stockCap < ctx.magMinCap) fallbackCaps.push(stockCap);
      fallbackCaps.push(null);
      for (const relaxedCap of fallbackCaps) {
        const relaxedCtx: BuildContext = {
          ...ctx,
          magMinCap: relaxedCap,
          candCache: new Map(),
        };
        const relaxedAttempt = pickBudgetForCtx(relaxedCtx, sightLevels(relaxedCtx));
        if (relaxedAttempt.picked) {
          notes.push(
            `Для укладывания в бюджет ослаблен порог ёмкости магазина (${ctx.magMinCap} → ${relaxedCap ?? "доступный"})`
          );
          activeCtx = relaxedCtx;
          attempt = relaxedAttempt;
          break;
        }
        if (!attempt.chosen && relaxedAttempt.chosen) {
          activeCtx = relaxedCtx;
          attempt = relaxedAttempt;
        }
      }
    }
    chosen = attempt.chosen;
    minCost = attempt.minCost;
    if (!chosen) {
      status = "infeasible";
      notes.push("Нет допустимой сборки при текущих ограничениях — показан штатный пресет");
      const def =
        (weapon.defaultPresetId && index.presetsById.has(weapon.defaultPresetId)
          ? weapon.defaultPresetId
          : (index.presetsByWeapon.get(weapon.id) ?? [])[0]?.id) ?? null;
      slots = def ? buildFromPreset(index, weapon.id, def) : {};
      picked = toCandidate(goal, activeCtx, slots);
      minCost = null;
    } else if (!attempt.picked) {
      status = "infeasible";
      picked = attempt.cheapest!;
      notes.push(
        `Бюджет ${Math.round(maxBudgetRub).toLocaleString("ru-RU")} ₽ недостижим: минимальная рабочая сборка ${Math.round(minCost!).toLocaleString("ru-RU")} ₽`
      );
      slots = picked.slots;
    } else {
      picked = attempt.picked;
      slots = picked.slots;
    }
  }

  if (chosen?.level.fallback && chosen.level.req) {
    notes.push(
      `Прицел режима «${activeCtx.sightMode}» недоступен для этого ствола — использован запасной вариант: ${[...chosen.level.req].join("/")}`
    );
  }
  if (chosen && !chosen.level.req) {
    notes.push("Прицельное недоступно для установки (встроенные прицельные приспособления или нет доступных)");
  }
  const weaponRp = resolveWeaponPrice(weapon, activeCtx.profile);
  if (activeCtx.profile && !weaponRp.available) {
    notes.push(`Ствол недоступен для покупки: ${weaponRp.reason ?? "нет в продаже"}`);
  }

  const validation = validateBuild(index, weapon.id, slots, {
    goal,
    budgetRub: maxBudgetRub,
    practical: activeCtx.practical,
    sightMode: activeCtx.sightMode,
    availability: activeCtx.profile,
    allowExpensive: activeCtx.allowExpensive,
    status,
    minCost,
    magazineMinCapacity: activeCtx.magMinCap,
  });

  return {
    weaponId: weapon.id,
    goal,
    budgetRub: maxBudgetRub,
    slots,
    status,
    totalPrice: picked ? picked.m.cost : 0,
    minCost,
    rawErgo: picked ? Math.round(picked.m.rawErgo * 10) / 10 : 0,
    recoilPct: picked ? Math.round(picked.m.recoil * 10) / 10 : 0,
    objective: picked ? picked.objective : -Infinity,
    sightRequirement: chosen?.level.req ? [...chosen.level.req] : null,
    sightFallback: Boolean(chosen?.level.fallback && chosen.level.req),
    magazineMinCapacity: activeCtx.magMinCap,
    validation,
    elapsedMs: Math.round((nowMs() - t0) * 10) / 10,
    notes,
  };
}

/** Backward-compatible entry point (returns slots only). */
export function autoBuildWeapon(
  index: WeaponCatalogIndex,
  weaponId: string,
  goal: AutoBuildGoal,
  maxBudgetRub = 150000,
  options?: AutoBuildOptions
): Record<string, string> {
  return autoBuildWeaponDetailed(index, weaponId, goal, maxBudgetRub, options).slots;
}

/** Budget-quality of a build: min(100, ergo) − 2.2·recoil% (monotonicity metric). */
export function buildBudgetQuality(
  index: WeaponCatalogIndex,
  weaponId: string,
  slots: Record<string, string>
): number {
  const weapon = index.weaponsById.get(weaponId);
  if (!weapon) return -Infinity;
  let ergo = weapon.ergonomics;
  let recoil = 0;
  for (const id of Object.values(pruneOrphanSlots(index, weaponId, slots))) {
    const m = index.modsById.get(id);
    ergo += m?.ergonomicsModifier || 0;
    recoil += m?.recoilModifier || 0;
  }
  return budgetQuality(recoil, ergo);
}

export function buildShoppingList(
  index: WeaponCatalogIndex,
  weaponId: string,
  slots: Record<string, string>,
  profile?: AvailabilityProfile | null
): ShoppingListEntry[] {
  const weapon = index.weaponsById.get(weaponId);
  if (!weapon) return [];
  const pruned = pruneOrphanSlots(index, weaponId, slots);
  const defIds = defaultPresetIdsFor(index, weapon);

  const entries = new Map<string, ShoppingListEntry>();
  const wrp = profile ? resolveWeaponPrice(weapon, profile) : null;
  const wPrice = profile ? wrp?.priceRub ?? 0 : weapon.bestPrice?.priceRub ?? 0;
  entries.set(weapon.id, {
    id: weapon.id,
    name: weapon.name,
    shortName: weapon.shortName,
    count: 1,
    unitPrice: wPrice,
    totalPrice: wPrice,
    bestPrice: profile ? wrp?.option ?? null : weapon.bestPrice ?? null,
    isBaseWeapon: true,
    available: profile ? Boolean(wrp?.available) : Boolean(weapon.bestPrice?.priceRub),
    lockReason: profile ? (wrp?.available ? null : wrp?.reason ?? null) : null,
    fromDefaultPreset: false,
  });

  for (const node of collectSlotTree(index, weaponId, pruned)) {
    const m = node.installedMod;
    if (!m) continue;
    const inDef = defIds.has(m.id);
    let unit: number;
    let option: ModPriceOption | null;
    let available: boolean;
    let lockReason: string | null = null;
    if (profile) {
      const rp = resolveModPrice(m, profile);
      option = rp.option;
      const stockOutlier =
        inDef &&
        rp.available &&
        rp.source === "flea" &&
        isFleaPriceOutlier(rp, outlierAlternativePrices(index, node.slot, m, profile));
      if (rp.available && rp.priceRub && !stockOutlier) {
        unit = rp.priceRub;
        available = true;
      } else if (inDef) {
        unit = 0;
        available = true;
        lockReason = stockOutlier
          ? `в комплекте штатного пресета (цена барахолки ${rp.priceRub} ₽ — выброс)`
          : rp.reason
            ? `в комплекте штатного пресета (${rp.reason})`
            : "в комплекте штатного пресета";
      } else {
        unit = rp.priceRub ?? 0;
        available = false;
        lockReason = rp.reason;
      }
    } else {
      unit = m.bestPrice?.priceRub ?? 0;
      option = m.bestPrice ?? null;
      available = unit > 0 || inDef;
    }
    const existing = entries.get(m.id);
    if (existing) {
      existing.count += 1;
      existing.totalPrice = existing.count * existing.unitPrice;
    } else {
      entries.set(m.id, {
        id: m.id,
        name: m.name,
        shortName: m.shortName,
        count: 1,
        unitPrice: unit,
        totalPrice: unit,
        bestPrice: option,
        isBaseWeapon: false,
        available,
        lockReason,
        fromDefaultPreset: inDef,
      });
    }
  }

  return Array.from(entries.values()).sort((a, b) => {
    if (a.isBaseWeapon !== b.isBaseWeapon) return a.isBaseWeapon ? -1 : 1;
    return b.totalPrice - a.totalPrice;
  });
}

export function formatShoppingListText(
  weaponName: string,
  list: ShoppingListEntry[],
  totalPrice: number
): string {
  const lines = [`Сборка: ${weaponName} (Итого: ${totalPrice.toLocaleString("ru-RU")} ₽)`, ""];
  for (const item of list) {
    const src = item.bestPrice
      ? item.bestPrice.sourceType === "flea"
        ? `Барахолка PvE (ур. ${item.bestPrice.minFleaLevel ?? 15}+)`
        : item.bestPrice.sourceType === "barter"
          ? `Обмен ${item.bestPrice.traderName ?? ""} LL${item.bestPrice.traderLevel ?? 1}`
          : `${item.bestPrice.traderName ?? ""} LL${item.bestPrice.traderLevel ?? 1}`
      : "Нет в продаже";
    const qty = item.count > 1 ? `${item.count}× ` : "";
    const lock = item.available === false ? ` — НЕДОСТУПНО: ${item.lockReason ?? "нет в продаже"}` : "";
    lines.push(
      `• ${qty}${item.shortName || item.name} — ${item.totalPrice > 0 ? `${item.totalPrice.toLocaleString("ru-RU")} ₽` : "—"} (${src})${lock}`
    );
  }
  return lines.join("\n");
}
