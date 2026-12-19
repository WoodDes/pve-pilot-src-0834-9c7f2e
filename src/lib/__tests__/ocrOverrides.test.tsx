import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CatalogMap, MarketItem, OcrOverride, OcrToastPayload } from "../../types/models";
import { OcrToastCard, newestToast } from "../../components/OcrToastApp";
import { OcrDictionaryForm } from "../../components/OcrDictionary";
import { matchExfilLinesTs } from "../exfilFilter";
import { editOcrOverrides } from "../ocrOverrides";
import { getOcrOverrides, saveOcrOverrides, simulateExfilOcr, getRecentOcr, listenRecentOcr } from "../tauriBridge";

const map: CatalogMap = {
  id: "m", normalizedName: "woods", name: "Лес", locks: [], spawns: [], bosses: [],
  extracts: [
    { id: "a", name: "Ворота", faction: "pmc" },
    { id: "b", name: "КПП Диких", nameEn: "Scav Checkpoint", faction: "scav" },
    { id: "c", name: "Раз два три четыре", faction: "pmc" },
  ],
  transits: [{ id: "t", description: "Завод" }],
};
const item: MarketItem = {
  id: "cable", name: "Кабель", shortName: "Каб.", enSlug: "cable", fleaPrice: 0,
  width: 1, height: 1, noFlea: false, pricePerSlot: 0, category: "",
};
const alias: OcrOverride = { kind: "extract", alias: "Ворота", targetId: "b", mapKey: "woods" };
const transition: OcrOverride = { kind: "transit", alias: "Зав0дик", targetId: "t", mapKey: "woods" };
const itemAlias: OcrOverride = { kind: "item", alias: "Kaбeль 1", targetId: "cable" };
const high = { level: "high", score: 1 } as const;

function memoryStorage() {
  const data = new Map<string, string>();
  const storage = {
    getItem: vi.fn((k: string) => data.get(k) ?? null),
    setItem: vi.fn((k: string, v: string) => { data.set(k, v); }),
    removeItem: vi.fn((k: string) => { data.delete(k); }),
  };
  vi.stubGlobal("localStorage", storage);
  let tail = Promise.resolve();
  const request = vi.fn((_name: string, work: () => unknown) => {
    const result = tail.then(work);
    tail = result.then(() => {}, () => {});
    return result;
  });
  vi.stubGlobal("window", { navigator: { locks: { request } } });
  return { data, storage, request };
}
afterEach(() => vi.unstubAllGlobals());

describe("Словарь OCR и контракт", () => {
  it("две вкладки добавляют разные правила, ручная правка и удаление сверяют исходное правило", async () => {
    const { request } = memoryStorage();
    await saveOcrOverrides([itemAlias]);
    const [first, second] = await Promise.all([getOcrOverrides(), getOcrOverrides()]);
    expect(first).toEqual([itemAlias]);
    expect(second).toEqual(first);
    await simulateExfilOcr(["КПП Духих"], "woods", map);
    const [line] = await getRecentOcr();
    const accepted = { ...alias, alias: line.alias, targetId: line.targetId! };
    const merged = await Promise.all([saveOcrOverrides([transition]), saveOcrOverrides([accepted])]);
    expect(await getOcrOverrides()).toEqual([itemAlias, transition, accepted]);
    expect(merged[1]).toEqual([itemAlias, transition, accepted]);
    expect((await getRecentOcr()).some(row => row.alias === line.alias)).toBe(false);
    const replacement = { ...itemAlias, targetId: "wire" };
    expect(await saveOcrOverrides([replacement], first)).toEqual([replacement, transition, accepted]);
    await expect(saveOcrOverrides([], second)).rejects.toThrow(/измен/);
    expect(await saveOcrOverrides([], [transition])).toEqual([replacement, accepted]);
    await expect(saveOcrOverrides([{ ...accepted, alias: "ВЫХОД01: КПП Духих" }])).rejects.toThrow(/уже есть/);
    expect(await getOcrOverrides()).toEqual([replacement, accepted]);
    expect(request.mock.calls.length).toBeGreaterThanOrEqual(7);
    expect(new Set(request.mock.calls.map(([key]) => key)).size).toBe(1);
    vi.stubGlobal("window", {});
    await expect(saveOcrOverrides([transition])).rejects.toThrow(/блокиров/);
  });

  it.each([
    ["ВЫХОД01: Выход Альфа", "Альфа", alias],
    ["ВЫХОД01: Переход на Зюзюню", "Зюзюню", transition],
  ] as const)("принимает %s без повторной очистки префикса, сохраняя другое правило", async (raw, short, target) => {
    memoryStorage();
    const other = { ...alias, alias: short, targetId: "a" };
    await saveOcrOverrides([other]);
    expect((await simulateExfilOcr([raw], "woods", map)).confidence).toBeNull();
    const [line] = await getRecentOcr();
    expect(line.alias).toBe(raw);
    const accepted = { ...target, alias: line.alias };
    await saveOcrOverrides([accepted]);
    expect(await getOcrOverrides()).toEqual([other, accepted]);
    expect((await getRecentOcr()).some(row => row.alias === raw)).toBe(false);
    expect(await simulateExfilOcr([raw], "woods", map)).toMatchObject({
      [target.kind === "extract" ? "extractIds" : "transitIds"]: [target.targetId], confidence: high,
    });
    expect((await simulateExfilOcr([short], "woods", map)).extractIds).toEqual(["a"]);
    expect((await getRecentOcr()).some(row => row.alias === raw)).toBe(false);
  });

  it("показывает предложение в один клик, разделяет одинаковые строки разных карт и отписывается", async () => {
    memoryStorage();
    const refresh = vi.fn();
    const off = await listenRecentOcr(refresh);
    await simulateExfilOcr(["КПП Духих", "Неизвестная точка"], "woods", map);
    await simulateExfilOcr(["Неизвестная точка"], "customs", { ...map, normalizedName: "customs" });
    off();
    await simulateExfilOcr(["Ещё один выход"], "woods", map);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(refresh.mock.calls).toEqual([[], []]);
    const recent = await getRecentOcr();
    expect(recent.filter(row => row.alias === "Неизвестная точка")).toHaveLength(2);
    const html = renderToStaticMarkup(<OcrDictionaryForm maps={[map]} items={[item]} recent={recent}
      rules={[]} busy={false} error="" onSave={async () => true} />);
    expect(html).toContain("Недавние строки OCR");
    expect(html).toContain("КПП Духих");
    expect(html).toContain("Принять");
    expect(html).toContain("Неизвестная точка");
  });
  it("хранит десять промахов в ОЗУ, учитывает отдельную низкую оценку и убирает только сохранённые", async () => {
    const { storage } = memoryStorage();
    for (let i = 0; i < 12; i++) await simulateExfilOcr(["Неведомая область " + i], "woods", map);
    await simulateExfilOcr(["FPS 92", "?", "Ворота", "КПП Духих", "Scav Checkpoint", "Неведомая область 10"], "woods", map);
    await simulateExfilOcr(["Пропуск"], "other", map);
    const recent = await getRecentOcr();
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(recent).toHaveLength(10);
    expect(recent[0]).toMatchObject({ alias: "Неведомая область 10", mapKey: "woods", targetId: null });
    expect(recent[1]).toMatchObject({ alias: "КПП Духих", kind: "extract", targetId: "b", mapKey: "woods" });
    expect(new Set(recent.map(r => r.alias)).size).toBe(10);
    expect(recent.at(-1)?.alias).toBe("Неведомая область 3");
    const rule = { ...alias, alias: "КПП Духих" };
    storage.setItem.mockImplementationOnce(() => { throw new Error("Нет места"); });
    await expect(saveOcrOverrides([rule])).rejects.toThrow();
    expect(await getRecentOcr()).toEqual(recent);
    await saveOcrOverrides([rule]);
    expect(await getRecentOcr()).toEqual(recent.filter(r => r.alias !== rule.alias));
  });
  it.each([null, 299, 0])("передаёт аргументы IPC, время %s и оценку отладки без потери точности", async raidSecondsLeft => {
    const lines = ["Ворота"];
    if (raidSecondsLeft !== null) lines.push(raidSecondsLeft === 0 ? "00:00" : "04:59");
    const confidence = { level: "medium", score: 5 / 6 };
    const invoke = vi.fn(async (name: string, _args: object) => name === "simulate_exfil_ocr"
      ? { matchedExtractIds: ["b"], matchedTransitIds: [], inferredSide: "scav", rawLines: lines, confidence, raidSecondsLeft }
      : [alias]);
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    expect(await getOcrOverrides()).toEqual([alias]);
    expect(await saveOcrOverrides([alias], [transition])).toEqual([alias]);
    expect(await simulateExfilOcr(lines, "woods", map)).toEqual({
      mapKey: "woods", extractIds: ["b"], transitIds: [], inferredSide: "scav", rawLines: lines, confidence, raidSecondsLeft,
    });
    expect(invoke.mock.calls.map(([name, args]) => [name, args])).toEqual([
      ["get_ocr_overrides", {}], ["save_ocr_overrides", { overrides: [alias], previous: [transition] }],
      ["simulate_exfil_ocr", { lines, mapKey: "woods", fallbackMap: map }],
    ]);
  });

  it("применяет изменения сразу, нормализует кириллицу и HUD, не переносит исправление на другую карту", async () => {
    memoryStorage();
    expect(await getOcrOverrides()).toEqual([]);
    await saveOcrOverrides([itemAlias, alias, transition]);
    expect(await getOcrOverrides()).toEqual([itemAlias, alias, transition]);
    const lines = ["ВЫХОД01 Bopoтa 10:12", "Переход на Зав0дик ???"];
    expect(await simulateExfilOcr(lines, "woods", map)).toMatchObject({
      extractIds: ["b"], transitIds: ["t"], inferredSide: "scav", confidence: high,
    });
    expect(await simulateExfilOcr(lines, "other", map)).toMatchObject({ extractIds: [], confidence: null });
    await saveOcrOverrides([], [itemAlias, alias, transition]);
    expect(await getOcrOverrides()).toEqual([]);
    expect((await simulateExfilOcr(lines, "woods", map)).extractIds).toEqual(["a"]);
    for (const rule of [{ ...alias, targetId: "deleted" }, { ...alias, mapKey: "shoreline" }]) {
      expect(matchExfilLinesTs(lines, map, [rule]).extractIds).toEqual(["a"]);
    }
  });

  it("проверяет нормализованные конфликты, размер, поля и отказ записи, сохраняет старый словарь", async () => {
    const { storage } = memoryStorage();
    await saveOcrOverrides([itemAlias]);
    for (const rules of [
      [alias, { ...transition, alias: "ВЫХОД02: Bopoта" }],
      [itemAlias, { ...itemAlias, alias: "кабель-1" }],
      [{ ...alias, alias: "!?!" }], [{ ...alias, targetId: " " }], [{ ...alias, mapKey: undefined }],
      [{ ...alias, alias: "Я".repeat(129) }],
      Array.from({ length: 501 }, (_, i) => ({ ...itemAlias, alias: "Товар " + i })),
      Array.from({ length: 500 }, (_, i) => ({
        ...alias, mapKey: "Я".repeat(128), targetId: "Ю".repeat(128), alias: "Э".repeat(120) + i,
      })),
    ]) await expect(saveOcrOverrides(rules)).rejects.toThrow();
    storage.setItem.mockImplementationOnce(() => { throw new Error("Недостаточно места"); });
    await expect(saveOcrOverrides([], [itemAlias])).rejects.toThrow(/места/);
    expect(await getOcrOverrides()).toEqual([itemAlias]);
    storage.getItem.mockImplementationOnce(() => { throw new Error("Доступ запрещён"); });
    await expect(getOcrOverrides()).rejects.toThrow(/запрещён/);
  });

  it("не затирает повреждённое браузерное значение без резервной копии", async () => {
    const { data } = memoryStorage();
    await saveOcrOverrides([alias]);
    const key = [...data.keys()][0];
    data.set(key, "{");
    expect(await getOcrOverrides()).toEqual([]);
    await saveOcrOverrides([itemAlias]);
    expect([...data].some(([name, value]) => name !== key && value === "{")).toBe(true);
    expect(await getOcrOverrides()).toEqual([itemAlias]);
  });

  it("готовит добавление, замену и удаление правила и показывает русскую ошибку сохранения", () => {
    const first = editOcrOverrides([], { previous: [], overrides: [itemAlias] });
    const next = editOcrOverrides(first, { previous: [itemAlias], overrides: [alias] });
    expect(first).toEqual([itemAlias]);
    expect(next).toEqual([alias]);
    expect(editOcrOverrides(next, { previous: [alias], overrides: [] })).toEqual([]);
    const html = renderToStaticMarkup(<OcrDictionaryForm maps={[map]} items={[item]}
      rules={next} busy={false} error="Не удалось сохранить" onSave={async () => false} />);
    for (const text of ["Добавить", "Изменить", "Удалить", "Не удалось сохранить", "Ворота", "КПП Диких"])
      expect(html).toContain(text);
  });
});

describe("Уверенность OCR", () => {
  it("берёт максимум для повторов каждого ID, затем минимальную оценку и учитывает перестановку слов", () => {
    expect(matchExfilLinesTs(["два раз четыре три"], map).confidence).toEqual(high);
    expect(matchExfilLinesTs(["Ворота", "КПП Дуких"], map).confidence).toEqual({ level: "medium", score: 7 / 8 });
    expect(matchExfilLinesTs(["КПП Дуких", "Scav Checkpoint"], map).confidence).toEqual(high);
    expect(matchExfilLinesTs(["КПП Духих"], map).confidence).toEqual({ level: "low", score: 0.75 });
    expect(matchExfilLinesTs(["FPS 92"], map).confidence).toBeNull();
    expect(matchExfilLinesTs(["Ворота"], {
      ...map, extracts: [{ id: "a", name: "Варота", faction: "pmc" }, { id: "b", name: "Вирота", faction: "scav" }],
    }).confidence).toBeNull();
  });

  it("не понижает новую оценку устаревшим nonce, показывает уровень и процент в карточке", () => {
    const payload: OcrToastPayload = {
      found: true, item, queryText: "Кабель", cursorX: 0, cursorY: 0, nonce: 2, confidence: high,
    };
    expect(newestToast(payload, { ...payload, nonce: 1, confidence: null })).toBe(payload);
    for (const [level, score, label] of [
      ["high", 0.97, "высокая"], ["medium", 0.85, "средняя"], ["low", 0.73, "низкая"],
    ] as const) {
      const html = renderToStaticMarkup(<OcrToastCard payload={{ ...payload, confidence: { level, score } }} />);
      expect(html.toLowerCase()).toContain(label);
      expect(html).toContain(Math.round(score * 100) + "%");
    }
    expect(renderToStaticMarkup(<OcrToastCard payload={{ ...payload, item: null, found: false, confidence: null }} />))
      .not.toContain("уверенность");
  });
});
