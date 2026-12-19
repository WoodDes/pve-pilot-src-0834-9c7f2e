/**
 * v0.6.4 regression on the LIVE catalog snapshot (tests/fixtures/*_20261210.json.gz, 172 weapons).
 * Run: `npm run test:regression` (heavy: ~10–15k auto-builds; not part of `npm test`).
 */
import { describe, expect, it } from "vitest";
import { searchAmmoTopBlocks, searchMarketItems } from "../../src/lib/marketUtils";
import { runAutoBuildRequest } from "../../src/lib/autoBuildProtocol";
import {
  autoBuildWeaponDetailed,
  buildFromPreset,
  collectSlotTree,
  findConflicts,
  getSightCategory,
  listBuildConflicts,
} from "../../src/lib/weaponBuilder";
import { magazineCapacityTargets, resolveModPrice } from "../../src/lib/buildRules";
import {
  BUDGET_GRID,
  GOALS,
  MAIN_BUDGET,
  REF_PROFILE,
  budgetGrid,
  engine063,
  liveIndex,
  loadLiveCatalog,
  loadLiveMarket,
  makeEngine063,
  sweepAll,
  type SweepSummary,
} from "./harness";

const T = 30 * 60 * 1000; // generous per-test timeout for slow CI runners

function counters(s: SweepSummary, key: string): number {
  return (s.byPractical.ON[key] ?? 0) + (s.byPractical.OFF[key] ?? 0);
}

const HARD_ZERO = [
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
  "avoidableWaste",
  "validatorFail",
];

function expectClean(s: SweepSummary, label: string) {
  const bad: Record<string, number> = {};
  for (const k of HARD_ZERO) {
    const n = counters(s, k);
    if (n > 0) bad[k] = n;
  }
  if (Object.keys(bad).length > 0) {
    // Print examples to make CI failures actionable.
    console.log(label, JSON.stringify(bad), JSON.stringify(s.examples, null, 1));
  }
  expect(bad).toEqual({});
}

describe("live catalog 2026-12-10 (172 weapons)", () => {
  const catalog = loadLiveCatalog();
  const index = liveIndex();

  it("fixture sanity", () => {
    expect(catalog.weapons.length).toBe(172);
    expect(catalog.mods.length).toBe(2353);
    expect(catalog.presets.length).toBe(401);
  });

  it("sweepAll: 172 × 4 goals × practical ON/OFF @150k, lvl15/LL4, collimator → 0 invariant violations", () => {
    const { summary } = sweepAll(engine063, index, catalog);
    console.log(
      `[REG-METRICS] collimator runs=${summary.runs} p50=${summary.p50Ms}ms p95=${summary.p95Ms}ms max=${summary.maxMs}ms (${summary.maxMsAt})`
    );
    expect(summary.runs).toBe(172 * 4 * 2);
    expectClean(summary, "collimator");
  }, T);

  for (const sightMode of ["iron", "optic", "any"] as const) {
    it(`sweepAll sightMode=${sightMode} → 0 validator errors`, () => {
      const { summary } = sweepAll(makeEngine063(REF_PROFILE, sightMode), index, catalog, { sightMode });
      expectClean(summary, sightMode);
    }, T);
  }

  it("profiles lvl1/LL1 and lvl42/LL4 → 0 validator errors", () => {
    const ll1: Record<string, number> = {};
    for (const n of ["Прапор", "Терапевт", "Лыжник", "Миротворец", "Механик", "Барахольщик", "Егерь", "Реф"]) ll1[n] = 1;
    for (const profile of [{ playerLevel: 1, traderLevels: ll1 }, { playerLevel: 42 }]) {
      const { summary } = sweepAll(makeEngine063(profile), index, catalog, { profile });
      expect(counters(summary, "validatorFail")).toBe(0);
      expect(counters(summary, "unavailable")).toBe(0);
      expect(counters(summary, "conflicts")).toBe(0);
    }
  }, T);

  it("fix #1: iron mode never leaves a completable rear/front pair half-installed", () => {
    const broken: string[] = [];
    for (const w of catalog.weapons) {
      for (const practical of [true, false]) {
        for (const goal of GOALS) {
          const r = autoBuildWeaponDetailed(index, w.id, goal, MAIN_BUDGET, {
            practical,
            sightMode: "iron",
            availability: REF_PROFILE,
          });
          const tree = collectSlotTree(index, w.id, r.slots);
          const sights = tree.filter((n) => n.installedMod && getSightCategory(index, n.installedMod));
          if (!sights.length || sights.some((n) => getSightCategory(index, n.installedMod!) !== "iron")) continue;
          const hasRear = sights.some((n) => n.slot.nameId.startsWith("mod_sight_rear"));
          const hasFront = sights.some((n) => n.slot.nameId.startsWith("mod_sight_front"));
          if (hasRear === hasFront) continue;
          const target = hasRear ? "mod_sight_front" : "mod_sight_rear";
          const completable = tree.some(
            (n) =>
              !n.installedMod &&
              n.slot.nameId.startsWith(target) &&
              n.slot.allowedItemIds.some((id) => {
                const m = index.modsById.get(id);
                if (!m || getSightCategory(index, m) !== "iron") return false;
                const rp = resolveModPrice(m, REF_PROFILE);
                if (!rp.available || !rp.priceRub) return false;
                return findConflicts(index, w.id, r.slots, n.path, id).length === 0;
              })
          );
          if (completable) broken.push(`${practical ? "ON" : "OFF"} ${w.shortName} ${goal} raw=${r.rawErgo}`);
        }
      }
    }
    expect(broken).toEqual([]);
  }, T);

  it("budget grid 20k..600k ON/OFF: 0 over-budget when feasible, monotone, 0 validator errors", () => {
    for (const practical of [true, false]) {
      const s = budgetGrid(engine063, index, catalog, practical);
      expect(s.runs).toBe(172 * BUDGET_GRID.length);
      if (s.overBudgetFeasible || s.nonMonotonic || s.validatorFail || s.avoidableWaste) {
        console.log(JSON.stringify(s, null, 1));
      }
      expect(s.overBudgetFeasible).toBe(0);
      expect(s.nonMonotonic).toBe(0);
      expect(s.validatorFail).toBe(0);
      expect(s.avoidableWaste).toBe(0);
    }
  }, T);

  it("worker protocol (runAutoBuildRequest) is identical to autoBuildWeaponDetailed", () => {
    for (const w of catalog.weapons.slice(0, 20)) {
      const req = {
        weaponId: w.id,
        goal: "balanced" as const,
        budgetRub: MAIN_BUDGET,
        practical: true,
        sightMode: "collimator" as const,
        allowExpensive: false,
        availability: REF_PROFILE,
      };
      const a = runAutoBuildRequest(index, req);
      const b = autoBuildWeaponDetailed(index, w.id, "balanced", MAIN_BUDGET, {
        practical: true,
        sightMode: "collimator",
        allowExpensive: false,
        availability: REF_PROFILE,
      });
      expect(a.slots).toEqual(b.slots);
      // Result must be structured-clone friendly (posted from the worker).
      expect(JSON.parse(JSON.stringify(a)).slots).toEqual(a.slots);
    }
  }, T);
  it("reconstructs all 401 live presets with 0 unplaced mods and 0 conflicts", () => {
    let totalUnplaced = 0;
    let totalConflicts = 0;
    const badExamples: string[] = [];
    for (const preset of catalog.presets) {
      const slots = buildFromPreset(index, preset.baseWeaponId, preset.id);
      const placedIds = Object.values(slots);
      const placedCounts = new Map<string, number>();
      for (const id of placedIds) placedCounts.set(id, (placedCounts.get(id) ?? 0) + 1);
      const expectedCounts = new Map<string, number>();
      for (const id of preset.itemIds) {
        if (!index.modsById.has(id) || index.ammosById.has(id)) continue;
        expectedCounts.set(id, (expectedCounts.get(id) ?? 0) + 1);
      }
      let unplaced = 0;
      for (const [id, need] of expectedCounts) {
        const have = placedCounts.get(id) ?? 0;
        if (have < need) unplaced += need - have;
      }
      const conflicts = listBuildConflicts(index, slots).length;
      if (unplaced > 0 || conflicts > 0) {
        totalUnplaced += unplaced;
        totalConflicts += conflicts;
        if (badExamples.length < 15) {
          badExamples.push(`${preset.shortName} [${preset.id}]: unplaced=${unplaced}, conflicts=${conflicts}`);
        }
      }
    }
    if (badExamples.length > 0) console.log("Preset reconstruction issues:", badExamples);
    expect(totalUnplaced).toBe(0);
    expect(totalConflicts).toBe(0);
  }, T);

  it("v0.6.4 Q7/Q8/Q9: LPVO 1-6x as optic, 7.62x51 20-rd target, allowQuestLocked=false", () => {
    // Q7: LPVO 1-6x (e.g. Vudu / Razor HD) classified as optic
    const lpvos = catalog.mods.filter((m) => /vudu|razor\s*hd/i.test(m.name) && m.zoomLevels.flat().includes(6));
    expect(lpvos.length).toBeGreaterThan(0);
    for (const m of lpvos) expect(getSightCategory(index, m)).toBe("optic");

    // Q8: 7.62x51 automatic rifles target 20-rd magazine
    const auto762x51 = catalog.weapons.filter(
      (w) =>
        w.caliber === "Caliber762x51" &&
        w.classKey === "assault-rifles" &&
        w.fireModes.some((fm) => fm.toLowerCase() === "fullauto")
    );
    expect(auto762x51.length).toBeGreaterThan(0);
    for (const w of auto762x51) expect(magazineCapacityTargets(w, 20)).toEqual([20]);

    // Q9: allowQuestLocked=false produces 0 validator errors on lvl15/LL4
    const noQuestProfile = { playerLevel: 15, allowQuestLocked: false };
    const { summary } = sweepAll(makeEngine063(noQuestProfile, "collimator", "0.6.4-noquest"), index, catalog, {
      profile: noQuestProfile,
    });
    expect(counters(summary, "validatorFail")).toBe(0);
    expect(counters(summary, "unavailable")).toBe(0);
  }, T);
});

describe("live market 2026-12-10: Quick-Spotlight", () => {
  const items = loadLiveMarket();

  it("«топ м995» finds 5.56x45 M995 first", () => {
    const r = searchMarketItems(items, "топ м995", "all", 12);
    expect(r.length).toBeGreaterThan(0);
    expect(r[0].shortName).toBe("M995");
  });

  it("«top 7.62» returns 7.62×39 / 7.62×51 / 7.62×54R / 7.62×25 TT blocks, ≤10 each, rank-sorted", () => {
    const blocks = searchAmmoTopBlocks(items, "top 7.62")!;
    expect(blocks).not.toBeNull();
    const labels = blocks.map((b) => b.caliberLabel);
    for (const l of ["7.62×39", "7.62×51", "7.62×54R", "7.62×25 TT"]) expect(labels).toContain(l);
    for (const b of blocks) {
      expect(b.items.length).toBeGreaterThan(0);
      expect(b.items.length).toBeLessThanOrEqual(10);
      const ranks = b.items.map((i) => i.ammo!.rank);
      expect([...ranks].sort((x, y) => x - y)).toEqual(ranks);
      expect(ranks[0]).toBe(1);
    }
    expect(searchAmmoTopBlocks(items, "топ 7.62")!.map((b) => b.caliberLabel)).toEqual(labels);
    expect(searchAmmoTopBlocks(items, "патроны 7.62")!.map((b) => b.caliberLabel)).toEqual(labels);
  });

  it("v0.6.4 BUG-13 live market: 7.62x54р, .300 blk, ресивер м4а1, ключ рб-бк, топ бп, иголник, ледх", () => {
    expect(searchAmmoTopBlocks(items, "топ 7.62x54р")?.map((b) => b.caliberLabel)).toEqual(["7.62×54R"]);
    expect(searchAmmoTopBlocks(items, "top .300 blk")?.map((b) => b.caliberLabel)).toEqual([".300 BLK"]);
    expect(searchMarketItems(items, "ресивер м4а1", "all", 12).length).toBeGreaterThan(0);
    expect(searchMarketItems(items, "ключ рб-бк", "all", 12).length).toBeGreaterThan(0);
    const bp = searchMarketItems(items, "топ бп", "all", 12);
    expect(bp.length).toBeGreaterThan(0);
    expect(bp[0].ammo?.rank).toBeLessThanOrEqual(2);
    expect(searchMarketItems(items, "иголник", "all", 12).some((i) => /игольник/i.test(i.name))).toBe(true);
    expect(searchMarketItems(items, "ледх", "all", 12).some((i) => /ledx/i.test(i.shortName))).toBe(true);
  });
});
