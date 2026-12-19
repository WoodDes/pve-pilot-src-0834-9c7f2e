import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type {
  CatalogTask, ItemStock, MapRef, MarketItem, QuestProgress, TaskObjective,
} from "../../types/models";
import { QuestRecommendations } from "../../components/QuestAdvisor";
import { recommendRaids } from "../questAdvisor";
import { computeQuestStatuses } from "../questEngine";

const woods = { id: "w", normalizedName: "woods", name: "Лес" };
const customs = { id: "c", normalizedName: "customs", name: "Таможня" };
const cable = { id: "a", name: "Кабель" };
const sale = {
  traderName: "Прапор", minTraderLevel: 2, priceRub: 1200, currency: "RUB", priceRaw: 1200,
};
const item: MarketItem = {
  ...cable, shortName: "Каб.", enSlug: "cable", fleaPrice: 0, width: 1, height: 1,
  noFlea: false, pricePerSlot: 0, category: "", buyFromTrader: sale,
};
const progress: QuestProgress = {
  activeQuestIds: ["z"], completedQuestIds: ["done"], lockedOverrideIds: ["block"],
  completedObjectiveIds: ["past"], playerLevel: 8, lastPveProfileId: null,
};
const visit = (id: string, ...maps: MapRef[]): TaskObjective =>
  ({ id, maps, type: "visit", description: id, optional: false });
const give = (id: string, count = 1, foundInRaid = false): TaskObjective =>
  ({ ...visit(id), type: "giveItem", count, foundInRaid, items: [cable] });
const task = (id: string, ...objectives: TaskObjective[]): CatalogTask => ({
  id, name: "Одинаковое название", trader: { name: "Прапор" }, minPlayerLevel: 8,
  kappaRequired: false, taskRequirements: [], objectives,
});
const req = (id: string, ...status: string[]) => ({ task: { id, name: id }, status });
const child = (id: string, ...ids: string[]): CatalogTask => ({
  ...task(id), taskRequirements: ids.map(parent => req(parent)),
});
function advise(tasks: CatalogTask[], stock: ItemStock = {}, ll?: number, market: MarketItem[] = []) {
  return recommendRaids(tasks, computeQuestStatuses(tasks, progress), progress,
    stock, market, ll === undefined ? {} : { Прапор: ll });
}

describe("Следующий рейд", () => {
  it("поднимает карты с открытыми целями Каппы или Смотрителя и сохраняет обычный порядок старого кэша", () => {
    const data = [
      task("z", visit("many1", woods), visit("many2", woods), visit("many3", woods)),
      { ...task("k", visit("k1", customs)), kappaRequired: true },
      { ...task("l", visit("l1", woods)), lightkeeperRequired: true },
      { ...task("done", visit("closed", customs)), lightkeeperRequired: true },
    ];
    const ranked = (priority: "all" | "kappa" | "lightkeeper", tasks = data) =>
      recommendRaids(tasks, computeQuestStatuses(tasks, progress), progress, null, [], {}, priority);
    expect(ranked("all")[0].mapKey).toBe("woods");
    expect(ranked("kappa")[0].mapKey).toBe("customs");
    expect(ranked("lightkeeper")[0].mapKey).toBe("woods");
    expect(ranked("lightkeeper")[0].reason).toContain("Смотритель");
    expect(ranked("kappa")[0].reason).toContain("Каппа");
    const legacy = [task("old", visit("x", woods))];
    expect(ranked("lightkeeper", legacy)).toEqual(ranked("all", legacy));
    expect(ranked("kappa", [...data].reverse())).toEqual(ranked("kappa"));
  });

  it("выводит ключи только для оставшихся обязательных целей карты, сохраняя альтернативы", () => {
    const keyed = (id: string, map: MapRef, ...names: string[]) => ({
      ...visit(id, map), requiredKeys: [names.map(name => ({ id: name, name }))],
    });
    const [forest, other] = advise([
      task("z", keyed("a", woods, "Ключ 1", "Ключ 2"), keyed("past", woods, "Лишний"),
        keyed("b", customs, "Заводской"), { ...keyed("opt", woods, "Лишний"), optional: true }),
      task("aux", keyed("c", woods, "Ключ 1", "Ключ 2")),
    ]);
    expect(forest.requiredKeys).toEqual(["Ключ 1 / Ключ 2"]);
    expect(other.requiredKeys).toEqual(["Заводской"]);
    const html = renderToStaticMarkup(<QuestRecommendations raids={[forest]} onMap={() => {}} />);
    expect(html).toContain("Ключ 1 / Ключ 2");
    expect(html).not.toMatch(/Лишний|Заводской/);
  });

  it("считает уникальные обязательные цели на каждой карте и синергию квестов", () => {
    const zone = { ...visit("one"), zones: [{ map: woods }, { map: woods }] };
    const first = { ...task("z", zone, visit("two", woods, woods), visit("past", woods),
      { ...visit("skip", woods), optional: true }, give("delivery")), map: customs };
    const data = [first, task("a", visit("both", woods, customs)),
      task("done", visit("done", woods)), task("block", visit("locked", woods)),
      { ...task("late", visit("later", woods)), minPlayerLevel: 9 }];
    const raids = advise(data);
    expect(raids.map(r => [r.mapKey, r.objectives])).toEqual([["woods", 3], ["customs", 1]]);
    expect(raids[0].tasks.map(t => [t.id, t.status])).toEqual([["z", "active"], ["a", "available"]]);
    expect(raids[0].score).toBeGreaterThan(raids[1].score);
    expect(raids[0].reason).toMatch(/3 цели/);
    expect(raids[0].reason).toContain("2 квест");
    expect(raids[0].reason.length).toBeLessThan(175);
    expect(advise([...data].reverse())).toEqual(raids);
    expect(advise([task("none", visit("mapless")), { ...task("delivery", give("g")), map: woods }])).toEqual([]);
    expect(advise([])).toEqual([]);
  });

  it("использует резервную карту старого кэша и стабильно разрешает равенства по ключу и ID", () => {
    const data = ["b", "a"].flatMap(id => [task(id, visit(id, woods, customs))]);
    expect(advise(data).map(r => [r.mapKey, ...r.tasks.map(t => t.id)]))
      .toEqual([["customs", "a", "b"], ["woods", "a", "b"]]);
    expect(advise(data)).toEqual(advise([...data].reverse()));
    expect(advise([{ ...task("old", visit("legacy"), { ...give("g"), items: undefined }), map: woods }]))
      .toMatchObject([{ mapKey: "woods", objectives: 1 }]);
  });

  it("считает только реальные открытия после сдачи группы с учётом уровня, статусов и ромба", () => {
    const parents = [task("z", visit("z", woods)), task("a", visit("a", woods))];
    const data = [...parents, child("diamond", "a", "z"), child("second", "z", "other"),
      child("lost", "z", "missing"), child("block", "z"), child("done", "z"),
      { ...child("level", "z"), minPlayerLevel: 9 }, child("self", "self", "z"),
      child("cycle1", "cycle2", "z"), child("cycle2", "cycle1"),
      { ...task("already"), taskRequirements: [req("z", "active")] },
      { ...task("both"), taskRequirements: [req("z", "active", "complete")] },
      { ...task("new"), taskRequirements: [req("a", "active")] },
      task("other", visit("other", customs)), child("further", "diamond")];
    const [first] = advise(data);
    expect(first.unlocks).toEqual(["diamond"]);
    expect(first.score).toBeGreaterThan(advise(parents)[0].score);
    expect(first.reason).toMatch(/откр.*1/i);
    expect(advise([...data].reverse())).toEqual(advise(data));
    expect(progress.activeQuestIds).toEqual(["z"]);
  });

  it("не приписывает карте внерейдовые цели и не обещает сдачу с невыполненной целью задания", () => {
    const extra = (id: string, type: string): TaskObjective => ({ ...visit(id), type, maps: [] });
    const mixed = {
      ...task("mixed", visit("visit", woods), extra("status", "taskStatus"),
        extra("talk", "dialogue"), extra("var", "globalVariable")),
      map: woods,
    };
    const [forest] = advise([mixed, child("after", "mixed")]);
    expect(forest.tasks.map(t => [t.id, t.objectives])).toEqual([["mixed", 1]]);
    expect(forest.objectives).toBe(1);
    expect(forest.unlocks).toEqual([]);
    expect(forest.reason).toMatch(/1 цель/);
    const talkOnly = { ...task("talk", extra("talk-only", "dialogue")), map: woods };
    expect(advise([talkOnly])).toEqual([]);
    const ready = {
      ...task("ready", visit("ready-v", woods), extra("ready-talk", "dialogue")), map: woods,
    };
    expect(advise([ready, child("ready-next", "ready")])[0].unlocks).toEqual(["ready-next"]);
  });

  it("не обещает продолжение многоэтапного квеста на каждой из разных карт", () => {
    const data = [task("z", visit("a", woods), visit("b", customs)), child("next", "z")];
    expect(advise(data).map(r => r.unlocks)).toEqual([[], []]);
  });

  it("резервирует FiR до обычных запасов один раз на вариант, не дублирует поиск и передачу", () => {
    const data = [
      task("b", visit("b", woods), give("b-g")),
      task("a", visit("a", woods), { ...give("find", 2, true), type: "findItem" }, give("a-g", 2)),
      task("z", visit("z", woods, customs), give("z-g")),
    ];
    const stock = { a: { fir: 2, regular: 1 } };
    const [forest, other] = advise(data, stock);
    expect(forest.tasks.map(t => [t.id, t.stocked])).toEqual([
      ["z", { fir: 0, regular: 1 }], ["a", { fir: 2, regular: 0 }], ["b", { fir: 0, regular: 0 }],
    ]);
    expect(other.tasks[0].stocked.regular).toBe(1);
    expect(forest.reason).toMatch(/схрон.*3/i);
    expect(forest.score).toBeGreaterThan(advise(data)[0].score);
    expect(advise(data, { a: { fir: 3, regular: 0 } })[0].tasks[0].stocked.regular).toBe(1);
    expect(advise(data, { a: { fir: 0, regular: 9 } })[0].tasks[1].stocked.fir).toBe(0);
    expect(advise([...data].reverse(), stock)).toEqual(advise(data, stock));
    expect(stock.a).toEqual({ fir: 2, regular: 1 });
  });

  it("учитывает нужный уровень торговца лишь для доступной докупки обычной нехватки", () => {
    const data = [task("a", visit("a", woods), give("regular"), give("fir", 1, true),
      { ...give("either"), items: [cable, { id: "b", name: "Болт" }] })];
    const [base] = advise(data);
    const [withSale] = advise(data, {}, 2, [item]);
    expect(withSale.tasks[0].buyable).toBe(1);
    expect(withSale.score).toBeGreaterThan(base.score);
    expect(withSale.reason).toMatch(/докупить/i);
    for (const ll of [undefined, 1]) expect(advise(data, {}, ll, [item])[0]).toEqual(base);
    expect(advise(data, {}, 4, [{ ...item, buyFromTrader: { ...sale, taskUnlock: true } }])[0]).toEqual(base);
    expect(advise(data, { a: { regular: 1, fir: 0 } }, 2, [item])[0].tasks[0].buyable).toBe(0);
  });

  it("показывает три варианта по-русски, доступные квесты требует сначала принять", () => {
    const raids = advise([task("a", visit("a", woods, customs,
      { ...woods, normalizedName: "one" }, { ...woods, normalizedName: "two" }))]);
    const html = renderToStaticMarkup(<QuestRecommendations raids={raids} onMap={() => {}} />);
    expect(html.match(/Почему сейчас/g)).toHaveLength(3);
    expect(html).toContain("Сначала принять");
    expect(html).toContain("Таможня");
    expect(html).toContain("Одинаковое название");
  });
});
