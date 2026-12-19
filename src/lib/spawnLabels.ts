import type { BossSpawn, MapSpawn } from "../types/models";

export type SpawnGroup = "pmc" | "scav";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ZONE_NAME_RU: Record<string, string> = {
  ZoneBarrack: "Казармы",
  ZoneBearCamp: "Лагерь BEAR",
  ZoneBigRocks: "Большие скалы",
  ZoneBlockPost: "Блокпост",
  ZoneBrige: "Мост",
  ZoneBrokenVill: "Заброшенная деревня",
  ZoneBunkerStorage: "Бункер / Склады",
  ZoneBusStation: "Автовокзал",
  ZoneCarShowroom: "Автосалон «ЛексОс»",
  ZoneCard1: "Сектор 1",
  ZoneCenter: "Центр",
  ZoneCenterBot: "Центр",
  ZoneCinema: "Кинотеатр «Родина»",
  ZoneClearVill: "Деревня",
  ZoneClimova: "Улица Климова",
  ZoneColumn: "Колонна",
  ZoneConcordiaParking: "Парковка Конкордии",
  ZoneConcordia_1: "Конкордия",
  ZoneConstruction: "Стройка",
  ZoneCrossRoad: "Перекрёсток",
  ZoneCustoms: "Таможенный терминал",
  ZoneDormitory: "Общежития",
  ZoneFactory: "Завод",
  ZoneFactoryCenter: "Центр цеха",
  ZoneFactorySide: "Промзона",
  ZoneGasStation: "Заправка",
  ZoneGateTowerLeft: "Вышка у терминала",
  ZoneGateTowerRight: "Вышка у терминала",
  ZoneGoshan: "Гошан",
  ZoneGreenHouses: "Теплицы",
  ZoneHotel_1: "Отель (корп. 1)",
  ZoneHotel_2: "Отель (корп. 2)",
  ZoneHouse: "Дом",
  ZoneIDEA: "IDEA",
  ZoneIDEAPark: "Парковка IDEA",
  ZoneMeteoStation: "Метеостанция",
  ZoneMiniHouse: "Домик",
  ZoneMvd: "Академия МВД",
  ZoneOLI: "OLI",
  ZoneOLIPark: "Парковка OLI",
  ZoneOldAZS: "Старая заправка",
  ZonePTOR1: "ПТОР-1",
  ZonePTOR2: "ПТОР-2",
  ZonePassClose: "Перевал",
  ZonePort: "Пирс",
  ZonePowerStation: "ТЭЦ / Электростанция",
  ZoneRailStrorage: "Ж/Д депо",
  ZoneRailWays: "Ж/Д пути",
  ZoneRedHouse: "Красный дом",
  ZoneRoad: "Дорога",
  ZoneSW00: "Юго-запад",
  ZoneSW01: "Юго-запад",
  ZoneSanatorium1: "Санаторий (Запад)",
  ZoneSanatorium2: "Санаторий (Восток)",
  ZoneSandbox: "Эпицентр",
  ZoneScavBase: "Крепость / База Диких",
  ZoneScavBase2: "База Диких",
  ZoneStartVillage: "Деревня",
  ZoneStilo: "Стило",
  ZoneStoneBunker: "Каменный бункер",
  ZoneSubCommand: "Командный бункер",
  ZoneSubStorage: "Подземный склад",
  ZoneTagilla: "Тагилла (подземка)",
  ZoneTankSquare: "Танковая площадь",
  ZoneTrucks: "Стоянка грузовиков",
  ZoneUsecBase: "Лагерь USEC",
  ZoneWade: "Брод",
  ZoneWoodCutter: "Лесопилка",
  Zone_Chalet: "Шале",
  Zone_Containers: "Контейнеры",
  Zone_DestroyedHouse: "Разрушенный дом",
  Zone_Island: "Остров",
  Zone_LongRoad: "Длинная дорога",
  Zone_OldHouse: "Старый дом",
  Zone_Rocks: "Скалы",
  Zone_Village: "Деревня",
};

const BOSS_NAME_RU: Record<string, string> = {
  Knight: "Отступники (Knight)",
  "Shadow of Tagilla": "Тень Тагиллы",
  "Black Div.": "Чёрный дивизион",
};

export function isUuidLike(s: string): boolean {
  return UUID_RE.test(s.trim());
}

export function translateZoneNameRu(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "BotZone" || isUuidLike(trimmed)) {
    return null;
  }
  return Object.hasOwn(ZONE_NAME_RU, trimmed) ? ZONE_NAME_RU[trimmed] : trimmed;
}

/** Old cached catalogs may contain an entry retained solely for its boss sector. */
export function isRawSpawn(spawn: MapSpawn): boolean {
  return (spawn.sides ?? []).some(s => s.toLowerCase() === "pmc") ||
    (spawn.categories ?? []).some(s => /^(player|bot|botpmc)$/i.test(s));
}

export function classifySpawn(spawn: MapSpawn): SpawnGroup {
  const cats = (spawn.categories ?? []).map((c) => c.toLowerCase());
  const sides = (spawn.sides ?? []).map((s) => s.toLowerCase());

  // Mixed player/bot flags keep their ordinary meaning; sniper posts are curated separately.
  const hasBot = cats.includes("bot") || cats.includes("botpmc");
  if (
    sides.includes("pmc") ||
    (sides.includes("all") && cats.includes("player") && !hasBot)
  ) {
    return "pmc";
  }

  return "scav";
}

export function formatSpawnLabel(spawn: MapSpawn): {
  title: string;
  subtitle: string | null;
  group: SpawnGroup;
} {
  const group = classifySpawn(spawn);
  const cats = (spawn.categories ?? []).map((c) => c.toLowerCase());

  let title: string;
  if (group === "pmc") {
    title = "Спавн ЧВК";

  } else if (cats.includes("botpmc")) {
    title = "Спавн ЧВК-бота (PvE)";
  } else {
    title = "Спавн Диких";
  }

  // The named sector may span several unrelated buildings. Do not label
  // ordinary Scavs at the boiler room as being in the Fortress.
  const subtitle = spawn.zoneName === "ZoneScavBase" ? null : translateZoneNameRu(spawn.zoneName);
  return { title, subtitle, group };
}

export function filterDisplayBosses(bosses: BossSpawn[]): BossSpawn[] {
  return bosses
    .filter((b) => {
      const id = (b.boss.id ?? "").trim();
      const name = (b.boss.name ?? "").trim();
      return (
        id !== "pmcBEAR" &&
        id !== "pmcUSEC" &&
        name !== "BEAR" &&
        name !== "USEC"
      );
    })
    .map((b) => ({
      ...b,
      boss: {
        ...b.boss,
        name: Object.hasOwn(BOSS_NAME_RU, b.boss.name) ? BOSS_NAME_RU[b.boss.name] : b.boss.name,
      },
    }));
}
