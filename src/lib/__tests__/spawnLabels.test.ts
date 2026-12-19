import { describe, expect, it } from "vitest";
import { bossHabitats } from "../bossHabitats";
import type { BossSpawn } from "../../types/models";
import { btrStopsFor, btrTooltip, spawnDetails } from "../mapLabels";
import {
  classifySpawn,
  filterDisplayBosses,
  formatSpawnLabel,
  isUuidLike,
  isRawSpawn,
  translateZoneNameRu,
} from "../spawnLabels";

describe("spawnLabels", () => {
  const boss = (name: string, ...zones: { name: string; zoneKey?: string }[]): BossSpawn => ({
    boss: { name }, spawnChance: 0.35, spawnLocations: zones.map(z => ({ ...z, chance: 0.01 })),
  });

  it("не выдаёт сектор у подвала котельной за Крепость и не теряет саму Крепость", () => {
    const point = { zoneName: "ZoneScavBase", categories: ["player", "bot", "boss"], sides: ["scav"],
      position: { x: 106.97, y: -4.71, z: -43.62 } };
    expect(formatSpawnLabel(point).group).toBe("scav");
    const {markers} = bossHabitats("customs", [boss("Решала", { name: "Стронгхолд" })]);
    expect(markers.map(m => m.id)).toEqual(["fortress","dorms-3","dorms-2","gas"]);
    const fortress = markers.find(m => m.id === "fortress")!;
    expect([fortress.x,fortress.z]).toEqual([200.98,-153.09]);
    expect(markers.some(m => m.x === point.position.x)).toBe(false);
  });

  it("привязывает шанс карты к проверенному месту, не к случайным точкам или доле мини-зоны", () => {
    const b = boss("Решала", {name:"Стронгхолд", zoneKey:"ZoneScavBase"});
    const g = boss("Knight", {name:"Стронгхолд"});
    const first = bossHabitats("customs",[b,b,g,boss("Партизан")]);
    expect(first.markers[0].bosses.map(x=>x.boss.name)).toEqual(["Решала","Отступники (Knight)"]);
    expect(first.displayed.some(x=>x.boss.name==="Партизан")).toBe(true);
    expect(bossHabitats("customs",[{...b,spawnChance:0},boss("Партизан")]).markers).toEqual([]);
    expect(bossHabitats("customs",[{...b,spawnChance:0.91}]).markers[0].bosses[0].spawnChance).toBe(0.91);
    const html = spawnDetails("Зона", "Место <A>", [{ ...b, boss:{name:"Босс <1>"} }]);
    expect(html).toContain("Место &lt;A&gt;");
    expect(html).toContain("Босс &lt;1&gt;");
    expect(html).toContain("35%");
    expect(html).not.toContain("1%");
  });

  it("показывает старые кэши без zoneKey и сохраняет различие между сводкой и маркерами", () => {
    expect(bossHabitats("woods", [boss("Штурман")]).markers.map(m=>m.label)).toEqual(["Лесопилка"]);
    const moved = boss("Санитар",{name:"Пирс"},{name:"Теплицы"});
    expect(bossHabitats("shoreline",[moved]).markers.map(m=>m.id)).toEqual(["cottages","pier"]);
    const west = boss("Санитар",{name:"Западное крыло"});
    expect(bossHabitats("shoreline",[west]).markers.map(m=>m.id)).toContain("west");
    expect(bossHabitats("shoreline",[west]).markers.map(m=>m.id)).not.toContain("east");
    const lighthouse=bossHabitats("lighthouse",[boss("Отступник",{name:"Шале"}),boss("Knight"),boss("Зрячий")]);
    expect(lighthouse.markers.map(m=>[m.id,m.bosses.map(b=>b.boss.name)])).toEqual([
      ["island",["Зрячий"]],["upper-chalet",["Отступник"]],["lower-chalet",["Отступники (Knight)","Отступник"]],
    ]);
    expect(bossHabitats("the-lab",[boss("Рейдер")]).markers).toEqual([]);
    for(const map of ["ground-zero","the-labyrinth","terminal","constructor","toString"]) {
      const result=bossHabitats(map,[boss("Партизан"),boss("Тагилла")]);
      expect(result.markers).toEqual([]); expect(result.displayed).toHaveLength(2);
    }
    const respawn={zoneName:"ZoneWoodCutter",categories:["boss","bot"],sides:["scav"]};
    expect(isRawSpawn(respawn)).toBe(true);
    expect(isRawSpawn({...respawn,categories:["boss"]})).toBe(false);
    expect(classifySpawn(respawn)).toBe("scav");
    expect(classifySpawn({...respawn,zoneName:"ZoneSnipeBridge"})).toBe("scav");
    expect(isRawSpawn({zoneName:"ZoneSnipeBridge",categories:["sniper"],sides:["scav"]})).toBe(false);
    expect(bossHabitats("woods",[{...boss("Штурман"),boss:{id:"unknownEvent", name:"Штурман"}}]).markers).toEqual([]);
  });

  it("проверяет привязки ролей и устойчивые идентификаторы по всем картам со статическими местами", () => {
    const examples: [string,string,string[]][] = [
      ["customs","bossBully",["fortress","dorms-3","dorms-2","gas"]],
      ["woods","sectantPriest",["circle","village"]],
      ["factory","bossTagilla",["patrol"]], ["night-factory","bossTagilla",["patrol"]],
      ["shoreline","bossKnight",["weather"]],
      ["reserve","bossGluhar",["pawn","bishop","knight","ks","depots"]],
      ["reserve","PmcBot",["ks","command"]],
      ["interchange","bossKilla",["center","oli","idea","goshan"]],
      ["interchange","bossTagilla",["basement"]],
      ["streets-of-tarkov","bossBoar",["lexos"]],
      ["streets-of-tarkov","bossKolontay",["mall","mvd"]],
      ["lighthouse","bossZryachiy",["island"]],
      ["lighthouse","bossGluhar",[]],
    ];
    for(const [map,id,expected] of examples) {
      const sample={...boss("Имя в локальном кэше"),boss:{id,name:"Имя в локальном кэше"}};
      const points=bossHabitats(map,[sample]).markers;
      expect(points.map(m=>m.id),map+'/'+id).toEqual(expected);
      expect(points.every(m=>Number.isFinite(m.x)&&Number.isFinite(m.z))).toBe(true);
      expect(new Set(points.map(m=>m.x+":"+m.z)).size).toBe(points.length);
    }
  });

  it("не подменяет бродячего босса или отсутствующий процент ложной гарантированной меткой", () => {
    for(const chance of [0,-1,Number.NaN,Infinity,1.2]) {
      expect(bossHabitats("customs",[{...boss("Решала"),spawnChance:chance}]).markers).toEqual([]);
    }
    const wanderer={...boss("Партизан",{name:"Крепость",zoneKey:"ZoneScavBase"}),boss:{id:"bossPartisan",name:"Партизан"}};
    expect(bossHabitats("customs",[wanderer]).markers).toEqual([]);
    expect(bossHabitats("customs",[wanderer]).displayed).toHaveLength(1);
  });

  it("берёт остановки из кэша, подставляет полный проверенный офлайн-набор и обновляет расстояние", () => {
    const woods = btrStopsFor({ normalizedName: "woods" });
    expect(woods).toHaveLength(8);
    expect(woods).toContainEqual({ name: "Депо", x: -633.21, y: 8.19, z: 141.54 });
    expect(woods.map((stop) => stop.name)).toEqual([
      "КПП USEC", "Лесопилка", "Бункер Диких", "Затопленная деревня",
      "Старая лесопилка", "Депо", "Развилка", "База МЧС",
    ]);
    const streets = btrStopsFor({ normalizedName: "streets-of-tarkov" });
    expect(streets).toHaveLength(6);
    expect(streets.map((stop) => stop.name)).toEqual([
      "Кинотеатр «Родина»", "Трамвай", "Отель «Пайнвуд»",
      "Бывший БП Диких", "Упавший кран", "Центр города",
    ]);
    expect(streets[0]).toEqual({ name: "Кинотеатр «Родина»", x: -146.502, y: 2.122, z: 402.771 });
    expect(btrStopsFor({ normalizedName: "woods", btrStops: [] })).toBe(woods);
    expect(btrStopsFor({ normalizedName: "customs", btrStops: null })).toEqual([]);
    expect(btrStopsFor({ normalizedName: "lighthouse" })).toEqual([]);
    expect(btrStopsFor({ normalizedName: "constructor" })).toEqual([]);
    expect(btrStopsFor({ normalizedName: "toString" })).toEqual([]);
    const stops = [{ name: "<Парк>", x: 3, y: 70, z: 4 }];
    expect(btrStopsFor({ normalizedName: "woods", btrStops: stops })).toBe(stops);
    expect(btrStopsFor({ normalizedName: "streets-of-tarkov", btrStops: stops })).toBe(stops);
    expect(btrTooltip(stops[0], null)).toContain("&lt;Парк&gt;");
    expect(btrTooltip(stops[0], null)).not.toContain(" м");
    expect(btrTooltip(stops[0], { x: 0, y: 0, z: 0 })).toContain("5 м");
    expect(btrTooltip(stops[0], { x: 3, y: 9, z: 0 })).toContain("4 м");
  });

  it("strips UUID placeholders and translates known Zone* keys", () => {
    expect(isUuidLike("c94a8465-be54-4bf3-833b-b83822b582df")).toBe(true);
    expect(translateZoneNameRu("c94a8465-be54-4bf3-833b-b83822b582df")).toBeNull();
    expect(translateZoneNameRu("BotZone")).toBeNull();
    expect(translateZoneNameRu("ZoneSandbox")).toBe("Эпицентр");
    expect(translateZoneNameRu("ZoneDormitory")).toBe("Общежития");
    expect(translateZoneNameRu("ZonePort")).toBe("Пирс");
    expect(translateZoneNameRu("Zone_Island")).toBe("Остров");
    expect(translateZoneNameRu("ZoneTagilla")).toBe("Тагилла (подземка)");
    expect(translateZoneNameRu("ZoneGateTowerLeft")).toBe("Вышка у терминала");
    expect(translateZoneNameRu("ZoneGateTowerRight")).toBe("Вышка у терминала");
  });

  it("classifies PMC, Scav/PvE bot, and Boss/Sniper spawns cleanly", () => {
    const pmc = formatSpawnLabel({
      zoneName: "c94a8465-be54-4bf3-833b-b83822b582df",
      categories: ["player"],
      sides: ["pmc"],
    });
    expect(pmc.group).toBe("pmc");
    expect(pmc.title).toBe("Спавн ЧВК");
    expect(pmc.subtitle).toBeNull();

    const pveBot = formatSpawnLabel({
      zoneName: "ZoneSandbox",
      categories: ["player", "botpmc"],
      sides: ["scav"],
    });
    expect(pveBot.group).toBe("scav");
    expect(pveBot.title).toBe("Спавн ЧВК-бота (PvE)");
    expect(pveBot.subtitle).toBe("Эпицентр");

    const sniper = formatSpawnLabel({
      zoneName: "0344832c-a6f2-4c58-8d89-85e9d451a7ed",
      categories: ["player", "sniper"],
      sides: ["all"],
    });
    expect(sniper.group).toBe("pmc");
    expect(sniper.title).toBe("Спавн ЧВК");
    expect(sniper.subtitle).toBeNull();
    // A bogus engine "boss" flag without an attached boss is an ordinary scav point.
    expect(
      classifySpawn({
        categories: ["boss"],
        sides: ["scav"],
      })
    ).toBe("scav");
  });

  it("filters BEAR and USEC out of boss summary and translates Knight/Tagilla", () => {
    const cleaned = filterDisplayBosses([
      { boss: { id: "bossBully", name: "Решала" }, spawnChance: 0.35, spawnLocations: [] },
      { boss: { id: "bossKnight", name: "Knight" }, spawnChance: 0.2, spawnLocations: [] },
      { boss: { id: "pmcBEAR", name: "BEAR" }, spawnChance: 1, spawnLocations: [] },
      { boss: { id: "pmcUSEC", name: "USEC" }, spawnChance: 1, spawnLocations: [] },
    ]);
    expect(cleaned.map((b) => b.boss.name)).toEqual([
      "Решала",
      "Отступники (Knight)",
    ]);
  });
});
