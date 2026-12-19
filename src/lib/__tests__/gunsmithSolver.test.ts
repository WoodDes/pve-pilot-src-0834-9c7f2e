import { describe, expect, it, vi } from "vitest";
import { gunsmithQuests, gunsmithMaster12, gameCategoryMembers, gameInventorySizes } from "../../data/gunsmithQuests";
import seed from "../../data/seed_weapons_ru.json";
import journal from "../../data/seed_catalog_ru.json";
import type { WeaponCatalog, WeaponMod } from "../../types/models";
import {
  collectSlotTree,
  computeWeaponStats,
  indexWeaponCatalog,
  listBuildConflicts,
  type WeaponCatalogIndex,
} from "../weaponBuilder";
import { solveGunsmith } from "../gunsmithSolver";

describe("PvE quest evidence and in-game inventory cells", () => {
  it("separates 25 numbered quests (26 objectives) from the additional Master 12", () => {
    expect(gunsmithQuests).toHaveLength(25);
    expect(new Set(gunsmithQuests.map((q) => q.id)).size).toBe(25);
    expect(gunsmithQuests.flatMap((q) => q.objectives)).toHaveLength(26);
    expect(gunsmithQuests.filter((q) => q.legacyKappaRequired)).toHaveLength(22);
    expect(gunsmithQuests.every((q) => !q.kappaRequired)).toBe(true);
    expect(gunsmithQuests.map((q) => q.id)).not.toContain(gunsmithMaster12.id);
    expect(journal.tasks.some((t) => t.id === gunsmithMaster12.id)).toBe(true);
    expect(gunsmithMaster12.legacyPart).toBeNull();
    expect(gunsmithMaster12.kappaRequired).toBe(false);
    expect(new Set(gunsmithMaster12.objectiveIds).size).toBe(3);
  });

  it("keeps an unmeasured virtual grid editable without claiming client acceptance", () => {
    const orig = seed as unknown as WeaponCatalog;
    const w = {
      ...orig.weapons[0],
      id: "virtual-token",
      slots: [],
      allPrices: [],
      fleaPrice: null,
      bestPrice: { sourceType: "trader" as const, priceRub: 5, traderName: "Game", traderLevel: 1 },
    };
    const index = indexWeaponCatalog({ ...orig, weapons: [w], mods: [], presets: [] });
    const result = solveGunsmith(
      index,
      {
        objective: { id: "tile-size", base: w.id, items: [], groups: [], attrs: { width: { value: 4, compareMethod: "<=" } } },
        sizes: {},
        categories: {},
      },
      null
    );
    expect(result.status).toBe("unknown");
    expect(result.price).toBe(5);
    expect(result.mode).toBe("estimate");
    expect(result.manual).toContain("Проверьте габариты в ячейках в игре");
    expect(result.manual).toContain("Приём квестового предмета в клиенте EFT не проверен");

    const preset = { ...orig.presets[0], id: "tile", baseWeaponId: w.id, itemIds: [w.id], isDefault: true };
    const measured = indexWeaponCatalog({ ...orig, weapons: [w], mods: [], presets: [preset] });
    const checkWidth = (width: number) =>
      solveGunsmith(
        measured,
        {
          objective: { id: "tile-width", base: w.id, items: [], groups: [], attrs: { width: { value: 4, compareMethod: "<=" } } },
          sizes: { tile: [width, 1] },
          categories: {},
        },
        null
      );
    expect(checkWidth(4).status).toBe("available");
    expect(checkWidth(5).status).toBe("no_candidate");
    expect(checkWidth(0).status).toBe("unknown");
    expect(checkWidth(1.75).status).toBe("unknown");
  });

  it("satisfies effectiveDistance via sightingRange, enforces mod_magazine, and builds mods for unpriced loot bases", () => {
    const orig = seed as unknown as WeaponCatalog;
    const scope: WeaponMod = {
      ...orig.mods[0],
      id: "virtual-scope-800",
      name: "Optic 800",
      shortName: "Optic 800",
      sightingRange: 800,
      ergonomicsModifier: -2,
      recoilModifier: 0,
      weight: 0.4,
      slots: [],
      conflictingItemIds: [],
      conflictingSlotIds: [],
      allPrices: [{ sourceType: "trader", priceRub: 12000, traderName: "Test", traderLevel: 1 }],
      fleaPrice: null,
      bestPrice: { sourceType: "trader", priceRub: 12000, traderName: "Test", traderLevel: 1 },
    };
    const mag60: WeaponMod = {
      ...orig.mods[0],
      id: "virtual-mag-60",
      name: "Mag 60",
      shortName: "Mag 60",
      capacity: 60,
      sightingRange: 0,
      ergonomicsModifier: -5,
      recoilModifier: 0,
      weight: 0.5,
      slots: [],
      conflictingItemIds: [],
      conflictingSlotIds: [],
      allPrices: [{ sourceType: "trader", priceRub: 8000, traderName: "Test", traderLevel: 1 }],
      fleaPrice: null,
      bestPrice: { sourceType: "trader", priceRub: 8000, traderName: "Test", traderLevel: 1 },
    };
    const w = {
      ...orig.weapons[0],
      id: "virtual-rifle",
      effectiveDistance: 400,
      sightingRange: 100,
      slots: [
        { id: "slot-scope", name: "Scope", nameId: "mod_scope", required: false, allowedItemIds: [scope.id] },
        { id: "slot-mag", name: "Mag", nameId: "mod_magazine", required: false, allowedItemIds: [mag60.id] },
      ],
      allPrices: [{ sourceType: "trader" as const, priceRub: 25000, traderName: "Test", traderLevel: 1 }],
      fleaPrice: null,
      bestPrice: { sourceType: "trader" as const, priceRub: 25000, traderName: "Test", traderLevel: 1 },
    };

    const pricedIndex = indexWeaponCatalog({ ...orig, weapons: [w], mods: [scope, mag60], presets: [] });
    const pricedRes = solveGunsmith(
      pricedIndex,
      {
        objective: {
          id: "range-and-mag",
          base: w.id,
          items: [],
          groups: [],
          attrs: {
            effectiveDistance: { value: 800, compareMethod: ">=" },
            magazineCapacity: { value: 60, compareMethod: ">=" },
          },
        },
        sizes: {},
        categories: {},
      },
      null
    );
    expect(pricedRes.status).toBe("available");
    expect(pricedRes.slots["slot-scope"]).toBe(scope.id);
    expect(pricedRes.slots["slot-mag"]).toBe(mag60.id);
    expect(pricedRes.price).toBe(45000);

    const bare = { ...w, slots: [], sightingRange: 0, effectiveDistance: 500 };
    const checkRange = (range: number) => solveGunsmith(
      indexWeaponCatalog({ ...orig, weapons: [{ ...bare, sightingRange: range }], mods: [], presets: [] }),
      { objective: { id:"range",base:w.id,items:[],groups:[],
        attrs:{effectiveDistance:{value:100,compareMethod:">="}} }, sizes:{},categories:{} }, null);
    expect(checkRange(0).status).toBe("unknown");
    expect(checkRange(99).status).toBe("no_candidate");
    expect(checkRange(100).status).toBe("available");

    // A capacity on a non-magazine attachment proves nothing about feeding.
    const incomplete = indexWeaponCatalog({...orig, weapons:[{...w,slots:[w.slots[0]]}],
      mods:[{...scope,capacity:60,weight:0}],presets:[]});
    for (const [name,compareMethod,value] of [["magazineCapacity",">=",30],["weight","<=",100]] as const) {
      const result = solveGunsmith(incomplete,{objective:{id:name,base:w.id,items:[scope.id],groups:[],
        attrs:{[name]:{value,compareMethod}}},categories:{},sizes:{}},null);
      expect(result.status).toBe("unknown");
      expect(result.manual.join(" ")).toContain(name);
    }

    // Unpriced base weapon (loot-only like PKP): still builds required mods and exposes openable mod cost.
    const unpricedW = { ...w, id: "virtual-loot-gun", allPrices: [], bestPrice: null, fleaPrice: null };
    const unpricedIndex = indexWeaponCatalog({ ...orig, weapons: [unpricedW], mods: [scope, mag60], presets: [] });
    const lootRes = solveGunsmith(
      unpricedIndex,
      {
        objective: {
          id: "loot-gun-mods",
          base: unpricedW.id,
          items: [scope.id],
          groups: [],
          attrs: { effectiveDistance: { value: 800, compareMethod: ">=" } },
        },
        sizes: {},
        categories: {},
      },
      null
    );
    expect(lootRes.status).toBe("unknown");
    expect(lootRes.price).toBe(12000);
    expect(lootRes.slots["slot-scope"]).toBe(scope.id);
    expect(lootRes.manual).toContain("Базовое оружие не продаётся для профиля (лут в рейде) — указана цена только за модули");
  });

  it("solves all 26 objectives cleanly on the local snapshot and synthetic LL4 level-40 profile", async () => {
    const { liveIndex } = await vi.importActual<{ liveIndex: () => WeaponCatalogIndex }>("../../../tests/regression/harness");
    const index = liveIndex();
    const tally = { available: 0, unknown: 0, no_candidate: 0 };

    for (const q of gunsmithQuests) {
      for (const objective of q.objectives) {
        const r = solveGunsmith(
          index,
          { objective, categories: gameCategoryMembers, sizes: gameInventorySizes },
          { playerLevel: 40, defaultTraderLevel: 4, allowQuestLocked: false }
        );
        tally[r.status]++;
        expect(r.checked).toBeLessThanOrEqual(9000);
        expect(r.price).not.toBeNull();
        expect(r.manual).toContain("Приём квестового предмета в клиенте EFT не проверен");

        const tree = collectSlotTree(index, objective.base, r.slots);
        expect(tree.filter((n) => n.missingRequired)).toHaveLength(0);
        expect(listBuildConflicts(index, r.slots)).toHaveLength(0);

        const installedIds = new Set(tree.flatMap((n) => (n.installedMod ? [n.installedMod.id] : [])));
        for (const reqItem of objective.items) expect(installedIds.has(reqItem)).toBe(true);
        for (const grp of objective.groups) {
          expect(gameCategoryMembers[grp].some((id) => installedIds.has(id))).toBe(true);
        }

        const stats = computeWeaponStats(index, objective.base, r.slots, null, null);
        if (objective.attrs.ergonomics?.value > 0) {
          expect(stats.ergonomics).toBeGreaterThanOrEqual(objective.attrs.ergonomics.value);
        }
        if (objective.attrs.magazineCapacity?.value > 0 && tree.some((n) => n.slot.nameId === "mod_magazine")) {
          const mag = tree.find((n) => n.slot.nameId === "mod_magazine")?.installedMod;
          expect(mag?.capacity).toBeGreaterThan(0);
        }

        if (r.manual.includes("Нет точного размера в ячейках")) {
          expect(r.status).toBe("unknown");
          expect(r.manual).toContain("Проверьте габариты в ячейках в игре");
        }
      }
    }

    console.info("PvE level 40 / LL4 game-only results:", tally);
    expect(tally).toEqual({ available: 20, unknown: 6, no_candidate: 0 });
  }, 90000);
});
