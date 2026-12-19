import { afterEach, describe, expect, it, vi } from "vitest";
import { getCatalogFreshness, listRaidHistory } from "../tauriBridge";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("мост истории рейдов и свежести", () => {
  it("в Tauri вызывает обе новые IPC-команды", async () => {
    const freshness = {
      market: { state: "fresh", lastSuccessAt: "2026-12-15T09:00:00+03:00", lastAttemptFailed: false },
      weapons: { state: "stale", lastSuccessAt: null, lastAttemptFailed: false },
      tasks: { state: "missing", lastSuccessAt: null, lastAttemptFailed: false },
    };
    const records = [{ id: "r1", mapKey: "customs", outcome: "completed" }];
    const invoke = vi.fn(async (command: string) =>
      command === "get_catalog_freshness" ? freshness : records
    );
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });

    expect(await getCatalogFreshness()).toEqual(freshness);
    expect(await listRaidHistory()).toEqual(records);
    expect(invoke.mock.calls.map(call => call[0])).toEqual([
      "get_catalog_freshness",
      "list_raid_history",
    ]);
  });

  it("в браузере читает историю из localStorage", async () => {
    const records = [{ id: "r2", mapKey: "woods", outcome: "incomplete" }];
    vi.stubGlobal("localStorage", {
      getItem: (key: string) =>
        key === "tarkov_pve_pilot_raid_history" ? JSON.stringify(records) : null,
    });
    expect(await listRaidHistory()).toEqual(records);
  });

  it("в браузере без сохранённой истории возвращает пустой список", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null });
    expect(await listRaidHistory()).toEqual([]);
  });

  it("в браузере показывает встроенный офлайн-кэш", async () => {
    const freshness = await getCatalogFreshness();
    expect(freshness.market.state).toBe("offline");
    expect(freshness.weapons.state).toBe("offline");
    expect(freshness.tasks.state).toBe("offline");
    expect(freshness.market.lastSuccessAt).toBeNull();
  });
});
