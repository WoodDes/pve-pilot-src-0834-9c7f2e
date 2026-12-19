import { afterEach, describe, expect, it, vi } from "vitest";
import { syncAllCatalogs } from "../tauriBridge";

afterEach(() => { vi.unstubAllGlobals(); });

describe("обновление каталогов", () => {
  it("получает независимые результаты за один вызов Tauri", async () => {
    const result = {
      market: { Err: "Ошибка HTTP" },
      weapons: { Err: "Не удалось сохранить файл" },
      catalog: { Ok: { maps: [{ id: "m" }], tasks: [{ id: "t" }] } },
    };
    const invoke = vi.fn(async (_command: string) => result);
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    expect(await syncAllCatalogs()).toEqual(result);
    expect(invoke.mock.calls).toHaveLength(1);
    expect(invoke.mock.calls[0][0]).toBe("sync_all_catalogs");
  });

  it("в браузере возвращает две локальные базы вместе с ошибкой веб-превью", async () => {
    const market = { items: [{ id: "a" }] };
    const weapons = { weapons: [{ id: "b" }] };
    vi.stubGlobal("fetch", async (path: string) => ({
      ok: true,
      json: async () => path === "/e2e-live-market.json" ? market : weapons,
    }));
    vi.stubGlobal("localStorage", { setItem: vi.fn() });
    expect(await syncAllCatalogs()).toEqual({
      market: { Ok: market },
      weapons: { Ok: weapons },
      catalog: { Err: expect.stringContaining("CORS") },
    });
  });
});
