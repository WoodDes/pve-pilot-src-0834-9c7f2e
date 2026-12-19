import seed from "../../data/seed_catalog_ru.json";
import { describe, expect, it } from "vitest";
import {
  completeWithPrerequisites,
  computeQuestStatuses,
  searchTasks,
  setQuestStatus,
} from "../questEngine";
import type { CatalogTask, QuestProgress } from "../../types/models";

const SAMPLE_TASKS: CatalogTask[] = [
  {
    id: "t1",
    name: "Проба пера",
    trader: { name: "Прапор" },
    map: { id: "m1", name: "Таможня", normalizedName: "customs" },
    minPlayerLevel: 1,
    kappaRequired: true,
    taskRequirements: [],
    objectives: [
      {
        id: "o1",
        type: "shoot",
        description: "Убить 5 Диких",
        optional: false,
        maps: [{ id: "m1", name: "Таможня", normalizedName: "customs" }],
      },
    ],
  },
  {
    id: "t2",
    name: "Проверка на вшивость",
    trader: { name: "Прапор" },
    map: { id: "m1", name: "Таможня", normalizedName: "customs" },
    minPlayerLevel: 2,
    kappaRequired: true,
    taskRequirements: [
      { task: { id: "t1", name: "Проба пера" }, status: ["complete"] },
    ],
    objectives: [
      {
        id: "o2",
        type: "questItem",
        description: "Забрать бронзовые часы",
        optional: false,
        maps: [{ id: "m1", name: "Таможня", normalizedName: "customs" }],
        requiredKeys: [[{ name: "Ключ от техники" }]],
      },
    ],
  },
];

describe("questEngine", () => {
  it("учитывает ё/е в обе стороны, алиасы, переключение раскладки и предел", () => {
    const first = { ...SAMPLE_TASKS[0], name: "Тёмный лес" };
    const second = { ...SAMPLE_TASKS[1], name: "Темный берег" };
    expect(searchTasks([first, second], "Темный", 1)).toEqual([first]);
    expect(searchTasks([first, second], "ТЁМНЫЙ")).toEqual([first, second]);
    expect(searchTasks([first, second], "прапорщик таможка лес")).toEqual([first]);
    expect(searchTasks([first, second], "прапорщик", 0)).toEqual([]);
    expect(searchTasks([first, second], "ntvysq")).toEqual([first, second]);
    expect(searchTasks([first, second], "n\u0060vysq")).toEqual([first, second]);
    expect(searchTasks([first, second], "nfvj;rf", 1)).toEqual([first]);
    expect(searchTasks([{ ...first, trader: { name: "Миротворец" } }], "мирник")).toHaveLength(1);
  });

  it("не подменяет провал завершением или снятием активности и допускает явно перечисленные варианты", () => {
    const check = (status: string[], previous: "active" | "completed" | "locked") => {
      const task = { ...SAMPLE_TASKS[1], taskRequirements: [{ ...SAMPLE_TASKS[1].taskRequirements[0], status }] };
      const progress = setQuestStatus({
        playerLevel: 5, completedQuestIds: [], activeQuestIds: [], completedObjectiveIds: [],
        lockedOverrideIds: [], lastPveProfileId: null,
      }, "t1", previous);
      return computeQuestStatuses([task], progress).get("t2");
    };
    for (const previous of ["active", "completed", "locked"] as const) {
      expect(check(["failed"], previous)).toBe("locked");
    }
    expect(check(["complete", "failed"], "completed")).toBe("available");
    expect(check(["complete", "failed"], "active")).toBe("locked");
    expect(check(["failed", "active"], "active")).toBe("available");
    expect(check(["complete", "failed"], "locked")).toBe("locked");
    expect(check(["active", "complete"], "active")).toBe("available");
    expect(check(["complete", "active"], "active")).toBe("available");
    expect(check(["active"], "active")).toBe("available");
    expect(check(["active"], "completed")).toBe("locked");
    expect(check(["unknown"], "completed")).toBe("locked");
    expect(check(["active", "complete"], "completed")).toBe("available");
    expect(check([], "completed")).toBe("available");
    expect(check([], "active")).toBe("locked");
  });

  it("не завершает предшественника с единственным условием провала при ручном закрытии цепочки", () => {
    const task = { ...SAMPLE_TASKS[1], taskRequirements: [
      { ...SAMPLE_TASKS[1].taskRequirements[0], status: ["failed"] },
    ] };
    const result = completeWithPrerequisites(task.id, [SAMPLE_TASKS[0], task], {
      playerLevel: 5, completedQuestIds: [], activeQuestIds: ["t1"], completedObjectiveIds: [],
      lockedOverrideIds: [], lastPveProfileId: null,
    });
    expect(result.completedQuestIds).toEqual(["t2"]);
    expect(result.activeQuestIds).toEqual(["t1"]);
  });

  it("ручная сдача цепочки не превращает уже достаточный active или active-only в complete", () => {
    for (const status of [["active"], ["active", "complete"], ["failed", "active"]]) {
      const task = { ...SAMPLE_TASKS[1], taskRequirements: [{ ...SAMPLE_TASKS[1].taskRequirements[0], status }] };
      const live = {
        playerLevel: 5, completedQuestIds: [], activeQuestIds: ["t1"], completedObjectiveIds: [],
        lockedOverrideIds: [], lastPveProfileId: null,
      };
      const next = completeWithPrerequisites(task.id, [SAMPLE_TASKS[0], task], live);
      expect(next.completedQuestIds).toEqual(["t2"]);
      expect(next.activeQuestIds).toEqual(["t1"]);
      expect(live.completedQuestIds).toEqual([]);
    }
  });

  it("limits Spotlight matches in catalog order and refreshes text for a changed objective", () => {
    expect(searchTasks(SAMPLE_TASKS, "Прапор", 1)).toEqual([SAMPLE_TASKS[0]]);
    expect(searchTasks(SAMPLE_TASKS, "часы", 1)).toEqual([SAMPLE_TASKS[1]]);
    const updated = { ...SAMPLE_TASKS[1], objectives: [{ ...SAMPLE_TASKS[1].objectives[0], description: "Найти письмо" }] };
    expect(searchTasks([updated], "часы")).toEqual([]);
    expect(searchTasks([updated], "письмо", 1)).toEqual([updated]);
  });

  it("computes locked -> available -> active -> completed chain", () => {
    let progress: QuestProgress = {
      playerLevel: 1,
      activeQuestIds: ["t1"],
      completedQuestIds: [],
      completedObjectiveIds: [],
      lockedOverrideIds: [],
      lastPveProfileId: null,
    };

    let map = computeQuestStatuses(SAMPLE_TASKS, progress);
    expect(map.get("t1")).toBe("active");
    expect(map.get("t2")).toBe("locked");

    progress = { ...progress, playerLevel: 3 };
    progress = setQuestStatus(progress, "t1", "completed");
    map = computeQuestStatuses(SAMPLE_TASKS, progress);
    expect(map.get("t1")).toBe("completed");
    expect(map.get("t2")).toBe("available");
  });

  it("completes target quest together with all prerequisites", () => {
    const progress: QuestProgress = {
      playerLevel: 5,
      activeQuestIds: ["t1"],
      completedQuestIds: [],
      completedObjectiveIds: [],
      lockedOverrideIds: [],
      lastPveProfileId: null,
    };
    const next = completeWithPrerequisites("t2", SAMPLE_TASKS, progress);
    expect(next.completedQuestIds).toContain("t1");
    expect(next.completedQuestIds).toContain("t2");
    expect(next.activeQuestIds).toHaveLength(0);
  });

  it("searches across Russian quest names, objectives, traders, and keys", () => {
    expect(searchTasks(SAMPLE_TASKS, "техники")).toHaveLength(1);
    expect(searchTasks(SAMPLE_TASKS, "прапор")).toHaveLength(2);
    expect(searchTasks(SAMPLE_TASKS, "часы")).toHaveLength(1);
  });
});

it.each(["Закрыть небо","Навести мосты","Опасная дорога"])("цепочка %s сохраняет неизвестный исход", name => {
  const tasks = seed.tasks as unknown as typeof SAMPLE_TASKS;
  const target = tasks.find(t => t.name === name)!;
  const previous = target.taskRequirements[0];
  expect(previous.status).toEqual(["complete","failed"]);
  for (const activeQuestIds of [[],[target.id],[previous.task.id]]) {
    const next = completeWithPrerequisites(target.id,tasks,{playerLevel:50,activeQuestIds,
      completedQuestIds:[],completedObjectiveIds:[],lockedOverrideIds:[],lastPveProfileId:null});
    expect(next.completedQuestIds).toEqual([target.id]);
    expect(next.activeQuestIds).toEqual(activeQuestIds.filter(id => id !== target.id));
    expect(next.forkChoices).toBeUndefined();
  }
});
