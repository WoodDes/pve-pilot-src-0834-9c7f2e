import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { buildCompare } from "../lib/buildCompare";
import { plural } from "../lib/plural";
import { CatalogImage } from "./CatalogImage";
import { CatalogRows, CatalogTableBody } from "./CatalogRows";
import {
  formatRub,
  normalizeSearch,
  POPULAR_CALIBERS,
  swapKeyboardLayout,
} from "../lib/marketUtils";
import { AutoBuildClient, type AutoBuildEngineKind } from "../lib/autoBuildClient";
import {
  type AutoBuildRequest,
  buildAvailabilityProfile,
  parseBudgetInput,
} from "../lib/autoBuildProtocol";
import {
  SIGHT_CATEGORY_LABELS,
  SIGHT_MODE_LABELS,
  SIGHT_MODES,
  type SightMode,
  TRADER_NAMES,
} from "../lib/buildRules";
import { type BuildValidation, validateBuild } from "../lib/buildValidator";
import {
  type AutoBuildGoal,
  type AutoBuildResult,
  buildFromPreset,
  buildShoppingList,
  collectSlotTree,
  computeModRowMetrics,
  computeWeaponStats,
  findConflicts,
  formatShoppingListText,
  indexWeaponCatalog,
  type ModRowMetrics,
  pruneOrphanSlots,
} from "../lib/weaponBuilder";
import type {
  ModPriceOption,
  SavedWeaponBuild,
  WeaponBase,
  WeaponCatalog,
  WeaponMod,
  WeaponSlotDef,
} from "../types/models";

const GunsmithPanel = lazy(()=>import("./GunsmithPanel"));
interface WeaponBuilderViewProps {
  gunsmithTaskId?:string|null;
  closeGunsmith?:()=>void;
  catalog: WeaponCatalog;
  savedBuilds: SavedWeaponBuild[];
  syncing: boolean;
  onSyncWeapons: () => Promise<void>;
  onSaveBuilds: (next: SavedWeaponBuild[]) => Promise<boolean>;
  /** v0.6.3: PMC level from quest progress (availability of flea offers). */
  playerLevel?: number;
  onUpdatePlayerLevel?: (lvl: number) => void;
  /** v0.6.3: trader LL from settings (missing traders = LL4). */
  traderLevels?: Record<string, number>;
  onUpdateTraderLevels?: (next: Record<string, number>) => void;
}

const GOAL_LABELS: Record<AutoBuildGoal, string> = {
  min_recoil: "Мин. отдача",
  max_ergo: "Макс. эрго",
  balanced: "Баланс",
  budget: "Бюджет",
};

interface LastAutoBuild {
  req: AutoBuildRequest;
  result: AutoBuildResult;
  via: AutoBuildEngineKind;
  wallMs: number;
  /** Monotonic run id (E2E waits for a new id after each click). */
  seq: number;
}

function sameSlots(a: Record<string, string>, b: Record<string, string>): boolean {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => a[k] === b[k]);
}

const pluralErrors=(n:number)=>plural(n,["ошибка","ошибки","ошибок"]);

type ModSortKey =
  | "name"
  | "price"
  | "ergo"
  | "pricePerErgo"
  | "recoil"
  | "pricePerRecoil"
  | "accuracy"
  | "velocity"
  | "loudness"
  | "weight"
  | "slotsCount";

function formatPriceSource(opt?: ModPriceOption | null): string {
  if (!opt || opt.priceRub <= 0) return "Нет в продаже";
  if (opt.sourceType === "flea") {
    return `Барахолка PvE${opt.minFleaLevel ? ` (с ${opt.minFleaLevel} ур.)` : ""}`;
  }
  const trader = opt.traderName || "Торговец";
  const ll = opt.traderLevel ? ` LL${opt.traderLevel}` : "";
  const barter = opt.sourceType === "barter" ? "Обмен: " : "";
  const quest = opt.taskUnlock ? " · квест" : "";
  return `${barter}${trader}${ll}${quest}`;
}

function formatSigned(val: number, suffix = ""): string {
  if (Math.abs(val) < 0.005) return `0${suffix}`;
  const rounded = Math.round(val * 100) / 100;
  return `${rounded > 0 ? "+" : ""}${rounded}${suffix}`;
}

function formatDeltaBadge(
  curr: number,
  defVal: number | null,
  lowerIsBetter: boolean,
  unit = "",
  decimals = 1
): { text: string; tone: "good" | "bad" } | null {
  if (defVal == null) return null;
  const diff = curr - defVal;
  if (Math.abs(diff) < (decimals >= 2 ? 0.01 : 0.05)) return null;
  const factor = Math.pow(10, decimals);
  const r = Math.round(diff * factor) / factor;
  if (r === 0) return null;
  const isGood = lowerIsBetter ? r < 0 : r > 0;
  return {
    text: `${r > 0 ? "+" : ""}${r}${unit}`,
    tone: isGood ? "good" : "bad",
  };
}

interface SlotBranchProps {
  slotDefs: WeaponSlotDef[];
  prefix: string;
  depth: number;
  slots: Record<string, string>;
  modsById: Map<string, WeaponMod>;
  onOpenSlot: (path: string, slot: WeaponSlotDef) => void;
  onClearSlot: (path: string) => void;
}

function SlotBranch({
  slotDefs,
  prefix,
  depth,
  slots,
  modsById,
  onOpenSlot,
  onClearSlot,
}: SlotBranchProps) {
  return (
    <>
      {slotDefs.map((sl) => {
        const path = prefix ? `${prefix}/${sl.id}` : sl.id;
        const modId = slots[path];
        const mod = modId ? modsById.get(modId) ?? null : null;
        const requiredEmpty = sl.required && !mod;

        return (
          <div key={path} className="weapon-slot-node">
            <div
              role="button"
              tabIndex={0}
              data-testid={`slot-${sl.id}`}
              data-slot-path={path}
              className={`weapon-slot-card${requiredEmpty ? " is-required-empty" : ""}`}
              onClick={() => onOpenSlot(path, sl)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onOpenSlot(path, sl);
                }
              }}
            >
              <div className="weapon-slot-thumb">
                {mod?.iconLink ? (
                  <CatalogImage kind="part" src={mod.iconLink} alt="" loading="lazy" />
                ) : (
                  <span style={{ color: "var(--text-muted)", fontSize: 16 }}>
                    +
                  </span>
                )}
              </div>

              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 11,
                    color: requiredEmpty ? "#f08a8a" : "var(--text-secondary)",
                  }}
                >
                  <span>{sl.name}</span>
                  {sl.required && (
                    <span
                      className="badge"
                      style={{
                        background: requiredEmpty
                          ? "rgba(201, 77, 77, 0.2)"
                          : "rgba(217, 164, 65, 0.14)",
                        color: requiredEmpty ? "#f08a8a" : "var(--accent-amber)",
                      }}
                    >
                      обяз.
                    </span>
                  )}
                  <span style={{ color: "var(--text-muted)" }}>
                    ({sl.allowedItemIds.length})
                  </span>
                </div>

                {mod ? (
                  <>
                    <div
                      style={{
                        fontWeight: 600,
                        fontSize: 12,
                        color: "var(--text-primary)",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {mod.name}
                    </div>
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        gap: 8,
                        fontSize: 11,
                        color: "var(--text-secondary)",
                        marginTop: 1,
                      }}
                    >
                      <span className="mono" style={{ color: "var(--accent-amber)" }}>
                        {mod.bestPrice?.priceRub ? formatRub(mod.bestPrice.priceRub) : "—"}
                      </span>
                      <span>{formatPriceSource(mod.bestPrice)}</span>
                      {Math.abs(mod.ergonomicsModifier) > 0.01 && (
                        <span
                          style={{
                            color:
                              mod.ergonomicsModifier > 0 ? "#8ee09e" : "#f08a8a",
                          }}
                        >
                          Эрго {formatSigned(mod.ergonomicsModifier)}
                        </span>
                      )}
                      {Math.abs(mod.recoilModifier) > 0.01 && (
                        <span
                          style={{
                            color: mod.recoilModifier < 0 ? "#8ee09e" : "#f08a8a",
                          }}
                        >
                          Отдача {formatSigned(mod.recoilModifier, "%")}
                        </span>
                      )}
                    </div>
                  </>
                ) : (
                  <div
                    style={{
                      fontSize: 12,
                      color: requiredEmpty ? "#f08a8a" : "var(--text-muted)",
                    }}
                  >
                    {requiredEmpty
                      ? "Не выбран обязательный модуль — нажмите для выбора"
                      : "Пусто — нажмите для выбора обвеса"}
                  </div>
                )}
              </div>

              {mod && (
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  title="Снять модуль"
                  onClick={(e) => {
                    e.stopPropagation();
                    onClearSlot(path);
                  }}
                >
                  <X size={12} />
                </button>
              )}
            </div>

            {mod && mod.slots.length > 0 && depth < 6 && (
              <div className="weapon-slot-children">
                <SlotBranch
                  slotDefs={mod.slots}
                  prefix={path}
                  depth={depth + 1}
                  slots={slots}
                  modsById={modsById}
                  onOpenSlot={onOpenSlot}
                  onClearSlot={onClearSlot}
                />
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

export function WeaponBuilderView({
  gunsmithTaskId,closeGunsmith,
  catalog,
  savedBuilds,
  syncing,
  onSyncWeapons,
  onSaveBuilds,
  playerLevel = 1,
  onUpdatePlayerLevel,
  traderLevels,
  onUpdateTraderLevels,
}: WeaponBuilderViewProps) {
  const index = useMemo(() => indexWeaponCatalog(catalog), [catalog]);

  // v0.6.3: auto-builder runs in a Web Worker (synchronous fallback when Worker is unavailable).
  const clientRef = useRef<AutoBuildClient | null>(null);
  const [gameClient,setGameClient]=useState<AutoBuildClient|null>(null);
  useEffect(() => {
    const client = new AutoBuildClient(catalog, index);
    clientRef.current = client;
    setGameClient(client);
    return () => {
      client.dispose();
      if (clientRef.current === client) clientRef.current = null;
    };
  }, [catalog, index]);

  const [hideQuestLocked, setHideQuestLocked] = useState<boolean>(false);

  // Keyed by value: App passes `settings.traderLevels ?? {}` (a new object on every render).
  const traderLevelsKey = JSON.stringify(traderLevels ?? {});
  const availability = useMemo(
    () => buildAvailabilityProfile(playerLevel, JSON.parse(traderLevelsKey) as Record<string, number>, !hideQuestLocked),
    [playerLevel, traderLevelsKey, hideQuestLocked]
  );

  // Catalog filter state
  const [search, setSearch] = useState("");
  const [selectedClass, setSelectedClass] = useState<string>("all");
  const [selectedCaliber, setSelectedCaliber] = useState<string>("all");

  // Editor state
  const [selectedWeaponId, setSelectedWeaponId] = useState<string | null>(null);
  const [slots, setSlots] = useState<Record<string, string>>({});
  const [ammoId, setAmmoId] = useState<string | null>(null);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [budgetRub, setBudgetRub] = useState<number>(150000);
  const [budgetInput, setBudgetInput] = useState<string>("150000");
  const [budgetInputError, setBudgetInputError] = useState<string | null>(null);
  const [buildNameInput, setBuildNameInput] = useState<string>("");
  const [presetsExpanded, setPresetsExpanded] = useState<boolean>(false);
  const [copiedShop, setCopiedShop] = useState<boolean>(false);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const [practicalAutoBuild, setPracticalAutoBuild] = useState<boolean>(true);
  const [budgetWarning, setBudgetWarning] = useState<string | null>(null);
  const [sightMode, setSightMode] = useState<SightMode>("collimator");
  const [allowExpensive, setAllowExpensive] = useState<boolean>(false);
  const [availabilityOpen, setAvailabilityOpen] = useState<boolean>(false);
  const [autoBusy, setAutoBusy] = useState<AutoBuildGoal | null>(null);
  const [lastAuto, setLastAuto] = useState<LastAutoBuild | null>(null);
  const [autoError, setAutoError] = useState<string | null>(null);
  const autoSeqRef = useRef(0);
  const invalidatePending = () => {
    ++autoSeqRef.current;
    setAutoBusy(null);
    setAutoError(null);
  };

  // Mod Picker Modal state
  const [modalSlot, setModalSlot] = useState<{
    path: string;
    slot: WeaponSlotDef;
  } | null>(null);
  const [modSearch, setModSearch] = useState<string>("");
  const [sortKey, setSortKey] = useState<ModSortKey>("recoil");
  const [sortAsc, setSortAsc] = useState<boolean>(true);

  const weaponClasses = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of catalog.weapons) {
      if (!map.has(w.classKey)) {
        map.set(w.classKey, w.className || w.classKey);
      }
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1], "ru"));
  }, [catalog.weapons]);

  const weaponCalibers = useMemo(() => {
    const counts = new Map<string, number>();
    for (const w of catalog.weapons) {
      if (!w.caliberLabel) continue;
      counts.set(w.caliberLabel, (counts.get(w.caliberLabel) ?? 0) + 1);
    }
    return Array.from(counts.keys()).sort((a, b) => {
      const ia = POPULAR_CALIBERS.indexOf(a);
      const ib = POPULAR_CALIBERS.indexOf(b);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return (counts.get(b) ?? 0) - (counts.get(a) ?? 0);
    });
  }, [catalog.weapons]);

  const filteredWeapons = useMemo(() => {
    const q = normalizeSearch(search);
    const qSwap = normalizeSearch(swapKeyboardLayout(search));
    const useSwap = Boolean(qSwap && qSwap !== q);
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    const swapTerms = useSwap ? qSwap.split(/\s+/).filter(Boolean) : [];

    return catalog.weapons.filter((w) => {
      if (selectedClass !== "all" && w.classKey !== selectedClass) return false;
      if (selectedCaliber !== "all" && w.caliberLabel !== selectedCaliber) {
        return false;
      }
      if (terms.length === 0) return true;
      const hay = `${normalizeSearch(w.name)} ${normalizeSearch(w.shortName)} ${normalizeSearch(w.enSlug)} ${normalizeSearch(w.caliberLabel)} ${normalizeSearch(w.className)}`;
      if (terms.every((t) => hay.includes(t))) return true;
      if (useSwap && swapTerms.every((t) => hay.includes(t))) return true;
      return false;
    });
  }, [catalog.weapons, search, selectedClass, selectedCaliber]);

  const groupedWeapons = useMemo(() => {
    const groups = new Map<string, { className: string; items: WeaponBase[] }>();
    for (const w of filteredWeapons) {
      const g = groups.get(w.classKey) ?? {
        className: w.className || w.classKey,
        items: [],
      };
      g.items.push(w);
      groups.set(w.classKey, g);
    }
    return Array.from(groups.values());
  }, [filteredWeapons]);

  const selectedWeapon = selectedWeaponId
    ? index.weaponsById.get(selectedWeaponId) ?? null
    : null;

  const weaponPresets = useMemo(
    () =>
      selectedWeapon
        ? index.presetsByWeapon.get(selectedWeapon.id) ?? []
        : [],
    [index.presetsByWeapon, selectedWeapon]
  );

  const defaultPreset = useMemo(
    () =>
      weaponPresets.find((p) => p.isDefault || p.id === selectedWeapon?.defaultPresetId) ??
      weaponPresets[0] ??
      null,
    [weaponPresets, selectedWeapon]
  );

  const traderPresets = useMemo(
    () => weaponPresets.filter((p) => p.id !== defaultPreset?.id),
    [weaponPresets, defaultPreset]
  );

  const allowedAmmos = useMemo(() => {
    if (!selectedWeapon) return [];
    const list = selectedWeapon.allowedAmmoIds
      .map((id) => index.ammosById.get(id))
      .filter((a): a is NonNullable<typeof a> => Boolean(a));
    if (list.length === 0 && selectedWeapon.defaultAmmoId) {
      const defA = index.ammosById.get(selectedWeapon.defaultAmmoId);
      if (defA) list.push(defA);
    }
    return list;
  }, [index.ammosById, selectedWeapon]);

  const defaultStats = useMemo(() => {
    if (!selectedWeapon || !defaultPreset) return null;
    const defSlots = buildFromPreset(index, selectedWeapon.id, defaultPreset.id);
    return computeWeaponStats(
      index,
      selectedWeapon.id,
      defSlots,
      selectedWeapon.defaultAmmoId
    );
  }, [index, selectedWeapon, defaultPreset]);

  const stats = useMemo(
    () =>
      selectedWeapon
        ? computeWeaponStats(index, selectedWeapon.id, slots, ammoId, availability)
        : null,
    [index, selectedWeapon, slots, ammoId, availability]
  );

  const shoppingList = useMemo(
    () =>
      selectedWeapon
        ? buildShoppingList(index, selectedWeapon.id, slots, availability)
        : [],
    [index, selectedWeapon, slots, availability]
  );

  /**
   * Validator status line: the auto-build validation while the slots are untouched,
   * a live re-validation (same options) after manual edits.
   */
  const validatorStatus = useMemo((): {
    validation: BuildValidation;
    manual: boolean;
  } | null => {
    if (!selectedWeapon || !lastAuto || lastAuto.result.weaponId !== selectedWeapon.id) return null;
    if (sameSlots(slots, lastAuto.result.slots)) {
      return { validation: lastAuto.result.validation, manual: false };
    }
    const r = lastAuto.req;
    return {
      validation: validateBuild(index, selectedWeapon.id, slots, {
        goal: r.goal,
        budgetRub: r.budgetRub,
        practical: r.practical,
        sightMode: r.sightMode,
        availability: r.availability,
        allowExpensive: r.allowExpensive,
      }),
      manual: true,
    };
  }, [index, selectedWeapon, slots, lastAuto]);

  const weaponSavedBuilds = useMemo(
    () =>
      selectedWeapon
        ? savedBuilds.filter((b) => b.weaponId === selectedWeapon.id)
        : [],
    [savedBuilds, selectedWeapon]
  );

  const openWeaponEditor = (weapon: WeaponBase, customBuild?: SavedWeaponBuild) => {
    setSelectedWeaponId(weapon.id);
    setModalSlot(null);
    setModSearch("");
    setPresetsExpanded(false);
    setCopiedShop(false);
    setBudgetWarning(null);
    setLastAuto(null);
    invalidatePending();

    if (customBuild) {
      setSlots(pruneOrphanSlots(index, weapon.id, customBuild.slots));
      setAmmoId(customBuild.ammoId ?? weapon.defaultAmmoId ?? null);
      setActivePresetId(null);
      setBuildNameInput(customBuild.name);
      return;
    }

    const presets = index.presetsByWeapon.get(weapon.id) ?? [];
    const def =
      presets.find((p) => p.isDefault || p.id === weapon.defaultPresetId) ??
      presets[0] ??
      null;
    if (def) {
      setSlots(buildFromPreset(index, weapon.id, def.id));
      setActivePresetId(def.id);
    } else {
      setSlots({});
      setActivePresetId(null);
    }
    setAmmoId(weapon.defaultAmmoId ?? weapon.allowedAmmoIds[0] ?? null);
    setBuildNameInput(`${weapon.shortName} Моя`);
  };

  const handleLoadPreset = (presetId: string) => {
    if (!selectedWeapon) return;
    invalidatePending();
    setSlots(buildFromPreset(index, selectedWeapon.id, presetId));
    setActivePresetId(presetId);
    setBudgetWarning(null);
    setLastAuto(null);
  };

  /** Commits the budget field; returns the parsed value or null (keeps the previous budget). */
  const commitBudgetInput = (raw: string = budgetInput): number | null => {
    const parsed = parseBudgetInput(raw);
    if (parsed === null) {
      setBudgetInputError("Введите сумму от 1 000 ₽ (например 150000, 150 000 или 150к)");
      setBudgetInput(String(budgetRub));
      return null;
    }
    setBudgetInputError(null);
    setBudgetRub(parsed);
    setBudgetInput(String(parsed));
    return parsed;
  };

  const handleAutoBuild = async (goal: AutoBuildGoal, budgetOverride?: number) => {
    if (!selectedWeapon) return;
    let budget = budgetRub;
    if (budgetOverride !== undefined) {
      budget = budgetOverride;
      setBudgetRub(budgetOverride);
      setBudgetInput(String(budgetOverride));
      setBudgetInputError(null);
    } else if (goal === "budget") {
      const parsed = commitBudgetInput();
      if (parsed === null) return;
      budget = parsed;
    }
    const client = clientRef.current ?? new AutoBuildClient(catalog, index, { forceSync: true });
    const req: AutoBuildRequest = {
      weaponId: selectedWeapon.id,
      goal,
      budgetRub: budget,
      practical: practicalAutoBuild,
      sightMode,
      allowExpensive,
      availability,
    };
    const seq = ++autoSeqRef.current;
    setAutoBusy(goal);
    setAutoError(null);
    try {
      const out = await client.run(req);
      if (seq !== autoSeqRef.current) return; // A later request or manual edit takes precedence.
      const result = out.result;
      setSlots(result.slots);
      setActivePresetId(null);
      setLastAuto({ req, result, via: out.via, wallMs: out.wallMs, seq });
      if (result.status === "infeasible") {
        setBudgetWarning(
          goal === "budget" && result.minCost !== null
            ? `Бюджет ${formatRub(budget)} недостижим: минимальная рабочая сборка стоит ${formatRub(result.minCost)}`
            : result.notes[0] ?? "Нет допустимой сборки при текущих ограничениях"
        );
      } else {
        setBudgetWarning(null);
      }
    } catch (e) {
      if (seq !== autoSeqRef.current) return;
      if (String(e).includes("disposed") || String(e).includes("superseded")) return;
      setAutoError(`Ошибка автоподбора: ${String(e)}`);
    } finally {
      if (seq === autoSeqRef.current) setAutoBusy(null);
    }
  };

  const handleEquipMod = (path: string, modId: string | null) => {
    if (!selectedWeapon) return;
    invalidatePending();
    const next = { ...slots };
    if (!modId) {
      delete next[path];
    } else {
      next[path] = modId;
    }
    setSlots(pruneOrphanSlots(index, selectedWeapon.id, next));
    setActivePresetId(null);
    setModalSlot(null);
    setBudgetWarning(null);
  };

  const handleSaveCurrentBuild = async () => {
    if (!selectedWeapon) return;
    const name = buildNameInput.trim() || `${selectedWeapon.shortName} сборка`;
    const newBuild: SavedWeaponBuild = {
      id: `wb-${Date.now()}`,
      name,
      weaponId: selectedWeapon.id,
      ammoId,
      slots: pruneOrphanSlots(index, selectedWeapon.id, slots),
      updatedAt: new Date().toISOString(),
    };
    const next = [newBuild, ...savedBuilds];
    setSaveFeedback(null);
    if (!await onSaveBuilds(next)) return;
    setSaveFeedback("Сборка сохранена");
    setTimeout(() => setSaveFeedback(null), 2000);
  };

  const handleDeleteBuild = async (buildId: string) => {
    const next = savedBuilds.filter((b) => b.id !== buildId);
    setSaveFeedback(null);
    await onSaveBuilds(next);
  };

  useEffect(() => {
    if (!modalSlot) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setModalSlot(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modalSlot]);

  const preparedRows = useMemo(() => {
    if (!modalSlot || !selectedWeapon) return [];
    const rows: Array<{
      mod: WeaponMod;
      text: string;
      metrics: ModRowMetrics;
      conflicts: string[];
      equipped: boolean;
    }> = [];

    const equippedId = slots[modalSlot.path] ?? null;

    for (const id of modalSlot.slot.allowedItemIds) {
      const mod = index.modsById.get(id);
      if (!mod) continue;
      rows.push({
        mod,
        text: `${normalizeSearch(mod.name)} ${normalizeSearch(mod.shortName)} ${normalizeSearch(mod.enSlug)}`,
        metrics: computeModRowMetrics(mod),
        conflicts: findConflicts(
          index,
          selectedWeapon.id,
          slots,
          modalSlot.path,
          mod.id
        ),
        equipped: equippedId === mod.id,
      });
    }

    return rows;
  }, [modalSlot, selectedWeapon, slots, index]);

  const sortedRows = useMemo(() => {
    const dir = sortAsc ? 1 : -1;
    return [...preparedRows].sort((a, b) => {
      if (sortKey === "name") {
        return a.mod.name.localeCompare(b.mod.name, "ru") * dir;
      }
      const va = a.metrics[sortKey === "price" ? "priceRub" : sortKey];
      const vb = b.metrics[sortKey === "price" ? "priceRub" : sortKey];
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return (va - vb) * dir;
    });

  }, [preparedRows, sortKey, sortAsc]);

  const modalRows = useMemo(() => {
    const q = normalizeSearch(modSearch);
    if (!q) return sortedRows;
    const swapped = normalizeSearch(swapKeyboardLayout(modSearch));
    const terms = q.split(/\s+/);
    const alt = swapped && swapped !== q ? swapped.split(/\s+/) : null;
    return sortedRows.filter(({ text }) => terms.every(t => text.includes(t)) || alt?.every(t => text.includes(t)));
  }, [sortedRows, modSearch]);

  const toggleSort = (key: ModSortKey) => {
    if (sortKey === key) {
      setSortAsc((v) => !v);
    } else {
      setSortKey(key);
      // Natural defaults: recoil lowest first, ergo/slots/accuracy highest first, prices lowest first
      setSortAsc(
        key === "recoil" ||
          key === "price" ||
          key === "pricePerErgo" ||
          key === "pricePerRecoil" ||
          key === "weight" ||
          key === "loudness" ||
          key === "name"
      );
    }
  };

  const renderSortMark = (key: ModSortKey) =>
    sortKey === key ? (sortAsc ? " ▲" : " ▼") : "";

  const [compareOpen,setCompareOpen]=useState(false),[firstBuild,selectFirst]=useState(""),[secondBuild,selectSecond]=useState("");
  const snapshot = selectedWeapon?{id:"@current",name:"Текущая",weaponId:selectedWeapon.id,slots,ammoId,updatedAt:""}:null;
  const compareOptions=snapshot?[snapshot,...savedBuilds]:savedBuilds;
  const a=compareOpen&&compareOptions.find(x=>x.id===firstBuild);
  const b=compareOpen&&compareOptions.find(x=>x.id===secondBuild);
  const compareRows=a&&b&&a.id!==b.id&&index.weaponsById.has(a.weaponId)&&index.weaponsById.has(b.weaponId)?buildCompare(computeWeaponStats(index,a.weaponId,a.slots,a.ammoId,availability),computeWeaponStats(index,b.weaponId,b.slots,b.ammoId,availability)):null;
  const tools = <>
    {gunsmithTaskId && <Suspense fallback={<p role="status">Читаются игровые условия…</p>}><GunsmithPanel key={gunsmithTaskId} taskId={gunsmithTaskId} client={catalog.weapons.length?gameClient:null} source={catalog.source} availability={availability} onClose={()=>closeGunsmith?.()} onApply={(base,next)=>{const w=index.weaponsById.get(base);if(w){openWeaponEditor(w);setSlots(next);setActivePresetId(null);closeGunsmith?.()}}}/></Suspense>}
    <div className="pilot-build-panel"><button className="btn btn-sm" aria-expanded={compareOpen} onClick={()=>setCompareOpen(v=>!v)}>Сравнить две сборки</button>{compareOpen&&<div aria-label="Сравнение игровых сборок">
     <p>Выберите две разные сборки: сохранённые или текущую из редактора.</p>
     {([["Сборка A",firstBuild,selectFirst],["Сборка Б",secondBuild,selectSecond]] as const).map(([title,value,set])=><label key={title}>{title} <select className="input" value={value} onChange={e=>set(e.target.value)}><option value="">Выберите сборку</option>{compareOptions.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>)}
     {compareRows&&a&&b&&<table><thead><tr><th>Показатель EFT</th><th>{a.name}</th><th>{b.name}</th></tr></thead><tbody>{compareRows.map(r=><tr key={r.key}><th scope="row">{r.label}</th><td>{r.a?.toLocaleString("ru")??"Нет цены"}</td><td>{r.b?.toLocaleString("ru")??"Нет цены"}</td></tr>)}</tbody></table>}
    </div>}</div>
  </>;
  // ===== SCREEN 1: WEAPON CATALOG =====
  if (!selectedWeapon || !stats) {
    return (
      <section className="weapon-builder-page">
        {tools}
        <div className="page-header">
          <div>
            <h1 className="page-title">Сборки оружия</h1>
            <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              {catalog.weapons.length} стволов · {catalog.mods.length} модулей ·{" "}
              {catalog.presets.length} сборок · источник: {catalog.source}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={syncing}
            onClick={() => void onSyncWeapons()}
          >
            <RefreshCw size={14} className={syncing ? "spin" : ""} />
            {syncing ? "Загрузка..." : "Обновить базу"}
          </button>
        </div>

        <CatalogRows groups={groupedWeapons} renderCard={(w) => {
          const presets = index.presetsByWeapon.get(w.id) ?? [];
          const preset = (w.defaultPresetId ? index.presetsById.get(w.defaultPresetId) : undefined) ??
            presets.find(p => p.isDefault) ?? presets[0];
          const price = w.bestPrice?.priceRub ?? preset?.fleaPrice ?? null;
          const image = preset?.imageLink || w.imageLink || w.iconLink;
          return (
            <button key={w.id} type="button" data-testid={`weapon-card-${w.id}`} className="weapon-card"
              onClick={() => openWeaponEditor(w)}>
              <div className="weapon-card-img-box">
                <CatalogImage src={image} alt="" loading="lazy" />
              </div>
              <div className="weapon-card-title">{w.shortName}</div>
              <div style={{ fontSize: 11, color: "var(--text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {w.name}
              </div>
              <div className="weapon-card-sub">
                <span className="badge">{w.caliberLabel}</span>
                <span className="mono" style={{ color: "var(--accent-amber)", fontWeight: 600 }}>
                  {price ? formatRub(price) : "—"}
                </span>
              </div>
              <div className="weapon-card-stats">
                <span>Эрго: {preset?.ergonomics ?? w.ergonomics}</span>
                <span>·</span>
                <span>Отд: {preset?.recoilVertical ?? w.recoilVertical}/{preset?.recoilHorizontal ?? w.recoilHorizontal}</span>
                <span>·</span>
                <span>{w.fireRate} в/м</span>
              </div>
            </button>
          );
        }}>
          {savedBuilds.length > 0 && (
            <div className="weapon-saved-strip">
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  color: "var(--text-secondary)",
                }}
              >
                Мои сборки ({savedBuilds.length}):
              </span>
              {savedBuilds.map((b) => {
                const w = index.weaponsById.get(b.weaponId);
                return (
                  <div key={b.id} className="weapon-saved-chip">
                    <button
                      type="button"
                      onClick={() => w && openWeaponEditor(w, b)}
                      style={{ fontWeight: 600 }}
                    >
                      {b.name}
                      {w ? ` (${w.shortName})` : ""}
                    </button>
                    <button
                      type="button"
                      title="Удалить сборку"
                      onClick={() => void handleDeleteBuild(b.id)}
                      style={{ color: "var(--text-muted)" }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div className="weapon-filter-bar">
            <div className="search-input-wrap">
              <Search size={14} className="search-icon" />
              <input
                data-testid="weapon-search-input"
                className="input"
                placeholder="Поиск оружия (АК-74М, M4A1, 5.45, MP7... можно в любой раскладке)"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <div className="caliber-chips">
              <button
                type="button"
                className={`chip-btn${selectedClass === "all" ? " active" : ""}`}
                onClick={() => setSelectedClass("all")}
              >
                Все классы ({catalog.weapons.length})
              </button>
              {weaponClasses.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`chip-btn${selectedClass === key ? " active" : ""}`}
                  onClick={() => setSelectedClass(key)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="caliber-chips">
              <button
                type="button"
                className={`chip-btn${selectedCaliber === "all" ? " active" : ""}`}
                onClick={() => setSelectedCaliber("all")}
              >
                Все калибры
              </button>
              {weaponCalibers.map((cal) => (
                <button
                  key={cal}
                  type="button"
                  className={`chip-btn${selectedCaliber === cal ? " active" : ""}`}
                  onClick={() => setSelectedCaliber(cal)}
                >
                  {cal}
                </button>
              ))}
            </div>
          </div>

        </CatalogRows>
      </section>
    );
  }

  // ===== SCREEN 2: WEAPON BUILDER EDITOR =====
  const equippedSlotTree = collectSlotTree(index, selectedWeapon.id, slots);

  return (
    <section className="weapon-builder-page" data-testid="weapon-editor">
      {tools}
      <div className="page-header" style={{ flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => { invalidatePending(); setSelectedWeaponId(null); }}
          >
            <ArrowLeft size={14} />
            Все стволы
          </button>
          <div>
            <h1 className="page-title" style={{ fontSize: 16 }}>
              {selectedWeapon.name}
            </h1>
            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
              {selectedWeapon.className} · Калибр {selectedWeapon.caliberLabel} ·
              установлено модулей:{" "}
              {equippedSlotTree.filter((n) => Boolean(n.installedMod)).length}
            </div>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          {defaultPreset && (
            <button
              type="button"
              className={`btn btn-sm${activePresetId === defaultPreset.id ? " btn-active" : ""}`}
              onClick={() => handleLoadPreset(defaultPreset.id)}
            >
              По умолчанию
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              invalidatePending();
              setSlots({});
              setActivePresetId(null);
              setBudgetWarning(null);
              setLastAuto(null);
            }}
          >
            Снять всё
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={syncing}
            onClick={() => void onSyncWeapons()}
          >
            <RefreshCw size={13} className={syncing ? "spin" : ""} />
            Обновить базу
          </button>
        </div>
      </div>

      <div className="weapon-editor-shell">
        {/* LEFT COLUMN: Preview + Stats + Trader Presets + Shopping List */}
        <div className="weapon-editor-col">
          <div className="weapon-preview-card">
            <div className="weapon-preview-stage">
              <CatalogImage kind="preset"
                data-testid="weapon-preview-img"
                src={
                  defaultPreset?.imageLink ||
                  selectedWeapon.imageLink ||
                  selectedWeapon.iconLink
                }
                alt={selectedWeapon.name}
              />
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <div>
                <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                  Мин. стоимость сборки (PvE)
                </div>
                <div
                  className="mono"
                  data-testid="weapon-total-price"
                  style={{
                    fontSize: 18,
                    fontWeight: 700,
                    color: "var(--accent-amber)",
                  }}
                >
                  {formatRub(stats.totalPrice)}
                </div>
              </div>
              <div style={{ textAlign: "right", fontSize: 11, color: "var(--text-secondary)" }}>
                <div>Основа: {formatRub(stats.weaponPrice)}</div>
                <div>Обвесы: {formatRub(stats.modsPrice)}</div>
                {stats.unavailableCount > 0 && (
                  <div data-testid="weapon-unavailable-count" style={{ color: "#f08a8a" }}>
                    Недоступно (ур. {availability.playerLevel}/LL): {stats.unavailableCount}
                  </div>
                )}
              </div>
            </div>

            {stats.missingRequiredSlots > 0 && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "6px 8px",
                  borderRadius: "var(--radius-sm)",
                  background: "rgba(201, 77, 77, 0.14)",
                  border: "1px solid rgba(201, 77, 77, 0.45)",
                  color: "#f08a8a",
                  fontSize: 11,
                }}
              >
                <AlertTriangle size={14} />
                <span>
                  Оружие неработоспособно: не заполнены обязательные слоты (
                  {stats.missingRequiredSlots})
                </span>
              </div>
            )}

            {/* Local Save / Мои сборки */}
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input
                data-testid="weapon-build-name-input"
                className="input"
                style={{ flex: 1, minWidth: 0, padding: "4px 8px", fontSize: 12 }}
                placeholder="Название сборки..."
                value={buildNameInput}
                onChange={(e) => setBuildNameInput(e.target.value)}
              />
              <button
                type="button"
                data-testid="btn-save-weapon-build"
                className="btn btn-sm btn-primary"
                onClick={() => void handleSaveCurrentBuild()}
              >
                <Save size={13} />
                Сохранить
              </button>
            </div>
            {saveFeedback && (
              <div style={{ fontSize: 11, color: "#8ee09e" }}>{saveFeedback}</div>
            )}

            {weaponSavedBuilds.length > 0 && (
              <div className="weapon-saved-strip">
                {weaponSavedBuilds.map((b) => (
                  <div key={b.id} className="weapon-saved-chip">
                    <button
                      type="button"
                      onClick={() => openWeaponEditor(selectedWeapon, b)}
                    >
                      {b.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteBuild(b.id)}
                      title="Удалить"
                    >
                      <X size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 12 Weapon Characteristics */}
          <div className="weapon-stats-panel" data-testid="weapon-stats-panel">
            <div className="section-label" style={{ marginTop: 0 }}>
              Характеристики оружия
            </div>

            {(() => {
              const dErgo = formatDeltaBadge(
                stats.ergonomics,
                defaultStats?.ergonomics ?? null,
                false,
                "",
                1
              );
              const dRV = formatDeltaBadge(
                stats.recoilVertical,
                defaultStats?.recoilVertical ?? null,
                true,
                "",
                0
              );
              const dRH = formatDeltaBadge(
                stats.recoilHorizontal,
                defaultStats?.recoilHorizontal ?? null,
                true,
                "",
                0
              );
              const dMoa = formatDeltaBadge(
                stats.moa,
                defaultStats?.moa ?? null,
                true,
                "",
                2
              );
              const dVel = formatDeltaBadge(
                stats.muzzleVelocity,
                defaultStats?.muzzleVelocity ?? null,
                false,
                " м/с",
                0
              );
              const dWeight = formatDeltaBadge(
                stats.weight,
                defaultStats?.weight ?? null,
                true,
                " кг",
                2
              );

              const rows: Array<{
                label: string;
                value: string;
                delta?: { text: string; tone: "good" | "bad" } | null;
                testId?: string;
              }> = [
                {
                  label: "Эргономика",
                  value: String(stats.ergonomics),
                  delta: dErgo,
                  testId: "stat-ergo",
                },
                {
                  label: "Отдача верт. (с патроном)",
                  value: String(stats.recoilVertical),
                  delta: dRV,
                  testId: "stat-recoil-v",
                },
                {
                  label: "Отдача верт. без патрона (как tarkov.dev)",
                  value: String(stats.recoilVerticalWeapon),
                  testId: "stat-recoil-v-weapon",
                },
                {
                  label: "Отдача гориз. (с патроном)",
                  value: String(stats.recoilHorizontal),
                  delta: dRH,
                  testId: "stat-recoil-h",
                },
                {
                  label: "Отдача гориз. без патрона (как tarkov.dev)",
                  value: String(stats.recoilHorizontalWeapon),
                  testId: "stat-recoil-h-weapon",
                },
                {
                  label: "Модификатор отдачи",
                  value: `${stats.recoilPct}%`,
                },
                {
                  label: "Точность (MOA, с патроном)",
                  value: `${stats.moa} угл. мин.`,
                  delta: dMoa,
                  testId: "stat-moa",
                },
                {
                  label: "Точность без патрона (как tarkov.dev)",
                  value: `${stats.moaWeapon} угл. мин.`,
                  testId: "stat-moa-weapon",
                },
                {
                  label: "Бонус точности",
                  value: formatSigned(stats.accuracyModPct, "%"),
                },
                {
                  label: "Нач. скорость",
                  value: `${stats.muzzleVelocity} м/с`,
                  delta: dVel,
                },
                {
                  label: "Шумность",
                  value: formatSigned(stats.loudness),
                },
                {
                  label: "Вес",
                  value: `${stats.weight.toFixed(2)} кг`,
                  delta: dWeight,
                },
                {
                  label: "Прицельная дальность",
                  value: stats.sightingRange > 0 ? `${stats.sightingRange} м` : "Нет данных",
                },
                {
                  label: "Скорострельность",
                  value: `${stats.fireRate} выст/мин`,
                },
                {
                  label: "Режимы огня",
                  value: stats.fireModesLabel,
                },
              ];

              return rows.map((r) => (
                <div key={r.label} className="weapon-stat-row">
                  <span style={{ color: "var(--text-secondary)" }}>{r.label}</span>
                  <span className="weapon-stat-val" data-testid={r.testId}>
                    <span>{r.value}</span>
                    {r.delta && (
                      <span className={`weapon-stat-delta ${r.delta.tone}`}>
                        ({r.delta.text})
                      </span>
                    )}
                  </span>
                </div>
              ));
            })()}
          </div>

          {/* Collapsible Trader / Factory Presets */}
          {traderPresets.length > 0 && (
            <div className="weapon-stats-panel">
              <button
                type="button"
                onClick={() => setPresetsExpanded((v) => !v)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  width: "100%",
                  fontWeight: 600,
                  fontSize: 12,
                  color: "var(--text-primary)",
                }}
              >
                <span>Сборки торговцев ({traderPresets.length})</span>
                {presetsExpanded ? (
                  <ChevronDown size={14} />
                ) : (
                  <ChevronRight size={14} />
                )}
              </button>
              {presetsExpanded && (
                <div style={{ display: "flex", flexDirection: "column", gap: 5, marginTop: 4 }}>
                  {traderPresets.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={`btn btn-sm${activePresetId === p.id ? " btn-active" : ""}`}
                      style={{ justifyContent: "space-between" }}
                      onClick={() => handleLoadPreset(p.id)}
                    >
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                        {p.shortName || p.name}
                      </span>
                      <span className="mono" style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                        Э {p.ergonomics} · Отд {p.recoilVertical}
                        {p.buyFromTrader?.priceRub
                          ? ` · ${formatRub(p.buyFromTrader.priceRub)}`
                          : p.fleaPrice
                            ? ` · ${formatRub(p.fleaPrice)}`
                            : ""}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Grouped Shopping List */}
          <div className="weapon-stats-panel" data-testid="weapon-shopping-list">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 6,
              }}
            >
              <div className="section-label" style={{ margin: 0 }}>
                Список покупок ({shoppingList.length})
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  const text = formatShoppingListText(
                    selectedWeapon.name,
                    shoppingList,
                    stats.totalPrice
                  );
                  void navigator.clipboard?.writeText(text);
                  setCopiedShop(true);
                  setTimeout(() => setCopiedShop(false), 1800);
                }}
              >
                {copiedShop ? <Check size={12} /> : <Copy size={12} />}
                {copiedShop ? "Скопировано" : "Копировать список"}
              </button>
            </div>
            <div className="weapon-shopping-list">
              {shoppingList.map((entry) => (
                <div
                  key={entry.id}
                  className={`weapon-shopping-row${entry.available === false ? " is-locked" : ""}`}
                  data-available={entry.available === false ? "false" : "true"}
                >
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontWeight: entry.isBaseWeapon ? 650 : 500,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {entry.count > 1 ? `${entry.count}× ` : ""}
                      {entry.shortName || entry.name}
                    </div>
                    <div style={{ fontSize: 10, color: "var(--text-muted)" }}>
                      {formatPriceSource(entry.bestPrice)}
                    </div>
                    {entry.available === false && (
                      <div
                        data-testid="shopping-lock-reason"
                        style={{ fontSize: 10, color: "#f08a8a" }}
                      >
                        Недоступно: {entry.lockReason ?? "нет в продаже"}
                      </div>
                    )}
                    {entry.available !== false && entry.fromDefaultPreset && entry.lockReason && (
                      <div
                        data-testid="shopping-preset-note"
                        style={{ fontSize: 10, color: "var(--text-secondary)" }}
                      >
                        {entry.lockReason}
                      </div>
                    )}
                  </div>
                  <span
                    className="mono"
                    style={{
                      color:
                        entry.totalPrice > 0
                          ? "var(--accent-amber)"
                          : "var(--text-muted)",
                      fontWeight: 600,
                    }}
                  >
                    {entry.totalPrice > 0 ? formatRub(entry.totalPrice) : "—"}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: Auto-Build + Ammo Selector + Recursive Slots */}
        <div className="weapon-editor-col">
          <div className="weapon-autobuild-bar" data-testid="autobuild-panel" aria-busy={autoBusy !== null}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                fontSize: 12,
                fontWeight: 600,
                color: "var(--accent-amber)",
                marginRight: 4,
              }}
            >
              <Sparkles size={13} />
              Автоподбор:
            </span>
            {(["min_recoil", "max_ergo", "balanced"] as const).map((goal) => (
              <button
                key={goal}
                type="button"
                data-testid={`autobuild-${goal.replace("_", "-")}`}
                className={`btn btn-sm${lastAuto?.req.goal === goal && !validatorStatus?.manual ? " btn-active" : ""}`}
                disabled={autoBusy !== null}
                onClick={() => void handleAutoBuild(goal)}
              >
                {autoBusy === goal ? "Подбор…" : GOAL_LABELS[goal]}
              </button>
            ))}
            <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <input
                data-testid="autobuild-budget-input"
                type="text"
                inputMode="numeric"
                className="input"
                style={{
                  width: 100,
                  padding: "3px 6px",
                  fontSize: 12,
                  borderColor: budgetInputError ? "rgba(201, 77, 77, 0.8)" : undefined,
                }}
                value={budgetInput}
                title="Бюджет сборки, ₽ (можно 150 000 или 150к)"
                onChange={(e) => {
                  setBudgetInput(e.target.value);
                  setBudgetInputError(null);
                }}
                onBlur={() => {
                  if (budgetInput.trim() !== String(budgetRub)) commitBudgetInput();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (autoBusy !== null) return;
                    void handleAutoBuild("budget");
                  }
                }}
              />
              <button
                type="button"
                data-testid="autobuild-budget-btn"
                className={`btn btn-sm${lastAuto?.req.goal === "budget" && !validatorStatus?.manual ? " btn-active" : ""}`}
                disabled={autoBusy !== null}
                onClick={() => void handleAutoBuild("budget")}
              >
                {autoBusy === "budget" ? "Подбор…" : "Бюджет (₽)"}
              </button>
            </div>
            <label
              className="field-row-inline"
              style={{
                fontSize: 11,
                color: "var(--text-secondary)",
                marginLeft: 4,
                cursor: "pointer",
              }}
              title="Обязательны магазин (мин. ёмкость) и прицел; без подствольных гранатомётов и тепловизоров/ПНВ, прицелы по выбранному режиму"
            >
              <input
                type="checkbox"
                data-testid="autobuild-practical-toggle"
                checked={practicalAutoBuild}
                onChange={(e) => setPracticalAutoBuild(e.target.checked)}
              />
              <span>Боевая сборка</span>
            </label>
            <label
              className="field-row-inline"
              style={{ fontSize: 11, color: "var(--text-secondary)", cursor: "pointer" }}
              title="Разрешить позиции барахолки дороже 5× медианы слота (выбросы цены)"
            >
              <input
                type="checkbox"
                data-testid="autobuild-allow-expensive"
                checked={allowExpensive}
                onChange={(e) => setAllowExpensive(e.target.checked)}
              />
              <span>Разрешить дорогие</span>
            </label>
          </div>

          <div
            className="weapon-autobuild-bar"
            data-testid="autobuild-sight-mode"
            style={{ paddingTop: 0 }}
            title={
              practicalAutoBuild
                ? "Режим прицела для боевой сборки (не более 1 основного прицела)"
                : "Без «Боевой сборки» разрешены любые прицелы"
            }
          >
            <span style={{ fontSize: 11, color: "var(--text-secondary)", marginRight: 2 }}>
              Прицел:
            </span>
            {SIGHT_MODES.map((mode) => (
              <button
                key={mode}
                type="button"
                data-testid={`autobuild-sight-${mode}`}
                className={`btn btn-sm${sightMode === mode ? " btn-active" : ""}`}
                aria-pressed={sightMode === mode}
                disabled={!practicalAutoBuild}
                onClick={() => setSightMode(mode)}
              >
                {SIGHT_MODE_LABELS[mode]}
              </button>
            ))}
            <button
              type="button"
              data-testid="autobuild-availability-toggle"
              className="btn btn-sm"
              style={{ marginLeft: "auto" }}
              onClick={() => setAvailabilityOpen((v) => !v)}
              title="Уровень ЧВК и уровни лояльности торговцев для цен автоподбора"
            >
              {availabilityOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              Доступность: ур. {availability.playerLevel}
              {Object.keys(availability.traderLevels ?? {}).length > 0 ? " · LL свои" : " · LL4"}
              {hideQuestLocked ? " · без квестов" : ""}
            </button>
          </div>

          {availabilityOpen && (
            <div className="weapon-stats-panel" data-testid="autobuild-availability">
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <label className="field-row-inline" style={{ fontSize: 12 }}>
                  <span>Уровень ЧВК</span>
                  <input
                    data-testid="autobuild-player-level"
                    type="number"
                    min={1}
                    max={79}
                    className="input"
                    style={{ width: 64, padding: "3px 6px", fontSize: 12 }}
                    value={availability.playerLevel}
                    disabled={!onUpdatePlayerLevel}
                    onChange={(e) => {
                      const v = Math.round(Number(e.target.value));
                      if (Number.isFinite(v) && v >= 1 && v <= 79) onUpdatePlayerLevel?.(v);
                    }}
                  />
                </label>
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  Барахолка PvE с 15 ур. (у части позиций выше). Уровень берётся из прогресса квестов.
                </span>
                <label
                  className="field-row-inline"
                  style={{ fontSize: 12, cursor: "pointer", marginLeft: "auto" }}
                  title="Исключать предложения торговцев, открываемые за выполнение квестов"
                >
                  <input
                    type="checkbox"
                    data-testid="autobuild-hide-quest-locked"
                    checked={hideQuestLocked}
                    onChange={(e) => setHideQuestLocked(e.target.checked)}
                  />
                  <span>Скрывать квестовые модули</span>
                </label>
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))",
                  gap: 6,
                  marginTop: 6,
                }}
              >
                {TRADER_NAMES.map((name) => {
                  const cur = availability.traderLevels?.[name] ?? 4;
                  return (
                    <label
                      key={name}
                      className="field-row-inline"
                      style={{ fontSize: 12, justifyContent: "space-between" }}
                    >
                      <span>{name}</span>
                      <select
                        data-testid={`autobuild-trader-ll-${name}`}
                        className="input"
                        style={{ padding: "2px 4px", fontSize: 12 }}
                        value={cur}
                        disabled={!onUpdateTraderLevels}
                        onChange={(e) => {
                          const next = { ...(traderLevels ?? {}) };
                          next[name] = Number(e.target.value);
                          onUpdateTraderLevels?.(next);
                        }}
                      >
                        {[1, 2, 3, 4].map((ll) => (
                          <option key={ll} value={ll}>
                            LL{ll}
                          </option>
                        ))}
                      </select>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {budgetInputError && (
            <div
              data-testid="autobuild-budget-input-error"
              style={{ fontSize: 11, color: "#f08a8a", padding: "0 2px" }}
            >
              {budgetInputError}
            </div>
          )}

          {budgetWarning && (
            <div
              data-testid="autobuild-budget-warning"
              data-status={lastAuto?.result.status ?? ""}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                flexWrap: "wrap",
                padding: "6px 10px",
                borderRadius: "var(--radius-sm)",
                background: "rgba(217, 164, 65, 0.14)",
                border: "1px solid rgba(217, 164, 65, 0.45)",
                color: "var(--accent-amber)",
                fontSize: 11,
              }}
            >
              <AlertTriangle size={14} />
              <span>{budgetWarning}</span>
              {lastAuto?.result.status === "infeasible" &&
                lastAuto.req.goal === "budget" &&
                lastAuto.result.minCost !== null && (
                  <button
                    type="button"
                    data-testid="autobuild-use-min-cost"
                    className="btn btn-sm"
                    disabled={autoBusy !== null}
                    onClick={() =>
                      void handleAutoBuild("budget", Math.ceil((lastAuto.result.minCost ?? 0) / 1000) * 1000)
                    }
                  >
                    Собрать за {formatRub(Math.ceil((lastAuto.result.minCost ?? 0) / 1000) * 1000)}
                  </button>
                )}
            </div>
          )}

          {autoError && (
            <div data-testid="autobuild-error" style={{ fontSize: 11, color: "#f08a8a" }}>
              {autoError}
            </div>
          )}

          {validatorStatus && lastAuto && (() => {
            const v = validatorStatus.validation;
            const errors = v.issues.filter((i) => i.severity === "error");
            const notes = v.issues.filter((i) => i.severity === "note");
            const f = v.facts;
            const ok = v.ok;
            const sight = f?.sights[0] ?? null;
            const parts: string[] = [];
            if (f?.hasMagazineSlot) {
              parts.push(
                f.magazineCapacity
                  ? `магазин ${f.magazineCapacity}${f.magazineMinCapacity ? ` (мин. ${f.magazineMinCapacity})` : ""}`
                  : "без магазина"
              );
            }
            if (sight) {
              parts.push(
                `прицел ${sight.shortName} (${SIGHT_CATEGORY_LABELS[sight.category]}${f && f.sights.length > 1 ? ` +${f.sights.length - 1}` : ""})`
              );
            }
            if (lastAuto.req.goal === "budget") {
              parts.push(
                lastAuto.result.status === "infeasible"
                  ? `мин. ${formatRub(lastAuto.result.minCost ?? 0)} > бюджет ${formatRub(lastAuto.req.budgetRub)}`
                  : `${formatRub(f?.totalPrice ?? 0)} ≤ ${formatRub(lastAuto.req.budgetRub)}`
              );
            }
            const statusKey = validatorStatus.manual ? "manual" : ok ? "ok" : "error";
            return (
              <div
                data-testid="autobuild-validator-status"
                data-status={statusKey}
                data-valid={ok ? "true" : "false"}
                data-engine={lastAuto.via}
                data-run-seq={lastAuto.seq}
                data-build-status={lastAuto.result.status}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 2,
                  padding: "6px 10px",
                  borderRadius: "var(--radius-sm)",
                  background: ok ? "rgba(90, 168, 105, 0.12)" : "rgba(201, 77, 77, 0.14)",
                  border: `1px solid ${ok ? "rgba(90, 168, 105, 0.45)" : "rgba(201, 77, 77, 0.45)"}`,
                  color: ok ? "#8ee09e" : "#f08a8a",
                  fontSize: 11,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  {ok ? <Check size={13} /> : <AlertTriangle size={13} />}
                  <b>
                    {ok
                      ? "Валидатор: сборка корректна"
                      : `Валидатор: ${errors.length} ${pluralErrors(errors.length)}`}
                  </b>
                  <span style={{ color: "var(--text-secondary)" }}>
                    {GOAL_LABELS[lastAuto.req.goal]}
                    {lastAuto.req.practical
                      ? ` · ${SIGHT_MODE_LABELS[lastAuto.req.sightMode]}`
                      : " · без ограничений"}
                    {parts.length > 0 ? ` · ${parts.join(" · ")}` : ""}
                    {validatorStatus.manual
                      ? " · изменено вручную"
                      : ` · ${lastAuto.result.elapsedMs} мс (${lastAuto.via === "worker" ? "фоновый поток" : "основной поток"})`}
                  </span>
                </div>
                {errors.map((i, k) => (
                  <div key={`e${k}`} data-testid="autobuild-validator-issue">
                    • {i.message}
                  </div>
                ))}
                {[...lastAuto.result.notes.filter(() => !validatorStatus.manual), ...notes.map((n) => n.message)]
                  .filter((msg, k, arr) => arr.indexOf(msg) === k)
                  .map((msg, k) => (
                    <div key={`n${k}`} style={{ color: "var(--text-secondary)" }}>
                      ℹ {msg}
                    </div>
                  ))}
              </div>
            );
          })()}

          {/* Ammo Slot */}
          {allowedAmmos.length > 0 && (
            <div className="weapon-slot-card" style={{ cursor: "default" }}>
              <div className="weapon-slot-thumb">
                <span style={{ fontSize: 11, fontWeight: 700, color: "var(--accent-amber)" }}>
                  Патрон
                </span>
              </div>
              <div>
                <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                  Патрон ({selectedWeapon.caliberLabel})
                </div>
                <select
                  data-testid="weapon-ammo-select"
                  className="input"
                  style={{ width: "100%", marginTop: 2, padding: "4px 6px", fontSize: 12 }}
                  value={ammoId ?? ""}
                  onChange={(e) => setAmmoId(e.target.value || null)}
                >
                  {allowedAmmos.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.shortName || a.name} · урон {a.damage} / пробит. {a.penetrationPower} ·{" "}
                      {a.initialSpeed} м/с
                      {a.recoilModifier
                        ? ` · отд ${formatSigned(a.recoilModifier, "%")}`
                        : ""}
                      {a.accuracyModifier
                        ? ` · точн ${formatSigned(a.accuracyModifier, "%")}`
                        : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div />
            </div>
          )}

          {/* Mod Slot Tree */}
          <div className="weapon-slot-tree">
            <SlotBranch
              slotDefs={selectedWeapon.slots}
              prefix=""
              depth={0}
              slots={slots}
              modsById={index.modsById}
              onOpenSlot={(path, slot) => {
                invalidatePending();
                setModSearch("");
                setModalSlot({ path, slot });
              }}
              onClearSlot={(path) => handleEquipMod(path, null)}
            />
          </div>
        </div>
      </div>

      {/* 12-COLUMN MOD PICKER MODAL («Выберите обвес») */}
      {modalSlot && (
        <div
          className="weapon-modal-backdrop"
          onClick={() => setModalSlot(null)}
        >
          <div
            className="weapon-modal-box"
            data-testid="weapon-mod-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="weapon-modal-header">
              <div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>
                  Выберите обвес — {modalSlot.slot.name}
                </div>
                <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                  Доступно модулей: {modalRows.length} · Мин. цена из торговцев, обменов и PvE барахолки
                </div>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <div className="search-input-wrap" style={{ width: 240 }}>
                  <Search size={13} className="search-icon" />
                  <input
                    data-testid="weapon-mod-search"
                    className="input"
                    autoFocus
                    placeholder="Поиск модуля..."
                    value={modSearch}
                    onChange={(e) => setModSearch(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  data-testid="weapon-mod-clear"
                  className="btn btn-sm btn-danger"
                  onClick={() => handleEquipMod(modalSlot.path, null)}
                >
                  Нет (снять)
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  onClick={() => setModalSlot(null)}
                >
                  <X size={14} />
                </button>
              </div>
            </div>

            <div className="weapon-modal-table-wrap">
              <table className="weapon-mod-table">
                <thead>
                  <tr>
                    <th>Изобр.</th>
                    <th onClick={() => toggleSort("name")}>
                      Название{renderSortMark("name")}
                    </th>
                    <th onClick={() => toggleSort("price")}>
                      Цена{renderSortMark("price")}
                    </th>
                    <th onClick={() => toggleSort("ergo")}>
                      Эрго.{renderSortMark("ergo")}
                    </th>
                    <th onClick={() => toggleSort("pricePerErgo")}>
                      Цена за Эрго.{renderSortMark("pricePerErgo")}
                    </th>
                    <th onClick={() => toggleSort("recoil")}>
                      Отдача{renderSortMark("recoil")}
                    </th>
                    <th onClick={() => toggleSort("pricePerRecoil")}>
                      Цена за Отдачу{renderSortMark("pricePerRecoil")}
                    </th>
                    <th onClick={() => toggleSort("accuracy")}>
                      Точность{renderSortMark("accuracy")}
                    </th>
                    <th onClick={() => toggleSort("velocity")}>
                      Скорость{renderSortMark("velocity")}
                    </th>
                    <th onClick={() => toggleSort("loudness")}>
                      Шумность{renderSortMark("loudness")}
                    </th>
                    <th onClick={() => toggleSort("weight")}>
                      Вес{renderSortMark("weight")}
                    </th>
                    <th onClick={() => toggleSort("slotsCount")}>
                      Слоты{renderSortMark("slotsCount")}
                    </th>
                  </tr>
                </thead>
                <CatalogTableBody rows={modalRows} rowKey={row => row.mod.id}
                  renderRow={({ mod, metrics, conflicts, equipped }, rowIndex, measure) => (
                    <tr
                      key={mod.id}
                      ref={measure}
                      data-index={rowIndex}
                      data-testid={`mod-row-${mod.id}`}
                      className={`${equipped ? "is-equipped" : ""}${
                        conflicts.length > 0 ? " is-conflict" : ""
                      }`}
                      onClick={() => {
                        if (conflicts.length > 0) return;
                        handleEquipMod(modalSlot.path, mod.id);
                      }}
                    >
                      <td>
                        <div
                          className="weapon-slot-thumb"
                          style={{ width: 32, height: 32 }}
                        >
                          {mod.iconLink && (
                            <CatalogImage kind="part" src={mod.iconLink} alt="" loading="lazy" />
                          )}
                        </div>
                      </td>
                      <td className="col-name">
                        <div style={{ fontWeight: 600 }}>{mod.name}</div>
                        <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                          {formatPriceSource(mod.bestPrice)}
                          {metrics.zoomLabel ? ` · ${metrics.zoomLabel}` : ""}
                          {conflicts.length > 0 && (
                            <span style={{ color: "#f08a8a", marginLeft: 6 }}>
                              · Конфликт: {conflicts.join(", ")}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="mono" style={{ color: "var(--accent-amber)", fontWeight: 600 }}>
                        {metrics.priceRub ? formatRub(metrics.priceRub) : "—"}
                      </td>
                      <td
                        className="mono"
                        style={{
                          color:
                            metrics.ergo > 0
                              ? "#8ee09e"
                              : metrics.ergo < 0
                                ? "#f08a8a"
                                : "var(--text-secondary)",
                        }}
                      >
                        {formatSigned(metrics.ergo)}
                      </td>
                      <td className="mono">
                        {metrics.pricePerErgo !== null
                          ? formatRub(metrics.pricePerErgo)
                          : "—"}
                      </td>
                      <td
                        className="mono"
                        style={{
                          color:
                            metrics.recoil < 0
                              ? "#8ee09e"
                              : metrics.recoil > 0
                                ? "#f08a8a"
                                : "var(--text-secondary)",
                        }}
                      >
                        {formatSigned(metrics.recoil, "%")}
                      </td>
                      <td className="mono">
                        {metrics.pricePerRecoil !== null
                          ? formatRub(metrics.pricePerRecoil)
                          : "—"}
                      </td>
                      <td className="mono">{formatSigned(metrics.accuracy, "%")}</td>
                      <td className="mono">{formatSigned(metrics.velocity, "%")}</td>
                      <td className="mono">{formatSigned(metrics.loudness)}</td>
                      <td className="mono">{metrics.weight.toFixed(2)} кг</td>
                      <td className="mono">{metrics.slotsCount}</td>
                    </tr>
                  )} />
              </table>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
