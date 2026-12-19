/**
 * v0.6.3: Web Worker for the weapon auto-builder (DP/BnB can take up to ~0.5 s cold on the live
 * catalog — keeps the UI responsive). Pure computation on plain JSON; no Tauri / no I/O.
 *
 * Protocol (see autoBuildClient.ts):
 *   → { type: "init", catalogKey, catalog }          index the catalog once per catalog version
 *   → { type: "build", requestId, catalogKey, req }  run autoBuildWeaponDetailed
 *   ← { type: "result", requestId, result }
 *   ← { type: "error", requestId, message }
 */
import type { SolverCatalog } from "./autoBuildProtocol";
import {
  type AutoBuildRequest,
  type AutoBuildWorkerIn,
  type AutoBuildWorkerOut,
  runAutoBuildRequest,
} from "./autoBuildProtocol";
import { indexWeaponCatalog, type WeaponCatalogIndex } from "./weaponBuilder";

/**
 * Minimal typing of the dedicated worker scope. Deliberately NOT `/// <reference lib="webworker" />`:
 * tsconfig uses the DOM lib for the whole program and mixing both libs causes duplicate declarations.
 */
interface WorkerScope {
  postMessage(message: AutoBuildWorkerOut): void;
  onmessage: ((ev: MessageEvent<AutoBuildWorkerIn>) => void) | null;
}
const scope = self as unknown as WorkerScope;

let currentKey: string | null = null;
let currentIndex: WeaponCatalogIndex | null = null;

function post(msg: AutoBuildWorkerOut): void {
  scope.postMessage(msg);
}

function ensureIndex(catalogKey: string, catalog?: SolverCatalog): WeaponCatalogIndex | null {
  if (catalog) {
    currentIndex = indexWeaponCatalog(catalog);
    currentKey = catalogKey;
  }
  return currentKey === catalogKey ? currentIndex : null;
}

scope.onmessage = (ev: MessageEvent<AutoBuildWorkerIn>) => {
  const msg = ev.data;
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "init") {
    try {
      ensureIndex(msg.catalogKey, msg.catalog);
    } catch (e) {
      currentIndex = null;
      currentKey = null;
      post({ type: "error", requestId: -1, message: `init: ${String(e)}` });
    }
    return;
  }
  if (msg.type === "build") {
    const req: AutoBuildRequest = msg.req;
    try {
      const index = ensureIndex(msg.catalogKey);
      if (!index) {
        post({ type: "error", requestId: msg.requestId, message: "catalog not initialised in worker" });
        return;
      }
      post({ type: "result", requestId: msg.requestId, result: runAutoBuildRequest(index, req) });
    } catch (e) {
      post({ type: "error", requestId: msg.requestId, message: String(e) });
    }
  }
};
