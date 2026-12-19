import {eligibleOcrExtracts,isExtractVisible} from "../exfilFilter";
import {DEFAULT_MAP_LAYERS} from "../tauriBridge";
import { describe, expect, it } from "vitest";
import {
  buildOptimalRaidRoute,
  buildRaidChecklist,
  getBossCardsForMap, checklistToken, raidObjectives,
} from "../raidPlanner";
import type { CatalogMap, CatalogTask, QuestProgress, QuestStatus } from "../../types/models";

const CUSTOMS_MAP: CatalogMap = {
  id: "m-customs",
  name: "Таможня",
  normalizedName: "customs",
  extracts: [
    {
      id: "ex-far",
      name: "Перекрёсток",
      faction: "pmc",
      position: { x: 400, y: 0, z: 400 },
      switches: [],
    },
    {
      id: "ex-switch",
      name: "Блокпост ВС (рубильник)",
      faction: "shared",
      position: { x: 105, y: 0, z: 100 },
      switches: [{ id: "sw1", name: "Питание в диспетчерской" }],
    },
    {
      id: "ex-scav",
      name: "КПП Диких",
      faction: "scav",
      position: { x: 101, y: 0, z: 100 },
      switches: [],
    },
  ],
  spawns: [],
  bosses: [
    {
      boss: { id: "bossBully", name: "Решала" },
      spawnChance: 0.75,
      spawnLocations: [
        { name: "Новая заправка", chance: 0.33 },
        { name: "Общежития", chance: 0.5 },
        { name: "Общежития", chance: 0.5 },
      ],
    },
    {
      boss: { id: "pmcBEAR", name: "BEAR" },
      spawnChance: 1.0,
      spawnLocations: [],
    },
  ],
  locks: [
    {
      lockType: "key",
      key: { id: "k206", name: "Ключ от комнаты 206 общежития" },
      position: { x: 52, y: 3, z: 52 },
    },
  ],
  transits: [],
};

const SAMPLE_TASKS: CatalogTask[] = [
  {
    id: "t1",
    name: "Водолей",
    trader: { id: "tr", name: "Терапевт" },
    map: { id: "m-customs", name: "Таможня", normalizedName: "customs" },
    minPlayerLevel: 6,
    kappaRequired: true,
    taskRequirements: [],
    objectives: [
      {
        id: "o1",
        type: "mark",
        description: "Поставить маячок в комнате 206",
        optional: false,
        count: 1,
        maps: [{ id: "m-customs", name: "Таможня", normalizedName: "customs" }],
        zones: [{ position: { x: 50, y: 3, z: 50 } }],
        requiredKeys: [[{ id: "k206", name: "Ключ от комнаты 206 общежития" }]],
        markerItem: { id: "ms2000", name: "Маркер MS2000" },
      },
      {
        id: "o2",
        type: "mark",
        description: "Дальняя точка на стройке",
        optional: false,
        count: 2,
        maps: [{ id: "m-customs", name: "Таможня", normalizedName: "customs" }],
        zones: [{ position: { x: 100, y: 0, z: 95 } }],
        requiredKeys: [[{ id: "k206", name: "Ключ от комнаты 206 общежития" }]],
        markerItem: { id: "ms2000", name: "Маркер MS2000" },
      },
    ],
  },
  {
    id: "t2",
    name: "Промежуточная цель",
    trader: { id: "pr", name: "Прапор" },
    map: { id: "m-customs", name: "Таможня", normalizedName: "customs" },
    minPlayerLevel: 1,
    kappaRequired: true,
    taskRequirements: [],
    objectives: [
      {
        id: "o3",
        type: "visit",
        description: "Средняя точка",
        optional: false,
        maps: [{ id: "m-customs", name: "Таможня", normalizedName: "customs" }],
        zones: [{ position: { x: 20, y: 0, z: 20 } }],
      },
    ],
  },
];

describe("raidPlanner", () => {
  const statuses = new Map<string, QuestStatus>([
    ["t1", "active"],
    ["t2", "active"],
  ]);
  const progress: QuestProgress = {
    playerLevel: 10,
    activeQuestIds: ["t1", "t2"],
    completedQuestIds: [],
    completedObjectiveIds: [],
    lockedOverrideIds: [],
    lastPveProfileId: null,
  };

  it("aggregates and deduplicates keys and summed marker items", () => {
    const checklist = buildRaidChecklist(
      CUSTOMS_MAP,
      SAMPLE_TASKS,
      statuses,
      progress,
      {}
    );
    expect(checklist.keys).toHaveLength(1);
    expect(checklist.keys[0].name).toBe("Ключ от комнаты 206 общежития");
    expect(checklist.keys[0].focusPos).toEqual({ x: 52, y: 3, z: 52 });

    expect(checklist.items).toHaveLength(1);
    expect(checklist.items[0].name).toBe("Маркер MS2000");
    expect(checklist.items[0].count).toBe(3);
  });

  it("собирает закладки без удвоения альтернатив, учитывает старые данные и активные цели карты", () => {
    const [task] = SAMPLE_TASKS;
    const [obj] = task.objectives;
    const camera = { name: "Камера", id: "camera" };
    const jam = { name: "Глушилка", id: "jam" };
    const plant = { ...obj, markerItem: null, type: "plantItem", count: 2, items: [camera, jam, camera] };
    const objectives = [
      plant, { ...plant, id: "p2", items: [jam, camera] },
      { ...plant, id: "p3", items: [camera], markerItem: { name: "Камера" } },
      { ...plant, id: "p4", items: [camera], zones: [] },
      { ...plant, id: "done" },
      { ...plant, id: "other", maps: [{ name: "Лес", id: "m", normalizedName: "woods" }], zones: [] },
    ];
    const tasks = [{ ...task, objectives }, { ...task, id: "locked" }];
    const p = { ...progress, completedObjectiveIds: ["done"] };
    const result = buildRaidChecklist(CUSTOMS_MAP, tasks, statuses, p, {});
    expect(result.items.map(it => [it.name, it.count])).toEqual([["Камера", 4], ["Камера / Глушилка", 4]]);
    expect(result.keys).toHaveLength(1);
    expect(result.cash).toMatch(/рубл/i);
    expect(checklistToken(result.items[0])).not.toEqual(checklistToken({ ...result.items[0], count: 3 }));
    expect(raidObjectives("customs", tasks, statuses, p).map(({ objective }) => objective.id))
      .toEqual(["o1", "p2", "p3", "p4"]);
  });

  it("учитывает три камеры «У стен есть глаза» без items и markerItem в старом каталоге", () => {
    const factory = { id: "55f2d3fd4bdc2d5f408b4567", name: "Завод", normalizedName: "factory" };
    const task: CatalogTask = {
      ...SAMPLE_TASKS[0], map: factory, id: "669fa39c64ea11e84c0642a6", name: "У стен есть глаза",
      objectives: [
        ["669fb5c58c03e61e1a33ddf0", "первого"],
        ["669fb5c7d5fbaaa7b285e83d", "второго"],
        ["669fb5c9d798aa41b9bd60b5", "третьего"],
      ].map(([id, order]) => ({
        id, type: "plantItem", count: 1, optional: false, markerItem: null, maps: [factory],
        description: "Установить WI-FI Камеру в кабине " + order + " навесного погрузчика на локации Завод",
      })),
    };
    const checklist = (completedObjectiveIds: string[]) => buildRaidChecklist(
      { ...CUSTOMS_MAP, ...factory }, [task], new Map([[task.id, "active"]]),
      { ...progress, activeQuestIds: [task.id], completedObjectiveIds }, {},
    ).items;
    expect(checklist([])).toMatchObject([{ name: "WI-FI Камера", count: 3 }]);
    expect(checklist([task.objectives[1].id])).toMatchObject([{ name: "WI-FI Камера", count: 2 }]);
  });

  it("выводит описание неизвестной закладки и не превращает ориентир в расходник", () => {
    const [task] = SAMPLE_TASKS;
    const plant = { ...task.objectives[0], type: "plantItem", markerItem: null };
    const description = "Положить Золотого Петуха на месте WI-FI Камеры Прапора на локации Завод";
    const objectives = [
      { ...plant, description, count: 3 },
      { ...plant, id: "o2", description: "Найти и пометить колёса от БТР Маркером MS2000" },
    ];
    const { items } = buildRaidChecklist(CUSTOMS_MAP, [{ ...task, objectives }], statuses, progress, {});
    expect(items).toHaveLength(2);
    expect(items).toContainEqual(expect.objectContaining({ name: expect.stringContaining(description), count: 3 }));
    expect(items).toContainEqual(expect.objectContaining({ name: "Маркер MS2000", count: 1 }));
  });

  it("объединяет ключи в одну альтернативу вне зависимости от порядка и повторов", () => {
    const [task] = SAMPLE_TASKS;
    const [obj] = task.objectives;
    const a = { id: "key-a", name: "Ключ А" };
    const b = { id: "key-b", name: "Ключ Б" };
    const objectives = [
      { ...obj, requiredKeys: [[b, a, b]] },
      { ...obj, id: "o2", requiredKeys: [[a, b]] },
    ];
    const result = buildRaidChecklist(CUSTOMS_MAP, [{ ...task, objectives }], statuses, progress, {});
    expect(result.keys.map(k => k.name)).toEqual(["Ключ А / Ключ Б"]);
  });

  it("передаёт только разрешённые поля выбранных целей, без текста меток и точек игрока", async () => {
    const { makeRaidPlan, readRaidPlan, raidMarkdown } = await import("../raidPlanShare");
    const secret = "C:\\private\\customMaps\\log.txt";
    const player = { x: 99999, y: 0, z: 0, filename: secret };
    const tasks = SAMPLE_TASKS.map(t => ({ ...t, name: "<b>*@everyone [слово](ссылка) " + secret }));
    const route = buildOptimalRaidRoute(CUSTOMS_MAP, tasks, statuses, progress, {}, player);
    const marker = { id: secret, title: secret, note: secret, mapKey: "customs", color: "#123456",
      floorName: secret, x: 1, y: 2, z: 3, createdAt: secret };
    const plan = makeRaidPlan(CUSTOMS_MAP, raidObjectives("customs", tasks, statuses, progress)
      .filter(({ objective }) => objective.id !== "o1"), [marker, { ...marker, mapKey: "woods" }], route);
    expect(plan.quests).toEqual([{ id: "t1", objectives: ["o2"] }, { id: "t2", objectives: ["o3"] }]);
    expect(plan.markers).toEqual([{ x: 1, y: 2, z: 3, color: "#123456" }]);
    expect(plan.route.stops.map(s => s.objectiveId)).toEqual(route.stops.map(s => s.objectiveId).filter(id => id !== "o1"));
    expect(plan.route.extractId).toEqual(route.extract?.id);
    const json = JSON.stringify(plan);
    const md = raidMarkdown(plan, CUSTOMS_MAP, tasks);
    expect(md).toContain("Дальняя точка");
    expect(md).toContain("Метка 1");
    expect(md + json).not.toMatch(/private|customMaps|filename|99999|@everyone|<b>|\[слово\]|profile|progress|settings/i);
    expect(await readRaidPlan(new Blob([json]), CUSTOMS_MAP, tasks)).toEqual(plan);
  });

  it("проверяет размер до чтения, UTF-8 до JSON, схему и ссылки на текущий каталог", async () => {
    const { readRaidPlan } = await import("../raidPlanShare");
    const read = (file: Blob) => readRaidPlan(file, CUSTOMS_MAP, SAMPLE_TASKS);
    const plan = { version: 1, mapKey: "customs", quests: [{ id: "t1", objectives: ["o1"] }],
      markers: [], route: { stops: [], extractId: null } };
    const json = JSON.stringify(plan);
    const exact = new Blob([json.padEnd(1024 * 1024)]);
    expect(await read(exact)).toEqual(plan);
    let touched = false;
    const large = new Blob([exact, " "]);
    large.arrayBuffer = () => { touched = true; return exact.arrayBuffer(); };
    await expect(read(large)).rejects.toThrow(/1 МиБ/);
    expect(touched).toBe(false);
    await expect(read(new Blob([new Uint8Array([0xff])]))).rejects.toThrow(/UTF-8/);
    await expect(read(new Blob([json.slice(0, -1)]))).rejects.toThrow(/прочитать JSON плана/);
    for (const value of [
      null, {}, { ...plan, version: 2 }, { ...plan, mapKey: "woods" }, { ...plan, settings: {} },
      { ...plan, quests: [{ id: "t1", objectives: ["o3"] }] }, { ...plan, quests: [...plan.quests, ...plan.quests] },
      { ...plan, route: { stops: [], extractId: "unknown" } },
      { ...plan, route: { stops: [{ taskId: "t1", objectiveId: "o2", x: 0, y: 0, z: 0 }], extractId: null } },
      { ...plan, markers: [{ x: 0, y: 0, z: 0, color: "<img>" }] },
      { ...plan, markers: [{ x: "0", y: 0, z: 0, color: "#000000" }] },
      { ...plan, markers: [{ x: 0, y: 0, z: 0, color: "#000000", title: "личное" }] },
    ]) await expect(read(new Blob([JSON.stringify(value)]))).rejects.toThrow();
    await expect(read(new Blob([json.replace("{", '{"__proto__":{"polluted":true},')]))).rejects.toThrow();
    expect(Object.hasOwn(Object.prototype, "polluted")).toBe(false);
  });

  it("orders quest route from player position to nearest non-scav extract with switch flag", () => {
    const route = buildOptimalRaidRoute(
      CUSTOMS_MAP,
      SAMPLE_TASKS,
      statuses,
      progress,
      {},
      { x: 0, y: 0, z: 0 }
    );

    expect(route.stops.map((s) => s.objectiveId)).toEqual(["o3", "o1", "o2"]);
    expect(route.nextStop?.objectiveId).toBe("o3");
    expect(route.nextStopDistMeters).toBe(Math.round(Math.hypot(20, 20)));
    expect(route.extract?.id).toBe("ex-switch");
    expect(route.extract?.needsSwitch).toBe(true);
    expect(route.extract?.switchNames).toEqual(["Питание в диспетчерской"]);
    expect(route.polylinePoints).toHaveLength(5);
  });

  it("builds compact boss cards with HP table and filters BEAR/USEC", () => {
    const cards = getBossCardsForMap(CUSTOMS_MAP);
    expect(cards).toHaveLength(1);
    expect(cards[0].name).toBe("Решала");
    expect(cards[0].spawnChance).toBe(0.75);
    expect(cards[0].hp).toEqual({ head: 62, thorax: 130, total: 752, guards: "4 охр." });
    expect(cards[0].locations).toEqual([
      { name: "Общежития", chance: 0.5 },
      { name: "Новая заправка", chance: 0.33 },
    ]);
  });
});

it("один O+O фильтр для маршрута и выхода: нет OCR, только транзиты, известные выходы и старая карта",()=>{
 const progress:QuestProgress={playerLevel:1,activeQuestIds:[],completedQuestIds:[],completedObjectiveIds:[],lockedOverrideIds:[],lastPveProfileId:null};
 for(const [packet, ids] of [[null,null],[{mapKey:"customs",extractIds:[],transitIds:["T"],confidence:null},[]],[{mapKey:"customs",extractIds:["ex-switch"],transitIds:[],confidence:null},["ex-switch"]],[{mapKey:"woods",extractIds:[],transitIds:["T"],confidence:null},null]] as const){
   const p=packet?{...packet,extractIds:[...packet.extractIds],transitIds:[...packet.transitIds]}:null;
   const eligible=eligibleOcrExtracts(p,"customs");expect(eligible?[...eligible]:null).toEqual(ids);
   const route=buildOptimalRaidRoute(CUSTOMS_MAP,[],new Map(),progress,{},null,null,eligible,"pmc");if(ids?.length===0)expect(route.extract).toBeNull();else expect(route.extract).not.toBeNull();
   if(route.extract)expect(isExtractVisible(CUSTOMS_MAP.extracts.find(e=>e.id===route.extract!.id)!,DEFAULT_MAP_LAYERS,"pmc",true,p,"customs")).toBe(true);
 }
});
