import { describe, expect, it } from "vitest";
import rawSeed from "../../data/seed_catalog_ru.json?raw";
import { blockedBranches, questForks } from "../../data/questForks";
import type { CatalogTask, QuestProgress, QuestStatus, TarkovCatalog } from "../../types/models";
import { planFork, questCardWarning } from "../questForkGuard";

const seed: TarkovCatalog = JSON.parse(rawSeed);
const tasksById = new Map(seed.tasks.map(t => [t.id, t]));
const base: QuestProgress = { activeQuestIds: [], completedQuestIds: [], completedObjectiveIds: [],
  playerLevel: 79, lastPveProfileId: null, lockedOverrideIds: [] };
const choice = "5edac34d0bb72a50635c2bfa", sadist = "5edab4b1218d181e29451435";
const battery2 = "6744a9dfef61d56e020b5c4a", battery = "6744a728352b4da8e003eda9";
const price1 = "6744af0969a58fceba101fed", price2 = "6745cbee909d2013670a4a55";
const order = "673f61a066e6a521aa04b62b", response = "673f6027352b4da8e00322d2";
const five = ["6745fae369a58fceba10343d", "674600a366e6a521aa05eb66", "674602307e3818d5bb069489",
  "6746053b5b555b53460d9896", "674605df60a98cad1b0ec799"];
// Independent acceptance fixture: directed complete conditions, not the five persisted fork families.
const cases: [string, string][] = [
  [choice, sadist], [response, "6745fcded0fbbc74ca0f721d"],
  [battery2, battery], [battery2, order], ["6744ab1def61d56e020b5c56", "6745fdddd3346c216702e0bf"],
  ...[price1, price2].flatMap(id => five.map((target): [string, string] => [id, target])),
];

function task(id: string): CatalogTask {
  const t = tasksById.get(id);
  if (!t) throw Error("Пропал ID из seed: " + id);
  return t;
}
function manual(source: string, target: string, live: QuestProgress) {
  const next = { ...live, activeQuestIds: live.activeQuestIds.filter(id => id !== source),
    completedQuestIds: [...live.completedQuestIds, source] };
  return planFork(live, next, [task(source), task(target)]);
}
describe("15 направленных условий провала из PvE-выгрузки", () => {
  it("не добавляет их в статический список взаимных блокировок", () => {
    expect(cases).toHaveLength(15);
    expect(new Set(cases.map(pair => pair.join("/"))).size).toBe(15);
    expect(questForks).toHaveLength(5);
  });
  it.each(cases)("%s → %s: предупреждение при сдаче, но не зеркальное и не запрет старта", (source, target) => {
    const before = { ...base, activeQuestIds: [source, target] };
    const forward = manual(source, target, before);
    const directed = forward.warnings.filter(text => text.startsWith("Сдача «"));
    expect(directed).toHaveLength(1);
    expect(directed[0]).toContain(task(target).name);
    expect(directed[0]).toContain("(активен)");
    expect(forward.progress.activeQuestIds).toEqual([target]);
    expect(before.activeQuestIds).toEqual([source, target]);
    expect(forward.requiresSnapshot).toBe(source === price1 || source === price2);
    expect(forward.progress.forkChoices).toEqual(forward.requiresSnapshot ? { btr: "independence" } : undefined);
    expect(blockedBranches(forward.progress.forkChoices).has(target)).toBe(false);
    expect(manual(target, source, before).warnings).toEqual([]);
    // A previous completion on either side must never forbid starting the other.
    for (const [done, start] of [[source, target], [target, source]]) {
      const live = { ...base, completedQuestIds: [done], forkChoices: done === source ? forward.progress.forkChoices : undefined };
      const next = { ...live, activeQuestIds: [start] };
      expect(planFork(live, next, [task(done), task(start)])).toMatchObject({ progress: next, warnings: [] });
    }
    const alreadyDone = manual(source, target, { ...base, completedQuestIds: [target] });
    expect(alreadyDone.warnings.filter(text => text.startsWith("Сдача «"))).toEqual([]);
    expect(alreadyDone.progress.completedQuestIds).toEqual([target, source]);
  });
  it("показывает «Заказ» при активном предшественнике, но не объявляет закрытый квест доступным", () => {
    const tasks = [task(response), task(battery2), task(order)];
    const live = { ...base, activeQuestIds: [response] };
    const next = { ...live, completedQuestIds: [battery2] };
    const p = planFork(live, next, tasks);
    expect(p.warnings).toHaveLength(1);
    expect(p.warnings[0]).toContain("«Заказ со стороны» (доступен)");
    expect(p.progress).toBe(next);
    expect(p.requiresSnapshot).toBe(false);
    expect(planFork(base, { ...base, completedQuestIds: [battery2] }, tasks).warnings).toEqual([]);
    expect(planFork(next, next, tasks).warnings).toEqual([]);
  });
  it("отличает открытый этап БТР от ещё закрытых и завершённых этапов цепочки", () => {
    const tasks = [price1, ...five].map(task);
    const live = { ...base, completedQuestIds: [five[0]], activeQuestIds: [five[1]] };
    const plan = planFork(live, { ...live, completedQuestIds: [...live.completedQuestIds, price1] }, tasks);
    const warning = plan.warnings.find(message => message.startsWith("Сдача «"))!;
    expect(warning).toContain("«Отклонение от маршрута» (активен)");
    expect(warning).toContain("Сейчас ещё закрыты в этой цепочке: «Подстелить соломку»");
    expect(warning).not.toContain("Выше головы");
    expect(plan.progress.activeQuestIds).toEqual([five[1]]);
    expect([...blockedBranches(plan.progress.forkChoices)]).toEqual(["67460662d0fbbc74ca0f7229"]);
  });
  it("карточки различают событие в рейде, сторону сдачи и справку при неизвестном состоянии", () => {
    const statuses = new Map<string, QuestStatus>([[sadist, "active"], [choice, "available"]]);
    expect(questCardWarning(choice, statuses)).toMatch(/Садист.*Санитара/);
    expect(questCardWarning(sadist, statuses)).toMatch(/До убийства Санитара/);
    expect(questCardWarning("673f4e956f1b89c7bc0f56ef", statuses)).toMatch(/при закладке.*Неизбежному ответу/);
    expect(questCardWarning(battery2, new Map([[order, "locked"]]))).toMatch(/Справка.*Заказ со стороны/);
    expect(questCardWarning(battery2, new Map([[order, "completed"]]))).toBeUndefined();
    expect(questCardWarning(choice, new Map([[choice, "completed"], [sadist, "active"]]))).toBeUndefined();
  });
});
