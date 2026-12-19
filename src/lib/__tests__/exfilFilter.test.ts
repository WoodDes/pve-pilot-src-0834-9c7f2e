import { describe, expect, it, vi } from "vitest";
import type { CatalogMap, MapLayerVisibility, OcrOverride } from "../../types/models";
import parityFixture from "../../../tests/fixtures/exfil_parity.json";
import {
  withSettingsDefaults, simulateExfilOcr, mapLayerPreset, setActiveMap, simulateLogLines, subscribePilotEvents,
} from "../tauriBridge";
import {
  isExtractVisible,
  isTransitVisible,
  matchExfilLinesTs,
} from "../exfilFilter";

const defaultLayers: MapLayerVisibility = {
  extractsPmc: true,
  extractsScav: true,
  extractsShared: true,
  transits: true,
  btrStops: true,
  spawnsPmc: false, stashes:false, archivedGuns:false,
  spawnsScav: false,
  spawnsBossSniper: false,
  locks: true,
  quests: true,
  userMarkers: true,
  playerTrail: true,
  showRoute: true,
};

const customsSample: CatalogMap = {
  id: "customs",
  name: "Таможня",
  normalizedName: "customs",
  extracts: [
    { id: "ex_pmc", name: "ЗБ-1011", nameEn: "ZB-1011", faction: "pmc", position: { x: 10, y: 0, z: 10 } },
    { id: "ex_pmc2", name: "Блокпост ВС РФ", nameEn: "RUAF Roadblock", faction: "pmc", position: { x: 20, y: 0, z: 20 } },
    { id: "ex_scav", name: "КПП Диких", nameEn: "Scav Checkpoint", faction: "scav", position: { x: 30, y: 0, z: 30 } },
    { id: "ex_shared", name: "ЖД пути (Сигнал)", nameEn: "Railroad Passage", faction: "shared", position: { x: 40, y: 0, z: 40 } },
  ],
  spawns: [],
  bosses: [],
  locks: [],
  transits: [
    {
      id: "tr_fac",
      description: "Переход на Завод",
      descriptionEn: "Transit to Factory",
      toNameEn: "Factory",
      to: { id: "factory", name: "Завод", normalizedName: "factory" },
      position: { x: 5, y: 0, z: 5 },
    },
    {
      id: "tr_woods",
      description: "Переход на Лес",
      to: { id: "woods", name: "Лес", normalizedName: "woods" },
      position: { x: 6, y: 0, z: 6 },
    },
  ],
};

describe("exfilFilter", () => {
  it("в браузере OCR уточняет только сторону из OCR и разрешает одинаковые названия по логу", async ({ onTestFinished }) => {
    vi.stubGlobal("localStorage", { getItem: () => null });
    const sides: string[] = [];
    const noop = () => {};
    const off = await subscribePilotEvents({
      onRaidSideChanged: e => sides.push(e.side), onPlayerPosition: noop, onMapChanged: noop,
      onQuestEvent: noop, onLogEvent: noop, onToggleCompact: noop, onToggleMapMode: noop, onClickThroughChanged: noop,
    });
    onTestFinished(async () => {
      off();
      await simulateLogLines(["/client/match/local/end"]);
      vi.unstubAllGlobals();
    });
    await simulateExfilOcr(["КПП Диких"], "customs", customsSample);
    await simulateExfilOcr(["ЗБ-1011"], "customs", customsSample);
    await simulateLogLines(["GroupMatchRaidSettings side: pmc"]);
    const ignored = await simulateExfilOcr(["КПП Диких"], "customs", customsSample);
    expect(sides).toEqual(["scav", "pmc", "pmc"]);
    expect(ignored.inferredSide).toBeNull();
    const sharedName = { ...customsSample, extracts: customsSample.extracts.slice(0, 3)
      .map(e => e.id === "ex_pmc2" ? e : { ...e, name: "Старая заправка" }) };
    const byLog = await simulateExfilOcr(["Старая заправка"], "customs", sharedName);
    expect(byLog.extractIds).toEqual(["ex_pmc"]);
    expect(byLog.inferredSide).toBeNull();
    await simulateLogLines(["/client/match/local/end"]);
    expect((await simulateExfilOcr(["КПП Диких"], "customs", customsSample)).inferredSide).toBe("scav");
  });

  it("для встроенного каталога принимает текущую карту без повторной передачи в симулятор", async ({ onTestFinished }) => {
    vi.stubGlobal("localStorage", { getItem: () => null });
    onTestFinished(async () => {
      await setActiveMap("customs");
      vi.unstubAllGlobals();
    });
    await setActiveMap("customs", customsSample);
    expect(await simulateExfilOcr(["04:59", "КПП Диких"], "customs")).toMatchObject({
      extractIds: ["ex_scav"], raidSecondsLeft: 299, inferredSide: "scav",
    });
    expect((await simulateExfilOcr(["КПП Диких"], "woods")).extractIds).toEqual([]);
  });

  it("сохраняет прежние слои ЧВК для неизвестной стороны, независимо меняет набор Дикого", () => {
    const pmc = { ...defaultLayers, locks: false, spawnsPmc: true };
    const legacy = withSettingsDefaults({ mapLayers: { ...pmc, spawnsBossSniper: true } });
    expect(legacy.mapLayers.cultists).toBe(true);
    expect(legacy.mapLayers.sniperPosts).toBe(true);
    expect(withSettingsDefaults({mapLayers:{...legacy.mapLayers,cultists:false}}).mapLayers.cultists).toBe(false);
    const old = withSettingsDefaults({ mapLayers: pmc });
    expect(old.mapLayersScav).toEqual({ ...defaultLayers, cultists:false, sniperPosts:false, quests: false, showRoute: false });
    expect(mapLayerPreset("all")).toBe("mapLayers");
    expect(mapLayerPreset("unknown")).toBe("mapLayers");
    expect(mapLayerPreset("pmc")).toBe("mapLayers");
    const detected = matchExfilLinesTs(["КПП Диких"], customsSample).inferredSide!;
    const next = withSettingsDefaults({ ...old,
      [mapLayerPreset(detected)]: { ...old.mapLayersScav, quests: true, spawnsScav: true },
    });
    expect(next.mapLayers).toEqual({...pmc, cultists:false, sniperPosts:false});
    expect(next.mapLayersScav).toEqual({ ...defaultLayers, cultists:false, sniperPosts:false, showRoute: false, spawnsScav: true });
    expect(old.mapLayersScav.quests).toBe(false);
  });

  it("передаёт время снимка через браузерную симуляцию только вместе с панелью выходов", async ({ onTestFinished }) => {
    vi.stubGlobal("localStorage", { getItem: () => null });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    expect((await simulateExfilOcr(["05:00", "ЗБ-1011"], "customs", customsSample)).raidSecondsLeft).toBe(300);
    expect((await simulateExfilOcr(["00:00", "ЗБ-1011"], "customs", customsSample)).raidSecondsLeft).toBe(0);
    expect((await simulateExfilOcr(["03:45"], "customs", customsSample)).raidSecondsLeft).toBeNull();
  });

  it("filters extracts by RaidSide when autoFilterBySide is enabled", () => {
    const pmc = customsSample.extracts[0];
    const scav = customsSample.extracts[2];
    const shared = customsSample.extracts[3];

    expect(isExtractVisible(pmc, defaultLayers, "scav", true, null, "customs")).toBe(false);
    expect(isExtractVisible(scav, defaultLayers, "scav", true, null, "customs")).toBe(true);
    expect(isExtractVisible(shared, defaultLayers, "scav", true, null, "customs")).toBe(true);

    expect(isExtractVisible(pmc, defaultLayers, "pmc", true, null, "customs")).toBe(true);
    expect(isExtractVisible(scav, defaultLayers, "pmc", true, null, "customs")).toBe(false);
  });

  it("hides unavailable extracts completely when active O+O exfils exist for map", () => {
    const active = {
      confidence: null,
      mapKey: "customs",
      extractIds: ["ex_pmc"],
      transitIds: ["tr_fac"],
    };
    expect(
      isExtractVisible(customsSample.extracts[0], defaultLayers, "pmc", true, active, "customs")
    ).toBe(true);
    expect(
      isExtractVisible(customsSample.extracts[1], defaultLayers, "pmc", true, active, "customs")
    ).toBe(false);
    expect(
      isTransitVisible(customsSample.transits[0], defaultLayers, active, "customs")
    ).toBe(true);
  });

  it("fuzzy matches RU/EN O+O lines and ignores HUD noise", () => {
    const res = matchExfilLinesTs(
      ["ВЫХОД01 3Б-1011", "ВЫХОД02 Блокпост ВС РФ ???", "FPS 90", "ПЕРЕХОД Завод"],
      customsSample
    );
    expect(res.extractIds).toEqual(["ex_pmc", "ex_pmc2"]);
    expect(res.transitIds).toEqual(["tr_fac"]);
    expect(res.inferredSide).toBe("pmc");
    expect(res.confidence).toEqual({ level: "high", score: 1 });
  });

  it("точное исправление шрифта меняет и выход, и вывод о стороне", () => {
    const result = matchExfilLinesTs(["ВЫХОД01: 3Б-1011 10:12"], customsSample, [
      { kind: "extract", alias: "ЗБ-1011", mapKey: "customs", targetId: "ex_scav" },
    ]);
    expect(result.extractIds).toEqual(["ex_scav"]);
    expect(result.inferredSide).toBe("scav");
  });

  it("снимает номер слота у переходов и сохраняет имена вида ЗБ-1011", () => {
    for (const line of ["ПЕРЕХОД 01: Завод", "ПЕРЕХОД НА 01: Завод", "TRANSIT TO 02 Завод"]) {
      expect(matchExfilLinesTs([line], customsSample).transitIds).toEqual(["tr_fac"]);
    }
    for (const line of ["ПЕРЕХОД 01: Лес", "ПЕРЕХОД НА 01: Лес", "TRANSIT TO 02 Лес"]) {
      expect(matchExfilLinesTs([line], customsSample).transitIds).toEqual(["tr_woods"]);
    }
    expect(matchExfilLinesTs(["ВЫХОД 3Б-1011"], customsSample).extractIds).toEqual(["ex_pmc"]);
  });
});

describe("exfil OCR parity fixture (same expectations in Rust pilot-core exfil_ocr tests)", () => {
  const map = parityFixture.map as CatalogMap;
  const cases = parityFixture.cases as Array<{
    name: string;
    lines: string[];
    duplicateGas?: boolean;
    overrides?: OcrOverride[];
    expected: {
      raidSecondsLeft?: number;
      extractIds: string[];
      transitIds: string[];
      inferredSide: string | null;
      confidence: { level: string; score: number } | null;
    };
  }>;

  for (const c of cases) {
    it(c.name, () => {
      const testMap = c.duplicateGas ? { ...map, extracts: [...map.extracts, {
        ...map.extracts.find(e => e.id === "ex_old_gas_scav")!, id: "ex_old_gas_pmc", faction: "pmc",
      }] } : map;
      const res = matchExfilLinesTs(c.lines, testMap, c.overrides ?? []);
      if (c.duplicateGas) {
        testMap.extracts.reverse();
        expect(matchExfilLinesTs(c.lines, testMap, c.overrides ?? [])).toEqual(res);
      }
      expect({
        raidSecondsLeft: res.raidSecondsLeft,
        extractIds: res.extractIds,
        transitIds: res.transitIds,
        inferredSide: res.inferredSide ?? null,
        confidence: res.confidence,
      }).toEqual({ raidSecondsLeft: null, ...c.expected });
    });
  }
});
