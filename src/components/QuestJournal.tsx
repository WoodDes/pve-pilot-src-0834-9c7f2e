import {
  CheckCircle2,
  Download,
  ExternalLink,
  FolderSearch,
  GitBranch,
  RefreshCw,
  Upload,
} from "lucide-react";
import { lazy, Suspense, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { GUNSMITH_MASTER_12_ID, gunsmithTaskIds } from "../data/gunsmithTaskIds";
import { JournalGrid, type JournalPosition } from "./JournalGrid";
import { QuestAdvisor, type AdvisorOptions } from "./QuestAdvisor";
import { ProgressSnapshots } from "./ProgressSnapshots";
import { QuestProfiles } from "./QuestProfiles";
import type {
  CatalogMap,
  CatalogTask,
  QuestProgress,
  QuestStatus,
} from "../types/models";
import {
  completeWithPrerequisites,
  extractObjectiveKeys,
  searchTasks,
  setQuestStatus,
  taskBelongsToMap,
  toggleObjectiveCompleted,
} from "../lib/questEngine";
import { questCardWarning } from "../lib/questForkGuard";
import { openExternalUrl, stockScope, stockScopeKey } from "../lib/tauriBridge";

const KappaRunway = lazy(() => import("./KappaRunway"));

export interface JournalBookmark {
  query: string;
  traderFilter: string;
  mapFilter: string;
  statusFilter: string;
  collapsed: Set<string>;
  position: JournalPosition;
}

interface QuestJournalProps {
  advisor: AdvisorOptions;
  onGunsmith?: (id:string)=>void;
  bookmark: MutableRefObject<JournalBookmark | null>;
  tasks: CatalogTask[];
  maps: CatalogMap[];
  statuses: Map<string, QuestStatus>;
  progress: QuestProgress;
  onSelectProfile?: Parameters<typeof QuestProfiles>[0]["select"];
  onRestoreProgress?: (snapshotId: string, confirmed: boolean) => Promise<QuestProgress>;
  onUpdateProgress: (edit: (live: QuestProgress) => QuestProgress) => void;
  onScanPveHistory: () => Promise<void>;
  onSyncCatalog: () => Promise<void>;
  onExportProgress: () => Promise<void>;
  onImportProgress: (file: File) => Promise<void>;
  onFocusTaskMap: (task: CatalogTask) => void;
  syncingCatalog: boolean;
  scanningHistory: boolean;
  catalogSource: string;
  catalogUpdatedAt: string;
  highlightedTaskId: string | null;
}

const STATUS_LABELS: Record<QuestStatus, string> = {
  active: "Активен",
  available: "Доступен",
  completed: "Выполнен",
  locked: "Закрыт",
};

export function QuestJournal({
  advisor,
  onGunsmith,
  bookmark,
  tasks,
  maps,
  statuses,
  progress,
  onSelectProfile,
  onRestoreProgress,
  onUpdateProgress,
  onScanPveHistory,
  onSyncCatalog,
  onExportProgress,
  onImportProgress,
  onFocusTaskMap,
  syncingCatalog,
  scanningHistory,
  catalogSource,
  catalogUpdatedAt,
  highlightedTaskId,
}: QuestJournalProps) {
  const [showKappa, setShowKappa] = useState(false);
  const [initial] = useState(() => bookmark.current);
  const [query, setQuery] = useState(initial?.query ?? "");
  const [traderFilter, setTraderFilter] = useState(initial?.traderFilter ?? "all");
  const [mapFilter, setMapFilter] = useState(initial?.mapFilter ?? "all");
  const [statusFilter, setStatusFilter] = useState(initial?.statusFilter ?? "all");
  const [collapsed, setCollapsed] = useState(() => initial?.collapsed ?? new Set<string>());
  const [position] = useState<JournalPosition>(() => initial?.position ?? {
    taskId: highlightedTaskId, offset: 0, focus: highlightedTaskId !== null,
  });
  const fileInputRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    bookmark.current = { query, traderFilter, mapFilter, statusFilter, collapsed, position };
  }, [bookmark, query, traderFilter, mapFilter, statusFilter, collapsed, position]);

  const traders = useMemo(() => {
    const s = new Set(tasks.map((t) => t.trader.name));
    return Array.from(s).sort((a, b) => a.localeCompare(b, "ru"));
  }, [tasks]);

  const counts = useMemo(() => {
    let active = 0;
    let available = 0;
    let completed = 0;
    let locked = 0;
    for (const t of tasks) {
      const st = statuses.get(t.id) ?? "available";
      if (st === "active") active++;
      else if (st === "available") available++;
      else if (st === "completed") completed++;
      else locked++;
    }
    return { active, available, completed, locked };
  }, [tasks, statuses]);

  const searched = useMemo(() => searchTasks(tasks, query), [tasks, query]);
  const filteredTasks = useMemo(() => {
    return searched.filter((t) => {
      const st = statuses.get(t.id) ?? "available";
      if (traderFilter !== "all" && t.trader.name !== traderFilter) return false;
      if (statusFilter !== "all" && st !== statusFilter) return false;
      return mapFilter === "all" || taskBelongsToMap(t, mapFilter);
    });
  }, [searched, traderFilter, mapFilter, statusFilter, statuses]);

  const completedObjSet = useMemo(
    () => new Set(progress.completedObjectiveIds),
    [progress.completedObjectiveIds]
  );

  return (
    <div className="page-container journal-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Журнал квестов (PvE)</h1>
          <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
            Источник: {catalogSource} ({catalogUpdatedAt.slice(0, 10)}) · Активно:{" "}
            <b>{counts.active}</b> · Доступно: <b>{counts.available}</b> · Сдано:{" "}
            <b>{counts.completed}</b> · Закрыто: <b>{counts.locked}</b>
          </div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={onScanPveHistory}
            disabled={scanningHistory}
          >
            <FolderSearch size={14} />
            {scanningHistory ? "Сканирую логи..." : "Сканировать логи PvE"}
          </button>

          <button
            type="button"
            className="btn"
            onClick={onSyncCatalog}
            disabled={syncingCatalog}
          >
            <RefreshCw size={14} />
            {syncingCatalog ? "Обновление..." : "Обновить с tarkov.dev"}
          </button>

          <button type="button" className="btn" onClick={onExportProgress}>
            <Download size={14} />
            Экспорт JSON
          </button>

          <button
            type="button"
            className="btn"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={14} />
            Импорт JSON
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void onImportProgress(f);
            }}
          />
        </div>
      </div>

      {onSelectProfile && <QuestProfiles key={`${progress.profileSlot?.profileId}-${progress.profileSlot?.wipe}`}
        current={progress.profileSlot} select={onSelectProfile} />}
      {onRestoreProgress && <ProgressSnapshots
        key={progress.profileSlot ? `${progress.profileSlot.profileId}-${progress.profileSlot.wipe}` : "legacy"}
        onRestore={onRestoreProgress} />}
      <div><button type="button" className="btn" aria-expanded={showKappa} onClick={() => setShowKappa(v => !v)}>Путь к Каппе</button></div>
      {showKappa && <Suspense fallback={<p>Загрузка витрины…</p>}><KappaRunway key={stockScopeKey(stockScope(progress))} tasks={tasks} progress={progress} levels={advisor.traderLevels} /></Suspense>}
      <QuestAdvisor key={stockScopeKey(stockScope(progress))} {...advisor}
        tasks={tasks} maps={maps} progress={progress} statuses={statuses} />
      <div className="filters-bar">
        <label className="field-row-inline" style={{ gap: 6 }}>
          <span className="field-label">Уровень ЧВК:</span>
          <input
            type="number"
            min={1}
            max={79}
            className="input"
            style={{ width: 64 }}
            value={progress.playerLevel}
            onChange={(e) => {
              const lvl = Math.max(1, Math.min(79, Number(e.target.value) || 1));
              onUpdateProgress(live=>({ ...live, playerLevel: lvl }));
            }}
          />
        </label>

        <input
          className="input"
          aria-label="Поиск по квестам"
          style={{ flex: "1 1 220px" }}
          placeholder="Поиск по названию, цели или ключу..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />

        <select
          className="input"
          aria-label="Торговец"
          value={traderFilter}
          onChange={(e) => setTraderFilter(e.target.value)}
        >
          <option value="all">Все торговцы</option>
          {traders.map((tr) => (
            <option key={tr} value={tr}>
              {tr}
            </option>
          ))}
        </select>

        <select
          className="input"
          aria-label="Локация"
          value={mapFilter}
          onChange={(e) => setMapFilter(e.target.value)}
        >
          <option value="all">Все локации</option>
          {maps.map((m) => (
            <option key={m.normalizedName} value={m.normalizedName}>
              {m.name}
            </option>
          ))}
        </select>

        <select
          className="input"
          aria-label="Статус квестов"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="all">Все статусы</option>
          <option value="active">Активные</option>
          <option value="available">Доступные</option>
          <option value="locked">Заблокированные</option>
          <option value="completed">Выполненные</option>
        </select>
        <span className="quest-meta" role="status">{filteredTasks.length} из {tasks.length}</span>
      </div>

      <JournalGrid
        tasks={filteredTasks}
        position={position}
        filterKey={JSON.stringify([query, traderFilter, mapFilter, statusFilter])}
        renderCard={(task, index) => {
          const st = statuses.get(task.id) ?? "available";
          const isHighlighted = highlightedTaskId === task.id;
          const warning = questCardWarning(task.id, statuses);
          const isCollapsed = task.objectives.length > 3 && collapsed.has(task.id);
          return (
            <div
              key={task.id}
              className="quest-card"
              data-task-id={task.id}
              tabIndex={-1}
              role="listitem"
              aria-label={task.name}
              aria-posinset={index + 1}
              aria-setsize={filteredTasks.length}
              style={
                isHighlighted
                  ? { borderColor: "var(--accent-amber)" }
                  : undefined
              }
            >
              <div className="quest-card-head">
                <div>
                  <div className="quest-name">{task.name}</div>
                  <div className="quest-meta">
                    <span>{task.trader.name}</span>
                    {task.map && <span>· {task.map.name}</span>}
                    <span>· Ур. {task.minPlayerLevel}+</span>
                    {task.kappaRequired && <span className="badge">Каппа</span>}
                  </div>
                </div>
                <span className={`badge badge-${st}`}>
                  {STATUS_LABELS[st]}
                </span>
              </div>

              {warning && <p className="quest-meta" style={{ color: "var(--accent-amber)" }}>
                {warning}
              </p>}
              {onGunsmith&&((gunsmithTaskIds as readonly string[]).includes(task.id)||task.id===GUNSMITH_MASTER_12_ID)&&<button type="button" className="btn btn-sm btn-primary" onClick={()=>onGunsmith(task.id)}>{task.id===GUNSMITH_MASTER_12_ID ? "Справка" : "Собрать"}</button>}
              {task.taskRequirements.length > 0 && (
                <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                  Требуется:{" "}
                  {task.taskRequirements.map((r) => r.task.name).join(", ")}
                </div>
              )}

              {task.objectives.length > 3 && (
                <button
                  className="btn btn-sm journal-objectives"
                  type="button"
                  aria-expanded={!isCollapsed}
                  onClick={() => setCollapsed(prev => {
                    const next = new Set(prev);
                    if (!next.delete(task.id)) next.add(task.id);
                    return next;
                  })}
                >
                  {isCollapsed ? "Показать цели" : "Свернуть цели"} ({task.objectives.length})
                </button>
              )}
              {!isCollapsed && <div className="obj-list">
                {task.objectives.map((obj) => {
                  const done = completedObjSet.has(obj.id);
                  const keys = extractObjectiveKeys(obj);
                  return (
                    <label
                      key={obj.id}
                      className={`obj-row${done ? " done" : ""}`}
                      style={{ cursor: "pointer" }}
                    >
                      <input
                        type="checkbox"
                        checked={done}
                        onChange={() =>
                          onUpdateProgress(
                            live=>toggleObjectiveCompleted(live, obj.id)
                          )
                        }
                      />
                      <div className="obj-body">
                        <span className="obj-text">{obj.description}</span>
                        {keys.length > 0 && (
                          <div className="obj-actions">
                            {keys.map((k) => (
                              <span key={k} className="badge badge-key">
                                {k}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>}

              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 6,
                  marginTop: 2,
                }}
              >
                <select
                  className="input"
                  aria-label={`Статус квеста «${task.name}»`}
                  style={{ padding: "3px 6px", fontSize: 12 }}
                  value={st}
                  onChange={e=>{const status=e.target.value as QuestStatus;onUpdateProgress(live=>setQuestStatus(live,task.id,status));}}
                >
                  <option value="available">Доступен</option>
                  <option value="active">Активен</option>
                  <option value="completed">Выполнен</option>
                  <option value="locked">Заблокирован</option>
                </select>

                {st !== "completed" && task.taskRequirements.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    title="Отметить только обязательные сдачи. Альтернативные исходы останутся без изменений."
                    onClick={() =>
                      onUpdateProgress(
                        live=>completeWithPrerequisites(task.id, tasks, live)
                      )
                    }
                  >
                    <GitBranch size={12} />
                    С цепочкой предыдущих
                  </button>
                )}

                {st !== "completed" && task.taskRequirements.length === 0 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() =>
                      onUpdateProgress(
                        live=>setQuestStatus(live, task.id, "completed")
                      )
                    }
                  >
                    <CheckCircle2 size={12} />
                    Выполнить
                  </button>
                )}

                {task.map && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onFocusTaskMap(task)}
                  >
                    На карту
                  </button>
                )}

                {task.wikiLink && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => { void openExternalUrl(task.wikiLink!).catch(error => window.alert(String(error))); }}
                  >
                    <ExternalLink size={12} />
                    Wiki
                  </button>
                )}
              </div>
            </div>
          );
        }}
      />
    </div>
  );
}
