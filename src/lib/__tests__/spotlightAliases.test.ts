import { describe, expect, it } from "vitest";
import coreSource from "../../data/aliasesCoreRu.json?raw";
import seed from "../../data/seed_catalog_ru.json";
import { canActivateSearch, exactShortItems, isExitQuery, loadAliases, lookupAliases, needsSpotlightMarket, normalizeAlias, searchAlias, splitSpotlight } from "../aliases";
import type { CatalogMap, MarketItem } from "../../types/models";

const core = await loadAliases();
const maps: CatalogMap[] = seed.maps;
// Browser sources intentionally have no Node types; read the compressed fixture only in Vitest.
const fsModule = "node:fs", zlibModule = "node:zlib";
const {readFileSync}: {readFileSync: (path: string) => Uint8Array} = await import(/* @vite-ignore */ fsModule);
const {gunzipSync}: {gunzipSync: (bytes: Uint8Array) => Uint8Array} = await import(/* @vite-ignore */ zlibModule);
const {items} = JSON.parse(new TextDecoder().decode(gunzipSync(readFileSync("tests/fixtures/market_cache_20261210.json.gz")))) as {items: MarketItem[]};
const lookup = (q: string, map = "customs") => {
  const {term, domain} = splitSpotlight(q);
  return lookupAliases(core,term,domain,maps,map);
};
describe("Отложенный словарь Ctrl+K", () => {
  it("соблюдает бюджет UTF-8 и ссылается на реальные уникальные цели", () => {
    expect(new TextEncoder().encode(coreSource).byteLength).toBeLessThanOrEqual(32768);
    expect(Object.keys(core.terms).length).toBeLessThan(300);
    const valid = new Set([...maps,...items].map(i=>i.id));
    for (const [id] of core.targets) expect(valid.has(id)).toBe(true);
    for (const [mode,...ids] of Object.values(core.terms)) {
      expect([0,1,2]).toContain(mode); expect(new Set(ids).size).toBe(ids.length);
      ids.forEach(i => expect(core.targets[i]).toBeDefined());
    }
  });
  it("меченка: все семь дверей; текущая карта поднимает только свои", () => {
    for (const [key,n] of [["reserve",3],["customs",1],["lighthouse",1],["streets-of-tarkov",2]] as const) {
      const r=lookup("меченка",key);
      expect(r).toHaveLength(7); expect(r.every(h=>h.type==="key" && h.maps.length)).toBe(true);
      expect(r.slice(0,n).every(h=>h.maps.some(m=>m.normalizedName===key))).toBe(true);
      expect(r[n].maps.some(m=>m.normalizedName===key)).toBe(false);
    }
  });
  it("бп: все калибры, питание и пачки; нет активации до выбора", () => {
    const r=lookup("БП"); expect(r).toHaveLength(9);
    expect(new Set(r.filter(h=>h.type==="ammo").map(h=>h.group)).size).toBe(3);
    expect(r.filter(h=>h.group.startsWith("Упаковки"))).toHaveLength(5);
    expect(r.some(h=>h.name==="Блок питания")).toBe(true);
    expect(canActivateSearch(true,false)).toBe(false); expect(canActivateSearch(true,true)).toBe(true);
  });
  it("BTC показывает обе интерпретации, но первой монету; биток не половинка", () => {
    const r=lookup("BTC"); expect(r).toHaveLength(3);
    expect(r[0].name).toBe("Монета Биткоина"); expect(lookup("биток").map(h=>h.name)).toEqual([r[0].name]);
  });
  it("отбрасывает ошибочный 6Б43, не подменяет смешанный БT одним калибром", () => {
    expect(lookup("дефик").map(h=>h.name)).toHaveLength(2); expect(lookup("дефик").every(h=>h.name.includes("Дефендер"))).toBe(true);
    const a=lookup("БT"), b=lookup("БТ"); expect(a.map(h=>h.id).sort()).toEqual(b.map(h=>h.id).sort());
    expect(new Set(a.filter(h=>h.type==="ammo").map(h=>h.group)).size).toBe(3);
    expect(lookup("БTТ")).toEqual([]);
  });
  it("число 42 только в предметах, Лес и Развязка не теряют ни карту, ни предмет", () => {
    expect(lookup("42")).toEqual([]); expect(lookup("предмет: 42")[0].name).toContain("чаем 42");
    for (const key of ["лес","РАЗВЯЗКА"]) {const r=lookup(key);expect(r.map(h=>!!h.map).sort()).toEqual([false,true]);}
    expect(lookup("санка","woods")).toEqual([]); expect(lookup("санка","shoreline")[0].map?.normalizedName).toBe("shoreline");
  });
  it("сохраняет старые формы, не заменяет подстроки и не запрашивает цены для команд/квестов/выходов", () => {
    expect(searchAlias("ледик")).toBe("ledx");expect(normalizeAlias("Ёж – １２")).toBe("еж - 12");
    expect(isExitQuery("ЗБ–1013")).toBe(true);
    const needs=(q:string,local=false) => { const {domain,term}=splitSpotlight(q);return needsSpotlightMarket(domain,term,lookup(q),local,true); };
    for(const q of ["","> настройки","выход: лодка","ЗБ-1013","квест: оружейник","42","ключ","настройки","Оружейник"])expect(needs(q,true)).toBe(false);
    expect(needs("БП",true)).toBe(true);expect(needs("предмет: 42")).toBe(true);expect(needs("предмет: ledx",true)).toBe(true);
    expect(exactShortItems(items,"42").every(i=>i.shortName==="42"||i.name==="42")).toBe(true);
    expect(lookup("не-дефик")).toEqual([]);
  });
});
