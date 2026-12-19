import { describe, expect, it } from "vitest";
import rawSeed from "../../data/seed_catalog_ru.json?raw";
import { collectorRunway, COLLECTOR, gunsmith } from "../kappaRunway";
import { planFork } from "../questForkGuard";
import type { CatalogTask, QuestProgress, TarkovCatalog } from "../../types/models";

const seed: TarkovCatalog = JSON.parse(rawSeed);
const progress: QuestProgress = { playerLevel: 1, activeQuestIds: [], completedQuestIds: [], completedObjectiveIds: [], lockedOverrideIds: [], lastPveProfileId: null };
const done = (...ids: string[]) => ({ ...progress, completedQuestIds: ids });
const chemical = ["597a0f5686f774273b74f676","597a160786f77477531d39d2","597a171586f77405ba6887d3"];
describe("контроль сдачи одной или нескольких веток", () => {
  it("не меняет вход; предупреждает о репутации и двух именованных заблокированных путях", () => {
    const p = planFork(progress, done(chemical[0]), seed.tasks);
    expect(p.warnings[0]).toContain("Большой заказчик"); expect(p.warnings[0]).toContain("Простое любопытство");
    expect(p.warnings[0]).toContain("Репутация"); expect(progress.forkChoices).toBeUndefined();
    expect(p.progress.forkChoices).toEqual({chemical4:"skier"});
  });
  it("исключает групповой конфликт, старую сдачу и конфликт сохранённого выбора", () => {
    expect(() => planFork(progress, done(...chemical), [])).toThrow();
    expect(() => planFork(done(chemical[0]), done(chemical[1]), [])).toThrow();
    expect(() => planFork({...progress,forkChoices:{chemical4:"prapor"}}, done(chemical[0]), [])).toThrow();
  });
  it("две стороны одного исхода БТР допустимы, альтернативный исход и два подарка нет", () => {
    const ids = ["6744af0969a58fceba101fed","6745cbee909d2013670a4a55"];
    expect(planFork(progress, done(...ids), []).warnings.length).toBe(1);
    expect(() => planFork(progress, done(...ids,"67460662d0fbbc74ca0f7229"), [])).toThrow();
    expect(() => planFork(progress, done("683425dd8f5b18d29a05d9d1","683427418f5b18d29a05d9e3"), [])).toThrow();
  });
});
describe("динамическая витрина и автономный seed", () => {
  const actual = seed.tasks.find(t => t.id === COLLECTOR)!;
  it("44 предметных цели seed, правильные ID и FiR, 22 стабильных ID исторического Оружейника", () => {
    const id = actual.objectives[0].items![0].id;
    expect(id).not.toBe(actual.objectives[0].id);
    const rows = collectorRunway(seed.tasks, progress, { [id]: { fir: 1, regular: 2 } })!;
    expect(rows).toHaveLength(44); expect(rows.every(r => r.items.length)).toBe(true);
    expect(rows[0].owned).toBe(1); expect(gunsmith).toHaveLength(22);
    expect(gunsmith.every(id => seed.tasks.some(t => t.id === id))).toBe(true);
  });
  it("не жёсткие 44, перераспределяет альтернативы, не засчитывает обычные или сданные", () => {
    const row = (id:string, ids:string[],count:number) => ({...actual.objectives[0],id,count,items:ids.map(i=>({id:i,name:i}))});
    const t: CatalogTask = {...actual,objectives:[row("a",["x","y"],1),row("b",["x"],2),row("c",["z"],3)]};
    const stock = { x:{fir:1,regular:5},y:{fir:1,regular:0},z:{fir:0,regular:9} };
    expect(collectorRunway([t], progress, stock)?.map(r => r.owned)).toEqual([1,1,0]);
    expect(collectorRunway([t], {...progress, completedObjectiveIds:["a"]},stock)?.map(r => r.owned)).toEqual([0,1,0]);
    expect(collectorRunway([],progress,null)).toBeNull();
  });
});
