import { describe, expect, it } from "vitest";
import type { MarketItem, WeaponBase, WeaponCatalog, WeaponMod, WeaponSlotDef } from "../../types/models";
import { AutoBuildClient } from "../autoBuildClient";
import {
  type AutoBuildRequest,
  buildAvailabilityProfile,
  parseBudgetInput,
  runAutoBuildRequest,
} from "../autoBuildProtocol";
import {
  autoBuildWeaponDetailed,
  buildShoppingList,
  collectSlotTree,
  getSightCategory,
  indexWeaponCatalog,
} from "../weaponBuilder";
import { parseAmmoTopQuery, searchAmmoTopBlocks, searchMarketItems } from "../marketUtils";

// ---------------------------------------------------------------------------
// Synthetic catalog helpers
// ---------------------------------------------------------------------------

function slot(id: string, nameId: string, allowedItemIds: string[], required = false): WeaponSlotDef {
  return { id, name: nameId, nameId, required, allowedItemIds };
}

function mod(id: string, opts: Partial<WeaponMod> & { priceRub?: number } = {}): WeaponMod {
  const { priceRub = 5000, ...rest } = opts;
  return {
    id,
    name: opts.name ?? id,
    shortName: opts.shortName ?? id,
    enSlug: id,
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
    bestPrice: { priceRub, sourceType: "trader", traderName: "Механик", traderLevel: 1 },
    allPrices: [{ priceRub, sourceType: "trader", traderName: "Механик", traderLevel: 1 }],
    fleaPrice: null,
    minFleaLevel: null,
    lastScan: null,
    ...rest,
  };
}

function weapon(id: string, ergonomics: number, slots: WeaponSlotDef[]): WeaponBase {
  return {
    id,
    name: id,
    shortName: id,
    enSlug: id,
    iconLink: "",
    imageLink: "",
    classKey: "assault-rifles",
    className: "Штурмовые винтовки",
    caliber: "Caliber556x45NATO",
    caliberLabel: "5.56×45",
    weight: 3,
    width: 4,
    height: 2,
    ergonomics,
    recoilVertical: 100,
    recoilHorizontal: 250,
    centerOfImpact: 0.05,
    effectiveDistance: 500,
    sightingRange: 100,
    fireRate: 800,
    fireModes: ["single", "fullauto"],
    defaultAmmoId: null,
    allowedAmmoIds: [],
    defaultPresetId: null,
    presetIds: [],
    slots,
    bestPrice: { priceRub: 30000, sourceType: "trader", traderName: "Механик", traderLevel: 1 },
    fleaPrice: null,
    minFleaLevel: null,
  };
}

/**
 * Flat-top rifle at 99 ergo: rear (+2) + front (+2) iron sights push raw ergo to 103 > 100
 * (dropping one half still leaves ≥ 100, which is exactly when trimOverCapErgo removed it).
 * In 0.6.3-WIP trimOverCapErgo dropped one half of the pair after completeIronSights (bug #1).
 */
function ironPairCatalog(): WeaponCatalog {
  const rear = mod("REAR", { name: "Целик тест", ergonomicsModifier: 2, zoomLevels: [[1]], priceRub: 3000 });
  const front = mod("FRONT", { name: "Мушка тест", ergonomicsModifier: 2, zoomLevels: [[1]], priceRub: 2500 });
  const mag = mod("MAG30", { name: "Магазин 30", capacity: 30, priceRub: 1500 });
  const w = weapon("W_IRON", 99, [
    slot("s_mag", "mod_magazine", ["MAG30"], false),
    slot("s_rear", "mod_sight_rear", ["REAR"]),
    slot("s_front", "mod_sight_front", ["FRONT"]),
  ]);
  return {
    schemaVersion: 2,
    updatedAt: "2026-12-10T00:00:00Z",
    source: "test",
    weapons: [w],
    mods: [rear, front, mag],
    ammos: [],
    presets: [],
  };
}

function sidesOf(cat: WeaponCatalog, slots: Record<string, string>) {
  const idx = indexWeaponCatalog(cat);
  const tree = collectSlotTree(idx, "W_IRON", slots);
  return {
    rear: tree.some((n) => n.installedMod?.id === "REAR"),
    front: tree.some((n) => n.installedMod?.id === "FRONT"),
    idx,
  };
}

describe("v0.6.3 fix #1: completeIronSights after trimOverCapErgo", () => {
  for (const goal of ["min_recoil", "max_ergo", "balanced", "budget"] as const) {
    it(`iron mode keeps BOTH rear and front sights when rawErgo > 100 (${goal})`, () => {
      const cat = ironPairCatalog();
      const idx = indexWeaponCatalog(cat);
      const r = autoBuildWeaponDetailed(idx, "W_IRON", goal, 150000, {
        practical: true,
        sightMode: "iron",
        availability: { playerLevel: 15 },
      });
      const s = sidesOf(cat, r.slots);
      expect(s.rear).toBe(true);
      expect(s.front).toBe(true);
      expect(r.rawErgo).toBeGreaterThan(100);
      expect(r.validation.ok).toBe(true);
      expect(getSightCategory(s.idx, s.idx.modsById.get("REAR")!)).toBe("iron");
    });
  }

  it("budget mode: the completed pair is part of the price and never exceeds the budget", () => {
    const cat = ironPairCatalog();
    const idx = indexWeaponCatalog(cat);
    const full = 30000 + 3000 + 2500 + 1500;
    const ok = autoBuildWeaponDetailed(idx, "W_IRON", "budget", full, {
      practical: true,
      sightMode: "iron",
      availability: { playerLevel: 15 },
    });
    expect(ok.status).toBe("ok");
    expect(ok.totalPrice).toBeLessThanOrEqual(full);
    expect(sidesOf(cat, ok.slots).rear && sidesOf(cat, ok.slots).front).toBe(true);

    const tight = autoBuildWeaponDetailed(idx, "W_IRON", "budget", full - 1000, {
      practical: true,
      sightMode: "iron",
      availability: { playerLevel: 15 },
    });
    if (tight.status === "ok") {
      expect(tight.totalPrice).toBeLessThanOrEqual(full - 1000);
    } else {
      expect(tight.status).toBe("infeasible");
      expect(tight.minCost).not.toBeNull();
      expect(tight.minCost!).toBeGreaterThan(full - 1000);
    }
  });
});

// ---------------------------------------------------------------------------
// Quick-Spotlight
// ---------------------------------------------------------------------------

function ammo(id: string, name: string, shortName: string, caliberLabel: string, rank: number, slug = shortName): MarketItem {
  return {
    id,
    name,
    shortName,
    enSlug: slug.toLowerCase(),
    width: 1,
    height: 1,
    fleaPrice: 1000 - rank,
    avg24hPrice: 1000 - rank,
    noFlea: false,
    pricePerSlot: 1000 - rank,
    category: "ammo",
    ammo: { caliber: caliberLabel, caliberLabel, rank, totalInCaliber: 12, ammoType: "bullet", tracer: false },
  };
}

const MARKET: MarketItem[] = [
  ammo("a1", "5.56x45мм M995", "M995", "5.56×45", 1, "5.56x45mm M995"),
  ammo("a2", "5.56x45мм M855A1", "M855A1", "5.56×45", 2, "5.56x45mm M855A1"),
  ...Array.from({ length: 12 }, (_, i) => ammo(`b${i}`, `7.62x39мм Т${i}`, `Т${i}`, "7.62×39", i + 1, `7.62x39mm t${i}`)),
  ammo("c1", "7.62x51мм M993", "M993", "7.62×51", 1, "7.62x51mm M993"),
  ammo("c2", "7.62x51мм M61", "M61", "7.62×51", 2, "7.62x51mm M61"),
  ammo("d1", "7.62x54мм R БС", "БС", "7.62×54R", 1, "7.62x54mmR BS"),
  ammo("e1", "5.45x39мм ППБС", "ППБС", "5.45×39", 1, "5.45x39mm PPBS"),
  {
    id: "ledx",
    name: "Транслюминатор LEDX",
    shortName: "LEDX",
    enSlug: "ledx skin transilluminator",
    width: 1,
    height: 1,
    fleaPrice: 900000,
    noFlea: false,
    pricePerSlot: 900000,
    category: "medical",
  },
];

describe("v0.6.3 Quick-Spotlight", () => {
  it("«топ м995» strips the filler before homoglyph conversion and finds M995", () => {
    const r = searchMarketItems(MARKET, "топ м995", "all", 10);
    expect(r.length).toBeGreaterThan(0);
    expect(r[0].shortName).toBe("M995");
  });

  it("wrong-layout filler «njg м995» and «top m995» also find M995", () => {
    expect(searchMarketItems(MARKET, "njg м995", "all", 5)[0]?.shortName).toBe("M995");
    expect(searchMarketItems(MARKET, "top m995", "all", 5)[0]?.shortName).toBe("M995");
  });

  it("«top 7.62» → caliber blocks (7.62×39 / 7.62×51 / 7.62×54R), TOP-10 by rank inside each", () => {
    const blocks = searchAmmoTopBlocks(MARKET, "top 7.62");
    expect(blocks).not.toBeNull();
    const labels = blocks!.map((b) => b.caliberLabel);
    expect(labels).toEqual(["7.62×39", "7.62×51", "7.62×54R"]);
    const b39 = blocks![0];
    expect(b39.items).toHaveLength(10);
    expect(b39.items.map((i) => i.ammo!.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    for (const b of blocks!) for (const it of b.items) expect(it.ammo!.caliberLabel).toBe(b.caliberLabel);
  });

  it("«топ 7.62», «top 762» and «njg 7.62» give the same blocks; «топ 5.45» a single block", () => {
    const ref = searchAmmoTopBlocks(MARKET, "top 7.62")!.map((b) => b.caliberLabel);
    expect(searchAmmoTopBlocks(MARKET, "топ 7.62")!.map((b) => b.caliberLabel)).toEqual(ref);
    expect(searchAmmoTopBlocks(MARKET, "top 762")!.map((b) => b.caliberLabel)).toEqual(ref);
    expect(searchAmmoTopBlocks(MARKET, "njg 7.62")!.map((b) => b.caliberLabel)).toEqual(ref);
    expect(searchAmmoTopBlocks(MARKET, "топ 5.45")!.map((b) => b.caliberLabel)).toEqual(["5.45×39"]);
  });

  it("non top-caliber queries do not produce blocks", () => {
    expect(searchAmmoTopBlocks(MARKET, "LEDX")).toBeNull();
    expect(searchAmmoTopBlocks(MARKET, "топ")).toBeNull();
    expect(searchAmmoTopBlocks(MARKET, "7.62")).toBeNull();
    expect(searchAmmoTopBlocks(MARKET, "топ м995")).toBeNull();
    expect(parseAmmoTopQuery("top 7.62")?.caliberKey).toBe("762");
    expect(searchMarketItems(MARKET, "LEDX", "all", 5)[0]?.shortName).toBe("LEDX");
  });
});

// ---------------------------------------------------------------------------
// Budget field, availability profile, worker client fallback
// ---------------------------------------------------------------------------

describe("v0.6.3 budget input & availability profile", () => {
  it("parses the budget field without forcing 10 000 ₽", () => {
    expect(parseBudgetInput("150000")).toBe(150000);
    expect(parseBudgetInput("150 000")).toBe(150000);
    expect(parseBudgetInput("150\u00a0000 ₽")).toBe(150000);
    expect(parseBudgetInput("150к")).toBe(150000);
    expect(parseBudgetInput("150k")).toBe(150000);
    expect(parseBudgetInput("1,5м")).toBe(1500000);
    expect(parseBudgetInput("")).toBeNull();
    expect(parseBudgetInput("abc")).toBeNull();
    expect(parseBudgetInput("-5")).toBeNull();
    expect(parseBudgetInput("5")).toBeNull();
  });

  it("builds the profile from PMC level + trader LL (invalid values dropped)", () => {
    const p = buildAvailabilityProfile(12, { Прапор: 2, Механик: 9, Лыжник: 0, Егерь: 3 });
    expect(p.playerLevel).toBe(12);
    expect(p.traderLevels).toEqual({ Прапор: 2, Егерь: 3 });
    expect(buildAvailabilityProfile(undefined, undefined)).toEqual({ playerLevel: 1, traderLevels: {} });
  });

  it("shopping list carries lock reasons for the profile", () => {
    const cat = ironPairCatalog();
    cat.mods = cat.mods.map((m) =>
      m.id === "REAR"
        ? {
            ...m,
            bestPrice: { priceRub: 3000, sourceType: "trader", traderName: "Механик", traderLevel: 3 },
            allPrices: [{ priceRub: 3000, sourceType: "trader", traderName: "Механик", traderLevel: 3 }],
          }
        : m
    );
    const idx = indexWeaponCatalog(cat);
    const list = buildShoppingList(
      idx,
      "W_IRON",
      { s_mag: "MAG30", s_rear: "REAR", s_front: "FRONT" },
      { playerLevel: 15, traderLevels: { Механик: 1 } }
    );
    const rear = list.find((e) => e.id === "REAR")!;
    expect(rear.available).toBe(false);
    expect(rear.lockReason).toBe("Механик LL3");
    expect(list.find((e) => e.id === "FRONT")!.available).toBe(true);
  });
});

describe("v0.6.3 auto-build client", () => {
  const cat = ironPairCatalog();
  const idx = indexWeaponCatalog(cat);
  const req: AutoBuildRequest = {
    weaponId: "W_IRON",
    goal: "max_ergo",
    budgetRub: 150000,
    practical: true,
    sightMode: "iron",
    allowExpensive: false,
    availability: { playerLevel: 15 },
  };

  it("falls back to the synchronous solver when Worker is unavailable", async () => {
    const client = new AutoBuildClient(cat, idx, { createWorker: () => null });
    expect(client.engine).toBe("sync");
    const out = await client.run(req);
    expect(out.via).toBe("sync");
    expect(out.result.slots).toEqual(runAutoBuildRequest(idx, req).slots);
    client.dispose();
  });

  it("falls back to sync when the worker crashes", async () => {
    let posted = 0;
    const fake = {
      onmessage: null as unknown,
      onerror: null as null | ((ev: { message: string; preventDefault?: () => void }) => void),
      onmessageerror: null as unknown,
      postMessage(msg: { type: string; catalog?: Record<string,unknown> }) {
        posted++;
        if(msg.type==="init")expect(Object.keys(msg.catalog??{}).sort()).toEqual(["ammos","mods","presets","schemaVersion","weapons"]);
        if (msg.type === "build") setTimeout(() => this.onerror?.({ message: "boom" }), 0);
      },
      terminate() {},
    };
    const client = new AutoBuildClient({...cat,barters:[],itemDetails:{}}, idx, { createWorker: () => fake as unknown as Worker });
    expect(posted).toBe(0);
    const pending = client.run(req);
    expect(client.engine).toBe("worker");
    const out = await pending;
    expect(posted).toBe(2); // init + build
    expect(out.via).toBe("sync");
    expect(client.engine).toBe("sync");
    expect(out.result.validation.ok).toBe(true);
    client.dispose();
  });

  it("returns worker results by request id", async () => {
    const fake = {
      onmessage: null as null | ((ev: { data: unknown }) => void),
      onerror: null as unknown,
      onmessageerror: null as unknown,
      postMessage(msg: { type: string; requestId?: number; req?: AutoBuildRequest }) {
        if (msg.type === "build") {
          const result = runAutoBuildRequest(idx, msg.req!);
          setTimeout(() => this.onmessage?.({ data: { type: "result", requestId: msg.requestId, result } }), 0);
        }
      },
      terminate() {},
    };
    const client = new AutoBuildClient(cat, idx, { createWorker: () => fake as unknown as Worker });
    const out = await client.run(req);
    expect(out.via).toBe("worker");
    expect(out.result.weaponId).toBe("W_IRON");
    client.dispose();
  });
});
