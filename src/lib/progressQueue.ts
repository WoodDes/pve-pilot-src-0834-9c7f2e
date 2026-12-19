/** Keep a JSON export behind edits already requested and ahead of later edits. */
export class ProgressQueue {
  private tail = Promise.resolve();
  private pending = { progress: 0, stock: 0, ocr: 0 };
  private pendingExports = 0;
  private failure: Error | null = null;
  private closeFailure: Error | null = null;
  private closing: Promise<void> | null = null;
  private finalizing = false;

  get hasPendingWrites() { return Object.values(this.pending).some(count => count > 0); }

  run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.tail.then(operation);
    // Keep the queue usable after a rejected operation. The caller still gets the error.
    this.tail = result.then(() => {}, () => {});
    return result;
  }

  write<T>(save: () => Promise<T>, target: "progress" | "stock" | "ocr" = "progress"): Promise<T> {
    if (this.finalizing) return Promise.reject(new Error("Приложение закрывается"));
    const first = this.pending[target]++ === 0;
    return this.run(async () => {
      try {
        const saved = await save();
        // A later delta in the same batch cannot repair an earlier rejected edit.
        if (first && target === "progress") this.failure = null;
        return saved;
      } catch (err) {
        this.closeFailure = err instanceof Error ? err : new Error(String(err));
        // Stock and OCR are outside the quest JSON. Their errors only affect shutdown.
        if (target === "progress") this.failure = this.closeFailure;
        throw err;
      } finally {
        this.pending[target]--;
      }
    });
  }

  close(finish: () => Promise<void>): Promise<void> {
    // Alt+F4, the tray and the title bar may request the same exit concurrently.
    return this.closing ??= this.drainAndClose(finish).catch(error => {
      this.closing = null;
      this.finalizing = false;
      throw error;
    });
  }

  private async drainAndClose(finish: () => Promise<void>) {
    let tail: Promise<void>;
    do {
      tail = this.tail;
      await tail;
    } while (tail !== this.tail);
    if (this.closeFailure) {
      const error = this.closeFailure;
      this.closeFailure = null;
      throw new Error(`Не все изменения удалось сохранить. ${error.message}`);
    }
    this.finalizing = true;
    await finish();
  }

  exportJson(read: () => Promise<string>): Promise<string> {
    this.pendingExports++;
    return this.run(() => {
      this.pendingExports--;
      if (this.failure) {
        const error = this.failure;
        // A double click must not let the next queued export read the stale file.
        if (this.pendingExports === 0) this.failure = null;
        throw new Error(`Изменения не сохранены. ${error.message}`);
      }
      return read();
    });
  }
}
