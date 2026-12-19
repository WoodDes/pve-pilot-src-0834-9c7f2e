import { useEffect, useMemo, useState } from "react";
import type { CatalogTask, ItemStock, QuestProgress } from "../types/models";
import { collectorRunway, CRISIS, gunsmith } from "../lib/kappaRunway";
import { readItemStock, stockScope } from "../lib/tauriBridge";
interface Props { tasks: CatalogTask[]; progress: QuestProgress; levels?: Record<string, number> }
export default function KappaRunway({ tasks, progress, levels = {} }: Props) {
  const [scope] = useState(() => stockScope(progress));
  const [stock, setStock] = useState<ItemStock | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [fence, setFence] = useState(false);
  useEffect(() => {
    let open = true; setError(false); setStock(null);
    void readItemStock(scope).then(s => { if(open) setStock(s); }, () => { if(open) setError(true); });
    return () => { open = false; };
  }, [scope, attempt]);
  const rows = useMemo(() => collectorRunway(tasks, progress, stock), [tasks, progress, stock]);
  const done = new Set(progress.completedQuestIds);
  const ll = ["Прапор","Терапевт","Лыжник","Миротворец","Механик","Барахольщик","Егерь"];
  const status = (id:string) => done.has(id) ? "сдан" : tasks.some(t => t.id === id) ? "не отмечен" : "нет данных";
  return <section className="quest-advisor" aria-label="Витрина Коллекционера">
    <h2>Витрина Коллекционера</h2>
    <p>Только находки из рейда (FiR). Обычный запас не засчитывается. Альтернативы делят один запас; уже сданные цели его не расходуют.</p>
    {error && <p role="alert">Не удалось прочитать схрон. <button className="btn" onClick={() => setAttempt(a => a+1)}>Повторить</button></p>}
    {!rows?.length ? <p>В этом каталоге нет целей Коллекционера.</p> : <>
      <p>Найти в рейде и передать · Сдано {rows.filter(r=>r.done).length}/{rows.length} · Осталось {rows.filter(r=>!r.done).length}</p>
      <ul className="kappa-items">{rows.map(r=><li key={r.id}><span>{r.items.map(i=>i.name).join(" / ") || r.label}</span><small>{r.done?"Сдано":!stock?"Схрон неизвестен":r.owned+"/"+r.required+" FiR"}</small></li>)}</ul>
    </>}
    <h3>Путь к Каппе · ориентиры 1.0.1+</h3>
    <p>Это ориентир версии, а не проверка текущего допуска. Учитывайте свою фракцию. Отметки журнала не заменяют игровой профиль.</p>
    <p>Лояльность торговцев (LL4): {ll.map(n => n + " " + (levels[n] ? levels[n] + "/4" : "не указана")).join(" · ")}</p>
    <label><input type="checkbox" checked={fence} onChange={e => setFence(e.target.checked)} /> Скупщик: репутация +3 (проверено вручную на время открытия)</label>
    <p>«Доктор „Айболит“» (Crisis, ориентир 1.0.1+: ≈48 ур.; текущий каталог: {tasks.find(t => t.id === CRISIS)?.minPlayerLevel || "не указано"}) — {status(CRISIS)}</p>
    <details><summary>Оружейник 1–22 · историческая справка</summary><p>По выгрузке PvE от 18.12.2026 не входит в обязательные условия. Отметки ниже сохранены для ориентира.</p><ol>{gunsmith.map(id => <li key={id}>{tasks.find(t => t.id === id)?.name ?? "Нет в каталоге"} — {status(id)}</li>)}</ol></details>
  </section>;
}
