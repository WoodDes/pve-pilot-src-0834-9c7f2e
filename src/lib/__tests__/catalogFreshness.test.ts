import { describe, expect, it } from "vitest";
import {
  describeFreshness,
  formatFreshnessAge,
  freshnessLabel,
  worstFreshnessEntry,
} from "../catalogFreshness";
import type { CatalogFreshness, CatalogFreshnessEntry } from "../../types/models";

function entry(state: CatalogFreshnessEntry["state"], ageHours: number | null = 2): CatalogFreshnessEntry {
  return {
    state,
    lastSuccessAt: ageHours === null ? null : new Date(Date.now() - ageHours * 3_600_000).toISOString(),
    lastAttemptFailed: state === "offline",
    lastError: state === "offline" ? "network down" : null,
  };
}

const fresh = entry("fresh");
const stale = entry("stale", 30);
const offline = entry("offline", 2);
const missing = entry("missing", null);

describe("свежесть каталогов", () => {
  it("показывает самый тревожный каталог, а не средний", () => {
    const base: CatalogFreshness = { market: missing, weapons: offline, tasks: stale };
    expect(worstFreshnessEntry(base)?.state).toBe("missing");
    expect(worstFreshnessEntry({ market: fresh, weapons: offline, tasks: stale })?.state).toBe("offline");
    expect(worstFreshnessEntry({ market: fresh, weapons: fresh, tasks: stale })?.state).toBe("stale");
  });

  it("возвращает пустое значение без данных", () => {
    expect(worstFreshnessEntry(undefined)).toBeUndefined();
  });

  it("переводит состояния на русский", () => {
    expect(freshnessLabel("fresh")).toBe("свежо");
    expect(freshnessLabel("stale")).toBe("устарело >24 ч");
    expect(freshnessLabel("offline")).toBe("офлайн-кэш");
    expect(freshnessLabel("missing")).toBe("нет данных");
  });

  it("считает возраст от фиксированного момента", () => {
    const now = Date.parse("2026-12-15T12:00:00Z");
    expect(formatFreshnessAge("2026-12-15T11:59:30Z", now)).toBe("только что");
    expect(formatFreshnessAge("2026-12-15T11:30:00Z", now)).toBe("30 мин назад");
    expect(formatFreshnessAge("2026-12-14T14:00:00Z", now)).toBe("22 ч назад");
    expect(formatFreshnessAge("2026-12-10T12:00:00Z", now)).toBe("5 дн. назад");
    expect(formatFreshnessAge(null, now)).toBe("");
    expect(formatFreshnessAge("nope", now)).toBe("");
  });

  it("добавляет причину ошибки в подсказку", () => {
    const summary = describeFreshness(offline, Date.now());
    expect(summary.label).toBe("офлайн-кэш");
    expect(summary.title).toContain("Последняя синхронизация не удалась");
    expect(summary.title).toContain("network down");
  });
});
