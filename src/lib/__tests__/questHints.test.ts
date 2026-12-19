import { afterEach, describe, expect, it, vi } from "vitest";
import type { CatalogTask, QuestHint } from "../../types/models";
import {
  clearMapHints,
  EMPTY_MAP_HINTS,
  getLoadedMapHints,
  hintForPin,
  loadMapHints,
  parseHintsPack,
  sliceHintsForMap,
} from "../questHints";
import { hintChipHtml, hintDetailsHtml, isCriticalHint, safeExternalUrl } from "../mapLabels";

const WOODS = { id: "woods", name: "Лес", normalizedName: "woods" };
const CUSTOMS = { id: "customs", name: "Таможня", normalizedName: "customs" };

const hint = (badge: string, patch: Partial<QuestHint> = {}): QuestHint => ({
  badge,
  bullets: ["Строка подсказки"],
  tags: ["collect"],
  sourceUrls: ["https://example.test/quest"],
  confidence: "high",
  ...patch,
});

const TASKS: CatalogTask[] = [
  {
    id: "task-woods",
    name: "Лесной",
    trader: { name: "Прапор" },
    map: WOODS,
    minPlayerLevel: 1,
    kappaRequired: false,
    taskRequirements: [],
    objectives: [{ id: "obj-woods", type: "visit", description: "Лес", optional: false, maps: [WOODS] }],
  },
  {
    id: "task-customs",
    name: "Таможенный",
    trader: { name: "Прапор" },
    map: CUSTOMS,
    minPlayerLevel: 1,
    kappaRequired: false,
    taskRequirements: [],
    objectives: [{ id: "obj-customs", type: "visit", description: "Таможня", optional: false, maps: [CUSTOMS] }],
  },
  {
    id: "task-both",
    name: "Мультикарта",
    trader: { name: "Прапор" },
    map: null,
    minPlayerLevel: 1,
    kappaRequired: false,
    taskRequirements: [],
    objectives: [
      { id: "obj-woods-2", type: "visit", description: "Лес", optional: false, maps: [WOODS] },
      { id: "obj-customs-2", type: "visit", description: "Таможня", optional: false, maps: [CUSTOMS] },
    ],
  },
];

const PACK = {
  version: "1.0.0",
  patch: "1.3.5.1.49322",
  byTaskId: {
    "task-woods": hint("Лес: задача"),
    "task-customs": hint("Таможня: задача"),
    "task-both": hint("Обе: задача"),
  },
  byObjectiveId: {
    "obj-woods": hint("Лес: пин"),
    "obj-customs": hint("Таможня: пин"),
    "obj-woods-2": hint("Обе: Лес"),
    "obj-customs-2": hint("Обе: Таможня"),
  },
};

afterEach(() => {
  clearMapHints();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("questHints", () => {
  it("ставит подсказку подзадачи выше подсказки квеста и не читает ключи прототипа", () => {
    const slice = sliceHintsForMap(PACK, "woods", TASKS);
    expect(Object.keys(slice.byTaskId).sort()).toEqual(["task-both", "task-woods"]);
    expect(Object.keys(slice.byObjectiveId).sort()).toEqual(["obj-woods", "obj-woods-2"]);
    expect(slice.byObjectiveId["obj-customs"]).toBeUndefined();
    expect(hintForPin(slice, "task-woods", "obj-woods")?.badge).toBe("Лес: пин");
    expect(hintForPin(slice, "task-woods", "obj-missing")?.badge).toBe("Лес: задача");
    expect(hintForPin(slice, "task-missing", "obj-missing")).toBeUndefined();
    expect(hintForPin(slice, "constructor", "toString")).toBeUndefined();
    expect(hintForPin(null, "task-woods", "obj-woods")).toBeUndefined();
  });

  it("лениво загружает пак, кэширует срез карты и очищает его по требованию", async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => PACK });
    vi.stubGlobal("fetch", fetch);
    expect(getLoadedMapHints()).toBeNull();
    expect(fetch).not.toHaveBeenCalled();

    const first = await loadMapHints("woods", TASKS);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(first).not.toBe(EMPTY_MAP_HINTS);
    expect(Object.keys(first.byObjectiveId).sort()).toEqual(["obj-woods", "obj-woods-2"]);
    expect(getLoadedMapHints()).toBe(first);
    expect(await loadMapHints("woods", TASKS)).toBe(first);
    expect(fetch).toHaveBeenCalledTimes(1);

    clearMapHints();
    expect(getLoadedMapHints()).toBeNull();
    const reloaded = await loadMapHints("woods", TASKS);
    expect(reloaded).not.toBe(first);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("тихо предупреждает и возвращает пустой срез при ошибке сети или формата", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect(await loadMapHints("woods", TASKS)).toBe(EMPTY_MAP_HINTS);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500 }));
    expect(await loadMapHints("woods", TASKS)).toBe(EMPTY_MAP_HINTS);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ version: "1.0.0" }) }));
    expect(await loadMapHints("woods", TASKS)).toBe(EMPTY_MAP_HINTS);
    expect(parseHintsPack(null)).toBeNull();
    expect(getLoadedMapHints()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(3);
  });

  it("отбрасывает записи с невалидными полями и не-https ссылками", () => {
    const slice = sliceHintsForMap({
      byTaskId: {
        "task-woods": hint("Плохая ссылка", { sourceUrls: ["http://insecure.test/x"] }),
      },
      byObjectiveId: {
        "obj-woods": hint("Пустые строки", { bullets: [] }),
      },
    }, "woods", TASKS);
    expect(slice.byTaskId).toEqual({});
    expect(slice.byObjectiveId).toEqual({});
  });

  it("экранирует HTML подсказок, открывает критичные теги и пропускает только https", () => {
    const nasty = hint('<img src=x onerror="alert(1)">', {
      bullets: ['<script>alert("x")</script>', "Обычная строка"],
      tags: ["fork_warning", "btr"],
      sourceUrls: ["javascript:alert(1)", "http://insecure.test/x", "https://example.test/a?b=1&c=2"],
    });
    const chip = hintChipHtml(nasty);
    expect(chip).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(chip).not.toContain("<img");
    expect(chip).toContain('data-tag="fork_warning"');

    const details = hintDetailsHtml(nasty);
    expect(details).toContain('<details class="quest-hint-details" data-tag="fork_warning" open>');
    expect(details).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(details).not.toContain("<script>");
    expect(details).not.toContain("javascript:");
    expect(details).not.toContain("http://insecure");
    expect(details).toContain('data-url="https://example.test/a?b=1&amp;c=2"');
    expect(details).toContain(">Источник</button>");

    const calm = hint("Спокойно", { tags: ["collect"], sourceUrls: [] });
    const calmHtml = hintDetailsHtml(calm);
    expect(calmHtml).not.toMatch(/<details[^>]* open>/);
    expect(calmHtml).not.toContain("quest-hint-src");
    expect(isCriticalHint(calm)).toBe(false);
    for (const tag of ["btr", "transit", "fork_warning", "sniper_mines", "night", "power", "one_raid", "survive_same_raid"]) {
      expect(isCriticalHint({ tags: [tag] })).toBe(true);
    }
    expect(safeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(safeExternalUrl("http://example.test")).toBeNull();
    expect(safeExternalUrl("https://example.test/x")).toBe("https://example.test/x");
    expect(safeExternalUrl("  HTTPS://Example.test/x ")).toBe("https://example.test/x");
  });
});
