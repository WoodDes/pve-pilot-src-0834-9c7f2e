import {
  Check,
  ChevronRight,
  Compass,
  Crosshair,
  ExternalLink,
  KeyRound,
  MapPin,
  Package,
  RotateCcw,
  Route,
  ShieldAlert,
} from "lucide-react";
import { lazy, memo, Suspense, useMemo, useState } from "react";
import { buildRaidChecklist, checklistToken, getBossCardsForMap, type RaidRoute } from "../lib/raidPlanner";
import type {
  CatalogMap,
  CatalogTask,
  QuestPinOverride,
  QuestProgress,
  QuestStatus,
  UserMarker,
  Vec3,
} from "../types/models";
import {
  extractObjectiveKeys,
  objectiveBelongsToMap,
  searchTasks,
  taskBelongsToMap,
} from "../lib/questEngine";
import {
  computeObjectivePoint,
  translateFloorNameRu,
} from "../lib/mapProjection";
import { questCardWarning } from "../lib/questForkGuard";
import { openExternalUrl } from "../lib/tauriBridge";

const RaidPlanShare = lazy(() => import("./RaidPlanShare"));

interface MapQuestSidebarProps {
  mapData: CatalogMap;
  sidebarTab: "quests" | "raid";
  setSidebarTab: (tab: "quests" | "raid") => void;
  tasks: CatalogTask[];
  statuses: Map<string, QuestStatus>;
  progress: QuestProgress;
  userMarkers: UserMarker[];
  pinOverrides: Record<string, QuestPinOverride>;
  showAllMapQuests: boolean;
  onToggleShowAllMapQuests: (v: boolean) => void;
  onToggleObjective: (objectiveId: string) => void;
  onCompleteQuest: (taskId: string) => void;
  onActivateQuest: (taskId: string) => void;
  onFocusPoint: (pos: Vec3, floorName?: string | null) => void;
  onStartPickPin: (taskId: string, objectiveId: string) => void;
  pickingPinFor: { taskId: string; objectiveId: string } | null;
  onCollapse: () => void;
  raidRoute: RaidRoute | null;
  showRoute: boolean;
  onToggleShowRoute: (v: boolean) => void;
  onShowBossSpawns: () => void;
  checkedGearKeys: Record<string, boolean>;
  onToggleGearKey: (key: string) => void;
  onResetGearKeys: () => void;
}

export const MapQuestSidebar = memo(function MapQuestSidebar({
  mapData,
  sidebarTab,
  setSidebarTab,
  tasks,
  statuses,
  progress,
  userMarkers,
  pinOverrides,
  showAllMapQuests,
  onToggleShowAllMapQuests,
  onToggleObjective,
  onCompleteQuest,
  onActivateQuest,
  onFocusPoint,
  onStartPickPin,
  pickingPinFor,
  onCollapse,
  raidRoute,
  showRoute,
  onToggleShowRoute,
  onShowBossSpawns,
  checkedGearKeys,
  onToggleGearKey,
  onResetGearKeys,
}: MapQuestSidebarProps) {
  const { normalizedName: mapKey, name: mapName } = mapData;
  // Both tabs display the checklist count, only the raid tab needs boss details.
  const raidChecklist = useMemo(() => buildRaidChecklist(mapData, tasks, statuses, progress, pinOverrides),
    [mapData, tasks, statuses, progress, pinOverrides]);
  const bossCards = useMemo(() => sidebarTab === "raid" ? getBossCardsForMap(mapData) : [], [mapData, sidebarTab]);
  const [filterText, setFilterText] = useState("");
  const [sharing, setSharing] = useState(false);
  const completedObjSet = useMemo(
    () => new Set(progress.completedObjectiveIds),
    [progress.completedObjectiveIds]
  );

  const mapTasks = useMemo(() => {
    const onMap = tasks.filter((t) => taskBelongsToMap(t, mapKey));
    const filteredByStatus = onMap.filter((t) => {
      const st = statuses.get(t.id);
      if (showAllMapQuests) {
        return st !== "completed";
      }
      return st === "active";
    });
    return searchTasks(filteredByStatus, filterText);
  }, [tasks, mapKey, statuses, showAllMapQuests, filterText]);

  const { tasksWithCoords, generalMapObjectives } = useMemo(() => {
    type Objective = CatalogTask["objectives"][number];
    type Pin = { obj: Objective; pos: Vec3; floorName: string | null; isOverride: boolean };
    const tasksWithCoords: Array<{ task: CatalogTask; pinnedObjectives: Pin[] }> = [];
    const generalMapObjectives: Array<{ task: CatalogTask; obj: Objective }> = [];
    if (sidebarTab === "quests") {
      for (const task of mapTasks) {
        const pinnedObjectives: Pin[] = [];
        for (const obj of task.objectives) {
          if (!objectiveBelongsToMap(obj, task, mapKey)) continue;
          const ov = pinOverrides[`${task.id}:${obj.id}`];
          if (ov?.mapKey === mapKey) {
            pinnedObjectives.push({ obj, pos: { x: ov.x, y: ov.y, z: ov.z }, floorName: ov.floorName ?? null, isOverride: true });
            continue;
          }
          const pt = computeObjectivePoint(obj, mapKey);
          if (pt) pinnedObjectives.push({ obj, ...pt, isOverride: false });
          else generalMapObjectives.push({ task, obj });
        }
        tasksWithCoords.push({ task, pinnedObjectives });
      }
    }
    return { tasksWithCoords, generalMapObjectives };
  }, [mapTasks, mapKey, sidebarTab, pinOverrides]);

  return (
    <aside className="quest-sidebar" aria-label="Квесты локации">
      <div className="sidebar-header">
        <div className="sidebar-title-row">
          <h2 className="sidebar-title">{mapName}</h2>
          <button
            type="button"
            className="btn btn-sm btn-icon"
            onClick={onCollapse}
            title="Свернуть боковую панель"
          >
            <ChevronRight size={15} />
          </button>
        </div>

        <div className="sidebar-subtabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === "quests"}
            className={`sidebar-subtab${sidebarTab === "quests" ? " active" : ""}`}
            onClick={() => setSidebarTab("quests")}
          >
            Квесты ({mapTasks.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === "raid"}
            className={`sidebar-subtab${sidebarTab === "raid" ? " active" : ""}`}
            onClick={() => setSidebarTab("raid")}
          >
            <Compass size={13} />
            В рейд ({raidChecklist.keys.length + raidChecklist.items.length + 1})
          </button>
        </div>

        {sidebarTab === "quests" && (
          <>
            <input
              className="input"
              placeholder="Фильтр по квесту, цели или ключу..."
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
            />

            <label className="layer-check" style={{ padding: "2px 0" }}>
              <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                Показать все квесты карты
              </span>
              <input
                type="checkbox"
                checked={showAllMapQuests}
                onChange={(e) => onToggleShowAllMapQuests(e.target.checked)}
              />
            </label>
          </>
        )}
      </div>

      <div className="sidebar-scroll">
        {sidebarTab === "quests" && (
          <>
            {tasksWithCoords.length === 0 && (
          <div style={{ color: "var(--text-secondary)", fontSize: 12, padding: 8 }}>
            {showAllMapQuests
              ? "На этой локации нет незавершённых квестов по фильтру."
              : "На этой карте нет активных квестов. Включите «Показать все квесты карты» или выберите квесты в Журнале."}
          </div>
        )}

        {tasksWithCoords.map(({ task, pinnedObjectives }) => {
          const st = statuses.get(task.id) ?? "available";
          const warning = questCardWarning(task.id, statuses);
          return (
            <div key={task.id} className="quest-card">
              <div className="quest-card-head">
                <div>
                  <div className="quest-name">{task.name}</div>
                  <div className="quest-meta">
                    <span>{task.trader.name}</span>
                    {st !== "active" && (
                      <span className={`badge badge-${st}`}>
                        {st === "available" ? "Доступен" : "Закрыт"}
                      </span>
                    )}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 4 }}>
                  {task.wikiLink && (
                    <button
                      type="button"
                      className="btn btn-sm btn-icon"
                      title="Открыть Wiki квеста"
                      onClick={() => { void openExternalUrl(task.wikiLink!).catch(error => window.alert(String(error))); }}
                    >
                      <ExternalLink size={12} />
                    </button>
                  )}
                  {st !== "active" ? (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onActivateQuest(task.id)}
                      title="Отметить как активный"
                    >
                      Взять
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => onCompleteQuest(task.id)}
                      title="Сдать квест"
                    >
                      <Check size={12} />
                      Сдан
                    </button>
                  )}
                </div>
              </div>

              {warning && <p className="quest-meta" style={{ color: "var(--accent-amber)" }}>
                {warning}
              </p>}
              {pinnedObjectives.length > 0 && (
                <div className="obj-list">
                  {pinnedObjectives.map(({ obj, pos, floorName, isOverride }) => {
                    const done = completedObjSet.has(obj.id);
                    const keys = extractObjectiveKeys(obj);
                    const isPicking =
                      pickingPinFor?.taskId === task.id &&
                      pickingPinFor?.objectiveId === obj.id;
                    return (
                      <div
                        key={obj.id}
                        className={`obj-row${done ? " done" : ""}`}
                      >
                        <input
                          type="checkbox"
                          checked={done}
                          onChange={() => onToggleObjective(obj.id)}
                          style={{ marginTop: 2 }}
                        />
                        <div className="obj-body">
                          <div
                            className="obj-text"
                            style={{ cursor: "pointer" }}
                            onClick={() => onFocusPoint(pos, floorName)}
                            title="Показать точку на карте и переключить этаж"
                          >
                            {obj.description}
                          </div>
                          <div className="obj-actions">
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => onFocusPoint(pos, floorName)}
                            >
                              <Crosshair size={11} />
                              {translateFloorNameRu(floorName)}
                              {isOverride ? " *" : ""}
                            </button>
                            <button
                              type="button"
                              className={`btn btn-sm${isPicking ? " btn-active" : ""}`}
                              onClick={() => onStartPickPin(task.id, obj.id)}
                              title="Поправить точку на карте вручную"
                            >
                              <MapPin size={11} />
                            </button>
                            {keys.map((k) => (
                              <span key={k} className="badge badge-key">
                                <KeyRound size={10} />
                                {k}
                              </span>
                            ))}
                            {obj.markerItem && (
                              <span className="badge">
                                <Package size={10} />
                                {obj.markerItem.name}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {generalMapObjectives.length > 0 && (
          <>
            <div className="section-label">Общие цели карты (без координат)</div>
            {generalMapObjectives.map(({ task, obj }) => {
              const done = completedObjSet.has(obj.id);
              const keys = extractObjectiveKeys(obj);
              const isPicking =
                pickingPinFor?.taskId === task.id &&
                pickingPinFor?.objectiveId === obj.id;
              return (
                <div
                  key={`${task.id}-${obj.id}`}
                  className={`obj-row${done ? " done" : ""}`}
                  style={{
                    background: "var(--bg-elevated)",
                    border: "1px solid var(--border-subtle)",
                    padding: "7px 8px",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={done}
                    onChange={() => onToggleObjective(obj.id)}
                    style={{ marginTop: 2 }}
                  />
                  <div className="obj-body">
                    <div
                      style={{
                        fontSize: 11,
                        color: "var(--text-secondary)",
                        fontWeight: 600,
                      }}
                    >
                      {task.name} · {task.trader.name}
                    </div>
                    <div className="obj-text">{obj.description}</div>
                    <div className="obj-actions">
                      <button
                        type="button"
                        className={`btn btn-sm${isPicking ? " btn-active" : ""}`}
                        onClick={() => onStartPickPin(task.id, obj.id)}
                      >
                        <MapPin size={11} />
                        {isPicking ? "Кликните на карте..." : "Указать точку"}
                      </button>
                      {keys.map((k) => (
                        <span key={k} className="badge badge-key">
                          <KeyRound size={10} />
                          {k}
                        </span>
                      ))}
                      {obj.markerItem && (
                        <span className="badge">
                          <Package size={10} />
                          {obj.markerItem.name}
                        </span>
                      )}
                      {task.wikiLink && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => { void openExternalUrl(task.wikiLink!).catch(error => window.alert(String(error))); }}
                        >
                          <ExternalLink size={11} />
                          Wiki
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </>
        )}
          </>
        )}

        {sidebarTab === "raid" && raidRoute && (
          <>
            <div className="raid-section">
              <button type="button" className="btn btn-sm" aria-expanded={sharing} onClick={() => setSharing(open => !open)}>
                {sharing ? "Скрыть обмен планом" : "Обмен планом рейда"}
              </button>
              {sharing && <Suspense fallback={<small>Загрузка…</small>}>
                <RaidPlanShare key={mapKey} map={mapData} tasks={tasks} statuses={statuses} progress={progress}
                  markers={userMarkers} route={raidRoute} onFocus={onFocusPoint} />
              </Suspense>}
            </div>
            <div className="raid-section">
              <div className="raid-section-head">
                <span className="section-label" style={{ marginTop: 0 }}>
                  <Route size={11} style={{ verticalAlign: "-1px", marginRight: 4 }} />
                  Оптимальный маршрут
                </span>
                <label className="layer-check" style={{ gap: 6, padding: 0 }}>
                  <span style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                    На карте
                  </span>
                  <input
                    type="checkbox"
                    checked={showRoute}
                    onChange={(e) => onToggleShowRoute(e.target.checked)}
                  />
                </label>
              </div>

              {raidRoute.stops.length === 0 ? (
                <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                  Нет активных квестовых точек с координатами на этой карте.
                </div>
              ) : (
                <>
                  <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                    {raidRoute.stops.length} цел.
                    {raidRoute.totalMeters > 0 ? ` · ~${raidRoute.totalMeters} м` : ""}
                    {raidRoute.nextStopDistMeters !== null
                      ? ` · до №1: ${raidRoute.nextStopDistMeters} м`
                      : ""}
                  </div>
                  <div className="obj-list">
                    {raidRoute.stops.map((st) => (
                      <div
                        key={`${st.taskId}:${st.objectiveId}`}
                        className="raid-check-row"
                        style={{ cursor: "pointer" }}
                        onClick={() => onFocusPoint(st.pos, st.floorName)}
                        title="Показать точку маршрута на карте"
                      >
                        <span className="badge badge-active">№{st.order}</span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 12 }}>{st.taskName}</div>
                          <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                            {st.description} · {translateFloorNameRu(st.floorName)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {raidRoute.extract && (
                <div
                  className="raid-check-row"
                  style={{ cursor: "pointer", borderTop: "1px solid var(--border-subtle)", paddingTop: 6 }}
                  onClick={() => onFocusPoint(raidRoute.extract!.pos, null)}
                  title="Сфокусироваться на рекомендуемом выходе"
                >
                  <span className="badge badge-completed">Выход</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 12 }}>
                      {raidRoute.extract.name}
                      {raidRoute.extractDistMeters !== null
                        ? ` (${raidRoute.extractDistMeters} м)`
                        : ""}
                    </div>
                    {raidRoute.extract.needsSwitch && (
                      <div style={{ fontSize: 11, color: "var(--accent-amber)" }}>
                        ⚡ Рубильник: {raidRoute.extract.switchNames.join(", ")}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="raid-section">
              <div className="raid-section-head">
                <span className="section-label" style={{ marginTop: 0 }}>
                  Что взять в рейд
                </span>
                {Object.values(checkedGearKeys).some(Boolean) && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={onResetGearKeys}
                    title="Снять все отметки"
                  >
                    <RotateCcw size={11} />
                    Сброс
                  </button>
                )}
              </div>

              {raidChecklist.keys.length === 0 && raidChecklist.items.length === 0 ? (
                <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                  Для активных квестов карты нет указанных ключей и расходников.
                </div>
              ) : (
                <>
                  {raidChecklist.keys.map((k) => {
                    const id = checklistToken(k);
                    const checked = Boolean(checkedGearKeys[id]);
                    return (
                      <div
                        key={id}
                        className={`raid-check-row${checked ? " done" : ""}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => onToggleGearKey(id)}
                          style={{ marginTop: 2 }}
                        />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div
                            className="raid-check-title"
                            style={{ cursor: k.focusPos ? "pointer" : "default" }}
                            onClick={() =>
                              k.focusPos && onFocusPoint(k.focusPos, k.floorName)
                            }
                          >
                            <KeyRound
                              size={11}
                              color="#f0c975"
                              style={{ verticalAlign: "-1px", marginRight: 4 }}
                            />
                            {k.name}
                          </div>
                          <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                            {k.questNames.join(", ")}
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {raidChecklist.items.map((it) => {
                    const id = checklistToken(it);
                    const checked = Boolean(checkedGearKeys[id]);
                    return (
                      <div
                        key={id}
                        className={`raid-check-row${checked ? " done" : ""}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => onToggleGearKey(id)}
                          style={{ marginTop: 2 }}
                        />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div
                            className="raid-check-title"
                            style={{ cursor: it.focusPos ? "pointer" : "default" }}
                            onClick={() =>
                              it.focusPos && onFocusPoint(it.focusPos, it.floorName)
                            }
                          >
                            <Package
                              size={11}
                              color="#8ad0ee"
                              style={{ verticalAlign: "-1px", marginRight: 4 }}
                            />
                            {it.name}
                            {it.count > 1 ? ` ×${it.count}` : ""}
                          </div>
                          <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                            {it.questNames.join(", ")}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </>
              )}
              <label className={`raid-check-row${checkedGearKeys.cash ? " done" : ""}`}>
                <input type="checkbox" checked={!!checkedGearKeys.cash} onChange={() => onToggleGearKey("cash")} />
                <span className="raid-check-title">{raidChecklist.cash}</span>
              </label>
            </div>

            <div className="raid-section">
              <div className="raid-section-head">
                <span className="section-label" style={{ marginTop: 0 }}>
                  Боссы локации ({bossCards.length})
                </span>
                {bossCards.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={onShowBossSpawns}
                    title="Включить слой спавнов боссов на карте"
                  >
                    <ShieldAlert size={11} />
                    На карте
                  </button>
                )}
              </div>

              {bossCards.length === 0 ? (
                <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                  На этой локации постоянных боссов нет.
                </div>
              ) : (
                bossCards.map((b) => (
                  <div key={b.name} className="boss-card">
                    <div className="raid-section-head">
                      <span style={{ fontWeight: 650, fontSize: 12 }}>{b.name}</span>
                      <span className="badge badge-active">
                        {Math.round(b.spawnChance * 100)}%
                      </span>
                    </div>
                    {b.hp && (
                      <div className="boss-hp-row">
                        HP: Гол {b.hp.head} · Грудь {b.hp.thorax} · Всего {b.hp.total}
                        {b.hp.guards ? ` · ${b.hp.guards}` : ""}
                      </div>
                    )}
                    {b.locations.length > 0 && (
                      <div className="boss-zones-row">
                        Зоны:{" "}
                        {b.locations
                          .map((l) => `${l.name} (${Math.round(l.chance * 100)}%)`)
                          .join(", ")}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </div>
    </aside>
  );
});
