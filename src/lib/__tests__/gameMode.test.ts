import { afterEach, expect, it, vi } from "vitest";
import { gameModeActive } from "../gameMode";
import {
  getBootstrapState, getGameModeSignals, listenGameModeChanges, saveSettings,
  simulateLogLines, withSettingsDefaults,
} from "../tauriBridge";

afterEach(() => vi.unstubAllGlobals());

it("вычисляет режим из независимых условий и восстанавливает ручное предпочтение", () => {
  for (let mask = 0; mask < 32; mask++) {
    const [manual, autoMin, autoRaid, minimized, raidActive] = [1, 2, 4, 8, 16].map(bit => Boolean(mask & bit));
    const settings = withSettingsDefaults({
      gameModeEnabled: manual, autoGameModeOnMinimize: autoMin, autoGameModeOnRaid: autoRaid,
    });
    expect(gameModeActive(settings, { minimized, raidActive }))
      .toBe(manual || (autoMin && minimized) || (autoRaid && raidActive));
    expect(gameModeActive(settings, { minimized: false, raidActive: false })).toBe(manual);
  }
});

it("старые настройки выключены, браузер сохраняет только три предпочтения", async () => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => data.get(key), setItem: (k: string, v: string) => data.set(k, v) });
  const defaults = withSettingsDefaults({ mapMode: true });
  expect(defaults).toMatchObject({ gameModeEnabled: false, autoGameModeOnMinimize: false, autoGameModeOnRaid: false });
  const saved = { ...defaults, gameModeEnabled: true, autoGameModeOnMinimize: true, autoGameModeOnRaid: true };
  await saveSettings(saved);
  expect((await getBootstrapState()).settings).toEqual(saved);
  expect([...data.values()].join("")).not.toMatch(/raidActive|minimized/);
  expect(withSettingsDefaults({ gameModeEnabled: "true" as unknown as boolean }).gameModeEnabled).toBe(false);
});

it("браузер передаёт границы рейда и видимость без таймера и удаляет подписку", async () => {
  const doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("document", doc);
  const changed = vi.fn();
  const stop = await listenGameModeChanges(changed);
  expect(await getGameModeSignals()).toEqual({ minimized: false, raidActive: false });
  await simulateLogLines(["path:maps/bigmap.bundle"]);
  expect(await getGameModeSignals()).toEqual({ minimized: false, raidActive: true });
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  expect(await getGameModeSignals()).toEqual({ minimized: true, raidActive: true });
  await simulateLogLines(["/client/match/local/end"]);
  expect(await getGameModeSignals()).toEqual({ minimized: true, raidActive: false });
  stop();
  doc.dispatchEvent(new Event("visibilitychange"));
  expect(changed).toHaveBeenCalledTimes(3);
});

it("читает начальные признаки из Tauri независимо от имени папки логов и режима EFT", async () => {
  const invoke = vi.fn().mockResolvedValue({ minimized: false, raidActive: true });
  vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
  expect(await getGameModeSignals()).toEqual({ minimized: false, raidActive: true });
  expect(invoke.mock.calls[0][0]).toBe("get_game_mode_signals");
});
