import { annotateRaid } from "../lib/tauriBridge";
import { eveningRecap } from "../lib/raidRecap";
import { plural } from "../lib/plural";
import type { StockScope } from "../types/models";
import { History, RefreshCw } from "lucide-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { memo, useMemo, useRef, useState } from "react";
import {
  ALL_RAIDS,
  formatRaidDuration,
  formatRaidTime,
  raidMapKeys,
  raidMapLabel,
  raidOutcomeLabel,
  raidOutcomeTone,
  raidSideLabel,
  raidsForMap,
  summarizeRaids,
} from "../lib/raidHistory";
import type { CatalogMap, CatalogTask, RaidRecord } from "../types/models";

interface RaidHistoryProps {
  records: RaidRecord[];
  maps: CatalogMap[];
  tasks: CatalogTask[];
  loading?: boolean;
  onRefresh?: () => void;
  scope?: StockScope;
}

const QuestGroup = memo(function QuestGroup({
  label,
  ids,
  tone,
  names,
}: {
  label: string;
  ids: string[];
  tone: "ok" | "warn" | "danger";
  names: Map<string, string>;
}) {
  if (!ids.length) return null;
  const all = ids.map(id => names.get(id) ?? id);
  const shown = all.slice(0, 2).join(", ");
  const rest = all.length - 2;
  return (
    <span className={`raid-quests ${tone}`} title={all.join("\n")}>
      {label}: {shown}
      {rest > 0 ? ` +${rest}` : ""}
    </span>
  );
});

const RaidRow = memo(function RaidRow({
  record,
  onEdit,
  mapLabel,
  names,
}: {
  record: RaidRecord;
  onEdit:(r:RaidRecord)=>void;
  mapLabel: string;
  names: Map<string, string>;
}) {
  const tone = raidOutcomeTone(record.outcome);
  return (
    <article className={`raid-card ${tone}`}>
      <div className="raid-card-head">
        <span className={`raid-outcome ${tone}`}>{raidOutcomeLabel(record.outcome)}</span>
        <strong className="raid-map">{mapLabel}</strong>
        <span className={`raid-side ${record.side}`}>{raidSideLabel(record.side)}</span>
        <span className="raid-time">
          {formatRaidTime(record.startedAt)} · {formatRaidDuration(record.durationSecs)}
        </span>
        {record.endReason && (
          <span className="raid-end-reason" title="Причина завершения из логов">
            {record.endReason}
          </span>
        )}
      </div>
      <div className="raid-annotation">{record.note&&<span>{record.note}</span>} {record.tags?.map(t=><small key={t}>#{t} </small>)}<button className="btn btn-sm" onClick={()=>onEdit(record)}>Заметка и теги</button></div>
      {(record.questsCompleted.length > 0 ||
        record.questsStarted.length > 0 ||
        record.questsFailed.length > 0) && (
        <div className="raid-card-quests">
          <QuestGroup label="Сдано" ids={record.questsCompleted} tone="ok" names={names} />
          <QuestGroup label="Начато" ids={record.questsStarted} tone="warn" names={names} />
          <QuestGroup label="Провалено" ids={record.questsFailed} tone="danger" names={names} />
        </div>
      )}
    </article>
  );
});

export function RaidHistory({ records, maps, tasks, loading = false, onRefresh, scope }: RaidHistoryProps) {
  const [editing,edit]=useState<{row:RaidRecord;owner:StockScope}|null>(null),[note,setNote]=useState(""),[tags,setTags]=useState(""),[err,setErr]=useState(""),[busy,setBusy]=useState(false);
  const recap=useMemo(()=>eveningRecap(records),[records]);
  const openEdit=(r:RaidRecord)=>{if(!scope)return;edit({row:r,owner:scope});setNote(r.note??"");setTags((r.tags??[]).join(", "));setErr("")};
  const [mapFilter, setMapFilter] = useState<string>(ALL_RAIDS);
  const mapKeys = useMemo(() => raidMapKeys(records), [records]);
  // A profile switch or rotation may remove the selected map from the list.
  const activeFilter = mapFilter === ALL_RAIDS || mapKeys.includes(mapFilter) ? mapFilter : ALL_RAIDS;
  const filtered = useMemo(() => raidsForMap(records, activeFilter), [records, activeFilter]);
  const stats = useMemo(() => summarizeRaids(filtered), [filtered]);
  const questNames = useMemo(() => new Map(tasks.map(task => [task.id, task.name])), [tasks]);
  const labelFor = useMemo(
    () => (key: string) => raidMapLabel(key, maps),
    [maps]
  );

  const viewport = useRef<HTMLDivElement>(null);
  const list = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => viewport.current,
    getItemKey: index => filtered[index].id,
    estimateSize: () => 96,
    overscan: 6,
  });

  return (
    <div className="page-container raid-history-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">
            <History size={18} style={{ verticalAlign: "-3px", marginRight: 6 }} />
            История рейдов
          </h1>
          <div className="raid-subtitle">
            Локальные записи по логам EFT · хранится до 100 последних рейдов в профиле
          </div>
        </div>
        {onRefresh && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={loading}
            onClick={onRefresh}
            title="Перечитать историю из файла профиля"
          >
            <RefreshCw size={13} className={loading ? "spin" : ""} />
            {loading ? "Загрузка..." : "Обновить"}
          </button>
        )}
      </div>

      <section className="panel-card" aria-label="Итоги вечера"><strong>Итоги вечера</strong><p>Сегодня: {recap.raids} {plural(recap.raids,["рейд","рейда","рейдов"])} · {formatRaidDuration(recap.seconds)} · сдано квестов: {recap.completedQuests} · карт: {recap.maps}</p></section>
      {editing&&<form className="panel-card" onSubmit={async e=>{e.preventDefault();if(busy)return;setBusy(true);try{await annotateRaid(editing.owner,editing.row.id,note,[...new Set(tags.split(",").map(t=>t.trim()).filter(Boolean))]);edit(null);onRefresh?.()}catch(e){setErr(String(e))}finally{setBusy(false)}}}><label>Заметка к рейду <textarea value={note} maxLength={1000} onChange={e=>setNote(e.target.value)}/></label><label>Теги через запятую <input value={tags} onChange={e=>setTags(e.target.value)}/></label><button className="btn" disabled={busy}>Сохранить</button><button type="button" className="btn" onClick={()=>edit(null)}>Отмена</button>{err&&<p role="alert">{err}</p>}</form>}
      <div className="raid-stats" aria-label="Статистика рейдов">
        <span className="raid-stat">
          <span className="raid-stat-label">Рейдов</span>
          <strong>{stats.total}</strong>
        </span>
        <span className="raid-stat ok">
          <span className="raid-stat-label">Завершено</span>
          <strong>{stats.completed}</strong>
        </span>
        <span className="raid-stat danger">
          <span className="raid-stat-label">Прервано</span>
          <strong>{stats.failed}</strong>
        </span>
        <span className="raid-stat warn">
          <span className="raid-stat-label">Без финала</span>
          <strong>{stats.incomplete}</strong>
        </span>
        <span className="raid-stat">
          <span className="raid-stat-label">Средний рейд</span>
          <strong>{formatRaidDuration(stats.averageDurationSecs)}</strong>
        </span>
      </div>

      <div className="filters-bar">
        <label className="raid-filter">
          <span>Карта</span>
          <select
            className="input"
            value={activeFilter}
            onChange={event => setMapFilter(event.target.value)}
            aria-label="Фильтр истории рейдов по карте"
          >
            <option value={ALL_RAIDS}>Все карты</option>
            {mapKeys.map(key => (
              <option key={key} value={key}>
                {labelFor(key)}
              </option>
            ))}
          </select>
        </label>
        <span className="raid-filter-summary">
          Показано {filtered.length} из {records.length}
        </span>
      </div>

      <div className="raid-list" ref={viewport}>
        {loading && <div className="panel-card" role="status">Загрузка истории рейдов…</div>}
        {!loading && records.length === 0 && (
          <div className="panel-card" role="status">
            История пока пуста. Запись появится после завершения рейда, когда папка логов EFT
            подключена в настройках.
          </div>
        )}
        {!loading && records.length > 0 && filtered.length === 0 && (
          <div className="panel-card" role="status">
            На выбранной карте рейдов ещё не было.
          </div>
        )}
        <div className="raid-rows" style={{ height: list.getTotalSize() }}>
          {list.getVirtualItems().map(item => {
            const record = filtered[item.index];
            return (
              <div
                key={item.key}
                className="raid-row"
                data-index={item.index}
                ref={list.measureElement}
                style={{ transform: `translateY(${item.start}px)` }}
              >
                <RaidRow onEdit={openEdit} record={record} mapLabel={labelFor(record.mapKey)} names={questNames} />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
