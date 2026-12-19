import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getBootstrapState, getCachedMarket, getMarketDictionaryMetadata, getMapSvg, getSeedCatalog, getSeedMarket, getSeedWeapons, getWeaponCatalog,
  setAlwaysOnTop, syncAllCatalogs, syncMarketPrices, syncWeaponCatalog, updateHotkeys,
} from "../tauriBridge";

afterEach(() => vi.unstubAllGlobals());

const row = { id: "x" };
const weapons = { schemaVersion: 2, weapons: [row], mods: [], ammos: [], presets: [] };
const catalog = { maps: [row], tasks: [row] };
const market = { schemaVersion: 4, items: [row] };
const reply = (body: unknown) => ({ ok: true, json: async () => body });

function storage(data: Record<string, unknown>) {
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => JSON.stringify(data[key.replace("tarkov_pve_pilot_", "")]) ?? null,
  });
}

describe("локальные каталоги", () => {
  it("не подменяет ошибку записи каталога успешным offline-ответом", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw Error("QuotaExceededError"); } });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(reply(market)).mockResolvedValueOnce(reply(weapons)));
    await expect(syncMarketPrices()).rejects.toThrow("QuotaExceededError");
    await expect(syncWeaponCatalog()).rejects.toThrow("QuotaExceededError");
  });
  it("в браузере при смене хоткеев и закрепления читает только настройки", async () => {
    const getItem = vi.fn(() => null);
    vi.stubGlobal("localStorage", { getItem, setItem: vi.fn() });
    await setAlwaysOnTop(true);
    await updateHotkeys("Ctrl+M", "Ctrl+O", "Ctrl+L", "Ctrl+K", "Alt+Q");
    expect(getItem.mock.calls).toEqual([["tarkov_pve_pilot_settings"], ["tarkov_pve_pilot_settings"]]);
  });

  it("останавливает браузерную загрузку покинутой карты без запроса зеркала", async () => {
    const controller = new AbortController();
    const fetch = vi.fn(async () => {
      controller.abort();
      throw new DOMException("Отмена", "AbortError");
    });
    vi.stubGlobal("fetch", fetch);
    await expect(getMapSvg("test", "https://assets.tarkov.dev/maps/svg/test.svg", controller.signal))
      .rejects.toMatchObject({ name: "AbortError" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ signal: controller.signal }));
  });

  it("откладывает чтение рынка до запроса вкладки и сохраняет ошибки отдельных баз", async () => {
    const invoke = vi.fn().mockResolvedValueOnce({ marketStale: true })
      .mockResolvedValueOnce(market).mockResolvedValueOnce({ count: 10 })
      .mockResolvedValueOnce({ market: { Ok: { count: 10 } }, weapons: { Err: "offline" }, catalog: { Ok: catalog } });
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    expect((await getBootstrapState(true)).cachedMarket).toBeUndefined();
    expect(await getCachedMarket()).toBe(market);
    expect(await syncMarketPrices(true)).toEqual({ count: 10 });
    expect((await syncAllCatalogs({ deferMarket: true, deferWeapons: true })).weapons).toEqual({ Err: "offline" });
    expect(invoke.mock.calls.map(([cmd, options]) => [cmd, options])).toEqual([
      ["get_bootstrap_state", { deferMarket: true }], ["get_cached_market", {}],
      ["sync_market_prices", { deferMarket: true }], ["sync_all_catalogs", { deferMarket: true, deferWeapons: true }],
    ]);
  });

  it("в веб-превью не разбирает рынок на старте и не запрашивает seed при фоновой сводке", async () => {
    const reads: string[] = [];
    vi.stubGlobal("localStorage", { getItem: (key: string) => {
      reads.push(key);
      return key.endsWith("_market") ? JSON.stringify(market) : null;
    } });
    const fetch = vi.fn().mockResolvedValue({ ok: false });
    vi.stubGlobal("fetch", fetch);
    expect((await getBootstrapState(true)).cachedMarket).toBeUndefined();
    expect(reads).not.toContain("tarkov_pve_pilot_market");
    expect(await getCachedMarket()).toEqual(market);
    const result = await syncAllCatalogs({ deferMarket: true, deferWeapons: true });
    expect(result.market).toEqual({ Ok: { count: 1 } });
    expect(result.weapons).toHaveProperty("Err");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/e2e-live-market.json", "/e2e-live-weapons.json"]);
  });

  it("отдаёт валидный кэш даже без сети и после неудачной синхронизации", async () => {
    storage({ catalog, weapon_catalog: weapons, market });
    const fetch = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetch);
    expect(await getBootstrapState()).toMatchObject({ cachedCatalog: catalog, cachedMarket: market });
    expect((await getWeaponCatalog()).catalog).toEqual(weapons);
    expect(fetch).not.toHaveBeenCalled();
    expect(await syncWeaponCatalog()).toEqual(weapons);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/e2e-live-weapons.json"]);
  });

  it("берёт для словаря только названия из устаревшего веб-кэша или локального seed", async () => {
    const snapshot = { schemaVersion: 4, updatedAt: "2020-01-01", items: [{id:"x", name:"Слово OCR", fleaPrice:10}] };
    storage({ market: snapshot });
    const fetch = vi.fn().mockResolvedValue(reply(snapshot));
    vi.stubGlobal("fetch", fetch);
    expect(await getMarketDictionaryMetadata()).toEqual({ updatedAt: snapshot.updatedAt, items: [{id:"x", name:"Слово OCR"}] });
    expect(fetch).not.toHaveBeenCalled();
    storage({ market: {...snapshot, schemaVersion: 3} });
    expect(await getMarketDictionaryMetadata()).toEqual({ updatedAt: snapshot.updatedAt, items: [{id:"x", name:"Слово OCR"}] });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/seed_ammo_ru.*\.json$/));
  });

  it("нативный словарь не читает полный рынок и передаёт ошибку экрану для повтора", async () => {
    const metadata = {updatedAt:null, items:[{id:"x", name:"OCR"}]};
    const invoke = vi.fn().mockResolvedValueOnce(metadata).mockRejectedValueOnce(new Error("Сбой кэша"));
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    expect(await getMarketDictionaryMetadata()).toEqual(metadata);
    await expect(getMarketDictionaryMetadata()).rejects.toThrow("Сбой кэша");
    expect(invoke.mock.calls.map(([cmd, args]) => [cmd, args])).toEqual([["get_market_dictionary_metadata", {}], ["get_market_dictionary_metadata", {}]]);
  });

  it("игнорирует пустой, повреждённый и несовместимый кэш", async () => {
    storage({ catalog: { maps: [row], tasks: [] }, weapon_catalog: { ...weapons, schemaVersion: 1 },
      market: { ...market, schemaVersion: 3 } });
    const fetch = vi.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce(reply(weapons));
    vi.stubGlobal("fetch", fetch);
    const boot = await getBootstrapState();
    expect(boot.cachedCatalog).toBeNull();
    expect(boot.cachedMarket).toBeNull();
    expect((await getWeaponCatalog()).catalog).toEqual(weapons);
    expect(fetch.mock.calls[1][0]).toMatch(/seed_weapons_ru.*\.json$/);
    storage({ catalog: { maps: [null], tasks: {} }, market: { items: [null] } });
    expect(await getBootstrapState()).toMatchObject({ cachedCatalog: null, cachedMarket: null });
  });

  it("объединяет только запросы в полёте и отпускает распарсенные JSON", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(reply(weapons)).mockResolvedValueOnce(reply({ ...weapons }))
      .mockResolvedValueOnce(reply(catalog)).mockResolvedValueOnce(reply({ ...market, schemaVersion: 3 }));
    vi.stubGlobal("fetch", fetch);
    const [a, b] = await Promise.all([getSeedWeapons(), getSeedWeapons()]);
    expect(a).toBe(b);
    expect(await getSeedWeapons()).not.toBe(a);
    expect(await getSeedCatalog()).toEqual(catalog);
    expect((await getSeedMarket()).items).toEqual(market.items);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(["weapons", "weapons", "catalog", "ammo"]
      .map(name => expect.stringMatching(new RegExp(`/seed_${name}_ru.*\\.json$`))));
  });

  it("отклоняет ошибки HTTP и неверный формат, разрешает повторную загрузку", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({ ok: false, status: 404 })
      .mockResolvedValueOnce(reply({ maps: [], tasks: [] })).mockResolvedValueOnce(reply(catalog)));
    await expect(getSeedCatalog()).rejects.toThrow(/404/);
    await expect(getSeedCatalog()).rejects.toThrow(/формат/i);
    expect(await getSeedCatalog()).toEqual(catalog);
  });

  it("не запрашивает подсказки квестов на старте до открытия карты", async () => {
    const fetch = vi.fn().mockResolvedValue(reply(catalog));
    vi.stubGlobal("fetch", fetch);
    storage({});
    await getBootstrapState(true);
    expect(fetch).not.toHaveBeenCalled();
    const hints = await import("../questHints");
    expect(hints.getLoadedMapHints()).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    await getSeedCatalog();
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([expect.stringMatching(/seed_catalog_ru/)]);
  });
});
