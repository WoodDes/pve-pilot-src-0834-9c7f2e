import { describe, expect, it } from "vitest";
import type {
  CatalogTask, ItemProject, MarketItem, QuestProgress, TarkovCatalog, TaskObjective,
} from "../../types/models";
import { buildNeededItems, filterNeededItems } from "../neededItems";
import { computeQuestStatuses } from "../questEngine";

const a = { id: "a", name: "Кабель" };
const b = { id: "b", name: "Болт" };
const market: MarketItem[] = [
  { ...a, name: "Кабель питания", shortName: "Провод", enSlug: "cable", fleaPrice: 18500,
    width: 1, height: 1, category: "", noFlea: false, pricePerSlot: 18500 },
];
const objective = (id: string, type: string, count: number, foundInRaid = false): TaskObjective => ({
  id, type, count, foundInRaid, items: [a], description: "Подсказка без ID", maps: [], optional: false,
});
const task = (id: string, ...objectives: TaskObjective[]): CatalogTask => ({
  id, name: id, minPlayerLevel: 1, trader: { name: "Торговец" },
  kappaRequired: false, taskRequirements: [], objectives,
});
const progress: QuestProgress = {
  activeQuestIds: ["Активный"], completedQuestIds: ["Готово"], lockedOverrideIds: ["Закрыт"],
  completedObjectiveIds: ["done"], playerLevel: 2, lastPveProfileId: null,
};
const moduleProject: ItemProject = {
  id: "bench:2", name: "Верстак · ур. 2",
  requirements: [{ item: a, count: 2, foundInRaid: false }],
};
function catalog(...tasks: CatalogTask[]): TarkovCatalog {
  return { maps: [], tasks, updatedAt: "", source: "тест" };
}
const mixed = {
  ...catalog(
    task("Активный", objective("find", "findItem", 2, true), objective("give", "giveItem", 2)),
    task("Доступный", objective("another", "giveItem", 1)),
  ),
  hideout: [moduleProject],
};

function rows(data: TarkovCatalog, fir = 0, regular = 0) {
  return buildNeededItems(data, computeQuestStatuses(data.tasks, progress),
    progress.completedObjectiveIds, market, { a: { fir, regular } }).rows;
}

describe("Нужные предметы", () => {
  it("вычитает только построенные уровни 1–3 и сохраняет неизвестные модули и крафты", () => {
    const hideout = ["bench:1", "bench:2", "bench:3", "bench:4", "bench:x", "bench", "other:2"]
      .map(id => ({ ...moduleProject, id, name: id }));
    const data = { ...catalog(), hideout, crafts: [moduleProject] };
    const result = buildNeededItems(data, new Map(), [], [], {}, { levels: { bench: 2 }, craftId: "bench:2" });
    expect(result.rows[0].sources.map(source => source.name))
      .toEqual(["bench:3", "bench:4", "bench:x", "bench", "other:2", moduleProject.name]);
    expect(result.rows[0].required.regular).toBe(12);
  });
  it("резервирует FiR, затем единожды использует остаток для обычного спроса квестов и убежища", () => {
    const result = rows(mixed, 3, 1);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: "a", name: "Кабель питания", fleaPrice: 18500,
      required: { fir: 2, regular: 3 }, missing: { fir: 0, regular: 1 },
    });
    expect(result[0].sources.map(s => s.name)).toEqual(["Активный", "Доступный", "Верстак · ур. 2"]);
    expect(rows(mixed, 1, 20)[0].missing).toEqual({ fir: 1, regular: 0 });
    expect(rows(mixed, 5, 0)[0].missing).toEqual({ fir: 0, regular: 0 });
  });

  it("складывает независимые передачи, исключает закрытые квесты, цели и необязательные условия", () => {
    const give = objective("give", "giveItem", 2);
    const data = catalog(
      task("Активный", give, objective("give2", "giveItem", 3, true),
        { ...give, id: "optional", optional: true }, { ...give, id: "done" },
        objective("visit", "visit", 50), objective("bad", "findItem", -1)),
      task("Готово", give), task("Закрыт", give), { ...task("Позже", give), minPlayerLevel: 3 },
    );
    expect(rows(data)[0].required).toEqual({ fir: 3, regular: 2 });
    expect(rows(catalog(task("Найти", objective("find", "findItem", 1, true))))[0].required.fir).toBe(1);
  });

  it("не возвращает уже сданную партию при незакрытом поиске и сохраняет несданную после поиска", () => {
    const give = objective("give", "giveItem", 2, true);
    const find = objective("find", "findItem", 2, true);
    expect(rows(catalog(task("Квест", find, { ...give, id: "done" })))).toEqual([]);
    expect(rows(catalog(task("Квест", { ...find, id: "done" }, give)))[0].required.fir).toBe(2);
    expect(rows(catalog(task("Квест", find, { ...give, id: "done" },
      objective("another", "giveItem", 1))))[0].required).toEqual({ fir: 0, regular: 1 });
  });

  it("не вычитает сданную независимую партию из требований действующей пары целей", () => {
    for (const count of [1, 2, 30]) {
      const data = catalog(task("Активный", objective("a", "findItem", 2, true),
        objective("b", "giveItem", 2), objective("done", "giveItem", count, true)));
      expect(rows(data)[0].required).toEqual({ fir: 2, regular: 0 });
    }
  });

  it("сохраняет FiR при незавершённой сдаче и отдельной сданной партии в любом порядке", () => {
    const find = objective("a", "findItem", 2, true);
    const give = objective("b", "giveItem", 2);
    const done = objective("done", "giveItem", 2, true);
    for (const goals of [[done, find, give], [give, done, find]]) {
      expect(rows(catalog(task("Активный", ...goals)), 0, 2)[0].missing).toEqual({ fir: 2, regular: 0 });
    }
  });

  it("сопоставляет одинаковые по размеру партии с тем же условием FiR независимо от порядка", () => {
    const find = objective("a", "findItem", 2, true);
    const ordinary = objective("ordinary", "giveItem", 2);
    const fir = objective("fir", "giveItem", 2, true);
    for (const goals of [[find, ordinary, fir], [fir, find, ordinary]]) {
      expect(rows(catalog(task("Квест", ...goals)))[0].required).toEqual({ fir: 2, regular: 2 });
    }
  });

  it("фильтрует готовые суммы по FiR, активности, нехватке, предмету и источникам", () => {
    const result = rows(mixed, 3, 1);
    for (const query of ["ПрОвОд", "верстак", "Доступный"]) {
      expect(filterNeededItems(result, { query, firOnly: true, activeOnly: true, missingOnly: true }))
        .toEqual(result);
    }
    expect(filterNeededItems(result, { query: "другое" })).toEqual([]);
    expect(filterNeededItems(rows(mixed, 2, 3), { missingOnly: true })).toEqual([]);
    const modules = rows({ ...catalog(), hideout: [moduleProject] });
    expect(filterNeededItems(modules, { firOnly: true })).toEqual([]);
    expect(filterNeededItems(modules, { activeOnly: true })).toEqual([]);
  });

  it("оставляет неизвестные ID старого кэша без догадок и показывает предмет без цены", () => {
    const legacy = { ...objective("old", "giveItem", 9), items: undefined, description: a.name };
    const data = catalog(task("Квест", legacy, { ...objective("new", "giveItem", 2), items: [b] }));
    const result = buildNeededItems(data, computeQuestStatuses(data.tasks, progress), [], market, {});
    expect(result.missingObjectives).toBe(1);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ id: "b", name: b.name, fleaPrice: null });
  });

  it("из старого каталога учитывает явный ID маячка и пропускает цель только с описанием", () => {
    const marker = { id: "marker", name: "Маячок" };
    const data = catalog(task("Задание",
      { ...objective("mark", "mark", 1), items: undefined, markerItem: marker },
      { ...objective("no-id", "giveItem", 5), items: undefined, description: marker.name }));
    expect(rows(data)).toMatchObject([{ id: "marker", required: { fir: 0, regular: 1 } }]);
  });

  it("не требует все альтернативы сразу, добавляет расходники выбранного крафта один раз", () => {
    const data = {
      ...catalog(task("Квест", { ...objective("choice", "giveItem", 1), items: [a, b] })),
      crafts: [{ ...moduleProject, id: "recipe", name: "Крафт" }],
    };
    const statuses = computeQuestStatuses(data.tasks, progress);
    const initial = buildNeededItems(data, statuses, [], [], {});
    expect(initial.rows).toEqual([]);
    expect(initial.choices).toHaveLength(1);
    const result = buildNeededItems(data, statuses, [], [], { a: { fir: 1, regular: 1 } },
      { choices: { [initial.choices[0].key]: "a" }, craftId: "recipe" });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].missing).toEqual({ fir: 0, regular: 1 });
  });
});
