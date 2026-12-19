/**
 * v0.6.3: runs the auto-builder in a Web Worker with a synchronous fallback
 * (no `Worker` in the runtime, worker creation/initialisation error, crash or timeout).
 */
import type { WeaponCatalog } from "../types/models";
import {
  type AutoBuildRequest,
  type AutoBuildWorkerIn,
  type AutoBuildWorkerOut,
  runAutoBuildRequest, solverCatalog,
} from "./autoBuildProtocol";
import type { AutoBuildResult, WeaponCatalogIndex } from "./weaponBuilder";

export type AutoBuildEngineKind = "worker" | "sync";

export interface AutoBuildOutcome {
  result: AutoBuildResult;
  via: AutoBuildEngineKind;
  /** Wall time incl. message passing (ms). */
  wallMs: number;
}

export interface AutoBuildClientOptions {
  /** Force the synchronous path (tests / debugging). */
  forceSync?: boolean;
  /** Per-request worker timeout before falling back to the synchronous solver (ms). */
  timeoutMs?: number;
  idleMs?: number;
  /** Custom worker factory (tests). Return null to use the fallback. */
  createWorker?: () => Worker | null;
}

interface Pending {
  req: AutoBuildRequest;
  t0: number;
  resolve: (o: AutoBuildOutcome) => void;
  reject: (e: unknown) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

let clientSeq = 0;

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function defaultCreateWorker(): Worker | null {
  if (typeof Worker === "undefined") return null;
  try {
    return new Worker(new URL("./weaponBuilder.worker.ts", import.meta.url), {
      type: "module",
      name: "tpp-autobuild",
    });
  } catch {
    return null;
  }
}

export class AutoBuildClient {
  private worker: Worker | null = null;
  private readonly catalogKey: string;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private disposed = false;
  private readonly timeoutMs: number;

  private idleTimer?: ReturnType<typeof setTimeout>;
  private disabled: boolean;
  private readonly idleMs: number;
  private readonly createWorker: () => Worker | null;

  constructor(
    private readonly catalog: WeaponCatalog,
    private readonly syncIndex: WeaponCatalogIndex,
    options: AutoBuildClientOptions = {}
  ) {
    clientSeq += 1;
    this.catalogKey = `${clientSeq}:${catalog.updatedAt ?? ""}:${catalog.weapons.length}:${catalog.mods.length}`;
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.disabled = !!options.forceSync;
    this.idleMs = options.idleMs ?? 90_000;
    this.createWorker = options.createWorker ?? defaultCreateWorker;
  }

  private releaseWorker(): void {
    clearTimeout(this.idleTimer);
    const w = this.worker;
    this.worker = null;
    if (!w) return;
    w.onmessage = w.onerror = w.onmessageerror = null;
    try { w.terminate(); } catch { /* already gone */ }
  }

  private ensureWorker(): void {
    clearTimeout(this.idleTimer);
    if (this.disabled || this.worker || this.disposed) return;
    try {
      const w = this.createWorker();
      if (!w) { this.disabled = true; return; }
      this.worker = w;
      w.onmessage = ev => { if (this.worker === w) this.onMessage(ev.data); };
      w.onerror = ev => {
        if (this.worker !== w) return;
        ev.preventDefault?.();
        this.failWorker(`worker error: ${ev.message ?? "unknown"}`);
      };
      w.onmessageerror = () => { if (this.worker === w) this.failWorker("worker message error"); };
      const init: AutoBuildWorkerIn = { type: "init", catalogKey: this.catalogKey, catalog: solverCatalog(this.catalog) };
      w.postMessage(init);
    } catch (error) {
      this.failWorker(String(error));
    }
  }

  /** "worker" while the worker is healthy, otherwise "sync". */
  get engine(): AutoBuildEngineKind {
    return this.worker ? "worker" : "sync";
  }

  run(req: AutoBuildRequest): Promise<AutoBuildOutcome> {
    if (this.disposed) return Promise.reject(new Error("AutoBuildClient disposed"));
    const t0 = nowMs();
    // Supersede any in-flight requests: their late responses must be ignored and must not reset
    // the timeout or trigger redundant sync fallbacks for the newly issued request.
    if (this.pending.size > 0) {
      for (const prev of this.pending.values()) {
        if (prev.timer) clearTimeout(prev.timer);
        prev.timer = null;
        prev.reject(new Error("AutoBuildClient superseded"));
      }
      this.pending.clear();
      this.releaseWorker();
    }
    this.ensureWorker();
    if (!this.worker) return this.runSync(req, t0);
    const requestId = this.nextId++;
    return new Promise<AutoBuildOutcome>((resolve, reject) => {
      const p: Pending = { req, t0, resolve, reject, timer: null };
      p.timer = setTimeout(() => {
        // Ignore stale timer if this request was already superseded/completed.
        if (!this.pending.has(requestId)) return;
        // Too slow or hung → fall back for this and every later request.
        this.failWorker("worker timeout");
      }, this.timeoutMs);
      this.pending.set(requestId, p);
      try {
        const msg: AutoBuildWorkerIn = { type: "build", requestId, catalogKey: this.catalogKey, req };
        this.worker!.postMessage(msg);
      } catch (e) {
        this.failWorker(`postMessage: ${String(e)}`);
      }
    });
  }

  dispose(): void {
    this.disposed = true;
    for (const p of this.pending.values()) {
      if (p.timer) clearTimeout(p.timer);
      p.reject(new Error("AutoBuildClient disposed"));
    }
    this.pending.clear();
    this.releaseWorker();
  }

  private runSync(req: AutoBuildRequest, t0: number): Promise<AutoBuildOutcome> {
    // Yield one macrotask so the UI can paint the «Подбор…» state before the blocking solve.
    return new Promise<AutoBuildOutcome>((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        try {
          const result = runAutoBuildRequest(this.syncIndex, req);
          resolve({ result, via: "sync", wallMs: Math.round((nowMs() - t0) * 10) / 10 });
        } catch (e) {
          reject(e);
        }
      }, 0);
      this.pending.set(id, { req, t0, resolve, reject, timer });
    });
  }

  private onMessage(msg: AutoBuildWorkerOut): void {
    if (!msg || typeof msg !== "object") return;
    if (
      msg.type === "error" &&
      (msg.requestId < 0 || (typeof msg.message === "string" && msg.message.includes("catalog not initialised")))
    ) {
      this.failWorker(msg.message);
      return;
    }
    const p = this.pending.get(msg.requestId);
    if (!p) return;
    this.pending.delete(msg.requestId);
    this.idleTimer = setTimeout(() => this.releaseWorker(), this.idleMs);
    if (p.timer) clearTimeout(p.timer);
    if (msg.type === "result") {
      p.resolve({ result: msg.result, via: "worker", wallMs: Math.round((nowMs() - p.t0) * 10) / 10 });
    } else {
      // Solver error inside the worker → retry synchronously (same code path, same result).
      this.runSync(p.req, p.t0).then(p.resolve, p.reject);
    }
  }

  private failWorker(reason: string): void {
    console.warn("[AutoBuildClient] fallback to sync:", reason);
    this.disabled = true;
    this.releaseWorker();
    const entries = [...this.pending.entries()].sort((a, b) => a[0] - b[0]);
    this.pending.clear();
    if (entries.length === 0) return;
    // Only recompute the latest active request synchronously on the UI thread; supersede any older ones.
    const latest = entries[entries.length - 1][1];
    for (let i = 0; i < entries.length - 1; i++) {
      const stale = entries[i][1];
      if (stale.timer) clearTimeout(stale.timer);
      stale.reject(new Error("AutoBuildClient superseded"));
    }
    if (latest.timer) clearTimeout(latest.timer);
    this.runSync(latest.req, latest.t0).then(latest.resolve, latest.reject);
  }
}
