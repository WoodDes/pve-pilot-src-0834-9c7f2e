import type { CatalogMap, MarketItem } from "../types/models";

const legacy: Readonly<Record<string,string>> = {
  "таможка":"таможня", "развязка":"развязка", "лаба":"лаборатория", "берега":"берег",
  "барахолка":"барахолка", "лэдик":"ledx", "ледик":"ledx", "общаги":"общежития", "оружейка":"оружейник",
};
export function normalizeAlias(q: string) {
  return q.normalize("NFKC").toLocaleLowerCase("ru").replace(/ё/g, "е")
    .replace(/[‐‑‒–—]/g, "-").replace(/\s+/g, " ").trim();
}
export function searchAlias(q: string) {
  const key = normalizeAlias(q);
  return Object.hasOwn(legacy, key) ? legacy[key] : key;
}
export function exitCode(q: string) { return normalizeAlias(q).replace(/зб|zb/, "zb").replace(/[\s-]+/g, ""); }
export function isExitQuery(q: string) { return /^zb\d{0,4}$/.test(exitCode(q)); }

export interface AliasCore { targets: string[][]; terms: Record<string, number[]> }
export const loadAliases = async (): Promise<AliasCore> => (await import("../data/aliasesCoreRu.json")).default;

export type SearchDomain = "all" | "items" | "quests" | "exits" | "commands";
export function splitSpotlight(raw: string): { domain: SearchDomain; term: string } {
  const q = normalizeAlias(raw);
  const prefixes: [SearchDomain, RegExp][] = [
    ["items", /^(?:предмет(?:ы)?|цена|цены|патрон(?:ы)?|items?)(?::\s*|\s+|$)/u],
    ["quests", /^(?:квест(?:ы)?|задани[ея]|quest)(?::\s*|\s+|$)/u],
    ["exits", /^(?:выход(?:ы)?|выходы|exit)(?::\s*|\s+|$)/u],
    ["commands", /^(?:>|команд(?:а|ы)?(?::\s*|\s+|$))\s*/u],
  ];
  for (const [domain, pattern] of prefixes) if (pattern.test(q)) return { domain, term: q.replace(pattern, "") };
  return { domain: "all", term: q };
}
export function scopedAliasMode(core: AliasCore | null, term: string) {
  return core && Object.hasOwn(core.terms, term) ? core.terms[term][0] : 0;
}
export type AliasHit = { id: string; type: string; name: string; map?: CatalogMap; maps: CatalogMap[]; group: string };
export function lookupAliases(core: AliasCore | null, term: string, domain: SearchDomain, maps: CatalogMap[], activeMap?: string): AliasHit[] {
  if (!core || (domain !== "all" && domain !== "items")) return [];
  const key = normalizeAlias(term);
  const row = Object.hasOwn(core.terms, key) ? core.terms[key] : undefined;
  if (!row || (row[0] === 1 && domain !== "items")) return [];
  const hits: AliasHit[] = [];
  for (const idx of row.slice(1)) {
    const [id, type, name] = core.targets[idx];
    const map = type === "map" ? maps.find(m => m.id === id) : undefined;
    if (type === "map" && (!map || domain === "items" || (row[0] === 2 && map.normalizedName !== activeMap))) continue;
    const doors = type === "key" ? maps.filter(m => m.locks.some(lock => lock.key?.id === id)) : [];
    const caliber = name.match(/\d+(?:[.,]\d+)?[xх×]\d+(?:[.,]\d+)?/iu)?.[0];
    const group = map ? "Карты" : type === "key" ? "Ключи" : type === "ammo" ? "Патроны" + (caliber ? " · " + caliber : "")
      : /^(?:Пачка|Упаковка) патронов/iu.test(name) ? "Упаковки" + (caliber ? " · " + caliber : "") : "Предметы";
    hits.push({id, type, name, map, maps: doors, group});
  }
  const rank = (hit: AliasHit) => hit.map?.normalizedName === activeMap || hit.maps.some(m => m.normalizedName === activeMap) ? 0 :
    hit.map ? 1 : key === "btc" && hit.id === "59faff1d86f7746c51718c9c" ? 2 : 3;
  return hits.sort((a,b) => rank(a) - rank(b) || a.group.localeCompare(b.group,"ru"));
}

/** Local navigation wins; the item prefix is the escape hatch for mixed domains. */
export function needsSpotlightMarket(domain: SearchDomain, term: string, hits: AliasHit[], localMatch: boolean, coreReady: boolean) {
  if (!term || isExitQuery(term) || (domain !== "all" && domain !== "items")) return false;
  if (domain === "items") return true;
  if (/^\d+$/.test(term) || term === "ключ" || !coreReady || term.length < 2) return false;
  if (hits.length) return hits.some(h => h.type !== "map");
  return !localMatch;
}
export function exactShortItems(items: MarketItem[], q: string) {
  const key = normalizeAlias(q);
  return items.filter(it => [it.name, it.shortName, it.enSlug].some(n => normalizeAlias(n || "") === key)).slice(0,12);
}
export function canActivateSearch(ambiguous: boolean, selected: boolean) { return !ambiguous || selected; }
