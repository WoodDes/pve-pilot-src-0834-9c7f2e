import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_PROGRESS_SNAPSHOTS,
  createProgressSnapshot,
  importQuestProgress,
  listProgressSnapshots,
  restoreProgressSnapshot,
  saveQuestProgress,
} from "../tauriBridge";
import type { QuestProgress } from "../../types/models";

const PROGRESS_KEY = "tarkov_pve_pilot_progress";
const SNAPSHOTS_KEY = "tarkov_pve_pilot_progress_snapshots";

function memoryStorage() {
  const data = new Map<string, string>([[PROGRESS_KEY, JSON.stringify(progress(1))]]);
  return {
    data,
    getItem: vi.fn((key: string) => data.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { data.set(key, value); }),
    removeItem: vi.fn((key: string) => { data.delete(key); }),
  };
}

const progress = (level: number, active: string[] = [], completed: string[] = []): QuestProgress => ({
  playerLevel: level,
  activeQuestIds: active,
  completedQuestIds: completed,
  completedObjectiveIds: [],
  lockedOverrideIds: [],
  lastPveProfileId: null,
});

afterEach(() => { vi.unstubAllGlobals(); });

describe("progress snapshots bridge (Tauri)", () => {
  it("forwards snapshot commands and arguments to Tauri", async () => {
    const invoke = vi.fn(async (command: string, _args?: Record<string, unknown>) => {
      if (command === "list_progress_snapshots") return [];
      if (command === "create_progress_snapshot") {
        return { id: "s1", createdAt: "2026-01-01T00:00:00Z", playerLevel: 5, questCount: 2, reason: "Вручную" };
      }
      if (command === "restore_progress_snapshot") return progress(5);
      return null;
    });
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });

    expect(await listProgressSnapshots()).toEqual([]);
    await createProgressSnapshot();
    await createProgressSnapshot("Перед проверкой");
    await restoreProgressSnapshot("snap-1", true);
    await expect(restoreProgressSnapshot("snap-1", false)).resolves.toMatchObject({ playerLevel: 5 });

    expect(invoke.mock.calls.map(call => [call[0], call[1]])).toEqual([
      ["list_progress_snapshots", {}],
      ["create_progress_snapshot", { reason: null }],
      ["create_progress_snapshot", { reason: "Перед проверкой" }],
      ["restore_progress_snapshot", { snapshotId: "snap-1", confirmed: true }],
      ["restore_progress_snapshot", { snapshotId: "snap-1", confirmed: false }],
    ]);
  });
});

describe("progress snapshots browser fallback", () => {
  beforeEach(() => vi.stubGlobal("window", { navigator: { locks: { request: async (_key: string, work: () => unknown) => work() } } }));
  it("атомарная развилка: отказ снимка, независимая правка, повтор и восстановление", async () => {
    const storage = memoryStorage(); vi.stubGlobal("localStorage",storage);
    const base = progress(7); await saveQuestProgress(progress(1),base);
    const next = { ...base, forkChoices: {chemical4:"prapor"}, completedQuestIds:["chosen"] };
    const old = storage.setItem.getMockImplementation()!;
    storage.setItem.mockImplementation((key,value) => {
      if (key===SNAPSHOTS_KEY) throw Error("quota"); old(key,value);
    });
    await expect(saveQuestProgress(base,next)).rejects.toThrow("quota");
    expect(JSON.parse(storage.data.get(PROGRESS_KEY)!)).toEqual(base);
    storage.setItem.mockImplementation(old);
    const peer = {...base, completedObjectiveIds:["unrelated"]};
    await saveQuestProgress(base,peer);
    await expect(saveQuestProgress(base,next)).rejects.toThrow("изменился");
    expect(JSON.parse(storage.data.get(PROGRESS_KEY)!)).toEqual(peer);
    const chosen = {...next,completedObjectiveIds:["unrelated"]};
    await saveQuestProgress(peer,chosen); await saveQuestProgress(peer,chosen);
    const records = await listProgressSnapshots(); expect(records).toHaveLength(1);
    expect(await restoreProgressSnapshot(records[0].id,true)).toEqual(peer);
  });

  it("creates snapshots with metadata and lists newest first", async () => {
    const storage = memoryStorage();
    vi.stubGlobal("localStorage", storage);
    await saveQuestProgress(progress(1), progress(14, ["a", "b"], ["b", "c"]));

    const created = await createProgressSnapshot();
    expect(created.reason).toBe("Вручную");
    expect(created.playerLevel).toBe(14);
    expect(created.questCount).toBe(3);
    expect(Number.isNaN(Date.parse(created.createdAt))).toBe(false);

    const second = await createProgressSnapshot("  Перед рейдом  ");
    expect(second.reason).toBe("Перед рейдом");

    const list = await listProgressSnapshots();
    expect(list.map(s => s.id)).toEqual([second.id, created.id]);
    expect(list[0]).toMatchObject({ playerLevel: 14, questCount: 3, reason: "Перед рейдом" });
    expect(list[0]).not.toHaveProperty("progress");
  });

  it("keeps only the last ten snapshots", async () => {
    const storage = memoryStorage();
    vi.stubGlobal("localStorage", storage);
    for (let i = 1; i <= 12; i++) {
      await saveQuestProgress(progress(1), progress(i));
      await createProgressSnapshot(`Снимок ${i}`);
    }
    const list = await listProgressSnapshots();
    expect(list).toHaveLength(MAX_PROGRESS_SNAPSHOTS);
    expect(list.map(s => s.reason)).toEqual(
      Array.from({ length: MAX_PROGRESS_SNAPSHOTS }, (_, i) => `Снимок ${12 - i}`)
    );
    expect(JSON.parse(storage.data.get(SNAPSHOTS_KEY)!)).toHaveLength(MAX_PROGRESS_SNAPSHOTS);
  });

  it("requires confirmation and saves a pre-restore backup", async () => {
    const storage = memoryStorage();
    vi.stubGlobal("localStorage", storage);
    await saveQuestProgress(progress(1), progress(10, ["q1"]));
    const snap = await createProgressSnapshot("Точка");
    await saveQuestProgress(progress(10, ["q1"]), progress(30, [], ["q1", "q2"]));

    await expect(restoreProgressSnapshot(snap.id, false)).rejects.toThrow("Откат прогресса требует подтверждения");
    expect(JSON.parse(storage.data.get(PROGRESS_KEY)!)).toMatchObject({ playerLevel: 30 });
    expect(await listProgressSnapshots()).toHaveLength(1);

    const restored = await restoreProgressSnapshot(snap.id, true);
    expect(restored).toMatchObject({ playerLevel: 10, activeQuestIds: ["q1"], completedQuestIds: [] });
    expect(JSON.parse(storage.data.get(PROGRESS_KEY)!)).toMatchObject({
      playerLevel: 10, activeQuestIds: ["q1"], completedQuestIds: [],
    });
    const list = await listProgressSnapshots();
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ reason: "Перед откатом", playerLevel: 30, questCount: 2 });
    expect(list[1].id).toBe(snap.id);

    const back = await restoreProgressSnapshot(list[0].id, true);
    expect(back).toMatchObject({ playerLevel: 30, completedQuestIds: ["q1", "q2"] });
    await expect(restoreProgressSnapshot("missing", true)).rejects.toThrow("Снимок прогресса не найден");
  });

  it("restores the oldest snapshot even when the pre-restore backup evicts it", async () => {
    const storage = memoryStorage();
    vi.stubGlobal("localStorage", storage);
    for (let i = 1; i <= MAX_PROGRESS_SNAPSHOTS; i++) {
      await saveQuestProgress(progress(1), progress(i));
      await createProgressSnapshot(`Снимок ${i}`);
    }
    const before = await listProgressSnapshots();
    const oldest = before[before.length - 1];
    expect(oldest.reason).toBe("Снимок 1");

    const restored = await restoreProgressSnapshot(oldest.id, true);
    expect(restored.playerLevel).toBe(1);
    const after = await listProgressSnapshots();
    expect(after).toHaveLength(MAX_PROGRESS_SNAPSHOTS);
    expect(after[0]).toMatchObject({ reason: "Перед откатом", playerLevel: MAX_PROGRESS_SNAPSHOTS });
    expect(after.some(s => s.id === oldest.id)).toBe(false);
  });

  it("auto-snapshots before importing JSON and keeps progress on invalid imports", async () => {
    const storage = memoryStorage();
    vi.stubGlobal("localStorage", storage);
    await saveQuestProgress(progress(1), progress(22, ["old"]));

    await expect(importQuestProgress('{"playerLevel":9,"activeQuestIds":"a"}')).rejects.toThrow();
    expect(await listProgressSnapshots()).toHaveLength(0);
    expect(JSON.parse(storage.data.get(PROGRESS_KEY)!)).toMatchObject({ playerLevel: 22 });

    const imported = await importQuestProgress(JSON.stringify({ playerLevel: 9, activeQuestIds: ["new"] }));
    expect(imported).toMatchObject({ playerLevel: 9, activeQuestIds: ["new"] });
    const list = await listProgressSnapshots();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ reason: "Перед импортом JSON", playerLevel: 22, questCount: 1 });

    const restored = await restoreProgressSnapshot(list[0].id, true);
    expect(restored).toMatchObject({ playerLevel: 22, activeQuestIds: ["old"] });
  });

  it("imports an empty journal but refuses replacement if the current journal cannot be read", async () => {
    const storage = memoryStorage(); storage.data.delete(PROGRESS_KEY);
    vi.stubGlobal("localStorage", storage);
    await expect(importQuestProgress('{"playerLevel":9}')).resolves.toMatchObject({ playerLevel: 9 });
    expect(await listProgressSnapshots()).toHaveLength(0);

    vi.stubGlobal("localStorage", { setItem: vi.fn() });
    await expect(importQuestProgress('{"playerLevel":9}')).rejects.toThrow();
  });
});
