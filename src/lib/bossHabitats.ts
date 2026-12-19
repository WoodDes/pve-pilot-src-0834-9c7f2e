import type { BossSpawn } from "../types/models";
import { mapSiteKey } from "./sniperSites";
import { filterDisplayBosses } from "./spawnLabels";

// These are EFT habitat landmarks, NOT spawn coordinates for players/bots.
// Origins, evidence, map-wide/roaming exclusions and dated source revisions:
// BOSS-HABITATS.md. A landmark marks an area, not a guaranteed NPC position.
type Site = readonly [id: string, label: string, x: number, z: number, ids: readonly string[]];
const B = "bossBully", G = "bossKnight", C = "sectantPriest", S = "bossSanitar", R = "PmcBot";
const H = "bossGluhar", K = "bossKilla", T = "bossTagilla", O = "bossKolontay", U = "exUsecFree";
const sites: Readonly<Record<string, readonly Site[]>> = {
  customs: [
    ["fortress", "Крепость · ЗБ-1013", 200.98, -153.09, [B,G,C]],
    ["dorms-3", "Общежития · трёхэтажный корпус", 178, 165.4, [B]],
    ["dorms-2", "Общежития · двухэтажный корпус", 231, 148, [B]],
    ["gas", "Новая заправка", 416, 36, [B]],
  ],
  woods: [
    ["mill", "Лесопилка", 10, -3, ["bossKojaniy"]],
    ["bunker", "Бункер Диких · северо-западная радиовышка", 220.43, -705.8, [G]],
    ["circle", "Ритуальный круг к западу от лесопилки", 195.98, -7.24, [C]],
    ["village", "Ритуальный круг · Заброшенная деревня", -88.7, -717.61, [C]],
  ],
  shoreline: [
    ["west", "Санаторий · западное крыло", -171, -83, [S,C]],
    ["east", "Санаторий · восточное крыло", -329, -83, [S,C]],
    ["cottages", "Коттеджи · теплицы", 128, 93, [S]],
    ["pier", "Пирс", -311.9, 489.7, [S]],
    ["weather", "Метеостанция", -496, 257, [G]],
    ["terminal-gate", "Ворота Терминала · Временный КПП", -855.85, 476.82, ["Sentry"]],
    ["swamp", "Меченый круг · затопленная деревня", 251.99, -105.12, [C]],
  ],
  reserve: [
    ["pawn", "Казармы · чёрная пешка", -165, 57, [H]],
    ["bishop", "Казармы · чёрный слон", -140, -14.5, [H]],
    ["knight", "Белый рыцарь", 82.2, -30.2, [H]],
    ["ks", "Здания К", 28, -102, [H,R]],
    ["depots", "Подземный склад Д", 80, -167, [H]],
    ["command", "Командный бункер · под землёй", -116.75, 31.69, [R]],
  ],
  interchange: [
    ["center", "Центр ТЦ · район KIBA", -18, -25, [K]],
    ["oli", "ТЦ · OLI", -28, 140, [K]],
    ["idea", "ТЦ · IDEA", -34, -235, [K]],
    ["goshan", "ТЦ · Гошан", -115, -45, [K]],
    ["basement", "Подземный паркинг · Тагилла", -162.61, -143.04, [T]],
  ],
  "streets-of-tarkov": [
    ["lexos", "Автосалон LexOs · снайпер в свите Кабана, не отдельный Дикий", 66, 305, ["bossBoar"]],
    ["mall", "Торговый центр Климова", -128, -35, [O]],
    ["mvd", "Академия МВД", -250.48, 131.55, [O]],
  ],
  lighthouse: [
    ["island", "Остров Маяка · Зрячий", 357.94, 543.54, ["bossZryachiy"]],
    ["upper-chalet", "Верхнее шале · горная база", -123.4, 97.29, [U]],
    ["lower-chalet", "Нижнее шале · зона отступников", -79.87, -88.36, [G,U]],
    ["rocks","Скалы · область Отступников (патч 1.1.5)", -69.18002,112.903,[U]],
  ],
  // The Lab: floor-wide Raider areas and switch/gate triggers, not NPC
  // spawn coordinates. Keep the boss and percentages in the map summary.
  "the-lab": [],
  // Any-scav, roaming bosses or entire floors are not point landmarks.
  factory: [["patrol", "Центр завода · патрулирует всю карту, включая подземку", 4, 2, [T]]], "the-labyrinth": [], "ground-zero": [],
  "ground-zero-21+": [], terminal: [], icebreaker: [],
};

// Some legacy imports have translated names but no boss ID. Never map an
// unknown explicit role through a coincident name (event roles can differ).
const alias: Readonly<Record<string,string>> = {
  "решала":B, "reshala":B, "knight":G, "отступники (knight)":G,
  "сектант жрец":C, "cultist priest":C, "штурман":"bossKojaniy", "shturman":"bossKojaniy",
  "санитар":S, "sanitar":S, "рейдер":R, "raider":R, "глухарь":H, "glukhar":H,
  "килла":K, "killa":K, "тагилла":T, "tagilla":T, "кабан":"bossBoar", "kaban":"bossBoar",
  "колонтай":O, "коллонтай":O, "kollontay":O, "зрячий":"bossZryachiy", "zryachiy":"bossZryachiy",
  "отступник":U, "rogue":U, "военные":"Sentry", "af":"Sentry",
};

export function habitatCategory(b: BossSpawn): "boss"|"cultist"|"sniper" {
  const id=role(b);
  return id === C ? "cultist" : id === "Sentry" ? "sniper" : "boss";
}

function role(b: BossSpawn) {
  const id = b.boss.id?.trim();
  if (id) return id;
  const key = b.boss.name.trim().toLowerCase();
  return Object.hasOwn(alias, key) ? alias[key] : "";
}

export interface HabitatMarker { id: string; label: string; x: number; z: number; bosses: BossSpawn[] }
export function bossHabitats(map: string, bosses: BossSpawn[]) {
  map = mapSiteKey(map);
  const displayed = filterDisplayBosses(bosses);
  const markers: HabitatMarker[] = [];
  const byId = new Map<string,BossSpawn>();
  for (const b of displayed) {
    const id = role(b);
    if (!id || !Number.isFinite(b.spawnChance) || b.spawnChance <= 0 || b.spawnChance > 1) continue;
    const other = byId.get(id);
    if (!other || b.spawnChance > other.spawnChance) byId.set(id,b);
  }
  if (Object.hasOwn(sites,map)) for (const [id,label,x,z,ids] of sites[map]) {
    const here: BossSpawn[] = [];
    for (const candidate of ids) {
      let b = byId.get(candidate);
      if (map === "lighthouse" && candidate === U) { const zone=id==="rocks"?/rocks|скал/i:/chalet|шале/i; const exact=displayed.filter(r=>role(r)===U && r.spawnLocations.some(l=>zone.test((l.zoneKey??"")+" "+l.name))); b=exact.length?exact.reduce((a,b)=>a.spawnChance>=b.spawnChance?a:b):undefined; }
      if (!b) continue;
      // Live PvE data has revised Sanitar's Resort rotation. An explicit
      // list containing only Pier/Greenhouses must not create Resort icons.
      if (candidate === S && (id === "east" || id === "west") &&
        !b.spawnLocations.some(loc => {
          const zone = (loc.zoneKey ?? "") + " " + loc.name;
          return id === "west" ? /ZoneSanatorium1|west wing|западн.*крыл/i.test(zone)
            : /ZoneSanatorium2|east wing|восточн.*крыл/i.test(zone);
        })) continue;
      here.push(b);
    }
    if (here.length) markers.push({ id,label,x,z,bosses:here });
  }
  return {displayed,markers};
}
