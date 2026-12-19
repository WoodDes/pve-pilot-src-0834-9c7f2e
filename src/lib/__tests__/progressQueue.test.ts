import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProgressQueue } from "../progressQueue";
import {
  exportQuestProgress,
  importQuestProgress,
  readProgressFile,
  readQuestProgress,
  saveQuestProgress,
  takeQuestWarnings,
} from "../tauriBridge";

describe("progress export", () => {
  it("учитывает сохранение словаря OCR при выходе и отделяет его от экспорта квестов", async () => {
    const queue = new ProgressQueue();
    const save = queue.write(async () => { throw new Error("Ошибка словаря"); }, "ocr");
    const pending = queue.hasPendingWrites;
    await expect(save).rejects.toThrow("Ошибка словаря");
    expect(pending).toBe(true);
    expect(queue.hasPendingWrites).toBe(false);
    await expect(queue.exportJson(async () => "{}")).resolves.toBe("{}");
    await expect(queue.close(async () => {})).rejects.toThrow("Ошибка словаря");
  });

  it("reads the last clicked edit, even if another edit follows the export", async () => {
    const queue = new ProgressQueue();
    let level = 3;
    let release!: () => void;
    const delayed = new Promise<void>(resolve => { release = resolve; });
    const first = queue.write(async () => { await delayed; level = 12; });
    const second = queue.write(async () => { level = 13; });
    const read = vi.fn(async () => JSON.stringify({ playerLevel: level }));
    const snapshot = queue.exportJson(read);
    const later = queue.write(async () => { level = 14; });
    await Promise.resolve();
    expect(read).not.toHaveBeenCalled();
    release();
    expect(JSON.parse(await snapshot)).toEqual({ playerLevel: 13 });
    await Promise.all([first, second, later]);
    expect(level).toBe(14);
  });

  it("cancels the export on a failed save even if another queued edit succeeds", async () => {
    const queue = new ProgressQueue();
    const read = vi.fn(async () => "old JSON");
    const failed = queue.write(async () => { throw "Диск заполнен"; });
    const next = queue.write(async () => {});
    const exported = queue.exportJson(read);
    await expect(failed).rejects.toBe("Диск заполнен");
    await next;
    await expect(exported).rejects.toThrow("Диск заполнен");
    expect(read).not.toHaveBeenCalled();
    await queue.write(async () => {});
    await expect(queue.exportJson(async () => "saved")).resolves.toBe("saved");
  });

  it("reports read errors and permits a later export", async () => {
    const queue = new ProgressQueue();
    await expect(queue.exportJson(async () => { throw new Error("read failed"); }))
      .rejects.toThrow("read failed");
    await expect(queue.exportJson(async () => "retry")).resolves.toBe("retry");
  });

  it("blocks both requests when export was double-clicked during a rejected write", async () => {
    const queue = new ProgressQueue();
    const read = vi.fn(async () => "stale");
    const results = await Promise.allSettled([
      queue.write(async () => { throw new Error("locked"); }),
      queue.exportJson(read),
      queue.exportJson(read),
    ]);
    expect(results.map(r => r.status)).toEqual(["rejected", "rejected", "rejected"]);
    expect(read).not.toHaveBeenCalled();
  });
});

describe("browser progress storage", () => {
  beforeEach(() => vi.stubGlobal("window", { navigator: { locks: { request: async (_key: string, work: () => unknown) => work() } } }));
  afterEach(() => vi.unstubAllGlobals());

  it("checks import size before allocating text, including the boundary", async () => {
    const text = vi.fn(async () => "{}");
    await expect(readProgressFile({ size: 2097153, text })).rejects.toThrow("2 МиБ");
    expect(text).not.toHaveBeenCalled();
    await expect(readProgressFile({ size: 2097152, text })).resolves.toBe("{}");
  });

  it("keeps the browser snapshot on invalid input and accepts older progress", async () => {
    const setItem = vi.fn();
    vi.stubGlobal("localStorage", { setItem, getItem: () => null });
    await expect(importQuestProgress('{"playerLevel":9,"activeQuestIds":"a"}')).rejects.toThrow();
    expect(setItem).not.toHaveBeenCalled();
    await expect(importQuestProgress('{"playerLevel":9}')).resolves.toMatchObject({
      playerLevel: 9, activeQuestIds: [], completedObjectiveIds: [],
    });
  });

  it("reports quota errors instead of silently exporting an older snapshot", async () => {
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => { throw new Error("quota exceeded"); },
    });
    const queue = new ProgressQueue();
    const base = await readQuestProgress();
    const edit = queue.write(() => saveQuestProgress(base, { ...base, playerLevel: 12 }));
    const exported = queue.exportJson(exportQuestProgress);
    await expect(edit).rejects.toThrow("quota exceeded");
    await expect(exported).rejects.toThrow("quota exceeded");
    await expect(importQuestProgress(JSON.stringify(base))).rejects.toThrow("quota exceeded");
  });

  it("keeps offline startup independent of Tauri and rejects a malformed export", async () => {
    vi.stubGlobal("localStorage", { getItem: () => "{" });
    await expect(takeQuestWarnings()).resolves.toEqual([]);
    await expect(exportQuestProgress()).rejects.toThrow(SyntaxError);
  });
});
