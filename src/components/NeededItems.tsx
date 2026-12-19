import { Backpack, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ItemStockEditor, type StockView } from "../lib/itemStockEditor";
import { buildNeededItems, filterNeededItems, hideoutStations, type NeededFilters, type NeededRow } from "../lib/neededItems";
import type { ProgressQueue } from "../lib/progressQueue";
import { MAX_ITEM_COUNT, readNeededPreferences, saveNeededPreferences, stockScope } from "../lib/tauriBridge";
import type {
  CountEdit, ItemCount, ItemStock, MarketItem, NeededPreferences, QuestProgress, QuestStatus, TarkovCatalog,
} from "../types/models";
import "./NeededItems.css";

interface CatalogProps {
  catalog: TarkovCatalog;
  market: MarketItem[];
  statuses: ReadonlyMap<string, QuestStatus>;
}

type Edit = (id: string, field: keyof ItemCount, edit: CountEdit) => void;

const sourceLabels = { active: "Активный", available: "Доступный", module: "Убежище", craft: "Крафт" };
const filters = [
  ["firOnly", "Только FiR"],
  ["activeOnly", "Для активных квестов"],
  ["missingOnly", "Не хватает"],
] as const;

function amount({ fir, regular }: ItemCount) {
  return [fir && `${fir} FiR`, regular && `${regular} обычн.`].filter(Boolean).join(" + ");
}

function Counter({ row, field, onChange }: { row: NeededRow; field: keyof ItemCount; onChange: Edit }) {
  // Commit on Enter or blur, so a partial number cannot hide a filtered row.
  const [draft, setDraft] = useState<string | null>(null);
  const label = field === "fir" ? "FiR в схроне" : "Обычные в схроне";
  const value = row.stock[field];
  const edit = (next: CountEdit) => onChange(row.id, field, next);
  return (
    <div className="needed-counter">
      <span>{label}</span>
      <div>
        <button type="button" className="btn btn-sm" disabled={value === 0}
          aria-label={`Убавить 1 · ${label} · ${row.name}`} onClick={() => edit("-1")}>−1</button>
        <input className="input" type="number" min={0} max={MAX_ITEM_COUNT} step={1}
          aria-label={`${label} · ${row.name}`} value={draft ?? value}
          onFocus={e => e.currentTarget.select()}
          onChange={e => setDraft(e.currentTarget.value)}
          onBlur={e => {
            if (draft !== null && draft !== "" && e.currentTarget.validity.valid) edit(Number(draft));
            setDraft(null);
          }}
          onKeyDown={e => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") setDraft(null);
          }}
        />
        <button type="button" className="btn btn-sm" disabled={value === MAX_ITEM_COUNT}
          aria-label={`Добавить 1 · ${label} · ${row.name}`} onClick={() => edit("+1")}>+1</button>
      </div>
    </div>
  );
}

function ItemRow({ row, onChange }: { row: NeededRow; onChange: Edit }) {
  const gap = amount(row.missing);
  return (
    <article className="needed-row">
      <div className="needed-name">
        <strong>{row.name}</strong>
        <span title="Цена за единицу из кэша барахолки">
          {row.fleaPrice ? `≈ ${row.fleaPrice.toLocaleString("ru-RU")} ₽` : "Нет цены в кэше"}
        </span>
      </div>
      <div className="needed-total">
        <span>Нужно {amount(row.required)}</span>
        <strong className={gap ? "needed-gap" : "needed-ready"}>{gap ? `Не хватает ${gap}` : "Всё собрано"}</strong>
      </div>
      <Counter row={row} field="fir" onChange={onChange} />
      <Counter row={row} field="regular" onChange={onChange} />
      <ul className="needed-sources" aria-label="Квесты, модули и крафты">
        {row.sources.map((source, i) => (
          <li key={i} className={source.kind}>
            {sourceLabels[source.kind]} · {source.name} · {amount(source)}
          </li>
        ))}
      </ul>
    </article>
  );
}

interface PanelProps extends CatalogProps {
  completedIds: string[];
  stock: ItemStock;
  onChange: Edit;
  preferences?: NeededPreferences;
  onPreferences?: (patch: Partial<NeededPreferences>) => void;
}

const PAGE_SIZE = 36;
const LEVELS = [0, 1, 2, 3];
const EMPTY_PREFERENCES: NeededPreferences = { levels: {}, choices: {} };

export function NeededItemsPanel({ catalog, statuses, completedIds, market, stock, onChange,
  preferences = EMPTY_PREFERENCES, onPreferences }: PanelProps) {
  const [filter, setFilter] = useState<NeededFilters>({});
  const stations = useMemo(() => hideoutStations(catalog.hideout), [catalog.hideout]);
  const [craftId, setCraftId] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const result = useMemo(() => buildNeededItems(catalog, statuses, completedIds, market, stock,
    { ...preferences, craftId }), [catalog, statuses, completedIds, market, stock, preferences, craftId]);
  const rows = filterNeededItems(result.rows, filter);
  const updateFilter = (patch: NeededFilters) => {
    setFilter(previous => ({ ...previous, ...patch }));
    setLimit(PAGE_SIZE);
  };

  return (
    <>
      <div className="filters-bar needed-filters">
        <label className="needed-search">
          <Search size={15} />
          <input className="input" type="search" aria-label="Поиск предмета, квеста или модуля"
            placeholder="Предмет, квест или модуль" value={filter.query ?? ""}
            onChange={e => updateFilter({ query: e.target.value })} />
        </label>
        {filters.map(([key, label]) => (
          <label key={key}>
            <input type="checkbox" checked={filter[key] ?? false}
              onChange={e => updateFilter({ [key]: e.target.checked })} /> {label}
          </label>
        ))}
        <span>Показано {Math.min(limit, rows.length)} из {rows.length}</span>
      </div>
      {!!stations.length && (
        <details className="needed-alternatives">
          <summary>Построено в Убежище · {stations.filter(s => preferences.levels[s.id] > 0).length} из {stations.length}</summary>
          <div className="needed-choice">
            Для всех модулей
            {LEVELS.map(level => <button type="button" className="btn btn-sm" key={level} disabled={!onPreferences}
              onClick={() => onPreferences?.({ levels: Object.fromEntries(stations.map(s => [s.id, level])) })}>
              {level ? `Ур. ${level}` : "Сбросить"}
            </button>)}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 6 }}>
            {stations.map(({ id, name }) => <label key={id} className="needed-choice">
              {name}
              <select className="input" disabled={!onPreferences} value={preferences.levels[id] ?? 0}
                onChange={e => onPreferences?.({ levels: { [id]: Number(e.target.value) } })}>
                {LEVELS.map(level => <option value={level} key={level}>{level ? `Ур. ${level}` : "Нет"}</option>)}
              </select>
            </label>)}
          </div>
        </details>
      )}
      {!!catalog.crafts?.length && (
        <label className="needed-choice">
          Учесть один крафт
          <select className="input" value={craftId} onChange={e => setCraftId(e.target.value)}>
            <option value="">Без крафта</option>
            {catalog.crafts.map(recipe => <option key={recipe.id} value={recipe.id}>{recipe.name}</option>)}
          </select>
        </label>
      )}
      {!!result.choices.length && (
        <details className="needed-alternatives">
          <summary>Квесты с выбором предмета · {result.choices.length}</summary>
          {result.choices.map(({ key, task, items, count }) => (
            <label key={key} className="needed-choice">
              {task} · {count} шт.
              <select className="input" disabled={!onPreferences} value={preferences.choices[key] ?? ""}
                onChange={e => onPreferences?.({ choices: { [key]: e.target.value } })}>
                <option value="">Выберите предмет для учёта</option>
                {items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
          ))}
        </details>
      )}
      {(!!result.missingObjectives || !catalog.hideout?.length || !catalog.crafts?.length) && (
        <div className="needed-note">
          {!!result.missingObjectives && `Целей без ID предмета в кэше — ${result.missingObjectives}. Они пропущены. `}
          {!catalog.hideout?.length && "Нет данных модулей. "}
          {!catalog.crafts?.length && "Нет данных крафтов. "}
          При подключении к сети нажмите «Обновить всё» в настольном приложении.
        </div>
      )}
      {!rows.length && (
        <div role="status" className="panel-card">
          {result.rows.length ? "По этим условиям ничего не найдено." : "В доступных данных нет нужных предметов."}
        </div>
      )}
      <div className="needed-list">
        {rows.slice(0, limit).map(row => <ItemRow key={row.id} row={row} onChange={onChange} />)}
      </div>
      {limit < rows.length && (
        <button type="button" className="btn" onClick={() => setLimit(n => n + PAGE_SIZE)}>
          Показать ещё {Math.min(PAGE_SIZE, rows.length - limit)}
        </button>
      )}
    </>
  );
}

export function NeededItems({ progress, writes, ...catalogProps }: CatalogProps & {
  progress: QuestProgress; writes: ProgressQueue;
}) {
  // App keys this component by scope. Never reuse a draft or a pending read
  // across a change of profile, wipe, or owner of the legacy progress file.
  const [scope] = useState(() => stockScope(progress));
  const editor = useRef<ItemStockEditor | null>(null);
  const [view, setView] = useState<StockView>({ stock: null, pending: 0, error: "" });
  const [preferences, setPreferences] = useState<NeededPreferences>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const session = new ItemStockEditor(scope, writes, setView);
    editor.current = session;
    void session.load();
    void writes.run(() => readNeededPreferences(scope)).then(prefs => {
      if (active) setPreferences(prefs);
    }).catch(err => {
      if (active) setError("Не удалось прочитать уровни и альтернативы. " + String(err));
    });
    return () => { active = false; session.close(); };
  }, [scope, writes]);

  function changePreferences(patch: Partial<NeededPreferences>) {
    setSaving(true);
    setError("");
    void writes.write(() => saveNeededPreferences(scope, patch), "stock")
      .then(setPreferences).catch(err => setError("Изменения не сохранены. " + String(err)))
      .finally(() => setSaving(false));
  }

  return (
    <section className="page-container needed-page">
      <div className="page-header">
        <h1 className="page-title"><Backpack size={18} /> Нужные предметы</h1>
        <span role="status">
          {view.pending || saving ? "Сохраняем…" : scope.slot
            ? `Профиль …${scope.slot.profileId.slice(-6)} · вайп ${scope.slot.wipe}`
            : "Исходный профиль"}
        </span>
      </div>
      <div className="needed-note">
        Введите запасы отдельно. Сначала учитываются предметы, найденные в рейде (FiR).
        Их остаток покрывает обычные требования. Отметьте построенные уровни Убежища, чтобы исключить их из расчёта.
      </div>
      {view.error && <div role="alert" className="needed-gap">{view.error}
        {!view.stock && <button type="button" className="btn" onClick={() => void editor.current?.load()}>
          Повторить
        </button>}
      </div>}
      {error && <div role="alert" className="needed-gap">{error}</div>}
      {(!view.stock || !preferences) && !view.error && !error && <div role="status">Загрузка схрона…</div>}
      {view.stock && (preferences || error) && <NeededItemsPanel {...catalogProps} completedIds={progress.completedObjectiveIds}
        preferences={preferences} onPreferences={preferences && !saving ? changePreferences : undefined}
        stock={view.stock} onChange={(id, field, edit) => void editor.current?.change(id, field, edit)} />}
    </section>
  );
}
