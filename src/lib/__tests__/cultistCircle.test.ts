import { describe, expect, it } from "vitest";
import { CULTIST_RECIPES } from "../../data/cultistRecipes";
import type { MarketItem } from "../../types/models";
import {
  computeBaseValueFromTraderSell,
  evaluateCultistThreshold,
  findCheapestCultistCombos,
  formatCultistDuration,
  getAmuletBonusFraction,
  getItemCultistBaseValue,
  getRequiredRawBaseValue,
  matchCultistRecipe,
  resolveCultistSlot,
  type CultistSlotEntry,
} from "../cultistCircle";

function makeItem(overrides: Partial<MarketItem>): MarketItem {
  return {
    id: overrides.id ?? "item_default",
    name: overrides.name ?? "Тестовый предмет",
    shortName: overrides.shortName ?? "Тест",
    enSlug: overrides.enSlug ?? "test item",
    width: overrides.width ?? 1,
    height: overrides.height ?? 1,
    fleaPrice: overrides.fleaPrice ?? 50_000,
    avg24hPrice: overrides.avg24hPrice ?? 50_000,
    lastLowPrice: overrides.lastLowPrice ?? 45_000,
    lastOfferCount: overrides.lastOfferCount ?? 20,
    lastScan: null,
    minFleaLevel: overrides.minFleaLevel ?? 15,
    noFlea: overrides.noFlea ?? false,
    bestTraderName: overrides.bestTraderName ?? "Терапевт",
    bestTraderPrice: overrides.bestTraderPrice ?? 25_000,
    buyFromTrader: null,
    pricePerSlot: 50_000,
    category: overrides.category ?? "barter",
    ammo: null,
    basePrice: overrides.basePrice ?? 100_000,
    stackMaxSize: overrides.stackMaxSize ?? 1,
    isQuestItem: overrides.isQuestItem ?? false,
  };
}

describe("cultistCircle engine", () => {
  it("revalues recipe slots after offline use, respects alternatives and preserves manual input", () => {
    const recipe = CULTIST_RECIPES.find(r => r.id === "rep_pmc_origins")!;
    const input = recipe.inputs[0];
    const selection = { input, key: "first" };
    const manual = { key: "second", name: "Вручную", source: "manual" as const, baseValue: 123, fleaPrice: null };
    const market = new Map<string, MarketItem>();
    expect(resolveCultistSlot(selection, market).baseValue).toBe(0);
    const alt = { ...makeItem({ id: input.altItemIds![0], avg24hPrice: 41000 }), fleaPrice: null };
    market.set(alt.id, alt);
    const slot = resolveCultistSlot(selection, market);
    expect(slot.fleaPrice).toBe(41000);
    expect(matchCultistRecipe([slot], [recipe])).toBe(recipe);
    market.set(input.itemId!, makeItem({ id: input.itemId, basePrice: 123456, noFlea: true }));
    expect(resolveCultistSlot(selection, market)).toMatchObject({ itemId: input.itemId, baseValue: 123456, fleaPrice: null });
    expect(resolveCultistSlot(manual, market)).toEqual(manual);
  });

  it("evaluates official thresholds from 0 to 400k+", () => {
    expect(evaluateCultistThreshold(5_000).tier.timerLabel).toBe("2 ч");
    expect(evaluateCultistThreshold(350_000).tier.timerLabel).toBe("12 ч");

    const t350 = evaluateCultistThreshold(350_001);
    expect(t350.tier.id).toBe("t350k");
    expect(t350.reached350k).toBe(true);
    expect(t350.reached400k).toBe(false);
    expect(t350.missingTo400k).toBe(49_999);

    const t400 = evaluateCultistThreshold(400_000);
    expect(t400.tier.id).toBe("t400k");
    expect(t400.reached400k).toBe(true);
    expect(t400.missingTo400k).toBe(0);
  });

  it("computes Sacred Amulet +15% bonus and Hideout Management scaling", () => {
    expect(getAmuletBonusFraction(false, 50)).toBe(0);
    expect(getAmuletBonusFraction(true, 0)).toBeCloseTo(0.15, 5);
    expect(getAmuletBonusFraction(true, 50)).toBeCloseTo(0.225, 5);

    expect(getRequiredRawBaseValue(400_000, false, 0)).toBe(400_000);
    // 400_000 / 1.15 = 347_826.08 -> 347_827
    expect(getRequiredRawBaseValue(400_000, true, 0)).toBe(347_827);
  });

  it("prefers handbook basePrice and falls back to trader buyback formula", () => {
    expect(computeBaseValueFromTraderSell(50_000, 0.5)).toBe(100_000);
    expect(computeBaseValueFromTraderSell(60_000, 0.6)).toBe(100_000);

    const handbookItem = makeItem({
      basePrice: 145_000,
      bestTraderPrice: 73_950,
    });
    const res1 = getItemCultistBaseValue(handbookItem);
    expect(res1.baseValue).toBe(145_000);
    expect(res1.source).toBe("handbook");
    expect(res1.traderMult).toBeCloseTo(0.51, 2);

    const fallbackItem = makeItem({
      basePrice: 0,
      bestTraderName: "Прапор",
      bestTraderPrice: 40_000,
    });
    const res2 = getItemCultistBaseValue(fallbackItem);
    expect(res2.baseValue).toBe(100_000);
    expect(res2.source).toBe("traderFormula");
  });

  it("matches single-item, multi-count, and multi-item fixed recipes accurately", () => {
    const killaSlot: CultistSlotEntry = {
      key: "s1",
      itemId: "66572c82ad599021091c6118",
      name: "Фигурка Киллы",
      baseValue: 100_000,
      fleaPrice: 80_000,
      source: "market",
    };
    expect(matchCultistRecipe([killaSlot], CULTIST_RECIPES)?.id).toBe("fig_killa");

    // Extra unrelated item breaks exact fixed recipe match
    const extraSlot: CultistSlotEntry = {
      key: "s2",
      itemId: "590c392f86f77444754deb29",
      name: "SSD диск",
      baseValue: 80_000,
      fleaPrice: 60_000,
      source: "market",
    };
    expect(matchCultistRecipe([killaSlot, extraSlot], CULTIST_RECIPES)).toBeNull();

    // 5x Cultist figurines -> Cultist knife
    const fiveCultists: CultistSlotEntry[] = Array.from({ length: 5 }, (_, i) => ({
      key: `c${i}`,
      itemId: "655c669103999d3c810c025b",
      name: "Фигурка Сектанта",
      baseValue: 100_000,
      fleaPrice: 85_000,
      source: "market",
    }));
    const cult5 = matchCultistRecipe(fiveCultists, CULTIST_RECIPES);
    expect(cult5?.id).toBe("fig_cultist_5");
    expect(formatCultistDuration(cult5!.durationMinutes)).toBe("11 ч 06 мин");

    // 3x Christmas ornaments -> Ded Moroz x2
    const ornSlots: CultistSlotEntry[] = [
      { key: "o1", itemId: "5df8a77486f77412672a1e3f", name: "Фиолетовый шар", baseValue: 1000, fleaPrice: 1000, source: "market" },
      { key: "o2", itemId: "5df8a6a186f77412640e2e80", name: "Красный шар", baseValue: 1000, fleaPrice: 1000, source: "market" },
      { key: "o3", itemId: "5df8a72c86f77412640e2e83", name: "Серебристый шар", baseValue: 1000, fleaPrice: 1000, source: "market" },
    ];
    expect(matchCultistRecipe(ornSlots, CULTIST_RECIPES)?.id).toBe("seas_orn_trio");
  });

  it("finds cheapest flea combinations while excluding fixed recipes, stackables, and high-level locks", () => {
    const items: MarketItem[] = [
      // Excluded: single-item fixed recipe (Soap)
      makeItem({
        id: "5c13cd2486f774072c757944",
        name: "Кусок мыла",
        basePrice: 120_000,
        fleaPrice: 10_000,
      }),
      // Excluded: quest item
      makeItem({
        id: "quest1",
        name: "Квестовый маяк",
        basePrice: 200_000,
        fleaPrice: 5_000,
        isQuestItem: true,
      }),
      // Excluded if playerLevel < 35
      makeItem({
        id: "high_lvl",
        name: "Ключ хай-лвл",
        basePrice: 120_000,
        fleaPrice: 30_000,
        minFleaLevel: 35,
      }),
      // Valid: Poster x4 = 400k base for 200k flea
      makeItem({
        id: "poster_cheap",
        name: "Плакат концерта",
        basePrice: 100_000,
        fleaPrice: 50_000,
        minFleaLevel: 15,
      }),
      // Valid slightly pricier item
      makeItem({
        id: "ssd_item",
        name: "SSD диск",
        basePrice: 80_000,
        fleaPrice: 55_000,
        minFleaLevel: 15,
      }),
      // Cheaper combo candidate when combined with a 150k base item:
      makeItem({
        id: "big_base",
        name: "Редкий модуль",
        basePrice: 350_000,
        fleaPrice: 150_000,
        minFleaLevel: 15,
      }),
      makeItem({
        id: "cheap_filler",
        name: "Мелкий переходник",
        basePrice: 55_000,
        fleaPrice: 25_000,
        minFleaLevel: 15,
      }),
    ];

    const res = findCheapestCultistCombos(items, {
      targetValue: 400_000,
      amuletEnabled: false,
      hideoutManagementLevel: 0,
      playerLevel: 20,
      respectFleaLevel: true,
    });

    expect(res.requiredRawValue).toBe(400_000);
    // Soap, quest item, and high_lvl must be excluded
    const ids = res.uniformCombos.map((c) => c.parts[0].item.id);
    expect(ids).not.toContain("5c13cd2486f774072c757944");
    expect(ids).not.toContain("quest1");
    expect(ids).not.toContain("high_lvl");

    // 4x poster = 200k beats 2x big_base (300k)
    expect(res.uniformCombos[0].parts[0].item.id).toBe("poster_cheap");
    expect(res.uniformCombos[0].totalFleaPrice).toBe(200_000);

    // Mixed: big_base (350k @ 150k) + cheap_filler (55k @ 25k) = 405k @ 175k!
    expect(res.bestMixedCombo).not.toBeNull();
    expect(res.bestMixedCombo!.totalFleaPrice).toBe(175_000);
    expect(res.bestMixedCombo!.totalBaseValue).toBe(405_000);
  });
});
