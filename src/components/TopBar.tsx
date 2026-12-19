import {
  Backpack,
  BookOpen,
  Compass,
  Crosshair,
  Eye,
  Flame,
  House,
  History,
  Maximize2,
  Minimize2,
  Minus,
  Pin,
  RefreshCw,
  Search,
  Settings,
  Square,
  Tag,
  Wrench,
  X,
} from "lucide-react";
import type {
  AppTab,
  CatalogFreshness,
  CatalogMap,
  WatcherStatus,
} from "../types/models";
import { FreshnessBadge } from "./CatalogFreshnessBadge";

const tabs = [
  ["map", Compass, "Карта", "Карта"],
  ["quests", BookOpen, "Квесты", "Журнал квестов"],
  ["raids", History, "История рейдов", "История рейдов"],
  ["needed", Backpack, "Нужные предметы", "Нужные предметы"],
  ["hideout", House, "Убежище", "Прибыль крафтов Убежища"],
  ["prices", Tag, "Цены", "Цены PvE-барахолки и торговцев"],
  ["ammo", Crosshair, "Патроны", "Рейтинг патронов по калибрам"],
  ["weapons", Wrench, "Сборки", "Сборка оружия и сравнение обвесов"],
  ["cultist", Flame, "Сектанты", "Круг сектантов"],
  ["settings", Settings, "Настройки", "Настройки"],
] as const;

interface TopBarProps {
  maps: CatalogMap[];
  selectedMapKey: string;
  onSelectMap: (mapKey: string) => void;
  activeQuestsCountByMap: Record<string, number>;
  activeTab: AppTab;
  onChangeTab: (tab: AppTab) => void;
  compactMode: boolean;
  onToggleCompact: () => void;
  mapMode: boolean;
  onToggleMapMode: () => void;
  alwaysOnTop: boolean;
  onToggleAlwaysOnTop: () => void;
  globalHotkey: string;
  mapModeHotkey: string;
  watcherStatus: WatcherStatus;
  catalogFreshness?: CatalogFreshness;
  syncingAll?: boolean;
  onSyncAll?: () => void;
  onOpenSearch: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
  onStartDrag: () => void;
}

export function TopBar({
  maps,
  selectedMapKey,
  onSelectMap,
  activeQuestsCountByMap,
  activeTab,
  onChangeTab,
  compactMode,
  onToggleCompact,
  mapMode,
  onToggleMapMode,
  alwaysOnTop,
  onToggleAlwaysOnTop,
  globalHotkey,
  mapModeHotkey,
  watcherStatus,
  catalogFreshness,
  syncingAll = false,
  onSyncAll,
  onOpenSearch,
  onMinimize,
  onToggleMaximize,
  onClose,
  onStartDrag,
}: TopBarProps) {
  const shortHotkey = globalHotkey
    .replace("CommandOrControl", "Ctrl")
    .replace("Shift", "Shift");
  const shortMapHotkey = mapModeHotkey
    .replace("CommandOrControl", "Ctrl")
    .replace("Shift", "Shift");

  const handleHeaderMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    if (e.button !== 0 || e.detail > 1) return;
    const target = e.target as HTMLElement;
    if (target.closest("button, select, input, a, label")) return;
    onStartDrag();
  };

  return (
    <header
      className={`topbar${compactMode ? " compact" : ""}`}
      onMouseDown={handleHeaderMouseDown}
      onDoubleClick={(e) => {
        const target = e.target as HTMLElement;
        if (!target.closest("button, select, input, a, label")) {
          onToggleMaximize();
        }
      }}
    >
      <div className="topbar-group">
        {!compactMode && (
          <div className="brand-mark">
            <Compass size={15} color="#d9a441" />
            <span>Tarkov Pilot</span>
            <span className="brand-pve-tag">PvE</span>
          </div>
        )}

        <select
          aria-label="Выбор локации"
          className="select-map"
          value={selectedMapKey}
          onChange={(e) => onSelectMap(e.target.value)}
        >
          {maps.map((m) => {
            const cnt = activeQuestsCountByMap[m.normalizedName] ?? 0;
            return (
              <option key={m.normalizedName} value={m.normalizedName}>
                {m.name}
                {cnt > 0 ? ` (${cnt} акт.)` : ""}
              </option>
            );
          })}
        </select>

        <nav className="nav-tabs" aria-label="Разделы">
          {tabs.map(([id, Icon, label, title]) => (
            <button key={id} type="button" title={title} aria-label={label} data-tab={id}
              className={`nav-tab${activeTab === id ? " active" : ""}`}
              aria-current={activeTab === id ? "page" : undefined}
              onClick={() => onChangeTab(id)}>
              <Icon size={14} />
              {(!compactMode || id === "raids") && <span>{label}</span>}
            </button>
          ))}
        </nav>
      </div>

      <div className="topbar-group topbar-actions">
        {!compactMode && (
          <div className="status-pills">
            <div className="watcher-status">
              <span className="watcher-status-item"
                title={watcherStatus.logsWatching ? `Логи: ${watcherStatus.logsPath}` : "Папка логов не подключена"}>
                <span className={`dot${watcherStatus.logsWatching ? " ok" : ""}`} />
                Логи
              </span>
              <span className="watcher-status-item"
                title={watcherStatus.screensWatching ? `Скриншоты: ${watcherStatus.screensPath}` : "Папка скриншотов не подключена"}>
                <span className={`dot${watcherStatus.screensWatching ? " ok" : ""}`} />
                Скрины
              </span>
            </div>
            <FreshnessBadge
              freshness={catalogFreshness}
              onOpenCatalog={() => onChangeTab("settings")}
            />
          </div>
        )}

        {onSyncAll && (
          <button
            type="button"
            data-testid="btn-sync-all"
            className="btn btn-sm btn-sync-all"
            disabled={syncingAll}
            onClick={onSyncAll}
            title="Обновить всё: PvE-цены, каталог оружия, карты/квесты tarkov.dev и логи"
          >
            <RefreshCw size={13} className={syncingAll ? "spin" : ""} />
            {!compactMode && (
              <span>{syncingAll ? "Синхр..." : "Обновить всё"}</span>
            )}
          </button>
        )}

        <button
          type="button"
          className="btn btn-sm hide-narrow"
          onClick={onOpenSearch}
          title="Быстрый поиск квестов, ключей и выходов (Ctrl+K)"
        >
          <Search size={13} />
          {!compactMode && <span>Поиск</span>}
          {!compactMode && <span className="kbd-hint">Ctrl+K</span>}
        </button>

        <button
          type="button"
          className={`btn btn-sm map-mode-switch${mapMode ? " active" : ""}`}
          onClick={onToggleMapMode}
          title={`Map Mode — чистая прозрачная карта поверх игры (${shortMapHotkey})`}
        >
          <Eye size={13} />
          <span>Map Mode</span>
        </button>

        <button
          type="button"
          className={`btn btn-sm${alwaysOnTop ? " btn-active" : ""}`}
          onClick={onToggleAlwaysOnTop}
          title={`Поверх всех окон (${shortHotkey} скрыть/показать)`}
        >
          <Pin size={13} />
          {!compactMode && <span>Поверх</span>}
        </button>

        <button
          type="button"
          className={`btn btn-sm hide-very-narrow${compactMode ? " btn-active" : ""}`}
          onClick={onToggleCompact}
          title="Компактный режим (скрыть боковую панель)"
        >
          {compactMode ? <Maximize2 size={13} /> : <Minimize2 size={13} />}
          {!compactMode && <span>Компакт</span>}
        </button>

        <div className="win-controls">
          <button
            type="button"
            className="win-btn"
            onClick={onMinimize}
            title="Свернуть"
            aria-label="Свернуть"
          >
            <Minus size={13} />
          </button>
          <button
            type="button"
            className="win-btn hide-very-narrow"
            onClick={onToggleMaximize}
            title="Развернуть / Восстановить"
            aria-label="Развернуть"
          >
            <Square size={11} />
          </button>
          <button
            type="button"
            className="win-btn close"
            onClick={onClose}
            title="Закрыть"
            aria-label="Закрыть"
          >
            <X size={13} />
          </button>
        </div>
      </div>
    </header>
  );
}
