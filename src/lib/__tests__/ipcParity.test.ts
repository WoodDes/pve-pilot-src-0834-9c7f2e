import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import app from "../../../src-tauri/src/lib.rs?raw";
import watcher from "../../../src-tauri/src/watcher_service.rs?raw";
import storage from "../../../src-tauri/crates/pilot-core/src/storage.rs?raw";
import catalog from "../../../src-tauri/crates/pilot-core/src/tarkov_api.rs?raw";
import models from "../../types/models.ts?raw";
import bridge from "../tauriBridge.ts?raw";
import toast from "../../components/OcrToastApp.tsx?raw";
import { getBootstrapState, withSettingsDefaults } from "../tauriBridge";

// The TypeScript parser handles nested result types, multiline calls and JSX.
function invokes(file: string, contents: string): string[] {
  const calls: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "invoke") {
      const command = node.arguments[0];
      if (!ts.isStringLiteral(command)) throw new Error("Нужен строковый идентификатор IPC");
      calls.push(command.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(ts.createSourceFile(file, contents, ts.ScriptTarget.Latest));
  return calls;
}

function rustFields(src: string, name: string) {
  const body = new RegExp('#\\[serde\\(rename_all = "camelCase"\\)\\]\\s*(?:pub )?struct ' +
    name + '\\s*\\{([\\s\\S]*?)\\n\\}').exec(src)?.[1];
  if (!body) throw new Error("Не найдена структура Rust " + name);
  const keys: string[] = [];
  let skip = false;
  for (const line of body.split("\n")) {
    if (/^\s*#\[serde\(skip(?:_serializing)?\)\]/.test(line)) skip = true;
    const field = /^\s*(?:pub )?(\w+)\s*:/.exec(line);
    if (!field) continue;
    if (!skip) keys.push(field[1].replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase()));
    skip = false;
  }
  return keys.sort();
}

const types = ts.createSourceFile("models.ts", models, ts.ScriptTarget.Latest);
function tsFields(name: string) {
  const model = types.statements.filter(ts.isInterfaceDeclaration).find(i => i.name.text === name);
  if (!model) throw new Error("Не найден интерфейс TS " + name);
  return model.members.map(field => field.name!.getText(types)).sort();
}

describe("паритет Tauri, TypeScript и браузера", () => {
  it("сопоставляет все команды обоих окон, включая отладочные", () => {
    const list = /\.invoke_handler\(\s*main_commands\(\s*tauri::generate_handler!\[([\s\S]*?)\]\s*\)\s*\)/.exec(app)![1];
    const debug = /#\[cfg\(debug_assertions\)\]\s*(\w+)/g;
    expect([...list.matchAll(debug)].map(match => match[1]).sort()).toEqual([
      "simulate_exfil_ocr", "simulate_log_lines", "simulate_screenshot",
    ]);
    const registered = list.replace(debug, "$1").split(",").map(s => s.trim()).filter(Boolean);
    const main = invokes("tauriBridge.ts", bridge);
    const popup = invokes("OcrToastApp.tsx", toast);
    expect(popup).toEqual(["get_ocr_toast_payload"]);
    expect(app).toMatch(/"ocr-toast"\s+if invoke.message.command\(\) == "get_ocr_toast_payload"/);
    expect(main).not.toContain("trigger_ocr_check");
    expect(registered.sort()).toEqual([...new Set([...main, ...popup]), "trigger_ocr_check"].sort());
  });

  it.each([
    ["BootstrapState", app], ["WatcherStatus", watcher], ["AppSettings", storage],
    ["MapLayerVisibility", storage], ["QuestProgress", storage], ["CatalogMap", catalog],
    ["BtrStop", catalog], ["BossSpawn", catalog], ["BossSpawnLocation", catalog],
    ["MapSpawn", catalog], ["ActiveExfilsPayload", watcher],
  ])("проверяет поля %s в обе стороны", (name, source) => {
    expect(tsFields(name)).toEqual(rustFields(source, name));
  });

  it("возвращает все поля главного окна со старым профилем и сохраняет явное выключение", async ({ onTestFinished }) => {
    const old = { mapLayers: { locks: false }, mapLayersScav: { btrStops: false } };
    vi.stubGlobal("localStorage", { getItem: (key: string) =>
      key === "tarkov_pve_pilot_settings" ? JSON.stringify(old) : null });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const boot = await getBootstrapState();
    expect(Object.keys(boot).sort()).toEqual(tsFields("BootstrapState"));
    expect(Object.keys(boot.watcherStatus).sort()).toEqual(tsFields("WatcherStatus"));
    expect(Object.keys(boot.settings).sort()).toEqual(tsFields("AppSettings"));
    for (const preset of [boot.settings.mapLayers, boot.settings.mapLayersScav]) {
      expect(Object.keys(preset).sort()).toEqual(tsFields("MapLayerVisibility"));
    }
    expect(boot.settings.mapLayers.btrStops).toBe(true);
    expect(boot.settings.mapLayers.locks).toBe(false);
    expect(boot.settings.mapLayersScav.btrStops).toBe(false);
    const defaults = withSettingsDefaults(null);
    expect(defaults.mapLayers.btrStops).toBe(true);
    expect(defaults.mapLayersScav.btrStops).toBe(true);
    expect(withSettingsDefaults({ mapLayers: { ...defaults.mapLayers, btrStops: false } }).mapLayers.btrStops).toBe(false);
    expect(boot.cachedMarket).toBeNull();
    expect((await getBootstrapState(true)).cachedMarket).toBeUndefined();
  });
});
