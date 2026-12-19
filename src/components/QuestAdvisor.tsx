import { useEffect, useMemo, useState } from "react";
import type { CatalogMap, CatalogTask, MarketItem, QuestProgress, QuestStatus } from "../types/models";
import { ItemStockEditor, type StockView } from "../lib/itemStockEditor";
import type { ProgressQueue } from "../lib/progressQueue";
import { prioritizeRaids, recommendRaids, type RaidPriority, type RaidRecommendation } from "../lib/questAdvisor";
import { stockScope } from "../lib/tauriBridge";

export interface AdvisorOptions {
  writes: ProgressQueue;
  market: MarketItem[];
  traderLevels?: Record<string, number>;
  onMap: (mapKey: string) => void;
}

interface Props extends AdvisorOptions {
  tasks: CatalogTask[];
  maps: CatalogMap[];
  statuses: ReadonlyMap<string, QuestStatus>;
  progress: QuestProgress;
}

// The journal keys this component by stockScopeKey. Cleanup invalidates late
// replies and a new profile starts with no stock until its own load completes.
export function QuestAdvisor({ tasks, maps, statuses, progress, market, writes, traderLevels, onMap }: Props) {
  const [scope] = useState(() => stockScope(progress));
  const [view, setView] = useState<StockView>({ stock: null, pending: 0, error: "" });
  const [attempt, setAttempt] = useState(0);
  const [priority, setPriority] = useState<RaidPriority>("all");
  useEffect(() => {
    const editor = new ItemStockEditor(scope, writes, setView);
    void editor.load();
    return () => editor.close();
  }, [scope, writes, attempt]);
  const baseRaids = useMemo(() => {
    const keys = new Set(maps.map(m => m.normalizedName));
    return recommendRaids(tasks, statuses, progress, view.stock, market, traderLevels)
      .filter(raid => keys.has(raid.mapKey));
  }, [tasks, maps, statuses, progress, view.stock, market, traderLevels]);
  const raids = useMemo(() => prioritizeRaids(baseRaids, priority), [baseRaids, priority]);
  const best = raids[0];

  return (
    <section className="quest-advisor" aria-label="Советник квестов">
      <div className="advisor-priority">
        <label>
          Приоритет{" "}
          <select aria-label="Приоритет Советника" className="select-map" value={priority}
            onChange={e => setPriority(e.target.value as RaidPriority)}>
            <option value="all">Все</option>
            <option value="kappa">Каппа</option>
            <option value="lightkeeper">Смотритель</option>
          </select>
        </label>
        {best && <button type="button" className="btn btn-sm" onClick={() => onMap(best.mapKey)}>На карту рейда</button>}
      </div>
      <details>
        <summary>
          Следующий рейд{best && <> · <strong>{best.mapName}</strong> · целей {best.objectives} · квестов {best.tasks.length}
            {best.requiredKeys.length > 0 && ` · ключей ${best.requiredKeys.length}`}
            {priority !== "all" && !best.priorityGoals[priority] && " · Нет отмеченных целей, показаны все"}
          </>}
        </summary>
        <QuestRecommendations raids={raids} onMap={onMap} />
      </details>
      {view.error && <div role="alert">
        {view.error} Рекомендации без учёта схрона.{" "}
        <button className="btn" type="button" onClick={() => setAttempt(a => a + 1)}>Повторить</button>
      </div>}
      {!view.error && !view.stock && <span role="status">Читаем схрон…</span>}
    </section>
  );
}

export function QuestRecommendations({ raids, onMap }: {
  raids: RaidRecommendation[];
  onMap: AdvisorOptions["onMap"];
}) {
  if (!raids.length) return <p>Нет открытых обязательных целей с известной картой.</p>;
  return <div className="quest-suggestions">
    {raids.slice(0, 3).map(raid => (
      <article key={raid.mapKey}>
        <button type="button" className="btn" onClick={() => onMap(raid.mapKey)}>
          На карту · {raid.mapName}
        </button>
        <p><strong>Почему сейчас</strong> — {raid.reason}</p>
        {raid.requiredKeys.length > 0 && <p><strong>Нужные ключи</strong> — {raid.requiredKeys.join(", ")}</p>}
        <ul>
          {raid.tasks.map(task => <li key={task.id}>
            {task.name}{task.status === "available" && <em> · Сначала принять</em>}
          </li>)}
        </ul>
      </article>
    ))}
  </div>;
}
