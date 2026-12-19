import { describe, expect, it } from "vitest";
import {
  ALL_RAIDS,
  formatRaidDuration,
  raidMapKeys,
  raidMapLabel,
  raidOutcomeLabel,
  raidsForMap,
  summarizeRaids,
} from "../raidHistory";
import type { CatalogMap, RaidRecord } from "../../types/models";

function raid(partial: Partial<RaidRecord> & Pick<RaidRecord, "id" | "mapKey" | "outcome">): RaidRecord {
  return {
    rawMap: null,
    side: "pmc",
    startedAt: "2026-12-14T20:00:00+03:00",
    endedAt: "2026-12-14T20:30:00+03:00",
    durationSecs: 1800,
    endReason: "",
    questsCompleted: [],
    questsStarted: [],
    questsFailed: [],
    ...partial,
  };
}

const records: RaidRecord[] = [
  raid({ id: "3", mapKey: "customs", outcome: "completed", durationSecs: 1800 }),
  raid({ id: "2", mapKey: "woods", outcome: "disconnected", durationSecs: 120 }),
  raid({ id: "1", mapKey: "customs", outcome: "incomplete", durationSecs: 60 }),
];

describe("история рейдов", () => {
  it("фильтрует по карте, сохраняя порядок новых сначала", () => {
    expect(raidsForMap(records, ALL_RAIDS).map(r => r.id)).toEqual(["3", "2", "1"]);
    expect(raidsForMap(records, "customs").map(r => r.id)).toEqual(["3", "1"]);
    expect(raidsForMap(records, "missing")).toEqual([]);
  });

  it("возвращает только реально встречающиеся карты", () => {
    expect(raidMapKeys(records)).toEqual(["customs", "woods"]);
  });

  it("считает исходы и среднюю длительность", () => {
    expect(summarizeRaids(records)).toEqual({
      total: 3,
      completed: 1,
      failed: 1,
      incomplete: 1,
      unknown: 0,
      totalDurationSecs: 1980,
      averageDurationSecs: 660,
      lastRaidAt: "2026-12-14T20:00:00+03:00",
    });
  });

  it("не делит на ноль для пустой истории", () => {
    expect(summarizeRaids([])).toMatchObject({
      total: 0,
      averageDurationSecs: 0,
      lastRaidAt: null,
    });
    expect(formatRaidDuration(0)).toBe("0 с");
  });

  it("форматирует длительность и понятные подписи", () => {
    expect(formatRaidDuration(65)).toBe("1 мин 05 с");
    expect(formatRaidDuration(3600)).toBe("1 ч 00 мин");
    expect(formatRaidDuration(5400)).toBe("1 ч 30 мин");
    expect(raidOutcomeLabel("completed")).toBe("Завершён");
    expect(raidOutcomeLabel("something-new")).toBe("Неизвестно");
  });

  it("берёт русское имя карты из каталога", () => {
    const maps = [{ normalizedName: "customs", name: "Таможня" }] as CatalogMap[];
    expect(raidMapLabel("customs", maps)).toBe("Таможня");
    expect(raidMapLabel("factory4_day", [])).toBe("factory4_day");
  });
});
