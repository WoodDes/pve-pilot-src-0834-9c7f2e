import { describe, expect, it } from "vitest";
import seedWeaponsRaw from "../../data/seed_weapons_ru.json";
import type { WeaponCatalog } from "../../types/models";
import {
  autoBuildWeapon,
  buildFromPreset,
  buildShoppingList,
  collectSlotTree,
  computeModRowMetrics,
  computeWeaponStats,
  findConflicts,
  getSightCategory,
  indexWeaponCatalog,
  listBuildConflicts,
  magazineMinCapacityFor,
  pruneOrphanSlots,
} from "../weaponBuilder";
import { validateBuild } from "../buildValidator";
import type { WeaponBase, WeaponMod, WeaponSlotDef } from "../../types/models";

const catalog = seedWeaponsRaw as unknown as WeaponCatalog;
const index = indexWeaponCatalog(catalog);
const AK74M_ID = "5ac4cd105acfc40016339859";
const M4A1_ID = "5447a9cd4bdc2dbd208b4567";
const RD704_ID = "628a60ae6b1d481ff772e9c8";
const VPO209_ID = "59e6687d86f77411d949b251";
const MK16_ID = "6184055050224f204c1da540";
const MK47_ID = "606587252535c57a13424cfd";

function makeSlot(
  id: string,
  allowedItemIds: string[],
  required = false,
  nameId = id,
  name = id
): WeaponSlotDef {
  return { id, name, nameId, required, allowedItemIds };
}

function makeMod(
  id: string,
  opts: Partial<WeaponMod> & { priceRub?: number | null } = {}
): WeaponMod {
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
    bestPrice:
      priceRub !== null
        ? { priceRub, sourceType: "trader", traderName: "Механик", traderLevel: 1 }
        : null,
    allPrices: [],
    fleaPrice: null,
    minFleaLevel: null,
    lastScan: null,
    ...rest,
  };
}

function makeWeapon(id: string, slots: WeaponSlotDef[], priceRub = 20000): WeaponBase {
  return {
    id,
    name: id,
    shortName: id,
    enSlug: id,
    iconLink: "",
    imageLink: "",
    classKey: "assault-rifles",
    className: "Штурмовые винтовки",
    caliber: "Caliber545x39",
    caliberLabel: "5.45×39",
    weight: 2.5,
    width: 4,
    height: 2,
    ergonomics: 40,
    recoilVertical: 100,
    recoilHorizontal: 250,
    centerOfImpact: 0.05,
    effectiveDistance: 400,
    sightingRange: 100,
    fireRate: 650,
    fireModes: ["single", "fullauto"],
    defaultAmmoId: null,
    allowedAmmoIds: [],
    defaultPresetId: null,
    presetIds: [],
    slots,
    bestPrice: { priceRub, sourceType: "trader", traderName: "Механик", traderLevel: 1 },
    fleaPrice: null,
    minFleaLevel: null,
  };
}

describe("weaponBuilder", () => {
  it("builds default AK-74M preset matching EFT stock stats", () => {
    const ak = index.weaponsById.get(AK74M_ID);
    expect(ak).toBeDefined();
    expect(ak?.defaultPresetId).toBeTruthy();

    const slots = buildFromPreset(index, AK74M_ID, ak!.defaultPresetId!);
    const stats = computeWeaponStats(index, AK74M_ID, slots);

    expect(stats.missingRequiredSlots).toBe(0);
    expect(stats.ergonomics).toBeCloseTo(54.1, 1);
    expect(stats.recoilVertical).toBe(69);
    expect(stats.recoilHorizontal).toBe(176);
    expect(stats.weight).toBeCloseTo(3.605, 1);
  });

  it("computes all 11 mod row metrics accurately for ТГП-А", () => {
    const tgpa = Array.from(index.modsById.values()).find((m) =>
      m.enSlug.includes("tgp-a")
    );
    expect(tgpa).toBeDefined();
    const row = computeModRowMetrics(tgpa!);
    expect(row.priceRub).toBeGreaterThan(0);
    expect(row.ergo).toBe(-18);
    expect(row.recoil).toBe(-7);
    expect(row.loudness).toBe(-25);
    expect(row.velocity).toBeCloseTo(0.8, 1);
    expect(row.weight).toBeCloseTo(0.7, 2);
    // v0.6.3 contract: «price per ergo» is undefined for parts that REDUCE ergonomics (ergo <= 0).
    expect(row.pricePerErgo).toBeNull();
    expect(row.pricePerRecoil).toBe(Math.round(row.priceRub! / 7));
  });

  it("prunes child slots when swapping parent mod", () => {
    const m4 = index.weaponsById.get(M4A1_ID);
    expect(m4).toBeDefined();
    const defSlots = buildFromPreset(index, M4A1_ID, m4!.defaultPresetId!);
    const nestedKey = Object.keys(defSlots).find((k) => k.includes("/"));
    expect(nestedKey).toBeTruthy();
    const rootKey = nestedKey!.split("/")[0];
    const withoutRoot = { ...defSlots };
    delete withoutRoot[rootKey];
    const pruned = pruneOrphanSlots(index, M4A1_ID, withoutRoot);
    expect(pruned[nestedKey!]).toBeUndefined();
  });

  it("detects conflicts between incompatible mods", () => {
    const ak = index.weaponsById.get(AK74M_ID)!;
    const defSlots = buildFromPreset(index, AK74M_ID, ak.defaultPresetId!);
    const dustCoverMod = Object.entries(defSlots).find(([, mid]) => {
      const m = index.modsById.get(mid);
      return (m?.conflictingItemIds?.length ?? 0) > 0;
    });
    if (dustCoverMod) {
      const confTargetId = index.modsById.get(dustCoverMod[1])!.conflictingItemIds[0];
      const tree = collectSlotTree(index, AK74M_ID, defSlots);
      const anyOtherSlot = tree.find((n) => n.path !== dustCoverMod[0]);
      if (anyOtherSlot && index.modsById.has(confTargetId)) {
        const res = findConflicts(index, AK74M_ID, defSlots, anyOtherSlot.path, confTargetId);
        expect(res.length).toBeGreaterThan(0);
      }
    }
  });

  it("auto-builds min_recoil, max_ergo, and budget builds cleanly", () => {
    const ak = index.weaponsById.get(AK74M_ID)!;
    const defStats = computeWeaponStats(
      index,
      AK74M_ID,
      buildFromPreset(index, AK74M_ID, ak.defaultPresetId!)
    );

    const minRecSlots = autoBuildWeapon(index, AK74M_ID, "min_recoil");
    const minRecStats = computeWeaponStats(index, AK74M_ID, minRecSlots);
    expect(minRecStats.missingRequiredSlots).toBe(0);
    expect(minRecStats.recoilVertical).toBeLessThan(defStats.recoilVertical);

    const maxErgoSlots = autoBuildWeapon(index, AK74M_ID, "max_ergo");
    const maxErgoStats = computeWeaponStats(index, AK74M_ID, maxErgoSlots);
    expect(maxErgoStats.missingRequiredSlots).toBe(0);
    expect(maxErgoStats.ergonomics).toBeGreaterThan(defStats.ergonomics);

    const budgetCap = 150000;
    const budgetSlots = autoBuildWeapon(index, AK74M_ID, "budget", budgetCap);
    const budgetStats = computeWeaponStats(index, AK74M_ID, budgetSlots);
    expect(budgetStats.missingRequiredSlots).toBe(0);
    expect(budgetStats.totalPrice).toBeLessThanOrEqual(budgetCap);

    const shop = buildShoppingList(index, AK74M_ID, minRecSlots);
    expect(shop[0].isBaseWeapon).toBe(true);
    const sum = shop.reduce((acc, e) => acc + e.totalPrice, 0);
    expect(sum).toBe(minRecStats.totalPrice);
  });

  it("sweeps all 15 seed weapons x 4 goals with 0 missing required and 0 conflicts", () => {
    const budgetCap = 150000;
    for (const w of catalog.weapons) {
      for (const goal of ["min_recoil", "max_ergo", "balanced", "budget"] as const) {
        const slots = autoBuildWeapon(index, w.id, goal, budgetCap);
        const stats = computeWeaponStats(index, w.id, slots);
        expect(stats.missingRequiredSlots, `${w.shortName} [${goal}] missingReq`).toBe(0);
        expect(
          listBuildConflicts(index, slots),
          `${w.shortName} [${goal}] conflicts`
        ).toEqual([]);
        if (goal === "budget") {
          const cheapestStats = computeWeaponStats(
            index,
            w.id,
            autoBuildWeapon(index, w.id, "budget", 0)
          );
          if (cheapestStats.totalPrice <= budgetCap) {
            expect(stats.totalPrice, `${w.shortName} budget`).toBeLessThanOrEqual(budgetCap);
          }
        }
      }
    }
  });

  it("selects deep modular adapter/rail/muzzle chains on real seed weapons", () => {
    // RD-704: Замок Зенит -> ПТ-1 -> Затыльник ГП-25; on muzzle, v0.6.4 Q10 (~5 000 ₽ per +1 ergo)
    // picks RED 762 (-12.5% recoil, -6 ergo, 25 375 ₽) over Lantac A3+Dragon+BMD (-12.5%, -5 ergo, 34 955 ₽).
    const rdSlots = autoBuildWeapon(index, RD704_ID, "min_recoil");
    const rdNames = Object.values(rdSlots).map((id) => index.modsById.get(id)?.name ?? "");
    expect(rdNames.some((n) => n.includes("Замок Зенит"))).toBe(true);
    expect(rdNames.some((n) => n.includes("ПТ-1"))).toBe(true);
    expect(rdNames.some((n) => n.includes("Затыльник"))).toBe(true);
    expect(rdNames.some((n) => n.includes("RED Brake") || n.includes("Lantac \"A3\""))).toBe(true);

    // ВПО-209: Замок Зенит -> ПТ-1 -> Затыльник
    const vpoSlots = autoBuildWeapon(index, VPO209_ID, "min_recoil");
    const vpoNames = Object.values(vpoSlots).map((id) => index.modsById.get(id)?.name ?? "");
    expect(vpoNames.some((n) => n.includes("Замок Зенит"))).toBe(true);
    expect(vpoNames.some((n) => n.includes("ПТ-1"))).toBe(true);
    expect(vpoNames.some((n) => n.includes("Затыльник"))).toBe(true);

    // Mk 16 & Mk47: BCM GUNFIGHTER MOD 3 foregrip (via rail or direct M-LOK when cheaper under Q10)
    for (const wid of [MK16_ID, MK47_ID]) {
      const sl = autoBuildWeapon(index, wid, "min_recoil");
      const names = Object.values(sl).map((id) => index.modsById.get(id)?.name ?? "");
      expect(names.some((n) => n.includes("GUNFIGHTER MOD 3"))).toBe(true);
    }
  });

  it("prefers 0-stat stock adapter + child stock/buttpad over direct stock", () => {
    const synth: WeaponCatalog = {
      updatedAt: "",
      source: "test",
      ammos: [],
      presets: [],
      weapons: [
        makeWeapon("w_stock", [makeSlot("mod_stock", ["direct_stock", "zenit_lock"])]),
      ],
      mods: [
        makeMod("direct_stock", { recoilModifier: -21, ergonomicsModifier: 11 }),
        makeMod("zenit_lock", {
          recoilModifier: 0,
          ergonomicsModifier: 0,
          slots: [makeSlot("mod_stock", ["pt1_stock"])],
        }),
        makeMod("pt1_stock", {
          recoilModifier: -25,
          ergonomicsModifier: 7,
          slots: [makeSlot("mod_stock_000", ["rubber_pad"])],
        }),
        makeMod("rubber_pad", { recoilModifier: -1, ergonomicsModifier: 1 }),
      ],
    };
    const idx = indexWeaponCatalog(synth);
    const chosen = autoBuildWeapon(idx, "w_stock", "min_recoil");
    expect(Object.values(chosen)).toEqual(["zenit_lock", "pt1_stock", "rubber_pad"]);
    expect(computeWeaponStats(idx, "w_stock", chosen).recoilPct).toBe(-26);
  });

  it("installs 0-stat/ergo-penalty rail when it unlocks recoil foregrip", () => {
    const synth: WeaponCatalog = {
      updatedAt: "",
      source: "test",
      ammos: [],
      presets: [],
      weapons: [makeWeapon("w_hg", [makeSlot("mod_handguard", ["hg_troy"], true)])],
      mods: [
        makeMod("hg_troy", {
          recoilModifier: -0.5,
          ergonomicsModifier: 17,
          slots: [
            makeSlot("mod_mount_002", ["qars_rail"]),
            makeSlot("mod_tactical", ["useless_laser"]),
          ],
        }),
        makeMod("qars_rail", {
          recoilModifier: 0,
          ergonomicsModifier: -0.2,
          slots: [makeSlot("mod_foregrip", ["bcm_grip"])],
        }),
        makeMod("bcm_grip", { recoilModifier: -3.5, ergonomicsModifier: -2 }),
        makeMod("useless_laser", { recoilModifier: 0, ergonomicsModifier: -2 }),
      ],
    };
    const idx = indexWeaponCatalog(synth);
    const chosen = autoBuildWeapon(idx, "w_hg", "min_recoil");
    const ids = new Set(Object.values(chosen));
    expect(ids.has("qars_rail")).toBe(true);
    expect(ids.has("bcm_grip")).toBe(true);
    expect(ids.has("useless_laser")).toBe(false);
    expect(computeWeaponStats(idx, "w_hg", chosen).recoilPct).toBe(-4);
  });

  it("selects multi-stage muzzle chain (thread adapter -> mount -> brake + shield)", () => {
    const synth: WeaponCatalog = {
      updatedAt: "",
      source: "test",
      ammos: [],
      presets: [],
      weapons: [
        makeWeapon("w_muz", [makeSlot("mod_muzzle", ["single_brake", "thread_cap"])]),
      ],
      mods: [
        makeMod("single_brake", { recoilModifier: -11, ergonomicsModifier: -2 }),
        makeMod("thread_cap", {
          recoilModifier: 0,
          slots: [makeSlot("mod_muzzle_1", ["bmd_adapter"])],
        }),
        makeMod("bmd_adapter", {
          recoilModifier: -1,
          ergonomicsModifier: 4,
          slots: [
            makeSlot("mod_muzzle_2", ["dragon_brake"], true),
            makeSlot("mod_muzzle_3", ["blast_shield"]),
          ],
        }),
        makeMod("dragon_brake", { recoilModifier: -10, ergonomicsModifier: -5 }),
        makeMod("blast_shield", { recoilModifier: -3, ergonomicsModifier: -4 }),
      ],
    };
    const idx = indexWeaponCatalog(synth);
    const chosen = autoBuildWeapon(idx, "w_muz", "min_recoil");
    expect(new Set(Object.values(chosen))).toEqual(
      new Set(["thread_cap", "bmd_adapter", "dragon_brake", "blast_shield"])
    );
    expect(computeWeaponStats(idx, "w_muz", chosen).recoilPct).toBe(-14);
  });

  it("resolves mutually exclusive sibling slots cleanly without double-counting", () => {
    const synth: WeaponCatalog = {
      updatedAt: "",
      source: "test",
      ammos: [],
      presets: [],
      weapons: [makeWeapon("w_tube", [makeSlot("mod_stock_001", ["are_tube"], true)])],
      mods: [
        makeMod("are_tube", {
          recoilModifier: -0.5,
          ergonomicsModifier: -0.5,
          slots: [
            makeSlot("mod_stock_000", ["prs_gen3"]),
            makeSlot("mod_stock_003", ["ravage_stock"]),
          ],
        }),
        makeMod("prs_gen3", {
          recoilModifier: -24,
          ergonomicsModifier: 1,
          conflictingItemIds: ["ravage_stock"],
        }),
        makeMod("ravage_stock", {
          recoilModifier: -17,
          ergonomicsModifier: 20,
          conflictingItemIds: ["prs_gen3"],
        }),
      ],
    };
    const idx = indexWeaponCatalog(synth);
    const minRec = autoBuildWeapon(idx, "w_tube", "min_recoil");
    expect(listBuildConflicts(idx, minRec)).toEqual([]);
    expect(new Set(Object.values(minRec))).toEqual(new Set(["are_tube", "prs_gen3"]));

    const maxErgo = autoBuildWeapon(idx, "w_tube", "max_ergo");
    expect(listBuildConflicts(idx, maxErgo)).toEqual([]);
    expect(new Set(Object.values(maxErgo))).toEqual(new Set(["are_tube", "ravage_stock"]));
  });

  it("never bans the sole mod in a required slot and honors conflictingSlotIds", () => {
    const synth: WeaponCatalog = {
      updatedAt: "",
      source: "test",
      ammos: [],
      presets: [],
      weapons: [
        makeWeapon("w_conf", [
          makeSlot("req_slot", ["sole_req"], true),
          makeSlot("opt_item_conf", ["gp25"]),
          makeSlot("slot_blocked", ["blocker_mod"]),
          makeSlot("target_slot_id", ["nice_sight"]),
        ]),
      ],
      mods: [
        // Sole required mod conflicts with gp25
        makeMod("sole_req", { recoilModifier: -1, conflictingItemIds: ["gp25"] }),
        makeMod("gp25", { recoilModifier: -8, ergonomicsModifier: -35 }),
        // Blocker conflicts with slot "target_slot_id" via conflictingSlotIds
        makeMod("blocker_mod", {
          recoilModifier: -5,
          conflictingSlotIds: ["target_slot_id"],
        }),
        makeMod("nice_sight", { recoilModifier: -1, ergonomicsModifier: 2 }),
      ],
    };
    const idx = indexWeaponCatalog(synth);
    const chosen = autoBuildWeapon(idx, "w_conf", "min_recoil");
    const stats = computeWeaponStats(idx, "w_conf", chosen);
    expect(stats.missingRequiredSlots).toBe(0);
    expect(listBuildConflicts(idx, chosen)).toEqual([]);
    const ids = new Set(Object.values(chosen));
    expect(ids.has("sole_req")).toBe(true);
    expect(ids.has("gp25")).toBe(false);
    // blocker_mod (-5%) beats nice_sight (-1%) and forces target_slot_id to stay empty
    expect(ids.has("blocker_mod")).toBe(true);
    expect(ids.has("nice_sight")).toBe(false);
  });

  it("applies ammo recoilModifier and accuracyModifier in percentages on AK-74M", () => {
    const ak = index.weaponsById.get(AK74M_ID)!;
    const defSlots = buildFromPreset(index, AK74M_ID, ak.defaultPresetId!);
    const findAmmo = (sn: string) =>
      catalog.ammos.find((a) => a.caliber === ak.caliber && a.shortName.includes(sn))!;

    const ps = computeWeaponStats(index, AK74M_ID, defSlots, findAmmo("ПС").id);
    const us = computeWeaponStats(index, AK74M_ID, defSlots, findAmmo("УС").id);
    const ppbs = computeWeaponStats(index, AK74M_ID, defSlots, findAmmo("ППБС").id);
    const n40 = computeWeaponStats(index, AK74M_ID, defSlots, findAmmo("7Н40").id);

    expect(ps.recoilVertical).toBe(69);
    expect(us.recoilVertical).toBeLessThan(ps.recoilVertical);
    expect(ppbs.recoilVertical).toBeGreaterThan(ps.recoilVertical);
    expect(n40.moa).toBeLessThan(ps.moa);
  });

  it("reconstructs 100% of mods across all seed presets including M4A1 ECHO1", () => {
    for (const p of catalog.presets) {
      const modPool = p.itemIds.filter(
        (id) => index.modsById.has(id) && !index.ammosById.has(id)
      );
      const placed = buildFromPreset(index, p.baseWeaponId, p.id);
      expect(Object.keys(placed).length, `Preset ${p.name}`).toBe(modPool.length);
    }

    const echo = catalog.presets.find((p) => p.name.includes("ECHO1"))!;
    expect(echo).toBeDefined();
    const echoSlots = buildFromPreset(index, echo.baseWeaponId, echo.id);
    const echoStats = computeWeaponStats(index, echo.baseWeaponId, echoSlots, null);
    expect(echoStats.ergonomics).toBeCloseTo(66.5, 1);
  });

  it("practical autobuild: no launchers / thermal / NV, exactly one allowed sight, min-capacity magazine, validator OK", () => {
    // v0.6.3 contract: mod_scope is NO LONGER banned in «Боевая сборка» (that removed every
    // collimator). Instead the sight must match the sight mode (default «collimator» → iron or
    // collimator), at most 1 primary sight, and the whole build must pass buildValidator.
    for (const wid of [AK74M_ID, M4A1_ID]) {
      const sl = autoBuildWeapon(index, wid, "min_recoil", 150000, { practical: true });
      const tree = collectSlotTree(index, wid, sl);
      let sights = 0;
      let primaries = 0;
      for (const n of tree) {
        if (!n.installedMod || n.slot.required) continue;
        expect(n.slot.nameId).not.toBe("mod_launcher");
        const cat = getSightCategory(index, n.installedMod);
        if (cat) {
          sights++;
          expect(["iron", "collimator"]).toContain(cat);
          if (cat !== "iron") primaries++;
        }
      }
      expect(sights).toBeGreaterThanOrEqual(1);
      expect(primaries).toBeLessThanOrEqual(1);
      const magMin = magazineMinCapacityFor(index, wid, { practical: true });
      const magNode = tree.find((n) => n.slot.nameId === "mod_magazine" && n.depth === 0);
      expect(magNode?.installedMod).toBeTruthy();
      expect(magNode!.installedMod!.capacity ?? 0).toBeGreaterThanOrEqual(Math.max(20, magMin ?? 0));
      const v = validateBuild(index, wid, sl, { goal: "min_recoil", practical: true, sightMode: "collimator" });
      expect(v.issues.filter((i) => i.severity === "error").map((i) => i.code)).toEqual([]);
      expect(v.ok).toBe(true);
    }

    // Extreme mode (practical: false) allows GP-25/NSPU and achieves <= practical recoil
    const akPract = computeWeaponStats(
      index,
      AK74M_ID,
      autoBuildWeapon(index, AK74M_ID, "min_recoil", 150000, { practical: true })
    );
    const akExtreme = computeWeaponStats(
      index,
      AK74M_ID,
      autoBuildWeapon(index, AK74M_ID, "min_recoil", 150000, { practical: false })
    );
    expect(akExtreme.recoilVertical).toBeLessThanOrEqual(akPract.recoilVertical);

    // Balanced has strictly lower recoil than max_ergo on AK-74M
    const akBal = computeWeaponStats(
      index,
      AK74M_ID,
      autoBuildWeapon(index, AK74M_ID, "balanced", 150000, { practical: true })
    );
    const akErgo = computeWeaponStats(
      index,
      AK74M_ID,
      autoBuildWeapon(index, AK74M_ID, "max_ergo", 150000, { practical: true })
    );
    expect(akBal.recoilVertical).toBeLessThan(akErgo.recoilVertical);

    // HK 416A5 max_ergo trims expensive >100 ergo bloat (no 885k Raptor-SD when already 100 ergo)
    const hkId = "5bb2475ed4351e00853264e3";
    const hkMax = autoBuildWeapon(index, hkId, "max_ergo", 150000, { practical: true });
    const hkStats = computeWeaponStats(index, hkId, hkMax);
    expect(hkStats.ergonomics).toBe(100);
    expect(hkStats.totalPrice).toBeLessThan(400000);
  });

  it("sweeps all 15 seed weapons x 4 goals x practical(true/false) cleanly", () => {
    for (const practical of [true, false]) {
      for (const w of catalog.weapons) {
        for (const goal of ["min_recoil", "max_ergo", "balanced", "budget"] as const) {
          const sl = autoBuildWeapon(index, w.id, goal, 150000, { practical });
          const st = computeWeaponStats(index, w.id, sl);
          expect(st.missingRequiredSlots, `${w.shortName} [${goal}/${practical}]`).toBe(0);
          expect(listBuildConflicts(index, sl)).toEqual([]);
        }
      }
    }
  });
});
