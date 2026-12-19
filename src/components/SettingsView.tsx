import {
  FolderOpen,
  Play,
  RefreshCw,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { EventLog } from "../lib/liveSession";
import {
  formatMapHoldKeyLabel,
  getMapHoldKeyPresetConflict,
  keyboardCodeToScanCode,
  MAP_HOLD_PRESET_KEYS,
  MAX_MAP_HOLD_DELAY_MS,
  MIN_MAP_HOLD_DELAY_MS,
  DEFAULT_MAP_HOLD_SCAN,
} from "../lib/mapHold";
import { useDeferredSave } from "../lib/useDeferredSave";
import type {
  AppSettings,
  CatalogFreshness,
  CatalogMap,
  CustomMapCalibration,
  DetectedPaths,
  OcrLanguagesInfo,
  WatcherStatus,
} from "../types/models";
import { FreshnessPanel } from "./CatalogFreshnessBadge";
import { OcrDictionary } from "./OcrDictionary";
import type { ProgressQueue } from "../lib/progressQueue";
import {
  openMarkerTuning,
  browseFolder,
  chooseCleanupFolder,
  getOcrLanguages,
  getMarketDictionaryMetadata,
  simulateExfilOcr,
  simulateLogLines,
  simulateScreenshot,
  testOcrToast,
} from "../lib/tauriBridge";

const EMPTY_NAMES: { id: string; name: string }[] = [];

interface SettingsViewProps {
  settings: AppSettings;
  maps: CatalogMap[];
  detectedPaths: DetectedPaths;
  watcherStatus: WatcherStatus;
  customMaps: CustomMapCalibration[];
  eventLog: EventLog;
  writes: ProgressQueue;
  marketSyncing: boolean;
  catalogFreshness?: CatalogFreshness;
  onSyncMarket: () => Promise<void>;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onRestartWatchers: () => Promise<void>;
  onUpdateHotkeys: (
    globalHotkey: string,
    mapModeHotkey: string,
    clickThroughHotkey: string,
    spotlightHotkey: string,
    ocrHotkey: string
  ) => Promise<void>;
  onDeleteCustomMap: (id: string) => void;
}

export function SettingsView({
  settings,
  maps,
  detectedPaths,
  watcherStatus,
  customMaps,
  eventLog,
  writes,
  marketSyncing,
  catalogFreshness,
  onSyncMarket,
  onSaveSettings,
  onRestartWatchers,
  onUpdateHotkeys,
  onDeleteCustomMap,
}: SettingsViewProps) {
  const [dictionaryOpen, setDictionaryOpen] = useState(false);
  const dictionaryHost = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = dictionaryHost.current;
    const toggle = (e: Event) => { if (e.target instanceof HTMLDetailsElement && e.target.matches(".ocr-dictionary")) setDictionaryOpen(e.target.open); };
    host?.addEventListener("toggle", toggle, true);
    return () => { host?.removeEventListener("toggle", toggle, true); };
  }, []);
  const [dictionary, setDictionary] = useState<Awaited<ReturnType<typeof getMarketDictionaryMetadata>> | null>(null);
  const [dictionaryError, setDictionaryError] = useState("");
  const [dictionaryAttempt, setDictionaryAttempt] = useState(0);
  const updatedAt = catalogFreshness?.market.lastSuccessAt ?? dictionary?.updatedAt;
  useEffect(() => {
    if (!dictionaryOpen) { setDictionary(null); setDictionaryError(""); return; }
    let current = true;
    setDictionaryError("");
    void getMarketDictionaryMetadata().then(data => { if (current) setDictionary(data); })
      .catch(err => { if (current) setDictionaryError(String(err)); });
    return () => { current = false; };
  }, [dictionaryOpen, dictionaryAttempt, catalogFreshness?.market.lastSuccessAt]);
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [hotkeyInput, setHotkeyInput] = useState(settings.globalHotkey);
  const [mapHotkeyInput, setMapHotkeyInput] = useState(settings.mapModeHotkey);
  const [clickHotkeyInput, setClickHotkeyInput] = useState(
    settings.clickThroughHotkey
  );
  const [spotlightHotkeyInput, setSpotlightHotkeyInput] = useState(
    settings.spotlightHotkey
  );
  const [ocrHotkeyInput, setOcrHotkeyInput] = useState(settings.ocrHotkey);
  const [simMap, setSimMap] = useState("bigmap");
  const [simCoords, setSimCoords] = useState(
    "2026-12-07[18-30]_136.0, 2.5, 165.0_0.0, 0.707, 0.0, 0.707_0.0 (0).png"
  );
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [ocrError,setOcrError]=useState("");
  const [ocrLangs, setOcrLangs] = useState<OcrLanguagesInfo | null>(null);
  const [capturingHoldKey, setCapturingHoldKey] = useState(false);
  const [holdKeyError, setHoldKeyError] = useState<string | null>(null);

  useEffect(() => { setDraft(settings); }, [settings]);
  useEffect(() => {
    setHotkeyInput(settings.globalHotkey);
    setMapHotkeyInput(settings.mapModeHotkey);
    setClickHotkeyInput(settings.clickThroughHotkey);
    setSpotlightHotkeyInput(settings.spotlightHotkey);
    setOcrHotkeyInput(settings.ocrHotkey);
  }, [settings.globalHotkey, settings.mapModeHotkey, settings.clickThroughHotkey, settings.spotlightHotkey, settings.ocrHotkey]);

  useEffect(() => {
    let active = true;
    getOcrLanguages()
      .then((info) => {
        if (active) setOcrLangs(info);
      })
      .catch(error=>{if(active)setOcrError(String(error))});
    return () => {
      active = false;
    };
  }, []);

  const noticeTimer = useRef<number>();
  const deferred = useDeferredSave();
  const commitSeq = useRef(0);
  useEffect(() => () => {
    ++commitSeq.current;
    window.clearTimeout(noticeTimer.current);
  }, []);

  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  const commitRef = useRef<(next: AppSettings) => Promise<void>>(async () => {});

  useEffect(() => {
    if (!capturingHoldKey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === "Escape") {
        setCapturingHoldKey(false);
        setHoldKeyError(null);
        return;
      }
      const scan = keyboardCodeToScanCode(e.code);
      if (scan === null) {
        setCapturingHoldKey(false);
        setHoldKeyError("Esc, модификаторы Ctrl/Alt/Shift, Win и F11 зарезервированы");
        return;
      }
      setCapturingHoldKey(false);
      setHoldKeyError(null);
      void commitRef.current({ ...draftRef.current, mapHoldKeyScan: scan });
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [capturingHoldKey]);

  const commit = async (next: AppSettings) => {
    deferred.cancel();
    if (next.cleanupFolder !== next.screenshotsDir) {
      next = { ...next, autoCleanScreenshots: false, cleanupFolder: "" };
    }
    const seq = ++commitSeq.current;
    window.clearTimeout(noticeTimer.current);
    setDraft(next);
    try {
      await onSaveSettings(next);
      if (seq !== commitSeq.current) return;
      setSaveNotice("Сохранено");
    } catch (err) {
      if (seq !== commitSeq.current) return;
      setDraft(settings);
      setSaveNotice(`Ошибка сохранения: ${String(err)}`);
      return;
    }
    noticeTimer.current = window.setTimeout(() => setSaveNotice(null), 1800);
  };
  commitRef.current = commit;

  const preview = (next: AppSettings) => {
    ++commitSeq.current;
    setDraft(next);
    deferred.schedule(() => void commit(next));
  };

  return (
    <div className="page-container pilot-settings">
      <div className="page-header">
        <div>
          <h1 className="page-title">Настройки и диагностика (PvE)</h1>
          <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
            100% локальное приложение без внедрения в процесс EFT и без сетевой телеметрии
          </div>
        </div>
        <button type="button" className="btn btn-sm" onClick={() =>
          void openMarkerTuning().catch(error => window.alert(String(error)))}>
          Отладка значков карты
        </button>
        {saveNotice && (
          <span className="badge badge-completed">{saveNotice}</span>
        )}
      </div>

      <div className="settings-grid">
        <section className="panel-card">
          <div className="field-row-inline">
            <h2>Папки Escape from Tarkov</h2>
            <button
              type="button"
              className="btn btn-sm"
              onClick={onRestartWatchers}
            >
              <RefreshCw size={12} />
              Перезапустить вотчеры
            </button>
          </div>

          <div className="field-row">
            <span className="field-label">
              Папка логов EFT (оставьте пустой для автоопределения)
            </span>
            <div className="input-group">
              <input
                className="input"
                placeholder={
                  detectedPaths.eftLogsDir ?? "Автопоиск (D:\\EFT\\Logs / BSG / Steam)"
                }
                value={draft.eftLogsDir}
                onChange={(e) =>
                  setDraft({ ...draft, eftLogsDir: e.target.value })
                }
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  const p = await browseFolder("Выберите папку Logs игры EFT");
                  if (p) commit({ ...draft, eftLogsDir: p });
                }}
              >
                <FolderOpen size={13} />
                Обзор
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => commit({ ...draft, eftLogsDir: "" })}
                title="Сбросить на автопоиск"
              >
                <RotateCcw size={13} />
              </button>
            </div>
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
              Активный путь:{" "}
              {watcherStatus.logsPath ||
                detectedPaths.eftLogsDir ||
                "не найден"}
              {watcherStatus.activeSession
                ? ` · сессия: ${watcherStatus.activeSession}`
                : ""}
            </span>
          </div>

          <div className="field-row">
            <span className="field-label">
              Папка скриншотов EFT (по умолчанию OneDrive / Документы\Escape from Tarkov\Screenshots)
            </span>
            <div className="input-group">
              <input
                className="input"
                placeholder={detectedPaths.screenshotsDir ?? "Автопоиск"}
                value={draft.screenshotsDir}
                onChange={(e) =>
                  setDraft({ ...draft, screenshotsDir: e.target.value, autoCleanScreenshots: false, cleanupFolder: "" })
                }
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  const p = await browseFolder(
                    "Выберите папку Screenshots игры EFT"
                  );
                  if (p) commit({ ...draft, screenshotsDir: p });
                }}
              >
                <FolderOpen size={13} />
                Обзор
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => commit({ ...draft, screenshotsDir: "" })}
                title="Сбросить на автопоиск"
              >
                <RotateCcw size={13} />
              </button>
            </div>
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
              Активный путь:{" "}
              {watcherStatus.screensPath ||
                detectedPaths.screenshotsDir ||
                "не найден"}
            </span>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            onClick={() => commit(draft)}
          >
            Применить пути
          </button>
        </section>

        <section className="panel-card">
          <h2>Скриншоты, Map Mode и горячие клавиши</h2>

          <label className="layer-check">
            <span className="layer-check-label">
              Автоудалять скриншоты после чтения координат
            </span>
            <input
              type="checkbox"
              checked={draft.autoCleanScreenshots}
              onChange={async (e) => {
                if (!e.target.checked) {
                  await commit({ ...draft, autoCleanScreenshots: false, cleanupFolder: "" });
                  return;
                }
                try {
                  const folder = await chooseCleanupFolder();
                  if (folder) await commit({ ...draft, screenshotsDir: folder, cleanupFolder: folder, autoCleanScreenshots: true });
                } catch (err) { setSaveNotice(String(err)); }
              }}
            />
          </label>
          <small>{draft.autoCleanScreenshots ? `Очистка в папке ${draft.cleanupFolder}` : "При включении выберите папку для очистки. Автопоиск используется только для чтения."}</small>

          <label className="layer-check">
            <span className="layer-check-label">
              Удалять в Корзину вместо окончательного удаления
            </span>
            <input
              type="checkbox"
              checked={draft.deleteToTrash}
              onChange={(e) =>
                commit({ ...draft, deleteToTrash: e.target.checked })
              }
            />
          </label>

          <div className="field-row-inline">
            <span className="field-label">Задержка перед удалением (мс)</span>
            <input
              type="number"
              min={150}
              max={3000}
              step={50}
              className="input"
              style={{ width: 90 }}
              value={draft.deleteDelayMs}
              onChange={(e) =>
                commit({
                  ...draft,
                  deleteDelayMs: Math.max(150, Number(e.target.value) || 250),
                })
              }
            />
          </div>

          <label className="layer-check">
            <span className="layer-check-label">
              Автоцентрировать карту на новой позиции игрока
            </span>
            <input
              type="checkbox"
              checked={draft.autoCenter}
              onChange={(e) =>
                commit({ ...draft, autoCenter: e.target.checked })
              }
            />
          </label>

          <label className="layer-check">
            <span className="layer-check-label">
              Автоматически переключать этаж по высоте Y
            </span>
            <input
              type="checkbox"
              checked={draft.autoFloor}
              onChange={(e) =>
                commit({ ...draft, autoFloor: e.target.checked })
              }
            />
          </label>

          <div className="panel-card" style={{ padding: 10, margin: "6px 0" }}>
            <div className="section-label">Экономия ресурсов</div>
            <label className="layer-check">
              <span className="layer-check-label">Игровой режим (Game Mode)</span>
              <input type="checkbox" checked={draft.gameModeEnabled ?? false}
                onChange={e => commit({ ...draft, gameModeEnabled: e.target.checked })} />
            </label>
            <label className="layer-check">
              <span className="layer-check-label">Включать при сворачивании окна</span>
              <input type="checkbox" checked={draft.autoGameModeOnMinimize ?? false}
                onChange={e => commit({ ...draft, autoGameModeOnMinimize: e.target.checked })} />
            </label>
            <label className="layer-check">
              <span className="layer-check-label">Включать на время рейда</span>
              <input type="checkbox" checked={draft.autoGameModeOnRaid ?? false}
                onChange={e => commit({ ...draft, autoGameModeOnRaid: e.target.checked })} />
            </label>
            <p className="muted">
              Отключает размытие, тени и декоративные анимации. Автообновление цен и сборок ждёт выхода из режима.
              Горячие клавиши, F11, OCR и ручное обновление доступны всегда.
            </p>
          </div>

          <label className="layer-check">
            <span className="layer-check-label">
              Авто-вход в Map Mode при загрузке рейда (из лога EFT)
            </span>
            <input
              type="checkbox"
              checked={draft.autoMapModeOnRaid}
              onChange={(e) =>
                commit({ ...draft, autoMapModeOnRaid: e.target.checked })
              }
            />
          </label>

          <label className="layer-check">
            <span className="layer-check-label">
              Авто-включение клик-сквозь при входе в Map Mode
            </span>
            <input
              type="checkbox"
              checked={draft.autoClickThroughInMapMode}
              onChange={(e) =>
                commit({
                  ...draft,
                  autoClickThroughInMapMode: e.target.checked,
                })
              }
            />
          </label>

          <div className="panel-card" style={{ padding: 10, margin: "6px 0", background: "var(--bg-input)" }}>
            <div className="section-label" style={{ marginTop: 0, marginBottom: 6 }}>
              Полноэкранный Map Mode по удержанию
            </div>

            <label className="layer-check">
              <span className="layer-check-label">
                Разворачивать карту на весь монитор при удержании клавиши (в видимом Map Mode)
              </span>
              <input
                type="checkbox"
                data-testid="toggle-map-hold-enabled"
                checked={draft.mapHoldEnabled}
                onChange={(e) =>
                  commit({ ...draft, mapHoldEnabled: e.target.checked })
                }
              />
            </label>

            <div className="field-row" style={{ marginTop: 6 }}>
              <span className="field-label">
                Клавиша разворота (работает в RU и EN раскладке)
              </span>
              <div className="map-hold-key-capture">
                <span className="badge" data-testid="map-hold-key-badge">
                  {formatMapHoldKeyLabel(draft.mapHoldKeyScan)}
                </span>
                <button
                  type="button"
                  className={`btn btn-sm${capturingHoldKey ? " btn-active" : ""}`}
                  disabled={!draft.mapHoldEnabled}
                  onClick={() => {
                    setHoldKeyError(null);
                    setCapturingHoldKey((v) => !v);
                  }}
                >
                  {capturingHoldKey ? "Нажмите клавишу… (Esc — отмена)" : "Назначить клавишу"}
                </button>
                <select
                  className="input"
                  style={{ width: "auto", minWidth: 110 }}
                  disabled={!draft.mapHoldEnabled}
                  value={
                    MAP_HOLD_PRESET_KEYS.some((p) => p.scan === draft.mapHoldKeyScan)
                      ? String(draft.mapHoldKeyScan)
                      : ""
                  }
                  onChange={(e) => {
                    if (!e.target.value) return;
                    setHoldKeyError(null);
                    void commit({ ...draft, mapHoldKeyScan: Number(e.target.value) });
                  }}
                >
                  {!MAP_HOLD_PRESET_KEYS.some((p) => p.scan === draft.mapHoldKeyScan) && (
                    <option value="">{formatMapHoldKeyLabel(draft.mapHoldKeyScan)}</option>
                  )}
                  {MAP_HOLD_PRESET_KEYS.map((preset) => (
                    <option key={preset.scan} value={preset.scan}>
                      {preset.label}
                    </option>
                  ))}
                </select>
                {draft.mapHoldKeyScan !== DEFAULT_MAP_HOLD_SCAN && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setHoldKeyError(null);
                      void commit({ ...draft, mapHoldKeyScan: DEFAULT_MAP_HOLD_SCAN });
                    }}
                  >
                    Сброс (H)
                  </button>
                )}
              </div>
              {holdKeyError && (
                <div style={{ fontSize: 11, color: "var(--accent-danger)", marginTop: 3 }}>
                  {holdKeyError}
                </div>
              )}
              {getMapHoldKeyPresetConflict(draft.mapHoldKeyScan) && (
                <div style={{ fontSize: 11, color: "var(--accent-amber)", marginTop: 3 }}>
                  Заметка EFT: выбранная клавиша по умолчанию {getMapHoldKeyPresetConflict(draft.mapHoldKeyScan)}. Рекомендуется свободная <b>H (Р)</b>.
                </div>
              )}
            </div>

            <div className="field-row-inline" style={{ marginTop: 6 }}>
              <span className="field-label">
                Порог удержания ({draft.mapHoldDelayMs} мс)
              </span>
              <input
                type="range"
                data-testid="map-hold-delay-slider"
                {...deferred.handlers}
                disabled={!draft.mapHoldEnabled}
                min={MIN_MAP_HOLD_DELAY_MS}
                max={MAX_MAP_HOLD_DELAY_MS}
                step={50}
                value={draft.mapHoldDelayMs}
                onChange={(e) =>
                  preview({
                    ...draft,
                    mapHoldDelayMs: Number(e.target.value),
                  })
                }
                style={{ width: 130, accentColor: "var(--accent-amber)" }}
              />
            </div>

            <div className="field-row" style={{ marginTop: 6 }}>
              <span className="field-label">
                Активация управления при развёрнутой карте
              </span>
              <div className="side-pill-group">
                <button
                  type="button"
                  data-testid="map-pin-button-left"
                  disabled={!draft.mapHoldEnabled}
                  className={`side-pill-btn${draft.mapPinButton === "left" ? " active" : ""}`}
                  onClick={() => void commit({ ...draft, mapPinButton: "left" })}
                >
                  ЛКМ (по умолчанию)
                </button>
                <button
                  type="button"
                  data-testid="map-pin-button-right"
                  disabled={!draft.mapHoldEnabled}
                  className={`side-pill-btn${draft.mapPinButton === "right" ? " active" : ""}`}
                  onClick={() => void commit({ ...draft, mapPinButton: "right" })}
                >
                  ПКМ
                </button>
                <button
                  type="button"
                  data-testid="map-pin-button-none"
                  disabled={!draft.mapHoldEnabled}
                  className={`side-pill-btn${draft.mapPinButton === "none" ? " active" : ""}`}
                  onClick={() => void commit({ ...draft, mapPinButton: "none" })}
                >
                  Только просмотр
                </button>
              </div>
              <div style={{ fontSize: 11, color: "var(--text-secondary)", marginTop: 3 }}>
                Пока держите {formatMapHoldKeyLabel(draft.mapHoldKeyScan)} — карта плавно разворачивается (~80–85% экрана), оставаясь в режиме просмотра (click-through, фокус и F11 сохраняются в игре).{" "}
                {draft.mapPinButton === "none"
                  ? "Активация кликом отключена: при отпускании клавиши карта плавно возвращается в мини-карту."
                  : draft.mapPinButton === "right"
                    ? "Одиночный клик ПКМ при зажатой клавише поглощается (без меню «Копировать/Вставить» и без проклика в EFT) и включает курсор и управление, пока клавиша зажата; для фиксации без удержания нажмите «Закрепить»."
                    : "Одиночный клик ЛКМ при зажатой клавише поглощается (не уходит в игру и окна под картой) и включает курсор и управление, пока клавиша зажата; для фиксации без удержания нажмите «Закрепить»."}
              </div>
            </div>
          </div>

          <label className="layer-check">
            <span className="layer-check-label">
              Автоматически скрывать карту после завершения рейда
            </span>
            <input
              type="checkbox"
              data-testid="toggle-auto-hide-raid-end"
              checked={draft.autoHideOnRaidEnd ?? true}
              onChange={(e) =>
                commit({ ...draft, autoHideOnRaidEnd: e.target.checked })
              }
            />
          </label>

          <label className="layer-check">
            <span className="layer-check-label">
              Автоматически открывать карту при заходе в новый рейд (без перехвата фокуса)
            </span>
            <input
              type="checkbox"
              data-testid="toggle-auto-open-raid-start"
              checked={draft.autoOpenOnRaidStart ?? true}
              onChange={(e) =>
                commit({ ...draft, autoOpenOnRaidStart: e.target.checked })
              }
            />
          </label>

          <label className="layer-check">
            <span className="layer-check-label">
              Автосверка квестов с логами EFT (при старте, рейде и смене сессии)
            </span>
            <input
              type="checkbox"
              data-testid="toggle-auto-sync-quests"
              checked={draft.autoSyncQuestsFromLogs ?? true}
              onChange={(e) =>
                commit({
                  ...draft,
                  autoSyncQuestsFromLogs: e.target.checked,
                })
              }
            />
          </label>

          <label className="layer-check" style={{ paddingLeft: 14 }}>
            <span
              className="layer-check-label"
              style={{
                opacity: (draft.autoSyncQuestsFromLogs ?? true) ? 1 : 0.55,
              }}
            >
              Дополнительно сверять квесты по PrintScreen (поиск позиции игрока)
            </span>
            <input
              type="checkbox"
              data-testid="toggle-sync-quests-screenshot"
              disabled={!(draft.autoSyncQuestsFromLogs ?? true)}
              checked={draft.syncQuestsOnScreenshot ?? true}
              onChange={(e) =>
                commit({
                  ...draft,
                  syncQuestsOnScreenshot: e.target.checked,
                })
              }
            />
          </label>
          <div
            style={{
              fontSize: 11,
              color: "var(--text-secondary)",
              paddingLeft: 14,
              marginTop: -2,
              marginBottom: 4,
            }}
          >
            Сверка читает только официальные текстовые логи EFT (принятые, сданные и проваленные квесты type 10/11/12) с 0% вмешательством в память игры.
          </div>

          <label className="layer-check">
            <span className="layer-check-label">
              Автофильтр выходов по стороне рейда (ЧВК / Дикий)
            </span>
            <input
              type="checkbox"
              data-testid="toggle-auto-filter-side"
              checked={draft.autoFilterExtractsBySide ?? true}
              onChange={(e) =>
                commit({
                  ...draft,
                  autoFilterExtractsBySide: e.target.checked,
                })
              }
            />
          </label>

          <label className="layer-check">
            <span className="layer-check-label">
              Авто-OCR списка выходов (O+O) из скриншотов координат
            </span>
            <input
              type="checkbox"
              data-testid="toggle-auto-exfil-ocr"
              checked={draft.autoExfilOcrOnScreenshot ?? true}
              onChange={(e) =>
                commit({
                  ...draft,
                  autoExfilOcrOnScreenshot: e.target.checked,
                })
              }
            />
          </label>

          <div className="field-row-inline">
            <span className="field-label">
              Прозрачность карты в Map Mode ({Math.round(draft.mapOpacity * 100)}%)
            </span>
            <input
              type="range"
              {...deferred.handlers}
              min={15}
              max={100}
              value={Math.round(draft.mapOpacity * 100)}
              onChange={(e) =>
                preview({
                  ...draft,
                  mapOpacity: Math.max(0.15, Math.min(1, Number(e.target.value) / 100)),
                })
              }
              style={{ width: 130, accentColor: "var(--accent-amber)" }}
            />
          </div>

          <label className="field-row-inline" style={{ cursor: "pointer" }}>
            <span className="field-label">
              Приглушать метки, маршрут и игрока вместе с картой в Map Mode
            </span>
            <input
              type="checkbox"
              checked={draft.mapFadeMarkers}
              onChange={(e) =>
                commit({
                  ...draft,
                  mapFadeMarkers: e.target.checked,
                })
              }
              style={{ accentColor: "var(--accent-amber)" }}
            />
          </label>

          <div className="field-row">
            <span className="field-label">
              Хоткей скрыть / показать окно
            </span>
            <input
              className="input"
              value={hotkeyInput}
              onChange={(e) => setHotkeyInput(e.target.value)}
              placeholder="CommandOrControl+Shift+M"
            />
          </div>

          <div className="field-row">
            <span className="field-label">
              Хоткей «Map Mode» (чистая карта поверх игры)
            </span>
            <input
              className="input"
              value={mapHotkeyInput}
              onChange={(e) => setMapHotkeyInput(e.target.value)}
              placeholder="CommandOrControl+Shift+O"
            />
          </div>

          <div className="field-row">
            <span className="field-label">
              Хоткей замка «Click-through» (клики сквозь карту в игру)
            </span>
            <input
              className="input"
              value={clickHotkeyInput}
              onChange={(e) => setClickHotkeyInput(e.target.value)}
              placeholder="CommandOrControl+Shift+L"
            />
          </div>

          <div className="field-row">
            <span className="field-label">
              Хоткей «Quick-Spotlight» (быстрая проверка цен / патронов / квеста поверх игры)
            </span>
            <input
              className="input"
              value={spotlightHotkeyInput}
              onChange={(e) => setSpotlightHotkeyInput(e.target.value)}
              placeholder="CommandOrControl+Shift+K"
            />
          </div>

          <label className="layer-check" style={{ marginTop: 4 }}>
            <span className="layer-check-label">
              Опциональный OCR-сканер цены под курсором (Windows.Media.Ocr, 0% CPU в простое)
            </span>
            <input
              type="checkbox"
              checked={draft.ocrEnabled}
              onChange={(e) =>
                commit({ ...draft, ocrEnabled: e.target.checked })
              }
            />
          </label>

          <div className="field-row">
            <span className="field-label">
              Хоткей OCR-проверки цены у курсора
            </span>
            <div className="input-group">
              <input
                className="input"
                value={ocrHotkeyInput}
                onChange={(e) => setOcrHotkeyInput(e.target.value)}
                placeholder="Alt+Q"
              />
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() =>
                  onUpdateHotkeys(
                    hotkeyInput,
                    mapHotkeyInput,
                    clickHotkeyInput,
                    spotlightHotkeyInput,
                    ocrHotkeyInput
                  )
                }
              >
                Назначить все
              </button>
            </div>
          </div>

          {ocrError && <div role="status">OCR недоступен: {ocrError}. Карта и журнал работают без распознавания.</div>}
          {ocrLangs && (
            <div className="ocr-lang-status">
              <div className="field-row-inline" style={{ width: "100%" }}>
                <span className="field-label" style={{ margin: 0 }}>
                  Языковые пакеты Windows OCR:
                </span>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <span
                    className={`ocr-lang-chip${ocrLangs.hasRu ? " is-ok" : " is-missing"}`}
                  >
                    RU {ocrLangs.hasRu ? "✓" : "✗"}
                  </span>
                  <span
                    className={`ocr-lang-chip${ocrLangs.hasEn ? " is-ok" : " is-missing"}`}
                  >
                    EN {ocrLangs.hasEn ? "✓" : "✗"}
                  </span>
                </div>
              </div>
              {ocrLangs.supported && (!ocrLangs.hasRu || !ocrLangs.hasEn) && (
                <div style={{ fontSize: 11, color: "var(--accent-amber)", marginTop: 4 }}>
                  Для смешанных названий (напр. «.50 BMG M21» или «Патрон BP») установите оба языка в Windows: Параметры → Время и язык → Язык и регион.
                </div>
              )}
              {!ocrLangs.supported && (
                <div style={{ fontSize: 11, color: "var(--text-secondary)", marginTop: 4 }}>
                  Windows.Media.Ocr работает только при запуске .exe в Windows 10/11.
                </div>
              )}
            </div>
          )}

          <div className="field-row" style={{ marginTop: 6 }}>
            <span className="field-label">
              Длительность показа OCR-окна при сканировании (
              {draft.ocrToastDurationSec ?? 4} сек)
            </span>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <input
                type="range"
                {...deferred.handlers}
                data-testid="ocr-toast-duration"
                min={2}
                max={15}
                step={1}
                style={{ flex: "1 1 160px" }}
                value={draft.ocrToastDurationSec ?? 4}
                onChange={(e) =>
                  preview({
                    ...draft,
                    ocrToastDurationSec: Number(e.target.value),
                  })
                }
              />
              <div style={{ display: "flex", gap: 4 }}>
                {[3, 4, 6, 8, 12].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    className={`btn btn-sm${
                      (draft.ocrToastDurationSec ?? 4) === sec
                        ? " btn-primary"
                        : ""
                    }`}
                    onClick={() =>
                      commit({ ...draft, ocrToastDurationSec: sec })
                    }
                  >
                    {sec}с
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="field-row-inline" style={{ marginTop: 6, paddingTop: 8, borderTop: "1px solid var(--border-subtle)" }}>
            <div>
              <div style={{ fontSize: 12, fontWeight: 600 }}>
                База цен PvE и патронов{dictionary ? ` (${dictionary.items.length} поз.)` : ""}
              </div>
              <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                Обновляется раз в час · {updatedAt ? updatedAt.slice(0, 16).replace("T", " ") : "нет даты локального обновления"}
              </div>
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void testOcrToast()}
                title={`Показать всплывающую OCR-карточку на ${draft.ocrToastDurationSec ?? 4} сек`}
              >
                Тест OCR-окна
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={marketSyncing}
                onClick={() => void onSyncMarket()}
              >
                <RefreshCw size={12} className={marketSyncing ? "spin" : ""} />
                {marketSyncing ? "Загрузка..." : "Обновить цены"}
              </button>
            </div>
          </div>

          <div ref={dictionaryHost}>
            <OcrDictionary maps={maps} items={dictionary?.items ?? EMPTY_NAMES} writes={writes} />
            {dictionaryOpen && dictionaryError && <p role="alert">Не удалось открыть названия: {dictionaryError} <button type="button" className="btn btn-sm" onClick={() => setDictionaryAttempt(n => n + 1)}>Повторить</button></p>}
          </div>

          <div className="freshness-block">
            <div className="freshness-block-title">Свежесть локальных кэшей</div>
            <FreshnessPanel freshness={catalogFreshness} />
          </div>
        </section>

        {import.meta.env.DEV && <section className="panel-card">
          <h2>Симулятор PvE-событий (проверка без игры)</h2>
          <div className="field-row">
            <span className="field-label">Тест смены локации из лога (scene preset)</span>
            <div className="input-group">
              <select
                className="input"
                value={simMap}
                onChange={(e) => setSimMap(e.target.value)}
              >
                <option value="bigmap">Таможня (bigmap)</option>
                <option value="woods">Лес (woods)</option>
                <option value="sandbox">Эпицентр (sandbox)</option>
                <option value="tarkovstreets">Улицы Таркова (tarkovstreets)</option>
                <option value="interchange">Развязка (interchange)</option>
                <option value="shoreline">Берег (shoreline)</option>
                <option value="rezervbase">Резерв (rezervbase)</option>
                <option value="factory4_day">Завод (factory4_day)</option>
                <option value="lighthouse">Маяк (lighthouse)</option>
                <option value="laboratory">Лаборатория (laboratory)</option>
              </select>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  await simulateLogLines([
                    `2026-12-07 18:30:00.000|0.16|Info|application|scene preset path:maps/${simMap}.bundle`,
                  ]);
                  setSaveNotice("Карта переключена (симуляция)");
                  setTimeout(() => setSaveNotice(null), 2200);
                }}
              >
                <Play size={12} />
                Сменить карту
              </button>
            </div>
          </div>

          <div className="field-row">
            <span className="field-label">
              Тест окончания рейда (автоскрытие карты и автосверка квестов)
            </span>
            <div className="input-group">
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  await simulateLogLines([
                    "2026-12-09 18:45:00.000|1.3.5|Info|backend|---> Request HTTPS, id [178]: URL: https://gw-pve-04.escapefromtarkov.com/client/match/local/end",
                  ]);
                  setSaveNotice("Рейд завершён (симуляция)");
                  setTimeout(() => setSaveNotice(null), 2200);
                }}
              >
                <Play size={12} />
                Завершить рейд
              </button>
              <button
                type="button"
                data-testid="sim-scav-raid"
                className="btn btn-sm"
                onClick={async () => {
                  await simulateLogLines([
                    '2026-12-10 19:00:00.000|1.3.5|Info|application|GroupMatchRaidSettings {"side":"Savage","location":"bigmap"}',
                  ]);
                  setSaveNotice("Симуляция: рейд за Дикого");
                  setTimeout(() => setSaveNotice(null), 2200);
                }}
              >
                <Play size={12} />
                Рейд за Дикого
              </button>
              <button
                type="button"
                data-testid="sim-oo-exfils"
                className="btn btn-sm"
                onClick={async () => {
                  const normKey =
                    simMap === "bigmap"
                      ? "customs"
                      : simMap === "factory4_day"
                        ? "factory"
                        : simMap === "laboratory"
                          ? "labs"
                          : simMap;
                  const targetMap =
                    maps.find((m) => m.normalizedName === normKey) ?? maps[0];
                  if (targetMap) {
                    const lines =
                      targetMap.normalizedName === "customs"
                        ? ["Выходы 32:14", "ЗБ-1011", "ЗБ-1013", "А-Выход у общаги"]
                        : [
                            "Выходы 25:00",
                            ...targetMap.extracts.slice(0, 3).map((e) => e.name),
                          ];
                    await simulateExfilOcr(lines, targetMap.normalizedName, targetMap);
                    setSaveNotice("Симуляция O+O: активные выходы применены");
                    setTimeout(() => setSaveNotice(null), 2200);
                  }
                }}
              >
                <Play size={12} />
                Симуляция O+O
              </button>
            </div>
          </div>

          <div className="field-row">
            <span className="field-label">Тест скриншота с координатами</span>
            <div className="input-group">
              <input
                className="input"
                value={simCoords}
                onChange={(e) => setSimCoords(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  try {
                    await simulateScreenshot(simCoords);
                    setSaveNotice("Позиция отправлена на карту");
                  } catch (err) {
                    setSaveNotice(
                      err instanceof Error ? err.message : "Ошибка координат"
                    );
                  }
                  setTimeout(() => setSaveNotice(null), 2200);
                }}
              >
                <Play size={12} />
                Метка игрока
              </button>
            </div>
          </div>

        </section>}
        {customMaps.length > 0 && (
          <section className="panel-card">
              <div className="section-label">Мои откалиброванные карты</div>
              {customMaps.map((cm) => (
                <div key={cm.id} className="field-row-inline">
                  <span style={{ fontSize: 12 }}>
                    {cm.title} ({cm.mapKey})
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => onDeleteCustomMap(cm.id)}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
          </section>
        )}

        <EventFeed log={eventLog} />
      </div>
    </div>
  );
}

function EventFeed({ log }: { log: EventLog }) {
  const events = useSyncExternalStore(log.subscribe, log.read, log.read);
  return (
    <section className="panel-card">
      <h2>Лента событий вотчеров</h2>
      <div className="event-feed">
        {events.length === 0 && (
          <div style={{ color: "var(--text-muted)" }}>Ожидание событий из логов EFT и папки Screenshots...</div>
        )}
        {events.map((ev, idx) => (
          <div key={idx} className="event-line">
            <span className="event-time">[{ev.time}]</span>
            <span className={ev.level === "warn" ? "event-warn" : ""}>{ev.text}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
