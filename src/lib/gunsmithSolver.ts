/** Operates entirely on EFT catalog records and in-game metrics. No physical dimensions or specifications. */
import type { AvailabilityProfile } from "./buildRules";
import type { WeaponMod, WeaponPreset, WeaponSlotDef } from "../types/models";
import { resolveModPrice, resolveWeaponPrice } from "./buildRules";
import {
  buildFromPreset,
  collectSlotTree,
  computeWeaponStats,
  defaultPresetIdsFor,
  findConflicts,
  listBuildConflicts,
  pruneOrphanSlots,
  type SlotTreeNode,
  type WeaponCatalogIndex,
} from "./weaponBuilder";

type GameNumber = { value: number; compareMethod: string };
export type GameBuildObjective = {
  id: string;
  base: string;
  items: readonly string[];
  groups: readonly string[];
  attrs: Readonly<Record<string, GameNumber>>;
};
export type GunsmithRequest = {
  objective: GameBuildObjective;
  categories: Readonly<Record<string, readonly string[]>>;
  sizes: Readonly<Record<string, readonly [number, number]>>;
};
export type GameBuildResult = {
  status: "available" | "unknown" | "no_candidate";
  slots: Record<string, string>;
  price: number | null;
  manual: string[];
  checked: number;
  bounded: boolean;
  mode?: "preset" | "estimate";
};

type ChainStep = readonly [path: string, modId: string];
type MountChain = {
  steps: ChainStep[];
  targetModId: string;
  estPrice: number;
  localReuse: number;
};

const LIMIT = 9000;
const IGNORES_ZERO = new Set([
  "accuracy",
  "effectiveDistance",
  "ergonomics",
  "magazineCapacity",
  "muzzleVelocity",
  "weight",
  "width",
  "height",
]);
const LABELS: Readonly<Record<string, string>> = {
  ergonomics: "эргономика",
  recoil: "суммарная отдача",
  weight: "масса",
  effectiveDistance: "прицельная дальность",
  magazineCapacity: "ёмкость",
  width: "ширина",
  height: "высота",
  accuracy: "точность",
  muzzleVelocity: "скорость",
};

const reverseHostCache = new WeakMap<WeaponCatalogIndex, Map<string, WeaponMod[]>>();

/** Precomputes reverse parent-mod adjacency (`childModId -> hostMods[]`) once per indexed catalog. */
function getReverseHosts(index: WeaponCatalogIndex): Map<string, WeaponMod[]> {
  const cached = reverseHostCache.get(index);
  if (cached) return cached;
  const rev = new Map<string, WeaponMod[]>();
  for (const mod of index.modsById.values()) {
    for (const sl of mod.slots) {
      for (const cid of sl.allowedItemIds) {
        let list = rev.get(cid);
        if (!list) {
          list = [];
          rev.set(cid, list);
        }
        if (list[list.length - 1] !== mod) list.push(mod);
      }
    }
  }
  reverseHostCache.set(index, rev);
  return rev;
}

/** Collects all available modIds that can host any target in `targetIds` within `maxHops` steps. */
function collectCanHostSet(
  reverseHosts: Map<string, WeaponMod[]>,
  targetIds: Set<string>,
  isAvail: (id: string) => boolean,
  maxHops = 5
): Set<string> {
  const canHost = new Set<string>();
  let frontier = [...targetIds];
  for (let hop = 0; hop < maxHops && frontier.length > 0; hop++) {
    const next: string[] = [];
    for (const childId of frontier) {
      const hosts = reverseHosts.get(childId);
      if (!hosts) continue;
      for (const host of hosts) {
        if (canHost.has(host.id) || !isAvail(host.id)) continue;
        canHost.add(host.id);
        next.push(host.id);
      }
    }
    frontier = next;
  }
  return canHost;
}

function satisfies(n: number, c: GameNumber): boolean | null {
  switch (c.compareMethod) {
    case ">=":
      return n >= c.value;
    case "<=":
      return n <= c.value;
    case ">":
      return n > c.value;
    case "<":
      return n < c.value;
    case "==":
    case "=":
      return n === c.value;
    default:
      return null;
  }
}

/** Exact target-pruned BFS finding attachment chains from a list of `(prefixPath, slotDef)` roots. */
function searchChainsFromSlots(
  index: WeaponCatalogIndex,
  startSlots: Array<{ path: string; slot: WeaponSlotDef; baseCost: number; localReuse: number }>,
  targetIds: Set<string>,
  canHost: Set<string>,
  requiredModIds: Set<string>,
  isAvail: (id: string) => boolean,
  unitCost: (id: string) => number,
  maxChains = 12,
  maxDepth = 5
): MountChain[] {
  if (!targetIds.size || startSlots.length === 0) return [];

  type QueueItem = { steps: ChainStep[]; modIds: string[]; estPrice: number; localReuse: number };
  const queue: QueueItem[] = [];
  const results: MountChain[] = [];
  const seenSig = new Set<string>();

  const pushSlot = (
    path: string,
    sl: WeaponSlotDef,
    baseSteps: ChainStep[],
    baseMods: string[],
    baseCost: number,
    localReuse: number
  ) => {
    const cands: Array<{ id: string; scoreCost: number; isTarget: boolean }> = [];
    for (const id of sl.allowedItemIds) {
      if (baseMods.includes(id) || !isAvail(id)) continue;
      const isTarget = targetIds.has(id);
      if (!isTarget && !canHost.has(id)) continue;
      const rawCost = unitCost(id);
      const reqBonus = requiredModIds.has(id) ? -1_000_000 : 0;
      cands.push({ id, scoreCost: reqBonus + rawCost, isTarget });
    }
    cands.sort((a, b) => Number(b.isTarget) - Number(a.isTarget) || a.scoreCost - b.scoreCost || a.id.localeCompare(b.id));

    for (const c of cands) {
      const nextSteps: ChainStep[] = [...baseSteps, [path, c.id]];
      const nextMods = [...baseMods, c.id];
      const nextCost = baseCost + c.scoreCost;

      if (c.isTarget) {
        const sig = `${path}:${c.id}`;
        if (!seenSig.has(sig)) {
          seenSig.add(sig);
          results.push({ steps: nextSteps, targetModId: c.id, estPrice: nextCost, localReuse });
        }
        continue;
      }
      if (nextSteps.length >= maxDepth) continue;
      const mod = index.modsById.get(c.id);
      if (!mod || mod.slots.length === 0) continue;
      queue.push({ steps: nextSteps, modIds: nextMods, estPrice: nextCost, localReuse });
    }
  };

  for (const s of startSlots) {
    pushSlot(s.path, s.slot, [], [], s.baseCost, s.localReuse);
  }

  let head = 0;
  while (head < queue.length && results.length < maxChains * 4 && head < 3200) {
    const cur = queue[head++];
    const last = cur.steps[cur.steps.length - 1];
    const mod = index.modsById.get(last[1]);
    if (!mod || mod.slots.length === 0) continue;
    for (const sl of mod.slots) {
      pushSlot(`${last[0]}/${sl.id}`, sl, cur.steps, cur.modIds, cur.estPrice, cur.localReuse);
    }
  }

  results.sort(
    (a, b) =>
      b.localReuse - a.localReuse ||
      a.steps.length - b.steps.length ||
      a.estPrice - b.estPrice ||
      a.targetModId.localeCompare(b.targetModId)
  );
  const picked: MountChain[] = [];
  const usedRootLeaf = new Set<string>();
  for (const r of results) {
    const sig = `${r.steps[0][0].split("/")[0]}|${r.steps[r.steps.length - 1][0]}|${r.targetModId}`;
    if (usedRootLeaf.has(sig)) continue;
    usedRootLeaf.add(sig);
    picked.push(r);
    if (picked.length >= maxChains) break;
  }
  if (picked.length < maxChains) {
    for (const r of results) {
      if (picked.includes(r)) continue;
      picked.push(r);
      if (picked.length >= maxChains) break;
    }
  }
  return picked;
}

/** Finds chains starting directly from empty/compatible slots already mounted in `curSlots`. */
function findLocalChainsInSlots(
  index: WeaponCatalogIndex,
  weaponId: string,
  curSlots: Record<string, string>,
  targetIds: Set<string>,
  canHost: Set<string>,
  requiredModIds: Set<string>,
  isAvail: (id: string) => boolean,
  unitCost: (id: string) => number,
  maxChains = 8
): MountChain[] {
  const tree = collectSlotTree(index, weaponId, curSlots);
  const emptyStarts = tree
    .filter((n) => !n.installedMod)
    .map((n) => ({ path: n.path, slot: n.slot, baseCost: 0, localReuse: 1 }));
  return searchChainsFromSlots(index, emptyStarts, targetIds, canHost, requiredModIds, isAvail, unitCost, maxChains, 4);
}

/** Prunes incompatible/orphan slots and fills any missing required slots with cheap conflict-free parts. */
function cleanAndFillRequired(
  index: WeaponCatalogIndex,
  weaponId: string,
  rawSlots: Record<string, string>,
  isAvail: (id: string) => boolean,
  unitCost: (id: string) => number,
  bundled: Set<string>,
  requiredModIds?: Set<string>
): Record<string, string> {
  let slots = pruneOrphanSlots(index, weaponId, rawSlots);

  for (let pass = 0; pass < 5; pass++) {
    const tree = collectSlotTree(index, weaponId, slots);
    const missing = tree.filter((n) => n.missingRequired).sort((a, b) => a.path.localeCompare(b.path));
    if (missing.length === 0) break;
    let changed = false;
    for (const node of missing) {
      const candidates = node.slot.allowedItemIds
        .filter((id) => isAvail(id))
        .sort((a, b) => {
          const reqDiff = Number(requiredModIds?.has(b) ?? false) - Number(requiredModIds?.has(a) ?? false);
          if (reqDiff !== 0) return reqDiff;
          const bDiff = Number(bundled.has(b)) - Number(bundled.has(a));
          if (bDiff !== 0) return bDiff;
          return unitCost(a) - unitCost(b) || a.localeCompare(b);
        });
      let chosen: string | undefined;
      for (const id of candidates) {
        if (findConflicts(index, weaponId, slots, node.path, id).length === 0) {
          chosen = id;
          break;
        }
      }
      if (!chosen && candidates.length > 0) chosen = candidates[0];
      if (chosen) {
        slots[node.path] = chosen;
        changed = true;
      }
    }
    slots = pruneOrphanSlots(index, weaponId, slots);
    if (!changed) break;
  }

  return slots;
}

/** Identifies which slot paths must be kept intact to preserve currently satisfied `o.items` and `o.groups`. */
function collectProtectedPaths(
  tree: SlotTreeNode[],
  reqItems: readonly string[],
  reqGroups: readonly string[],
  categoryMap: Map<string, Set<string>>
): Set<string> {
  const locked = new Set<string>();
  const reqItemSet = new Set(reqItems);
  for (const node of tree) {
    if (node.installedMod && reqItemSet.has(node.installedMod.id)) {
      locked.add(node.path);
    }
  }
  for (const g of reqGroups) {
    const members = categoryMap.get(g);
    if (!members) continue;
    const match = tree.find((n) => n.installedMod && members.has(n.installedMod.id));
    if (match) locked.add(match.path);
  }
  for (const p of [...locked]) {
    const parts = p.split("/");
    while (parts.length > 1) {
      parts.pop();
      locked.add(parts.join("/"));
    }
  }
  return locked;
}

/** Installs an attachment chain atomically, cleaning orphans, resolving unlocked conflicts, and filling required children. */
function applyChainAtomic(
  index: WeaponCatalogIndex,
  weaponId: string,
  baseSlots: Record<string, string>,
  chain: ChainStep[],
  reqItems: readonly string[],
  reqGroups: readonly string[],
  categoryMap: Map<string, Set<string>>,
  isAvail: (id: string) => boolean,
  unitCost: (id: string) => number,
  bundled: Set<string>,
  requiredModIds: Set<string>
): Record<string, string> | null {
  const next: Record<string, string> = { ...baseSlots };
  const chainPaths = new Set(chain.map(([p]) => p));
  const curTree = collectSlotTree(index, weaponId, next);
  const protectedPaths = collectProtectedPaths(curTree, reqItems, reqGroups, categoryMap);

  for (const [path, modId] of chain) {
    const prevId = next[path];
    if (prevId === modId) continue;
    if (protectedPaths.has(path)) {
      if (prevId && requiredModIds.has(prevId) && prevId !== modId) return null;
    }
    if (prevId) {
      for (const k of Object.keys(next)) {
        if (k === path || k.startsWith(`${path}/`)) {
          if (protectedPaths.has(k) && next[k] && requiredModIds.has(next[k]) && !chainPaths.has(k)) {
            return null;
          }
          if (!chainPaths.has(k)) delete next[k];
        }
      }
    }
    next[path] = modId;
  }

  let cleaned = cleanAndFillRequired(index, weaponId, next, isAvail, unitCost, bundled, requiredModIds);

  // Strip or swap any unlocked mods that conflict with our newly placed chain.
  for (let round = 0; round < 6; round++) {
    const pairs = listBuildConflicts(index, cleaned);
    if (pairs.length === 0) break;
    const tree = collectSlotTree(index, weaponId, cleaned);
    const nodeByPath = new Map(tree.map((n) => [n.path, n]));
    const locked = collectProtectedPaths(tree, reqItems, reqGroups, categoryMap);
    const conflictIds = new Set(pairs.flat());

    let acted = false;
    for (const [p, id] of Object.entries(cleaned)) {
      if (!conflictIds.has(id) || chainPaths.has(p) || locked.has(p)) continue;
      const node = nodeByPath.get(p);
      if (node && !node.slot.required) {
        for (const k of Object.keys(cleaned)) {
          if (k === p || k.startsWith(`${p}/`)) delete cleaned[k];
        }
        acted = true;
        break;
      }
    }
    if (acted) {
      cleaned = cleanAndFillRequired(index, weaponId, cleaned, isAvail, unitCost, bundled, requiredModIds);
      continue;
    }

    for (const [p, id] of Object.entries(cleaned)) {
      if (!conflictIds.has(id) || chainPaths.has(p) || locked.has(p)) continue;
      const node = nodeByPath.get(p);
      if (!node) continue;
      const without = Object.fromEntries(Object.entries(cleaned).filter(([k]) => k !== p && !k.startsWith(`${p}/`)));
      const alt = node.slot.allowedItemIds
        .filter((cid) => cid !== id && isAvail(cid) && findConflicts(index, weaponId, without, p, cid).length === 0)
        .sort((a, b) => Number(bundled.has(b)) - Number(bundled.has(a)) || unitCost(a) - unitCost(b) || a.localeCompare(b))[0];
      if (alt) {
        without[p] = alt;
        cleaned = cleanAndFillRequired(index, weaponId, without, isAvail, unitCost, bundled, requiredModIds);
        acted = true;
        break;
      }
    }
    if (!acted) break;
  }

  return cleaned;
}

/** Bounded two-phase graph solver over EFT catalog records. */
export function solveGunsmith(
  index: WeaponCatalogIndex,
  req: GunsmithRequest,
  profile: AvailabilityProfile | null
): GameBuildResult {
  const o = req.objective;
  const w = index.weaponsById.get(o.base);
  const missing = (reason: string): GameBuildResult => ({
    status: "unknown",
    slots: {},
    price: null,
    manual: [reason],
    checked: 0,
    bounded: false,
  });
  if (!w) return missing("Базовый игровой предмет отсутствует в кэше");

  const base = resolveWeaponPrice(w, profile);
  const baseUnpriced = !base.available || base.priceRub === null;
  const basePriceRub = baseUnpriced ? 0 : (base.priceRub as number);

  const modPrices = new Map<string, ReturnType<typeof resolveModPrice>>();
  const cost = (id: string) => {
    const item = index.modsById.get(id);
    if (!item) return undefined;
    let p = modPrices.get(id);
    if (!p) {
      p = resolveModPrice(item, profile);
      modPrices.set(id, p);
    }
    return p;
  };

  const bundled = defaultPresetIdsFor(index, w);
  const isAvail = (id: string) => bundled.has(id) || Boolean(cost(id)?.available && cost(id)?.priceRub !== null);
  const unitCost = (id: string) => (bundled.has(id) ? 0 : cost(id)?.priceRub ?? Infinity);

  const category = new Map(o.groups.map((g) => [g, new Set(req.categories[g] ?? [])]));
  const presets = index.presetsByWeapon.get(w.id) ?? [];
  const reverseHosts = getReverseHosts(index);

  type Candidate = {
    slots: Record<string, string>;
    price: number;
    manual: string[];
    recoil: number;
    ergo: number;
    key: string;
    mode: "preset" | "estimate";
  };
  type CandidateRank = {
    hard: number;
    itemsMissing: number;
    conflicts: number;
    miss: number;
    price: number;
    quality: number;
    key: string;
    slots: Record<string, string>;
    failedKeys: Set<string>;
  };

  let best: Candidate | undefined;
  let uncertain: Candidate | undefined;
  let checked = 0;
  let bounded = false;
  const seen = new Set<string>();
  let closest: CandidateRank | undefined;
  let nearReasons: string[] = [];

  const order = (a: CandidateRank, b: CandidateRank) =>
    a.itemsMissing - b.itemsMissing ||
    a.conflicts - b.conflicts ||
    a.hard - b.hard ||
    a.miss - b.miss ||
    a.price - b.price ||
    a.quality - b.quality ||
    a.key.localeCompare(b.key);

  const visit = (slots: Record<string, string>, sourcePreset?: WeaponPreset): CandidateRank | undefined => {
    if (checked >= LIMIT) {
      bounded = true;
      return undefined;
    }
    const key = JSON.stringify(Object.entries(slots).sort(([a], [b]) => a.localeCompare(b)));
    if (seen.has(key)) return undefined;
    seen.add(key);
    ++checked;

    const tree = collectSlotTree(index, w.id, slots);
    const missingReq = tree.filter(
      (n) => n.missingRequired || (n.installedMod && !n.slot.allowedItemIds.includes(n.installedMod.id))
    ).length;
    const nConflicts = listBuildConflicts(index, slots).length;
    let hard = missingReq + nConflicts;
    let miss = 0;
    let noOffer = 0;
    const failedStats: string[] = [];
    const failedKeys = new Set<string>();

    const ids = new Set(tree.flatMap((n) => (n.installedMod ? [n.installedMod.id] : [])));
    let itemsMissing = o.items.filter((id) => !ids.has(id)).length;
    hard += itemsMissing;

    const manual: string[] = [];
    if (baseUnpriced) {
      manual.push("Базовое оружие не продаётся для профиля (лут в рейде) — указана цена только за модули");
    }

    for (const g of o.groups) {
      const members = category.get(g);
      if (!members?.size) {
        manual.push("Нет данных о требуемой категории");
        continue;
      }
      if (![...ids].some((id) => members.has(id))) {
        hard++;
        itemsMissing++;
      }
    }

    let total = basePriceRub;
    const included = new Set(bundled);
    for (const n of tree) {
      const part = n.installedMod;
      if (!part || included.delete(part.id)) continue;
      const price = cost(part.id);
      if (!price?.available || price.priceRub === null) {
        hard++;
        noOffer++;
        continue;
      }
      total += price.priceRub;
    }

    const completePreset =
      sourcePreset &&
      sourcePreset.itemIds.filter((i) => i !== w.id).sort().join(",") ===
        tree
          .flatMap((n) => (n.installedMod ? [n.installedMod.id] : []))
          .sort()
          .join(",")
        ? sourcePreset
        : undefined;
    const size = completePreset && req.sizes[completePreset.id];
    const modules = tree.flatMap((n) => (n.installedMod ? [n.installedMod] : []));
    const stats = computeWeaponStats(index, w.id, slots, null, null);
    const recoil = completePreset
      ? completePreset.recoilVertical + completePreset.recoilHorizontal
      : stats.recoilVerticalWeapon + stats.recoilHorizontalWeapon;

    const hasMagSlot = tree.some((n) => n.slot.nameId === "mod_magazine");
    const installedMag = tree.find((n) => n.slot.nameId === "mod_magazine" && Number(n.installedMod?.capacity) > 0)?.installedMod;
    const magCapacity = installedMag?.capacity ?? undefined;

    // The quest field is named effectiveDistance in the feed, but measures
    // sighting range. The base gun's ballistic range cannot satisfy it.
    const effectiveDistance = stats.sightingRange > 0 ? stats.sightingRange : undefined;

    const values: Record<string, number | undefined> = {
      ergonomics: completePreset?.ergonomics ?? stats.ergonomics,
      recoil,
      weight: w.weight > 0 && modules.every(m => m.weight > 0) ? stats.weight : undefined,
      effectiveDistance,
      accuracy: completePreset?.moa ?? (w.centerOfImpact > 0 ? stats.moaWeapon : undefined),
      muzzleVelocity:
        w.defaultAmmoId && Number(index.ammosById.get(w.defaultAmmoId)?.initialSpeed) > 0
          ? stats.muzzleVelocity
          : undefined,
      magazineCapacity: magCapacity,
      width: size && Number.isInteger(size[0]) && size[0] > 0 ? size[0] : undefined,
      height: size && Number.isInteger(size[1]) && size[1] > 0 ? size[1] : undefined,
    };

    for (const [attrKey, c] of Object.entries(o.attrs)) {
      if (c.value === 0 && c.compareMethod === ">=" && IGNORES_ZERO.has(attrKey)) continue;
      if (attrKey === "durability") {
        manual.push("Проверьте прочность экземпляра в игре");
        continue;
      }
      if (attrKey === "magazineCapacity" && c.value > 0 && hasMagSlot && !installedMag && magCapacity === undefined) {
        hard++;
        miss += 1;
        failedStats.push(LABELS[attrKey] ?? attrKey);
        failedKeys.add(attrKey);
        continue;
      }
      const v = values[attrKey];
      const pass = v === undefined || !Number.isFinite(v) ? null : satisfies(v, c);
      if (pass === false) {
        hard++;
        miss += Math.abs(v! - c.value) / Math.max(1, Math.abs(c.value));
        failedStats.push(LABELS[attrKey] ?? attrKey);
        failedKeys.add(attrKey);
      } else if (pass === null) {
        if (attrKey === "effectiveDistance") failedKeys.add(attrKey);
        manual.push(
          attrKey === "width" || attrKey === "height"
            ? "Нет точного размера в ячейках"
            : `Не подтверждён игровой параметр: ${attrKey}`
        );
      }
    }

    const rank: CandidateRank = {
      hard,
      itemsMissing,
      conflicts: nConflicts,
      miss,
      price: total,
      quality: recoil - stats.ergonomics,
      key,
      slots,
      failedKeys,
    };

    if (hard) {
      if (!closest || order(rank, closest) < 0) {
        closest = rank;
        nearReasons = [];
        if (itemsMissing) nearReasons.push("Не выполнены условия по обязательным игровым предметам или категориям");
        if (missingReq || nConflicts) nearReasons.push("В ближайшем варианте есть незаполненные или несовместимые игровые слоты");
        if (noOffer) nearReasons.push("Часть игровых предложений недоступна для профиля либо без цены");
        if (failedStats.length) nearReasons.push("Не достигнуты пороги PvE-выгрузки: " + failedStats.slice(0, 3).join(", "));
        for (const text of manual) {
          if (!text.startsWith("Проверьте прочность") && !nearReasons.includes(text) && nearReasons.length < 4) {
            nearReasons.push(text);
          }
        }
      }
      return rank;
    }

    const c: Candidate = {
      slots,
      price: total,
      manual: [...new Set(manual)],
      recoil,
      ergo: values.ergonomics ?? stats.ergonomics,
      key,
      mode: completePreset ? "preset" : "estimate",
    };
    const known = c.manual.every((m) => m.startsWith("Проверьте прочность"));
    const old = known ? best : uncertain;
    if (
      !old ||
      c.price < old.price ||
      (c.price === old.price &&
        (c.recoil < old.recoil || (c.recoil === old.recoil && (c.ergo > old.ergo || (c.ergo === old.ergo && c.key < old.key)))))
    ) {
      if (known) best = c;
      else uncertain = c;
    }
    return rank;
  };

  // Seed initial frontier with catalog presets + cleaned base build.
  const frontier: CandidateRank[] = [];
  for (const preset of presets) {
    const built = buildFromPreset(index, w.id, preset.id);
    const r = visit(built, preset);
    if (r) frontier.push(r);
  }
  const emptySeed = cleanAndFillRequired(index, w.id, {}, isAvail, unitCost, bundled);
  const emptyRank = visit(emptySeed);
  if (emptyRank) frontier.push(emptyRank);

  // Build reverse-pruned root attachment chains for every required item and category.
  const requiredModIds = new Set<string>(o.items);
  const rootStarts = w.slots.map((sl) => ({ path: sl.id, slot: sl, baseCost: 0, localReuse: 0 }));

  type ReqTarget = { key: string; targets: Set<string>; canHost: Set<string>; rootChains: MountChain[] };
  const reqTargets: ReqTarget[] = [];

  for (const id of o.items) {
    const ts = new Set([id]);
    const canHost = collectCanHostSet(reverseHosts, ts, isAvail, 5);
    const rootChains = searchChainsFromSlots(index, rootStarts, ts, canHost, requiredModIds, isAvail, unitCost, 14, 5);
    reqTargets.push({ key: `item:${id}`, targets: ts, canHost, rootChains });
  }
  for (const g of o.groups) {
    const members = category.get(g);
    if (!members?.size) continue;
    const canHost = collectCanHostSet(reverseHosts, members, isAvail, 5);
    const rootChains = searchChainsFromSlots(index, rootStarts, members, canHost, requiredModIds, isAvail, unitCost, 12, 5);
    reqTargets.push({ key: `group:${g}`, targets: members, canHost, rootChains });
  }
  // Constrained targets (fewest mount chains or unique base rails/mounts) go first.
  reqTargets.sort((a, b) => a.rootChains.length - b.rootChains.length || a.key.localeCompare(b.key));

  let beam = [...frontier].sort(order).slice(0, 14);

  // PHASE 1: Install every required item & group (local reuse on mounted parents first, then root chains).
  for (const rt of reqTargets) {
    if (bounded || (rt.rootChains.length === 0 && rt.canHost.size === 0)) continue;
    const nextBeam: CandidateRank[] = [];
    const seeds = beam.slice(0, 12);

    for (const st of seeds) {
      const existingIds = new Set(Object.values(st.slots));
      const alreadyHas = [...rt.targets].some((id) => existingIds.has(id));
      if (alreadyHas) nextBeam.push(st);

      const localChains = alreadyHas
        ? []
        : findLocalChainsInSlots(index, w.id, st.slots, rt.targets, rt.canHost, requiredModIds, isAvail, unitCost, 8);

      const merged = [...localChains, ...rt.rootChains];
      for (const ch of merged.slice(0, alreadyHas ? 2 : 12)) {
        if (checked >= LIMIT) {
          bounded = true;
          break;
        }
        const applied = applyChainAtomic(
          index,
          w.id,
          st.slots,
          ch.steps,
          o.items,
          o.groups,
          category,
          isAvail,
          unitCost,
          bundled,
          requiredModIds
        );
        if (!applied) continue;
        const r = visit(applied);
        if (r) nextBeam.push(r);
      }
      if (bounded) break;
    }

    if (nextBeam.length > 0) {
      const dedup = new Map<string, CandidateRank>();
      for (const r of nextBeam) {
        if (!dedup.has(r.key)) dedup.set(r.key, r);
      }
      beam = [...dedup.values()].sort(order).slice(0, 16);
    }
  }

  // Phase 1b: If effectiveDistance constraint isn't met yet, attach compatible optics onto existing mounts or via root chains.
  const distConstraint = o.attrs.effectiveDistance;
  if (distConstraint && distConstraint.value > 0 && !bounded && beam.some((b) => b.failedKeys.has("effectiveDistance"))) {
    const scopeTargets = new Set<string>();
    for (const mod of index.modsById.values()) {
      if (mod.sightingRange > 0 && satisfies(mod.sightingRange, distConstraint) === true && isAvail(mod.id)) {
        scopeTargets.add(mod.id);
      }
    }
    const scopeCanHost = collectCanHostSet(reverseHosts, scopeTargets, isAvail, 4);
    const scopeRootChains = searchChainsFromSlots(
      index,
      rootStarts,
      scopeTargets,
      scopeCanHost,
      requiredModIds,
      isAvail,
      unitCost,
      10,
      4
    );
    const extra: CandidateRank[] = [...beam];
    for (const st of beam.slice(0, 8)) {
      if (!st.failedKeys.has("effectiveDistance")) continue;
      const localScopes = findLocalChainsInSlots(
        index,
        w.id,
        st.slots,
        scopeTargets,
        scopeCanHost,
        requiredModIds,
        isAvail,
        unitCost,
        6
      );
      for (const ch of [...localScopes, ...scopeRootChains].slice(0, 10)) {
        if (checked >= LIMIT) {
          bounded = true;
          break;
        }
        const applied = applyChainAtomic(
          index,
          w.id,
          st.slots,
          ch.steps,
          o.items,
          o.groups,
          category,
          isAvail,
          unitCost,
          bundled,
          requiredModIds
        );
        if (!applied) continue;
        const r = visit(applied);
        if (r) extra.push(r);
      }
      if (bounded) break;
    }
    beam = extra.sort(order).slice(0, 16);
  }

  // Phase 1c: If magazineCapacity constraint isn't met yet, swap compatible magazines into mod_magazine.
  const magConstraint = o.attrs.magazineCapacity;
  if (magConstraint && magConstraint.value > 0 && !bounded && beam.some((b) => b.failedKeys.has("magazineCapacity"))) {
    const extra: CandidateRank[] = [...beam];
    for (const st of beam.slice(0, 8)) {
      if (!st.failedKeys.has("magazineCapacity")) continue;
      const tree = collectSlotTree(index, w.id, st.slots);
      const magNode = tree.find((n) => n.slot.nameId === "mod_magazine");
      if (!magNode) continue;
      const locked = collectProtectedPaths(tree, o.items, o.groups, category);
      if (locked.has(magNode.path) && st.slots[magNode.path] && requiredModIds.has(st.slots[magNode.path])) continue;

      const mags = magNode.slot.allowedItemIds
        .map((id) => index.modsById.get(id))
        .filter((m): m is WeaponMod => Boolean(m && isAvail(m.id) && m.capacity && satisfies(m.capacity, magConstraint) === true))
        .sort((a, b) => unitCost(a.id) - unitCost(b.id) || b.ergonomicsModifier - a.ergonomicsModifier || a.id.localeCompare(b.id));

      for (const m of mags.slice(0, 6)) {
        if (checked >= LIMIT) {
          bounded = true;
          break;
        }
        const applied = applyChainAtomic(
          index,
          w.id,
          st.slots,
          [[magNode.path, m.id]],
          o.items,
          o.groups,
          category,
          isAvail,
          unitCost,
          bundled,
          requiredModIds
        );
        if (!applied) continue;
        const r = visit(applied);
        if (r) extra.push(r);
      }
      if (bounded) break;
    }
    beam = extra.sort(order).slice(0, 16);
  }

  // PHASE 2: Stat-targeted refinement over unlocked slots (recoil, ergonomics, weight, accuracy, cost) + container swaps.
  const support = new Set<string>([...o.items, ...o.groups.flatMap((g) => req.categories[g] ?? [])]);
  for (let d = 0; d < 2; d++) {
    const parents: string[] = [];
    for (const mod of index.modsById.values()) {
      if (!support.has(mod.id) && mod.slots.some((sl) => sl.allowedItemIds.some((id) => support.has(id)))) {
        parents.push(mod.id);
      }
    }
    if (!parents.length) break;
    for (const p of parents) support.add(p);
  }

  for (let depth = 0; depth < 14 && beam.length > 0 && !bounded; depth++) {
    const nextRank: CandidateRank[] = [];
    const curBestHard = beam[0].hard;
    const maxSeeds = curBestHard === 0 ? Math.min(4, beam.length) : Math.min(8, beam.length);

    for (const st of beam.slice(0, maxSeeds)) {
      const seed = st.slots;
      const tree = collectSlotTree(index, w.id, seed);
      const locked = collectProtectedPaths(tree, o.items, o.groups, category);
      const needRecoil = st.failedKeys.has("recoil");
      const needErgo = st.failedKeys.has("ergonomics");
      const needWeight = st.failedKeys.has("weight");
      const needDist = st.failedKeys.has("effectiveDistance");
      const needMag = st.failedKeys.has("magazineCapacity");

      for (const n of tree) {
        if (bounded) break;
        const isLockedExact = locked.has(n.path) && seed[n.path] && requiredModIds.has(seed[n.path]);
        if (isLockedExact) continue;

        const ranked = n.slot.allowedItemIds
          .map((id) => index.modsById.get(id))
          .filter((m): m is WeaponMod => m !== undefined && isAvail(m.id));
        if (ranked.length === 0) continue;

        const bestOf = (score: (m: WeaponMod) => number, limit = 2) =>
          [...ranked]
            .sort((a, b) => score(a) - score(b) || unitCost(a.id) - unitCost(b.id) || a.id.localeCompare(b.id))
            .slice(0, limit)
            .map((m) => m.id);

        const picks = new Set<string>();
        for (const id of bestOf((m) => unitCost(m.id), curBestHard === 0 ? 3 : 2)) picks.add(id);
        if (needRecoil || curBestHard === 0) for (const id of bestOf((m) => m.recoilModifier, needRecoil ? 4 : 1)) picks.add(id);
        if (needErgo || curBestHard === 0) for (const id of bestOf((m) => -m.ergonomicsModifier, needErgo ? 4 : 1)) picks.add(id);
        if (needWeight) for (const id of bestOf((m) => m.weight, 4)) picks.add(id);
        if (needDist) {
          for (const m of ranked) {
            if (m.sightingRange > 0 && distConstraint && satisfies(m.sightingRange, distConstraint) === true) picks.add(m.id);
          }
          for (const id of bestOf((m) => -m.sightingRange, 3)) picks.add(id);
        }
        if (needMag && n.slot.nameId === "mod_magazine") {
          for (const id of bestOf((m) => (m.capacity && magConstraint && satisfies(m.capacity, magConstraint) ? 0 : 1), 4)) picks.add(id);
        }
        for (const m of ranked) {
          if (support.has(m.id)) picks.add(m.id);
        }

        for (const id of picks) {
          if (checked >= LIMIT) {
            bounded = true;
            break;
          }
          if (seed[n.path] === id) continue;
          const nextSlots: Record<string, string> = { ...seed, [n.path]: id };
          if (locked.has(n.path)) {
            const nextTree = collectSlotTree(index, w.id, nextSlots);
            const nextIds = new Set(nextTree.flatMap((x) => (x.installedMod ? [x.installedMod.id] : [])));
            if (o.items.some((rid) => Object.values(seed).includes(rid) && !nextIds.has(rid))) continue;
          }
          const cleaned = applyChainAtomic(
            index,
            w.id,
            nextSlots,
            [[n.path, id]],
            o.items,
            o.groups,
            category,
            isAvail,
            unitCost,
            bundled,
            requiredModIds
          );
          if (!cleaned) continue;
          const r = visit(cleaned);
          if (r && (r.itemsMissing <= st.itemsMissing || r.hard < st.hard)) {
            nextRank.push(r);
          }
        }

        if (!n.slot.required && Object.hasOwn(seed, n.path) && !locked.has(n.path)) {
          if (checked >= LIMIT) {
            bounded = true;
            break;
          }
          const stripped = Object.fromEntries(
            Object.entries(seed).filter(([k]) => k !== n.path && !k.startsWith(`${n.path}/`))
          );
          const r = visit(stripped);
          if (r) nextRank.push(r);
        }
      }
    }

    if (nextRank.length === 0) break;
    const dedup = new Map<string, CandidateRank>();
    for (const r of nextRank) {
      if (!dedup.has(r.key)) dedup.set(r.key, r);
    }
    const sortedNext = [...dedup.values()].sort(order);
    const prevTop = beam[0];
    beam = sortedNext.slice(0, 14);
    if (prevTop.hard === 0 && beam[0].hard === 0 && beam[0].price >= prevTop.price && depth >= 2) break;
  }

  // PHASE 2b: Greedy cost-reduction pass on the best found build.
  const winner = best ?? uncertain;
  if (winner && !bounded && checked < LIMIT) {
    let improved = true;
    while (improved && !bounded && checked < LIMIT) {
      improved = false;
      const cur = best ?? uncertain;
      if (!cur) break;
      const startPrice = cur.price;
      const tree = collectSlotTree(index, w.id, cur.slots);
      const locked = collectProtectedPaths(tree, o.items, o.groups, category);

      for (const n of tree) {
        if (checked >= LIMIT) {
          bounded = true;
          break;
        }
        if (locked.has(n.path) || !n.installedMod || bundled.has(n.installedMod.id)) continue;
        if (!n.slot.required) {
          const stripped = pruneOrphanSlots(
            index,
            w.id,
            Object.fromEntries(Object.entries(cur.slots).filter(([k]) => k !== n.path && !k.startsWith(`${n.path}/`)))
          );
          const r = visit(stripped);
          if (r && r.hard === 0 && r.price < startPrice) {
            improved = true;
            break;
          }
        }
        const curModCost = unitCost(n.installedMod.id);
        const cheaper = n.slot.allowedItemIds
          .filter((id) => id !== n.installedMod!.id && isAvail(id) && unitCost(id) < curModCost)
          .sort((a, b) => unitCost(a) - unitCost(b) || a.localeCompare(b))
          .slice(0, 2);
        for (const id of cheaper) {
          if (checked >= LIMIT) {
            bounded = true;
            break;
          }
          const swapped = cleanAndFillRequired(index, w.id, { ...cur.slots, [n.path]: id }, isAvail, unitCost, bundled, requiredModIds);
          const r = visit(swapped);
          if (r && r.hard === 0 && r.price < startPrice) {
            improved = true;
            break;
          }
        }
        if (improved) break;
      }
    }
  }

  const c = best ?? uncertain;
  if (!c) {
    return {
      status: "no_candidate",
      slots: {},
      price: null,
      manual: nearReasons.length ? nearReasons : ["Нет проверяемой конфигурации в доступном каталоге"],
      checked,
      bounded,
    };
  }
  const manual = [...c.manual];
  if (manual.includes("Нет точного размера в ячейках")) manual.push("Проверьте габариты в ячейках в игре");
  manual.push("Приём квестового предмета в клиенте EFT не проверен");
  return {
    status: best ? "available" : "unknown",
    slots: c.slots,
    price: c.price,
    manual,
    checked,
    bounded,
    mode: c.mode,
  };
}
