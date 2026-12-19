// Coordinates of actual EFT marksman waves (one reference point per roof/area).
// Pinned source + distinctions between playable NPCs and boundary fire: BOSS-HABITATS.md.
type Point = readonly [key: string, label: string, x: number, z: number];
const SNIPERS: Readonly<Record<string, readonly Point[]>> = {
  customs: [
    ["ZoneBlockPostSniper", "Скалы у восточного блокпоста", 581.8, 0.92],
    ["ZoneSnipeBrige", "У железнодорожного моста", 107.138, -47.888],
    ["ZoneSnipeTower", "Высокая башня промзоны", 253.8, -19.413],
    ["ZoneSnipeFactory", "Крыша склада промзоны", 476.119, -71.857],
  ],
  woods: [["ZoneHighRocks", "Снайперская скала · у Горного тайника", -140.8, -206.84]],
  shoreline: [
    ["ZoneBunkeSniper", "Скала у бункера · севернее санатория", -151.93, -268.55],
    ["ZonePowerStationSniper", "Крыша ГЭС", -220.86, 189.53],
  ],
  "streets-of-tarkov": [
    ["ZoneSnipeBuilding", "Высотное здание", -24.67, 228.13],
    ["ZoneSnipeCard", "Крыша в районе картотеки", 41.18, -20.71],
    ["ZoneSnipeSW01", "Юго-западный сектор · крыша", 89.28, 101.34],
    ["ZoneSnipeStilo", "Крыша у Стилобата", -147.78, -7.23],
  ],
  lighthouse: [["Zone_SniperPeak", "Южная снайперская вершина", -71.78, 451.11]],
};
const ALIASES: Readonly<Record<string,string>> = {
  bigmap:"customs", tarkovstreets:"streets-of-tarkov", "streets":"streets-of-tarkov",
  factory4_day:"factory", factory4_night:"factory", "night-factory":"factory",
  "ground-zero-21":"ground-zero-21+", sandbox:"ground-zero", sandbox_high:"ground-zero-21+",
};
export function mapSiteKey(map: string) {
  const key=map.toLowerCase();
  return Object.hasOwn(ALIASES,key) ? ALIASES[key] : key;
}
const NONE: readonly Point[] = [];
export function sniperSites(map: string): readonly Point[] {
  const key=mapSiteKey(map);
  return Object.hasOwn(SNIPERS,key) ? SNIPERS[key] : NONE;
}
export const MAP_ROLE_COLORS = { boss:"#FF858C", cultist:"#CEACFF", sniper:"#64DFD2" } as const;
