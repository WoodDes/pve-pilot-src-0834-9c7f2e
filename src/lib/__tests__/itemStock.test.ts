import { afterEach, describe, expect, it, vi } from "vitest";
import { ProgressQueue } from "../progressQueue";
import { ItemStockEditor, type StockView } from "../itemStockEditor";
import {
  exportQuestProgress, getBootstrapState, importQuestProgress, readItemStock, readNeededPreferences, saveNeededPreferences,
  listenWindowClose, saveItemCount, syncMarketPrices, windowClose,
} from "../tauriBridge";
import type { ItemCount, QuestProgress, StockScope } from "../../types/models";

const root: StockScope = { slot: null, legacyProfileId: null };
const first = { profileId: "aaaaaaaaaaaaaaaaaaaaaaaa", wipe: 20260101 };
const scope: StockScope = { slot: first, legacyProfileId: null };
const progress: QuestProgress = {
  playerLevel: 3, activeQuestIds: [], completedQuestIds: [], completedObjectiveIds: [],
  lockedOverrideIds: [], lastPveProfileId: null,
};
const count = { fir: 2, regular: 4 };

async function setPair(scope: StockScope, id: string, pair: ItemCount) {
  await saveItemCount(scope, id, "fir", pair.fir);
  return saveItemCount(scope, id, "regular", pair.regular);
}

function memoryStorage() {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => { data.set(key, value); }),
  };
  vi.stubGlobal("localStorage", storage);
  let tail = Promise.resolve();
  const request = vi.fn((_key: string, work: () => unknown) => {
    const result = tail.then(work);
    tail = result.then(() => {}, () => {});
    return result;
  });
  vi.stubGlobal("window", { navigator: { locks: { request } } });
  return { data, storage, request };
}
afterEach(() => { vi.unstubAllGlobals(); });

describe("Счётчики схрона", () => {
  it("согласует IPC уровней и альтернатив с Rust и перепроверяет владельца браузерного профиля", async () => {
    const { data } = memoryStorage();
    await saveNeededPreferences(root, { levels: { bench: 1 } });
    const oldWrite = saveNeededPreferences(root, { levels: { bench: 3 } });
    data.set("tarkov_pve_pilot_progress", JSON.stringify({ ...progress, profileSlot: first }));
    await expect(oldWrite).rejects.toThrow(/профиль/);
    expect((await readNeededPreferences(scope)).levels).toEqual({});
    const edit = { levels: { bench: 2 }, choices: {} };
    const invoke = vi.fn().mockResolvedValue(edit);
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    expect(await readNeededPreferences(scope)).toEqual(edit);
    await saveNeededPreferences(scope, { levels: edit.levels });
    expect(invoke.mock.calls.map(([name, args]) => [name, args])).toEqual([
      ["read_needed_preferences", { scope }], ["save_needed_preferences", { scope, edit }],
    ]);
  });
  it("сохраняет пресет одной записью, объединяет правки разных вкладок и изолирует владельца", async () => {
    const { storage, request, data } = memoryStorage();
    const key = JSON.stringify(["q", "a", "b"]);
    expect(await readNeededPreferences(root)).toEqual({ levels: {}, choices: {} });
    await Promise.all([
      saveNeededPreferences(root, { levels: { bench: 3, light: 1 } }),
      saveNeededPreferences(root, { choices: { [key]: "b" } }),
    ]);
    expect(storage.setItem).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenCalledTimes(2);
    expect(await readNeededPreferences(root)).toEqual({ levels: { bench: 3, light: 1 }, choices: { [key]: "b" } });
    await saveNeededPreferences(root, { levels: { bench: 0 }, choices: { [key]: "" } });
    expect(await readNeededPreferences(root)).toEqual({ levels: { light: 1 }, choices: {} });
    await expect(saveNeededPreferences(scope, { levels: { bench: 1 } })).rejects.toThrow();
    for (const level of [-1, 4, 1.2]) await expect(saveNeededPreferences(root, { levels: { bench: level } })).rejects.toThrow();
    const file = [...data.keys()][0];
    data.set(file, '{"levels":{"bench":4},"choices":{}}');
    await expect(saveNeededPreferences(root, { levels: { bench: 1 } })).rejects.toThrow();
    expect(data.get(file)).toContain('"bench":4');
  });
  it("два редактора меняют только своё поле и применяют ±1 к актуальному числу", async () => {
    const { request } = memoryStorage();
    const states: StockView[] = [];
    const one = new ItemStockEditor(root, new ProgressQueue(), vi.fn());
    const two = new ItemStockEditor(root, new ProgressQueue(), view => states.push(view));
    await Promise.all([one.load(), two.load()]);
    await one.change("a", "fir", 5);
    await two.change("a", "regular", 2);
    expect(await readItemStock(root)).toEqual({ a: { fir: 5, regular: 2 } });
    expect(states.at(-1)?.stock).toEqual({ a: { fir: 5, regular: 2 } });
    await one.change("a", "fir", 7);
    await two.change("a", "fir", "-1");
    expect(states.at(-1)?.stock).toEqual({ a: { fir: 6, regular: 2 } });
    await Promise.all([one.change("a", "fir", "+1"), two.change("a", "fir", "+1")]);
    expect(await readItemStock(root)).toEqual({ a: { fir: 8, regular: 2 } });
    expect(request).toHaveBeenCalledTimes(6);
    expect(new Set(request.mock.calls.map(([key]) => key)).size).toBe(1);
  });

  it("дожидается подтверждения двух +1 при штатном выходе даже после закрытия вкладки", async () => {
    let firstDone!: () => void;
    let secondDone!: () => void;
    const first = new Promise<void>(resolve => { firstDone = resolve; });
    const second = new Promise<void>(resolve => { secondDone = resolve; });
    const invoke = vi.fn().mockResolvedValueOnce({})
      .mockImplementationOnce(async () => { await first; return { fir: 1, regular: 0 }; })
      .mockImplementationOnce(async () => { await second; return { fir: 2, regular: 0 }; })
      .mockResolvedValue(undefined);
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    const queue = new ProgressQueue();
    const editor = new ItemStockEditor(root, queue, vi.fn());
    await editor.load();
    const one = editor.change("a", "fir", "+1");
    const two = editor.change("a", "fir", "+1");
    editor.close();
    await Promise.resolve();
    const exit = windowClose(queue);
    const duplicate = windowClose(queue);
    const commands = () => invoke.mock.calls.map(([command]) => command);
    expect(commands()).toEqual(["read_item_stock", "save_item_count"]);
    firstDone();
    await one;
    await vi.waitFor(() => expect(commands()).toEqual(["read_item_stock", "save_item_count", "save_item_count"]));
    secondDone();
    await Promise.all([two, exit, duplicate]);
    expect(commands()).toEqual(["read_item_stock", "save_item_count", "save_item_count", "window_close"]);
  });

  it("отменяет выход при ошибке сохранения, даже если следующая правка прошла", async () => {
    const invoke = vi.fn().mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error("Нет места")).mockResolvedValueOnce({ fir: 1, regular: 0 });
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    const queue = new ProgressQueue();
    const editor = new ItemStockEditor(root, queue, vi.fn());
    await editor.load();
    const edits = [editor.change("a", "fir", "+1"), editor.change("a", "fir", "+1")];
    editor.close();
    await expect(windowClose(queue)).rejects.toThrow(/Нет места/);
    await Promise.all(edits);
    expect(invoke.mock.calls.map(([command]) => command)).not.toContain("window_close");
    expect(invoke.mock.calls.at(-1)?.[0]).toBe("show_after_close_error");
    await windowClose(queue);
    expect(invoke.mock.calls.at(-1)?.[0]).toBe("window_close");
  });

  it("перехватывает запрос закрытия главного окна из трея и учитывает новую запись во время ожидания", async () => {
    const invoke = vi.fn().mockResolvedValue(1);
    let fire!: (event: { event: string; id: number }) => Promise<void>;
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {
      invoke, metadata: { currentWindow: { label: "main" } },
      transformCallback(handler: typeof fire) { fire = handler; return 1; },
    } });
    const queue = new ProgressQueue();
    let exit!: Promise<void>;
    await listenWindowClose(queue, () => { exit = windowClose(queue); });
    expect(invoke.mock.calls[0][1]).toMatchObject({
      target: { kind: "Window", label: "main" }, event: "tauri://close-requested",
    });
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    void queue.write(() => waiting);
    await fire({ event: "tauri://close-requested", id: 1 });
    expect(invoke).toHaveBeenCalledTimes(1);
    void queue.write(async () => { await invoke("поздняя_запись"); });
    release();
    await exit;
    expect(invoke.mock.calls.map(([command]) => command))
      .toEqual(["plugin:event|listen", "поздняя_запись", "window_close"]);
  });

  it("передаёт в IPC профиль, одно поле и правку, возвращает подтверждённую пару", async () => {
    const invoke = vi.fn().mockResolvedValueOnce({}).mockResolvedValue(count);
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    await readItemStock(scope);
    await expect(saveItemCount(root, "a", "regular", 4)).resolves.toEqual(count);
    await expect(saveItemCount(root, "a", "fir", "+1")).resolves.toEqual(count);
    expect(invoke.mock.calls).toEqual([
      ["read_item_stock", { scope }, undefined],
      ["save_item_count", { scope: root, itemId: "a", field: "regular", edit: 4 }, undefined],
      ["save_item_count", { scope: root, itemId: "a", field: "fir", edit: "+1" }, undefined],
    ]);
  });

  it("проверяет профиль уже под блокировкой и запрещает небезопасную запись без Web Locks", async () => {
    const { request, data, storage } = memoryStorage();
    request.mockImplementationOnce(async (_, work) => {
      data.set("tarkov_pve_pilot_progress", JSON.stringify({ ...progress, profileSlot: first }));
      return work();
    });
    await expect(saveItemCount(root, "a", "fir", 1)).rejects.toThrow(/профил/i);
    vi.stubGlobal("window", { navigator: {} });
    await expect(saveItemCount(scope, "a", "fir", 1)).rejects.toThrow(/блокиров/i);
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("предупреждает о закрытии браузерной вкладки только до завершения записи", async () => {
    const { request } = memoryStorage();
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    request.mockImplementationOnce(async (_, work) => { await waiting; return work(); });
    const events = new EventTarget();
    window.addEventListener = events.addEventListener.bind(events);
    window.removeEventListener = events.removeEventListener.bind(events);
    const queue = new ProgressQueue();
    const unlisten = await listenWindowClose(queue, vi.fn());
    const editor = new ItemStockEditor(root, queue, vi.fn());
    await editor.load();
    const writing = editor.change("a", "fir", "+1");
    const attempt = () => events.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(attempt()).toBe(false);
    release();
    await writing;
    expect(attempt()).toBe(true);
    unlisten();
  });

  it("ошибка схрона не мешает экспорту квестов, а удачная правка не скрывает ошибку журнала", async () => {
    const { storage } = memoryStorage();
    const queue = new ProgressQueue();
    const editor = new ItemStockEditor(root, queue, vi.fn());
    await editor.load();
    storage.setItem.mockImplementationOnce(() => { throw new Error("Нет места"); });
    await editor.change("a", "fir", "+1");
    await expect(queue.exportJson(exportQuestProgress)).resolves.not.toContain("itemStock");
    await expect(queue.write(async () => { throw new Error("Ошибка журнала"); })).rejects.toThrow();
    await editor.change("a", "regular", "+1");
    await expect(queue.exportJson(exportQuestProgress)).rejects.toThrow("Ошибка журнала");
  });

  it("держит разные слоты, вайпы и исходный профиль раздельно, отклоняет отставшую запись", async () => {
    const {data} = memoryStorage();
    const switchProfile = (p: QuestProgress) => data.set("tarkov_pve_pilot_progress", JSON.stringify(p));
    const named = { ...progress, profileSlot: first, lastPveProfileId: first.profileId };
    await setPair(root, "a", count);
    switchProfile(named);
    expect(await readItemStock(scope)).toEqual({});
    await setPair(scope, "b", count);
    const nextSlot = { ...first, wipe: 20260301 };
    switchProfile({ ...named, profileSlot: nextSlot });
    expect(await readItemStock({ ...scope, slot: nextSlot })).toEqual({});
    await expect(setPair(scope, "b", { fir: 5, regular: 3 })).rejects.toThrow(/профил/i);
    await expect(readItemStock(root)).rejects.toThrow(/профил/i);
    switchProfile(named);
    expect(await readItemStock(scope)).toEqual({ b: count });
    switchProfile(progress);
    expect(await readItemStock(root)).toEqual({ a: count });
  });

  it("оставляет в веб-превью последнюю цену после перезагрузки без сети", async () => {
    memoryStorage();
    const market = { updatedAt: "", source: "test", items: [{ id: "a", fleaPrice: 452 }] };
    const fetch = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => market })
      .mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetch);
    await expect(syncMarketPrices()).resolves.toEqual(market);
    expect((await getBootstrapState()).cachedMarket).toEqual(market);
    await expect(syncMarketPrices()).resolves.toEqual(market);
  });

  it("игнорирует чужие счётчики в импорте и разделяет владельцев исходного профиля", async () => {
    memoryStorage();
    const owner = { ...root, legacyProfileId: first.profileId };
    await setPair(root, "a", count);
    await importQuestProgress(JSON.stringify({
      ...progress, lastPveProfileId: first.profileId, itemStock: { a: count },
    }));
    expect(await readItemStock(owner)).toEqual({});
    await setPair(owner, "b", count);
    expect(await exportQuestProgress()).not.toContain("itemStock");
    await importQuestProgress(JSON.stringify({ ...progress, itemStock: { b: count } }));
    expect(await readItemStock(root)).toEqual({ a: count });
    await expect(setPair(owner, "b", count)).rejects.toThrow(/профил/i);
  });

  it("не затирает другие записи, удаляет нулевую пару и отклоняет неверный ввод и сбой localStorage", async () => {
    const { storage, data } = memoryStorage();
    await setPair(root, "a", count);
    await setPair(root, "b", count);
    await setPair(root, "b", { fir: 0, regular: 0 });
    for (const fir of [-1, 1.5, 2 ** 32, NaN]) {
      await expect(saveItemCount(root, "a", "fir", fir)).rejects.toThrow();
    }
    await expect(setPair(root, "", count)).rejects.toThrow();
    storage.setItem.mockImplementationOnce(() => { throw new Error("Нет места"); });
    await expect(setPair(root, "a", { fir: 0, regular: 1 })).rejects.toThrow("Нет места");
    expect(await readItemStock(root)).toEqual({ a: count });
    const [key] = data.keys();
    data.set(key, "{");
    await expect(setPair(root, "b", count)).rejects.toThrow();
    expect(data.get(key)).toBe("{");
  });

  it("отклоняет небезопасные ID предмета до IPC и до блокировки браузера", async () => {
    const invoke = vi.fn().mockResolvedValue(count);
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    const bad = [
      "", "   ", "__proto__", "prototype", "constructor", "a\u0000b", "a\nb", "a\rb",
      "\u007f", "a\u0085b", "a".repeat(129), "😀".repeat(129), "Я".repeat(129),
    ];
    for (const id of bad) {
      await expect(saveItemCount(root, id, "fir", 1)).rejects.toThrow("Некорректный предмет или счётчик");
    }
    expect(invoke).not.toHaveBeenCalled();
    for (const id of ["a".repeat(128), "😀".repeat(128), "Я".repeat(128)]) {
      await expect(saveItemCount(root, id, "fir", 1)).resolves.toEqual(count);
    }
    expect(invoke).toHaveBeenCalledTimes(3);

    const { storage, request, data } = memoryStorage();
    for (const id of bad) {
      await expect(saveItemCount(root, id, "fir", 1)).rejects.toThrow("Некорректный предмет или счётчик");
    }
    expect(request).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(data.size).toBe(0);
    await expect(saveItemCount(root, "😀".repeat(128), "fir", 1)).resolves.toEqual({ fir: 1, regular: 0 });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("чтение после повторного открытия ждёт очередь быстрых правок", async () => {
    memoryStorage();
    const queue = new ProgressQueue();
    const writes = [1, 2, 3].map(fir => queue.run(() => setPair(root, "a", { ...count, fir })));
    const read = queue.run(() => readItemStock(root));
    await Promise.all(writes);
    expect(await read).toEqual({ a: { ...count, fir: 3 } });
  });

  it("применяет быстрые ±1 к последнему числу и возвращает подтверждённую пару при сбое", async () => {
    const { storage } = memoryStorage();
    const states: StockView[] = [];
    const editor = new ItemStockEditor(root, new ProgressQueue(), state => states.push(state));
    await editor.load();
    await Promise.all([
      editor.change("a", "fir", 3), editor.change("a", "fir", "+1"),
      editor.change("a", "regular", 9), editor.change("a", "fir", "-1"),
    ]);
    expect(states.at(-1)).toMatchObject({ stock: { a: { fir: 3, regular: 9 } }, pending: 0 });
    storage.setItem.mockImplementationOnce(() => { throw new Error("Нет места"); });
    await Promise.all([editor.change("a", "regular", 12), editor.change("b", "fir", "+1")]);
    expect(states.at(-1)?.stock).toEqual({ a: { fir: 3, regular: 9 }, b: { fir: 1, regular: 0 } });
    expect(states.at(-1)?.error).toContain("Нет места");
    expect(await readItemStock(root)).toEqual(states.at(-1)?.stock);
  });

  it("не публикует ответ закрытого профиля после отложенного чтения", async () => {
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    const queue = new ProgressQueue();
    void queue.run(() => wait);
    const render = vi.fn();
    const editor = new ItemStockEditor(root, queue, render);
    memoryStorage();
    const load = editor.load();
    editor.close();
    render.mockClear();
    release();
    await load;
    expect(render).not.toHaveBeenCalled();
  });

  it("не запускает два чтения поверх правок при двойном нажатии «Повторить»", async () => {
    const invoke = vi.fn().mockRejectedValueOnce(new Error("Занято")).mockResolvedValue({});
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    const editor = new ItemStockEditor(root, new ProgressQueue(), vi.fn());
    await editor.load();
    await Promise.all([editor.load(), editor.load()]);
    await editor.change("a", "regular", "+1");
    expect(invoke.mock.calls.map(([command]) => command))
      .toEqual(["read_item_stock", "read_item_stock", "save_item_count"]);
  });
});
