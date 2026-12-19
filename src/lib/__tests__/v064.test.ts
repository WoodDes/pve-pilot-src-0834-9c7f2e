/**
 * v0.6.4 Stage 2 unit tests:
 *  - BUG-11: AutoBuildClient supersede, failWorker warning & latest-only sync fallback, "catalog not initialised" fallback
 *  - BUG-05: buildValidator first-reachable sight tier, multiPrimary, recursive emptyMount, incompleteIronPair
 *  - BUG-06 / Q7: carry handle → iron, LPVO 1–6× → optic, SIGHT_MODE_LABELS.optic
 *  - BUG-07 / Q10: ~5 000 ₽ per +1 ergo threshold, multi-level empty mounts (mount -> required ring cap)
 *  - BUG-08: modKind("suppressor") prevents thread protectors from causing false flea outliers
 *  - BUG-09 / Q8 & NEW-03: 7.62×51 20-rd target, budget soft fallback on magazine cap, budgetPool cache key
 *  - BUG-10 / Q6 & Q9: WeaponBase.allPrices in resolveWeaponPrice, buildAvailabilityProfile allowQuestLocked
 */
import { describe, expect, it, vi } from "vitest";
import type { ModPriceOption, WeaponBase, WeaponCatalog, WeaponMod, WeaponSlotDef } from "../../types/models";
import { AutoBuildClient } from "../autoBuildClient";
import {
  type AutoBuildRequest,
  buildAvailabilityProfile,
  runAutoBuildRequest,
} from "../autoBuildProtocol";
import {
  SIGHT_MODE_LABELS,
  classifySight,
  isFleaPriceOutlier,
  magazineCapacityTargets,
  modKind,
  resolveWeaponPrice,
  trueObjective,
} from "../buildRules";
import { validateBuild } from "../buildValidator";
import {
  autoBuildWeaponDetailed,
  clearAutoBuildCache,
  indexWeaponCatalog,
  outlierAlternativePrices,
} from "../weaponBuilder";

function slot(id: string, nameId: string, allowedItemIds: string[], required = false): WeaponSlotDef {
  return { id, name: nameId, nameId, required, allowedItemIds };
}

function mod(id: string, o: Partial<WeaponMod> = {}, price = 5000, sourceType: ModPriceOption["sourceType"] = "trader"): WeaponMod {
  const opt: ModPriceOption = {
    priceRub: price,
    sourceType,
    traderName: sourceType === "trader" ? "Механик" : null,
    traderLevel: sourceType === "trader" ? 1 : null,
    minFleaLevel: sourceType === "flea" ? 15 : null,
  };
  return {
    id,
    name: o.name ?? id,
    shortName: o.shortName ?? id,
    enSlug: id.toLowerCase(),
    iconLink: "",
    weight: 0.1,
    width: 1,
    height: 1,
    ergonomicsModifier: 0,
    recoilModifier: 0,
    accuracyModifier: 0,
    velocityModifier: 0,
    loudness: 0,
    sightingRange: 0,
    zoomLevels: [],
    centerOfImpact: 0,
    capacity: null,
    slots: [],
    conflictingItemIds: [],
    conflictingSlotIds: [],
    bestPrice: opt,
    allPrices: [opt],
    fleaPrice: null,
    minFleaLevel: null,
    ...o,
  };
}

function weapon(id: string, slots: WeaponSlotDef[], o: Partial<WeaponBase> = {}): WeaponBase {
  return {
    id,
    name: o.name ?? id,
    shortName: o.shortName ?? id,
    enSlug: id.toLowerCase(),
    iconLink: "",
    imageLink: "",
    classKey: "assault-rifles",
    className: "Штурмовые винтовки",
    caliber: "Caliber556x45NATO",
    caliberLabel: "5.56×45",
    weight: 3,
    width: 4,
    height: 2,
    ergonomics: 50,
    recoilVertical: 70,
    recoilHorizontal: 180,
    centerOfImpact: 0.05,
    effectiveDistance: 500,
    sightingRange: 100,
    fireRate: 700,
    fireModes: ["single", "fullauto"],
    defaultAmmoId: null,
    allowedAmmoIds: [],
    defaultPresetId: null,
    presetIds: [],
    slots,
    bestPrice: { priceRub: 40000, sourceType: "trader", traderName: "Механик", traderLevel: 1 },
    fleaPrice: null,
    minFleaLevel: null,
    ...o,
  };
}

describe("v0.6.4 BUG-06 / Q7: carry handles & LPVO 1-6x", () => {
  it("classifies carry handles as iron and LPVO 1-6x as optic", () => {
    const emptyIron = new Set<string>();
    const carryEn = mod("CARRY_EN", { name: "Colt A2 Carry Handle", zoomLevels: [[1]] });
    const carryRu = mod("CARRY_RU", { name: "Рукоятка для переноски M4A1", zoomLevels: [[1]] });
    const lpvo = mod("VUDU", { name: "EOTech Vudu 1-6x24", zoomLevels: [[1, 6]] });
    const highOptic = mod("ATACR", { name: "Nightforce ATACR 7-35x56", zoomLevels: [[7, 35]] });
    const midHigh = mod("MID_HIGH", { name: "Scope 2-6x", zoomLevels: [[2, 6]] });

    expect(classifySight(carryEn, emptyIron)).toBe("iron");
    expect(classifySight(carryRu, emptyIron)).toBe("iron");
    expect(classifySight(lpvo, emptyIron)).toBe("optic");
    expect(classifySight(highOptic, emptyIron)).toBe("optic_high");
    expect(classifySight(midHigh, emptyIron)).toBe("optic_high");
    expect(SIGHT_MODE_LABELS.optic).toBe("Оптика 1–6×");
  });
});

describe("v0.6.4 BUG-08: suppressor modKind for flea outlier median", () => {
  it("separates suppressors from cheap thread protectors in mod_muzzle", () => {
    const tp1 = mod("TP1", { name: "Защитная гайка резьбы 1" }, 1200, "trader");
    const tp2 = mod("TP2", { name: "Защитная гайка резьбы 2" }, 1500, "trader");
    const tp3 = mod("TP3", { name: "Защитная гайка резьбы 3" }, 1800, "trader");
    const supp1 = mod("SUPP1", { name: "Глушитель Alpha", loudness: -25 }, 50000, "trader");
    const supp2 = mod("SUPP2", { name: "Глушитель Beta", loudness: -28 }, 60000, "flea");
    const sl = slot("s_muzzle", "mod_muzzle", ["TP1", "TP2", "TP3", "SUPP1", "SUPP2"]);
    const cat: WeaponCatalog = {
      updatedAt: "",
      source: "test",
      weapons: [weapon("W1", [sl])],
      mods: [tp1, tp2, tp3, supp1, supp2],
      ammos: [],
      presets: [],
    };
    const idx = indexWeaponCatalog(cat);

    expect(modKind(tp1)).toBe("part");
    expect(modKind(supp2)).toBe("suppressor");
    const alts = outlierAlternativePrices(idx, sl, supp2, null);
    expect(alts).toEqual([50000]);
    expect(
      isFleaPriceOutlier(
        { priceRub: 60000, option: supp2.bestPrice!, available: true, source: "flea", reason: null },
        alts
      )
    ).toBe(false);
  });
});

describe("v0.6.4 BUG-07 / Q10: ergo price threshold & multi-level empty mounts", () => {
  it("uses ~5 000 RUB per +1 ergo tie-breaker in min_recoil", () => {
    // Same recoil: +1 ergo for +9 580 RUB is rejected; +1 ergo for +3 000 RUB is accepted.
    const cheap = trueObjective("min_recoil", -12.5, 44, 25_375);
    const expensivePlus1 = trueObjective("min_recoil", -12.5, 45, 34_955);
    const fairPlus1 = trueObjective("min_recoil", -12.5, 45, 28_375);
    expect(cheap).toBeGreaterThan(expensivePlus1);
    expect(fairPlus1).toBeGreaterThan(cheap);
  });

  it("skips and flags multi-level empty mount (mount -> required ring cap -> empty scope)", () => {
    const mag = mod("MAG30", { capacity: 30 }, 3000);
    const redDot = mod("DOT", { name: "PK-06", zoomLevels: [[1]] }, 10000);
    const thermal = mod("REAP", { name: "Тепловизионный прицел REAP-IR", zoomLevels: [[1, 8]] }, 500000);
    const ringCap = mod(
      "RING_CAP",
      { name: "Geissele Ring Cap", ergonomicsModifier: 2, slots: [slot("s_top_scope", "mod_scope", ["REAP"], false)] },
      1000
    );
    const geissele = mod(
      "GEISSELE",
      {
        name: "Geissele Mount",
        ergonomicsModifier: 3,
        slots: [slot("s_ring_cap", "mod_mount_000", ["RING_CAP"], true)],
      },
      2000
    );
    const cat: WeaponCatalog = {
      updatedAt: "",
      source: "test",
      weapons: [
        weapon("W_MOUNT", [
          slot("s_mag", "mod_magazine", ["MAG30"]),
          slot("s_scope_main", "mod_scope", ["DOT"]),
          slot("s_scope_aux", "mod_mount_001", ["GEISSELE"]),
        ]),
      ],
      mods: [mag, redDot, thermal, ringCap, geissele],
      ammos: [],
      presets: [],
    };
    const idx = indexWeaponCatalog(cat);

    // Auto-builder must NOT install the empty Geissele -> RingCap pair just for +5 ergo.
    const res = autoBuildWeaponDetailed(idx, "W_MOUNT", "max_ergo", 150000, { practical: true, sightMode: "collimator" });
    expect(res.slots["s_scope_aux"]).toBeUndefined();
    expect(res.validation.ok).toBe(true);

    // Validator must explicitly flag an installed Geissele -> RingCap with no functional leaf as emptyMount.
    const manual = validateBuild(
      idx,
      "W_MOUNT",
      { s_mag: "MAG30", s_scope_main: "DOT", s_scope_aux: "GEISSELE", "s_scope_aux/s_ring_cap": "RING_CAP" },
      { practical: true, sightMode: "collimator" }
    );
    expect(manual.ok).toBe(false);
    expect(manual.issues.some((i) => i.code === "emptyMount")).toBe(true);
  });
});

describe("v0.6.4 BUG-05: buildValidator sight tier, multiPrimary, incompleteIronPair", () => {
  it("flags sight_not_allowed against first reachable tier, plus multiPrimary and incompleteIronPair", () => {
    const mag = mod("MAG30", { capacity: 30 }, 3000);
    const dot1 = mod("DOT1", { name: "PK-06", zoomLevels: [[1]] }, 10000);
    const dot2 = mod("DOT2", { name: "SRS-02", zoomLevels: [[1]] }, 12000);
    const optic = mod("LPVO", { name: "Vudu 1-6x", zoomLevels: [[1, 6]] }, 40000);
    const rear = mod("REAR", { name: "MBUS Rear", zoomLevels: [[1]] }, 3000);
    const front = mod("FRONT", { name: "MBUS Front", zoomLevels: [[1]] }, 3000);
    const cat: WeaponCatalog = {
      updatedAt: "",
      source: "test",
      weapons: [
        weapon("W_VAL", [
          slot("s_mag", "mod_magazine", ["MAG30"]),
          slot("s_scope1", "mod_scope", ["DOT1", "LPVO"]),
          slot("s_scope2", "mod_scope_001", ["DOT2"]),
          slot("s_rear", "mod_sight_rear", ["REAR"]),
          slot("s_front", "mod_sight_front", ["FRONT"]),
        ]),
      ],
      mods: [mag, dot1, dot2, optic, rear, front],
      ammos: [],
      presets: [],
    };
    const idx = indexWeaponCatalog(cat);

    // In collimator mode, collimator IS reachable → installing optic must trigger sight_not_allowed.
    const vOpticInCollimator = validateBuild(
      idx,
      "W_VAL",
      { s_mag: "MAG30", s_scope1: "LPVO" },
      { practical: true, sightMode: "collimator" }
    );
    expect(vOpticInCollimator.issues.some((i) => i.code === "sight_not_allowed")).toBe(true);

    // Two primary sights → multiPrimary.
    const vMulti = validateBuild(
      idx,
      "W_VAL",
      { s_mag: "MAG30", s_scope1: "DOT1", s_scope2: "DOT2" },
      { practical: true, sightMode: "collimator" }
    );
    expect(vMulti.issues.some((i) => i.code === "multiPrimary")).toBe(true);

    // Only rear iron sight when front iron is available → incompleteIronPair.
    const vHalfIron = validateBuild(
      idx,
      "W_VAL",
      { s_mag: "MAG30", s_rear: "REAR" },
      { practical: true, sightMode: "iron" }
    );
    expect(vHalfIron.issues.some((i) => i.code === "incompleteIronPair")).toBe(true);
  });
});

describe("v0.6.4 BUG-09 / Q8 & NEW-03: 7.62x51 mags, budget soft fallback, cache key", () => {
  it("allows 20-rd magazines as target for automatic 7.62x51 rifles", () => {
    const scarH = weapon("SCARH", [], { caliber: "Caliber762x51", caliberLabel: "7.62×51" });
    expect(magazineCapacityTargets(scarH, 20)).toEqual([20]);
  });

  it("falls back to stock magazine in budget mode when 30-rd magazine exceeds budget", () => {
    const mag10 = mod("MAG10", { capacity: 10 }, 2000);
    const mag30 = mod("MAG30", { capacity: 30 }, 40000);
    const dot = mod("DOT", { name: "PK-06", zoomLevels: [[1]] }, 5000);
    const cat: WeaponCatalog = {
      updatedAt: "",
      source: "test",
      weapons: [
        weapon(
          "W_BUDGET",
          [slot("s_mag", "mod_magazine", ["MAG10", "MAG30"]), slot("s_scope", "mod_scope", ["DOT"])],
          { defaultPresetId: "PR_DEF", presetIds: ["PR_DEF"] }
        ),
      ],
      mods: [mag10, mag30, dot],
      ammos: [],
      presets: [
        {
          id: "PR_DEF",
          name: "Stock",
          shortName: "Stock",
          baseWeaponId: "W_BUDGET",
          isDefault: true,
          imageLink: "",
          itemIds: ["MAG10"],
          ergonomics: 50,
          recoilVertical: 70,
          recoilHorizontal: 180,
        },
      ],
    };
    const idx = indexWeaponCatalog(cat);
    // Weapon 40k + DOT 5k + MAG10 (in default preset = 0) = 45k ≤ 55k; with MAG30 = 85k > 55k.
    const res = autoBuildWeaponDetailed(idx, "W_BUDGET", "budget", 55000, { practical: true, sightMode: "collimator" });
    expect(res.status).toBe("ok");
    expect(res.slots["s_mag"]).toBe("MAG10");
    expect(res.totalPrice).toBeLessThanOrEqual(55000);
    expect(res.validation.ok).toBe(true);
  });

  it("separates budgetPool cache entries when allowQuestLocked toggles", () => {
    const mag = mod("MAG30", { capacity: 30 }, 3000);
    const dot = mod("DOT", { name: "PK-06", zoomLevels: [[1]] }, 5000);
    const questGrip = mod("Q_GRIP", {
      ergonomicsModifier: 15,
      recoilModifier: -5,
      bestPrice: { priceRub: 4000, sourceType: "trader", traderName: "Механик", traderLevel: 1, taskUnlock: true },
      allPrices: [{ priceRub: 4000, sourceType: "trader", traderName: "Механик", traderLevel: 1, taskUnlock: true }],
    });
    const normGrip = mod("N_GRIP", { ergonomicsModifier: 5, recoilModifier: -1 }, 4000);
    const cat: WeaponCatalog = {
      updatedAt: "",
      source: "test",
      weapons: [
        weapon("W_CACHE", [
          slot("s_mag", "mod_magazine", ["MAG30"]),
          slot("s_scope", "mod_scope", ["DOT"]),
          slot("s_grip", "mod_foregrip", ["Q_GRIP", "N_GRIP"]),
        ]),
      ],
      mods: [mag, dot, questGrip, normGrip],
      ammos: [],
      presets: [],
    };
    const idx = indexWeaponCatalog(cat);
    clearAutoBuildCache(idx);

    const pAllow = buildAvailabilityProfile(20, { Механик: 4 }, true);
    const pHide = buildAvailabilityProfile(20, { Механик: 4 }, false);
    expect(pHide.allowQuestLocked).toBe(false);

    const r1 = autoBuildWeaponDetailed(idx, "W_CACHE", "budget", 100000, { availability: pAllow });
    const r2 = autoBuildWeaponDetailed(idx, "W_CACHE", "budget", 100000, { availability: pHide });
    expect(r1.slots["s_grip"]).toBe("Q_GRIP");
    expect(r2.slots["s_grip"]).toBe("N_GRIP");
  });
});

describe("v0.6.4 BUG-10 / Q6: WeaponBase.allPrices", () => {
  it("resolves weapon price from allPrices respecting trader LL and falls back cleanly", () => {
    const w = weapon("W_PRICES", [], {
      bestPrice: { priceRub: 30000, sourceType: "trader", traderName: "Механик", traderLevel: 4 },
      allPrices: [
        { priceRub: 30000, sourceType: "trader", traderName: "Механик", traderLevel: 4 },
        { priceRub: 45000, sourceType: "trader", traderName: "Прапор", traderLevel: 2 },
      ],
    });
    const lowLL = buildAvailabilityProfile(10, { Механик: 1, Прапор: 2 });
    const rp = resolveWeaponPrice(w, lowLL);
    expect(rp.available).toBe(true);
    expect(rp.priceRub).toBe(45000);
    expect(rp.option?.traderName).toBe("Прапор");
  });
});

describe("v0.6.4 BUG-11: AutoBuildClient supersede & catalog-not-initialised fallback", () => {
  const cat: WeaponCatalog = {
    updatedAt: "",
    source: "test",
    weapons: [weapon("W1", [slot("s_mag", "mod_magazine", ["MAG30"]), slot("s_scope", "mod_scope", ["DOT"])])],
    mods: [mod("MAG30", { capacity: 30 }, 3000), mod("DOT", { name: "PK-06", zoomLevels: [[1]] }, 5000)],
    ammos: [],
    presets: [],
  };
  const idx = indexWeaponCatalog(cat);
  const baseReq: AutoBuildRequest = {
    weaponId: "W1",
    goal: "min_recoil",
    budgetRub: 150000,
    practical: true,
    sightMode: "collimator",
    allowExpensive: false,
    availability: { playerLevel: 15 },
  };

  it("creates on demand, releases an idle worker and starts a fresh one", async () => {
    vi.useFakeTimers();
    const terminate = vi.fn();
    const createWorker = vi.fn(() => ({
      terminate, onmessage: null as null | ((ev: { data: unknown }) => void),
      postMessage(this: {onmessage: ((ev: { data: unknown }) => void) | null}, msg: { type: string; requestId?: number }) {
        if (msg.type === "build") this.onmessage?.({ data: {
          type: "result", requestId: msg.requestId, result: {},
        } });
      },
    } as unknown as Worker));
    const c = new AutoBuildClient(cat, idx, { createWorker, idleMs: 50 });
    try {
      expect(createWorker).not.toHaveBeenCalled();
      await c.run(baseReq);
      vi.advanceTimersByTime(40);
      await c.run(baseReq);
      vi.advanceTimersByTime(20);
      expect(terminate).not.toHaveBeenCalled();
      vi.advanceTimersByTime(30);
      expect(terminate).toHaveBeenCalledOnce();
      await c.run(baseReq);
      expect(createWorker).toHaveBeenCalledTimes(2);
    } finally { c.dispose(); vi.useRealTimers(); }
  });

  it("cancels a queued fallback on dispose", async () => {
    const c = new AutoBuildClient(cat, idx, { forceSync: true });
    const pending = c.run(baseReq);
    c.dispose();
    await expect(pending).rejects.toThrow("disposed");
  });

  it("supersedes earlier pending requests and only sync-falls-back the latest on crash", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const postedIds: number[] = [];
    const fake = {
      onmessage: null as null | ((ev: { data: unknown }) => void),
      onerror: null as null | ((ev: { message: string; preventDefault?: () => void }) => void),
      onmessageerror: null as unknown,
      postMessage(msg: { type: string; requestId?: number }) {
        if (msg.type === "build" && msg.requestId != null) postedIds.push(msg.requestId);
      },
      terminate() {},
    };
    const client = new AutoBuildClient(cat, idx, { createWorker: () => fake as unknown as Worker });
    const p1 = client.run(baseReq);
    const p2 = client.run({ ...baseReq, goal: "max_ergo" });

    await expect(p1).rejects.toThrow("superseded");
    // Late response for request 1 must be ignored and must not resolve p2.
    fake.onmessage?.({ data: { type: "result", requestId: postedIds[0], result: runAutoBuildRequest(idx, baseReq) } });
    // Now crash the worker → only p2 falls back to sync.
    fake.onerror?.({ message: "worker crash" });
    const out2 = await p2;
    expect(out2.via).toBe("sync");
    expect(out2.result.goal).toBe("max_ergo");
    expect(warnSpy).toHaveBeenCalledWith("[AutoBuildClient] fallback to sync:", "worker error: worker crash");
    warnSpy.mockRestore();
    client.dispose();
  });

  it("falls back to sync on 'catalog not initialised' error message", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fake = {
      onmessage: null as null | ((ev: { data: unknown }) => void),
      onerror: null as unknown,
      onmessageerror: null as unknown,
      postMessage(msg: { type: string; requestId?: number }) {
        if (msg.type === "build") {
          setTimeout(
            () =>
              this.onmessage?.({
                data: { type: "error", requestId: msg.requestId, message: "catalog not initialised in worker" },
              }),
            0
          );
        }
      },
      terminate() {},
    };
    const client = new AutoBuildClient(cat, idx, { createWorker: () => fake as unknown as Worker });
    const out = await client.run(baseReq);
    expect(out.via).toBe("sync");
    expect(client.engine).toBe("sync");
    expect(warnSpy).toHaveBeenCalledWith("[AutoBuildClient] fallback to sync:", "catalog not initialised in worker");
    warnSpy.mockRestore();
    client.dispose();
  });
});
