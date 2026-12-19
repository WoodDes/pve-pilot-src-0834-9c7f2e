import type { CountEdit, ItemCount, ItemStock, StockScope } from "../types/models";
import type { ProgressQueue } from "./progressQueue";
import { applyCountEdit, MAX_ITEM_COUNT, readItemStock, saveItemCount } from "./tauriBridge";

export interface StockView {
  stock: ItemStock | null;
  pending: number;
  error: string;
}

const empty: ItemCount = { fir: 0, regular: 0 };

/** One mounted profile view. Its writes outlive the tab and stay in the same
 * queue as profile switches and imports. Late results never reopen the view. */
export class ItemStockEditor {
  private closed = false;
  private loading = false;
  private saved = new Map<string, ItemCount>();
  private view: StockView = { stock: null, pending: 0, error: "" };

  constructor(
    private scope: StockScope,
    private queue: ProgressQueue,
    private render: (view: StockView) => void,
  ) {}

  close() { this.closed = true; }

  private update(change: Partial<StockView>) {
    this.view = { ...this.view, ...change };
    if (!this.closed) this.render(this.view);
  }

  async load() {
    if (this.closed || this.loading || this.view.stock) return;
    this.loading = true;
    this.update({ error: "" });
    try {
      const stock = await this.queue.run(() => readItemStock(this.scope));
      this.saved = new Map(Object.entries(stock));
      this.update({ stock, error: "" });
    } catch (error) {
      this.update({ error: `Не удалось прочитать схрон. ${String(error)}` });
    } finally {
      this.loading = false;
    }
  }

  async change(id: string, field: keyof ItemCount, edit: CountEdit) {
    const stock = this.view.stock;
    if (this.closed || !stock) return;
    if (typeof edit === "number" && (!Number.isInteger(edit) || edit < 0 || edit > MAX_ITEM_COUNT)) return;
    const previous = Object.hasOwn(stock, id) ? stock[id] : empty;
    const count = { ...previous, [field]: applyCountEdit(previous[field], edit) };
    this.update({ stock: { ...stock, [id]: count }, pending: this.view.pending + 1, error: "" });
    try {
      const saved = await this.queue.write(() => saveItemCount(this.scope, id, field, edit), "stock");
      this.saved.set(id, saved);
      const current = this.view.stock!;
      if (current[id] === count) this.update({ stock: { ...current, [id]: saved } });
    } catch (error) {
      // Roll back only if this pair is still visible. Preserve newer edits,
      // including those on other rows that have yet to reach the queue.
      const current = this.view.stock!;
      const restored = current[id] === count
        ? { ...current, [id]: this.saved.get(id) ?? empty } : current;
      this.update({ stock: restored, error: `Изменения схрона не сохранены. ${String(error)}` });
    } finally {
      this.update({ pending: this.view.pending - 1 });
    }
  }
}
