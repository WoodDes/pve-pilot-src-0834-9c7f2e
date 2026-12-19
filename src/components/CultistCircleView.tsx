import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  CopyPlus,
  Flame,
  Infinity as InfinityIcon,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  CULTIST_RECIPES,
  ONE_TIME_CULTIST_RECIPES_COUNT,
  type CultistRecipe,
  type CultistRecipeCategory,
} from "../data/cultistRecipes";
import {
  computeBaseValueFromTraderSell,
  cultistFleaPrice,
  CULTIST_THRESHOLDS,
  evaluateCultistThreshold,
  findCheapestCultistCombos,
  formatCultistDuration,
  getAmuletBonusFraction,
  getItemCultistBaseValue,
  getRecipeMarketItem,
  getRequiredRawBaseValue,
  matchCultistRecipe,
  resolveCultistSlot,
  TRADER_COEFFICIENTS,
  type CultistComboRecommendation,
  type CultistSelection,
} from "../lib/cultistCircle";
import { formatRub, searchMarketItems } from "../lib/marketUtils";
import type {
  CultistCircleState,
  MarketCatalog,
  MarketItem,
} from "../types/models";

interface CultistCircleViewProps {
  market: MarketCatalog;
  playerLevel: number;
  onUpdatePlayerLevel: (lvl: number) => void;
  cultistState: CultistCircleState;
  onSaveCultistState: (next: CultistCircleState) => void;
  syncing: boolean;
  onSyncMarket: () => Promise<void>;
}

type RecipeFilterMode =
  | "all"
  | "available"
  | "used"
  | CultistRecipeCategory;

const RECIPE_FILTERS: Array<{ id: RecipeFilterMode; label: string }> = [
  { id: "all", label: "Все (67)" },
  { id: "available", label: "Доступные" },
  { id: "used", label: "Использованные" },
  { id: "figurines", label: "Фигурки" },
  { id: "items", label: "Предметы и ключи" },
  { id: "seasonal", label: "Сезонные" },
  { id: "repeatable", label: "Повторяемые" },
];

export function CultistCircleView({
  market,
  playerLevel,
  onUpdatePlayerLevel,
  cultistState,
  onSaveCultistState,
  syncing,
  onSyncMarket,
}: CultistCircleViewProps) {
  const [subTab, setSubTab] = useState<"calc" | "recipes">("calc");
  const [selections, setSelections] = useState<CultistSelection[]>([]);
  const [itemQuery, setItemQuery] = useState("");
  const [comboTarget, setComboTarget] = useState<350001 | 400000>(400000);
  const [respectFleaLevel, setRespectFleaLevel] = useState(true);

  const [manualSellStr, setManualSellStr] = useState("50000");
  const [manualTraderId, setManualTraderId] = useState("prapor");
  const [manualCoefMode, setManualCoefMode] = useState<"live" | "classic">(
    "live"
  );

  const [recipeQuery, setRecipeQuery] = useState("");
  const [recipeFilter, setRecipeFilter] = useState<RecipeFilterMode>("all");

  const marketById = useMemo(() => {
    const map = new Map<string, MarketItem>();
    for (const item of market.items) {
      map.set(item.id, item);
    }
    return map;
  }, [market.items]);

  const slots = useMemo(() => selections.map(s => resolveCultistSlot(s, marketById)), [selections, marketById]);

  const usedSet = useMemo(
    () => new Set(cultistState.usedRecipeIds),
    [cultistState.usedRecipeIds]
  );

  const usedOneTimeCount = useMemo(
    () =>
      CULTIST_RECIPES.filter((r) => r.oneTime && usedSet.has(r.id)).length,
    [usedSet]
  );

  const hasBasePrices = useMemo(
    () => market.items.some((it) => (it.basePrice ?? 0) > 0),
    [market.items]
  );

  const searchResults = useMemo(() => {
    if (subTab !== "calc") return [];
    const q = itemQuery.trim();
    if (!q) {
      return market.items
        .filter((it) => (it.basePrice ?? 0) > 0 || (it.bestTraderPrice ?? 0) > 0)
        .slice(0, 12);
    }
    return searchMarketItems(market.items, q, "all", 24);
  }, [subTab, market.items, itemQuery]);

  const rawBaseSum = useMemo(
    () => slots.reduce((sum, s) => sum + s.baseValue, 0),
    [slots]
  );

  const fleaSum = useMemo(
    () => slots.reduce((sum, s) => sum + (s.fleaPrice ?? 0), 0),
    [slots]
  );

  const bonusFraction = useMemo(
    () =>
      getAmuletBonusFraction(
        cultistState.amuletEnabled,
        cultistState.hideoutManagementLevel
      ),
    [cultistState.amuletEnabled, cultistState.hideoutManagementLevel]
  );

  const amuletBonusRub = useMemo(
    () => Math.round(rawBaseSum * bonusFraction),
    [rawBaseSum, bonusFraction]
  );

  const effectiveValue = rawBaseSum + amuletBonusRub;

  const thresholdEval = useMemo(
    () => evaluateCultistThreshold(effectiveValue),
    [effectiveValue]
  );

  const requiredRaw350k = useMemo(
    () =>
      getRequiredRawBaseValue(
        350_001,
        cultistState.amuletEnabled,
        cultistState.hideoutManagementLevel
      ),
    [cultistState.amuletEnabled, cultistState.hideoutManagementLevel]
  );

  const requiredRaw400k = useMemo(
    () =>
      getRequiredRawBaseValue(
        400_000,
        cultistState.amuletEnabled,
        cultistState.hideoutManagementLevel
      ),
    [cultistState.amuletEnabled, cultistState.hideoutManagementLevel]
  );

  const matchedRecipe = useMemo(
    () => matchCultistRecipe(slots, CULTIST_RECIPES),
    [slots]
  );

  // The table and the action share up to two targets for the same prices and settings.
  const getCombos = useMemo(() => {
    const results = new Map<number, ReturnType<typeof findCheapestCultistCombos>>();
    return (targetValue: 350001 | 400000) => {
      const previous = results.get(targetValue);
      if (previous) return previous;
      const result = findCheapestCultistCombos(market.items, {
        targetValue,
        amuletEnabled: cultistState.amuletEnabled,
        hideoutManagementLevel: cultistState.hideoutManagementLevel,
        playerLevel,
        respectFleaLevel,
        limit: 10,
      });
      results.set(targetValue, result);
      return result;
    };
  }, [market.items, cultistState.amuletEnabled, cultistState.hideoutManagementLevel, playerLevel, respectFleaLevel]);
  const comboResult = subTab === "calc" ? getCombos(comboTarget) : null;

  const manualTrader =
    TRADER_COEFFICIENTS.find((t) => t.id === manualTraderId) ??
    TRADER_COEFFICIENTS[0];
  const manualCoef =
    manualCoefMode === "live"
      ? manualTrader.liveCoef
      : manualTrader.classicCoef;
  const manualSellNum = Math.max(
    0,
    Number(manualSellStr.replace(/[^\d.]/g, "")) || 0
  );
  const manualBaseValue = computeBaseValueFromTraderSell(
    manualSellNum,
    manualCoef
  );

  const addMarketItemToSlots = (item: MarketItem) => {
    if (slots.length >= 5) return;
    const entry: CultistSelection = {
      key: `${item.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      input: { itemId: item.id, nameRu: item.name, count: 1 },
    };
    setSelections((prev) => (prev.length < 5 ? [...prev, entry] : prev));
  };

  const addManualToSlots = () => {
    if (slots.length >= 5 || manualBaseValue <= 0) return;
    const entry: CultistSelection = {
      key: `manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: `Ручной расчёт (${manualTrader.nameRu} × ${manualCoef})`,
      baseValue: manualBaseValue,
      fleaPrice: null,
      source: "manual",
      traderInfo: `${formatRub(manualSellNum)} / ${manualCoef}`,
    };
    setSelections((prev) => (prev.length < 5 ? [...prev, entry] : prev));
  };

  const applyComboToSlots = (combo: CultistComboRecommendation) => {
    const next: CultistSelection[] = [];
    for (const part of combo.parts) {
      for (let i = 0; i < part.count && next.length < 5; i++) {
        next.push({
          key: `${part.item.id}_${i}_${Date.now()}`,
          input: { itemId: part.item.id, nameRu: part.item.name, count: 1 },
        });
      }
    }
    setSelections(next);
  };

  const handleAutoPick = (target: 350001 | 400000) => {
    setComboTarget(target);
    const computed = getCombos(target);
    const pick =
      computed.bestMixedCombo &&
      (computed.uniformCombos.length === 0 ||
        computed.bestMixedCombo.totalFleaPrice <
          computed.uniformCombos[0].totalFleaPrice)
        ? computed.bestMixedCombo
        : computed.uniformCombos[0];
    if (pick) {
      applyComboToSlots(pick);
    }
  };

  const loadRecipeIntoCalc = (recipe: CultistRecipe) => {
    const next: CultistSelection[] = [];
    for (const req of recipe.inputs) {
      for (let i = 0; i < req.count && next.length < 5; i++) {
        next.push({ key: `${recipe.id}_${next.length}_${Date.now()}`, input: req });
      }
    }
    setSelections(next);
    setSubTab("calc");
  };

  const toggleRecipeUsed = (recipeId: string) => {
    const nextUsed = usedSet.has(recipeId)
      ? cultistState.usedRecipeIds.filter((id) => id !== recipeId)
      : [...cultistState.usedRecipeIds, recipeId];
    onSaveCultistState({
      ...cultistState,
      usedRecipeIds: nextUsed,
    });
  };

  const filteredRecipes = useMemo(() => {
    if (subTab !== "recipes") return [];
    const q = recipeQuery.trim().toLowerCase();
    return CULTIST_RECIPES.filter((r) => {
      if (recipeFilter === "available") {
        if (r.oneTime && usedSet.has(r.id)) return false;
      } else if (recipeFilter === "used") {
        if (!r.oneTime || !usedSet.has(r.id)) return false;
      } else if (recipeFilter !== "all") {
        if (r.category !== recipeFilter) return false;
      }

      if (!q) return true;
      const texts: string[] = [];
      for (const ref of [...r.inputs, ...r.outputs]) {
        texts.push(ref.nameRu.toLowerCase());
        for (const id of [ref.itemId, ...(ref.altItemIds ?? [])]) {
          const it = id && marketById.get(id);
          if (it) {
            texts.push(it.name.toLowerCase(), it.shortName.toLowerCase(), it.enSlug.toLowerCase());
          }
        }
      }
      if (r.note) texts.push(r.note.toLowerCase());
      return texts.some((t) => t.includes(q));
    });
  }, [subTab, recipeFilter, recipeQuery, usedSet, marketById]);

  const isSeedOnly = market.source.startsWith("seed:");

  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">
            <Flame size={18} style={{ verticalAlign: "-3px", marginRight: 6, color: "var(--accent-amber)" }} />
            Круг сектантов (PvE)
          </h1>
          <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
            Калькулятор базовой ценности, Амулет Посвящённого (+15%), дешёвые наборы 350k/400k и 67 рецептов
            {!hasBasePrices && isSeedOnly
              ? " · Нажмите «Обновить цены PvE» для загрузки точной базы цен всех 4 600+ предметов"
              : ""}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12,
              color: "var(--text-secondary)",
            }}
            title="Учитывается при подборе доступных предметов с барахолки PvE"
          >
            <span>Ур. ЧВК:</span>
            <input
              type="number"
              min={1}
              max={79}
              className="input"
              style={{ width: 62, textAlign: "center" }}
              value={playerLevel}
              onChange={(e) => {
                const lvl = Math.max(1, Math.min(79, Number(e.target.value) || 1));
                onUpdatePlayerLevel(lvl);
              }}
            />
          </label>

          <button
            type="button"
            className="btn btn-primary"
            disabled={syncing}
            onClick={() => void onSyncMarket()}
          >
            <RefreshCw size={14} className={syncing ? "spin" : ""} />
            {syncing ? "Обновление..." : "Обновить цены PvE"}
          </button>
        </div>
      </div>

      <div className="cultist-subtabs">
        <button
          type="button"
          data-testid="cultist-tab-calc"
          className={`chip-btn${subTab === "calc" ? " active" : ""}`}
          onClick={() => setSubTab("calc")}
        >
          <Calculator size={13} />
          <span>Калькулятор и подбор</span>
        </button>
        <button
          type="button"
          data-testid="cultist-tab-recipes"
          className={`chip-btn${subTab === "recipes" ? " active" : ""}`}
          onClick={() => setSubTab("recipes")}
        >
          <Layers size={13} />
          <span>
            Гарантированные рецепты ({CULTIST_RECIPES.length} · исп.{" "}
            {usedOneTimeCount}/{ONE_TIME_CULTIST_RECIPES_COUNT})
          </span>
        </button>
      </div>

      {comboResult ? (
        <div className="cultist-layout">
          {/* LEFT COLUMN */}
          <div className="cultist-col">
            <section className="panel-card">
              <div className="cultist-card-head">
                <h2>Поиск и добавление предметов</h2>
                <span className="cultist-pill-hint">База PvE ({market.items.length})</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <Search size={14} color="var(--text-secondary)" />
                <input
                  data-testid="cultist-item-search"
                  className="input"
                  style={{ width: "100%" }}
                  placeholder="Найти предмет (например: Фигурка, Биток, SSD, Кабелерез, LEDX)..."
                  value={itemQuery}
                  onChange={(e) => setItemQuery(e.target.value)}
                />
              </div>

              <div className="cultist-search-list">
                {searchResults.length === 0 ? (
                  <div className="cultist-empty-note">
                    Предметы по запросу не найдены.
                  </div>
                ) : (
                  searchResults.map((item) => {
                    const bv = getItemCultistBaseValue(item);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className="cultist-search-row"
                        disabled={slots.length >= 5}
                        onClick={() => addMarketItemToSlots(item)}
                        title={
                          slots.length >= 5
                            ? "Все 5 слотов Круга заняты"
                            : "Добавить предмет в Круг сектантов"
                        }
                      >
                        <div className="cultist-search-name">
                          <span>{item.name}</span>
                          {item.shortName && item.shortName !== item.name && (
                            <span className="cultist-short">{item.shortName}</span>
                          )}
                        </div>
                        <div className="cultist-search-meta">
                          <span className="cultist-base-chip">
                            База: {formatRub(bv.baseValue)}
                          </span>
                          <span className="cultist-flea-chip">
                            {item.noFlea
                              ? "Нет на барах."
                              : `PvE: ${formatRub(cultistFleaPrice(item))}`}
                          </span>
                          <Plus size={13} />
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </section>

            <section className="panel-card" data-testid="cultist-slots">
              <div className="cultist-card-head">
                <h2>Жертвенник ({slots.length} / 5)</h2>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    data-testid="cultist-autopick-400k"
                    className="btn btn-sm btn-primary"
                    disabled={!hasBasePrices}
                    onClick={() => handleAutoPick(400000)}
                    title={
                      hasBasePrices
                        ? "Подобрать самый дешёвый набор для порога 400 000 ₽ (6ч/14ч)"
                        : "Обновите цены PvE для автоподбора"
                    }
                  >
                    <Sparkles size={12} />
                    Дешёвый 400k
                  </button>
                  <button
                    type="button"
                    data-testid="cultist-autopick-350k"
                    className="btn btn-sm"
                    disabled={!hasBasePrices}
                    onClick={() => handleAutoPick(350001)}
                  >
                    350k
                  </button>
                  <button
                    type="button"
                    data-testid="cultist-clear-slots"
                    className="btn btn-sm"
                    disabled={slots.length === 0}
                    onClick={() => setSelections([])}
                  >
                    <Trash2 size={12} />
                    Очистить
                  </button>
                </div>
              </div>

              <div className="cultist-slots-grid">
                {[0, 1, 2, 3, 4].map((idx) => {
                  const slot = slots[idx];
                  if (!slot) {
                    return (
                      <div key={idx} className="cultist-slot empty">
                        <span>Слот #{idx + 1} — пусто (выберите предмет выше или из списка справа)</span>
                      </div>
                    );
                  }
                  return (
                    <div key={slot.key} className="cultist-slot filled">
                      <div className="cultist-slot-main">
                        <div className="cultist-slot-title">{slot.name}</div>
                        <div className="cultist-slot-sub">
                          База: <b>{formatRub(slot.baseValue)}</b>
                          {slot.fleaPrice !== null && (
                            <> · Барахолка PvE: {formatRub(slot.fleaPrice)}</>
                          )}
                          {slot.traderInfo && <> · {slot.traderInfo}</>}
                        </div>
                      </div>
                      <div className="cultist-slot-actions">
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={slots.length >= 5}
                          title="Дублировать в свободный слот"
                          onClick={() =>
                            setSelections((prev) =>
                              prev.length < 5
                                ? [
                                    ...prev,
                                    {
                                      ...prev[idx],
                                      key: `${slot.itemId ?? "m"}_${Date.now()}_${Math.random()}`,
                                    },
                                  ]
                                : prev
                            )
                          }
                        >
                          <CopyPlus size={12} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          title="Убрать из слота"
                          onClick={() =>
                            setSelections((prev) => prev.filter((_, i) => i !== idx))
                          }
                        >
                          <X size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* SACRED AMULET UPGRADE SLOT */}
            <section className="panel-card">
              <div className="cultist-card-head">
                <h2>Слот улучшений — Амулет Посвящённого</h2>
                <span className="flea-lvl-badge unlocked">
                  +{Math.round(getAmuletBonusFraction(true, cultistState.hideoutManagementLevel) * 1000) / 10}%
                </span>
              </div>

              <label className="layer-check" style={{ marginTop: 2 }}>
                <span className="layer-check-label">
                  Амулет Посвящённого активен (увеличивает ценность на +15%, 7 зарядов)
                </span>
                <input
                  type="checkbox"
                  data-testid="cultist-amulet-toggle"
                  checked={cultistState.amuletEnabled}
                  onChange={(e) =>
                    onSaveCultistState({
                      ...cultistState,
                      amuletEnabled: e.target.checked,
                    })
                  }
                />
              </label>

              <div className="field-row-inline" style={{ marginTop: 4 }}>
                <span className="field-label" style={{ margin: 0 }}>
                  Уровень «Управления убежищем» (усиливает бонус амулета)
                </span>
                <input
                  type="number"
                  min={0}
                  max={50}
                  className="input"
                  style={{ width: 70, textAlign: "center" }}
                  value={cultistState.hideoutManagementLevel}
                  onChange={(e) =>
                    onSaveCultistState({
                      ...cultistState,
                      hideoutManagementLevel: Math.max(
                        0,
                        Math.min(50, Number(e.target.value) || 0)
                      ),
                    })
                  }
                />
              </div>

              <div style={{ fontSize: 11, color: "var(--text-secondary)", marginTop: 4 }}>
                Нужно базовой ценности предметов:{" "}
                <b>{formatRub(requiredRaw350k)}</b> (для 350k / 14ч) ·{" "}
                <b>{formatRub(requiredRaw400k)}</b> (для 400k / 6ч)
              </div>
            </section>

            {/* MANUAL TRADER SELL CALCULATOR */}
            <section className="panel-card">
              <div className="cultist-card-head">
                <h2>Расчёт по выкупу торговца</h2>
                <div style={{ display: "flex", gap: 4 }}>
                  <button
                    type="button"
                    className={`chip-btn${manualCoefMode === "live" ? " active" : ""}`}
                    style={{ fontSize: 11, padding: "2px 8px" }}
                    onClick={() => setManualCoefMode("live")}
                  >
                    Актуальные 1.3.5
                  </button>
                  <button
                    type="button"
                    className={`chip-btn${manualCoefMode === "classic" ? " active" : ""}`}
                    style={{ fontSize: 11, padding: "2px 8px" }}
                    onClick={() => setManualCoefMode("classic")}
                  >
                    Классические (0.5 / 0.6)
                  </button>
                </div>
              </div>
              <div style={{ fontSize: 11, color: "var(--text-secondary)", marginBottom: 6 }}>
                Формула: ценность для круга = (сумма выкупа у торговца) ÷ (коэффициент торговца)
              </div>

              <div className="cultist-manual-grid">
                <div>
                  <span className="field-label">Выкуп у торговца (₽)</span>
                  <input
                    data-testid="cultist-manual-sell"
                    className="input"
                    style={{ width: "100%" }}
                    value={manualSellStr}
                    onChange={(e) => setManualSellStr(e.target.value)}
                    placeholder="Напр. 50000"
                  />
                </div>
                <div>
                  <span className="field-label">Торговец (коэфф.)</span>
                  <select
                    data-testid="cultist-manual-trader"
                    className="input"
                    style={{ width: "100%" }}
                    value={manualTraderId}
                    onChange={(e) => setManualTraderId(e.target.value)}
                  >
                    {TRADER_COEFFICIENTS.map((t) => {
                      const c =
                        manualCoefMode === "live" ? t.liveCoef : t.classicCoef;
                      return (
                        <option key={t.id} value={t.id}>
                          {t.nameRu} (×{c.toFixed(2)})
                        </option>
                      );
                    })}
                  </select>
                </div>
              </div>

              <div className="cultist-manual-footer">
                <div data-testid="cultist-manual-result" style={{ fontSize: 13 }}>
                  Ценность для круга: <b>{formatRub(manualBaseValue)}</b>
                </div>
                <button
                  type="button"
                  data-testid="cultist-manual-add"
                  className="btn btn-sm btn-primary"
                  disabled={manualBaseValue <= 0 || slots.length >= 5}
                  onClick={addManualToSlots}
                >
                  <Plus size={12} />
                  Добавить в слот
                </button>
              </div>
            </section>
          </div>

          {/* RIGHT COLUMN */}
          <div className="cultist-col">
            {matchedRecipe && (
              <section
                data-testid="cultist-matched-recipe"
                className={`panel-card cultist-recipe-banner${
                  matchedRecipe.oneTime && usedSet.has(matchedRecipe.id)
                    ? " is-used"
                    : " is-ready"
                }`}
              >
                <div className="cultist-card-head">
                  <h2>
                    {matchedRecipe.oneTime && usedSet.has(matchedRecipe.id) ? (
                      <>
                        <AlertTriangle
                          size={15}
                          style={{ verticalAlign: "-2px", marginRight: 6 }}
                        />
                        Одноразовый рецепт уже использован!
                      </>
                    ) : (
                      <>
                        <CheckCircle2
                          size={15}
                          style={{ verticalAlign: "-2px", marginRight: 6 }}
                        />
                        Гарантированный рецепт ({formatCultistDuration(matchedRecipe.durationMinutes)})
                      </>
                    )}
                  </h2>
                  {matchedRecipe.oneTime ? (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => toggleRecipeUsed(matchedRecipe.id)}
                    >
                      {usedSet.has(matchedRecipe.id)
                        ? "Снять отметку"
                        : "Отметить использованным"}
                    </button>
                  ) : (
                    <span className="flea-lvl-badge unlocked">Повторяемый</span>
                  )}
                </div>

                <div style={{ fontSize: 13 }}>
                  <b>Награда (100%):</b>{" "}
                  {matchedRecipe.outputs
                    .map((o) => `${o.count > 1 ? `${o.count}× ` : ""}${o.nameRu}`)
                    .join(" + ")}
                </div>
                {matchedRecipe.note && (
                  <div style={{ fontSize: 11, color: "var(--text-secondary)", marginTop: 2 }}>
                    {matchedRecipe.note}
                  </div>
                )}
                {matchedRecipe.oneTime && usedSet.has(matchedRecipe.id) && (
                  <div style={{ fontSize: 11, color: "var(--accent-amber)", marginTop: 4 }}>
                    Повторная попытка этого рецепта вернёт обычный случайный лут по сумме базовой стоимости.
                  </div>
                )}
              </section>
            )}

            {/* SUMMARY & THRESHOLDS */}
            <section className="panel-card">
              <div className="cultist-card-head">
                <h2>Итог расчёта и порог ритуала</h2>
                <span
                  data-testid="cultist-tier-badge"
                  className={`cultist-tier-badge tone-${thresholdEval.tier.tone}`}
                >
                  {thresholdEval.tier.timerLabel}
                </span>
              </div>

              <div className="cultist-stats-grid">
                <div className="cultist-stat-box">
                  <div className="cultist-stat-lbl">База предметов</div>
                  <div className="cultist-stat-val">{formatRub(rawBaseSum)}</div>
                </div>
                <div className="cultist-stat-box">
                  <div className="cultist-stat-lbl">Бонус Амулета</div>
                  <div
                    className="cultist-stat-val"
                    style={{
                      color:
                        bonusFraction > 0
                          ? "var(--accent-pmc)"
                          : "var(--text-secondary)",
                    }}
                  >
                    {amuletBonusRub > 0 ? `+${formatRub(amuletBonusRub)}` : "0 ₽"}
                  </div>
                </div>
                <div className="cultist-stat-box highlight">
                  <div className="cultist-stat-lbl">Итоговая ценность круга</div>
                  <div className="cultist-stat-val" data-testid="cultist-effective-value">
                    {formatRub(effectiveValue)}
                  </div>
                </div>
                <div className="cultist-stat-box">
                  <div className="cultist-stat-lbl">Цена на барахолке PvE</div>
                  <div className="cultist-stat-val">{formatRub(fleaSum)}</div>
                </div>
              </div>

              <div className="cultist-progress-wrap">
                <div className="cultist-progress-bar">
                  <div
                    className={`cultist-progress-fill tone-${thresholdEval.tier.tone}`}
                    style={{ width: `${thresholdEval.progressPct400k}%` }}
                  />
                  <div
                    className="cultist-tick"
                    style={{ left: "87.5%" }}
                    title="Порог 350 001 ₽ (14ч редкий лут)"
                  />
                </div>
                <div className="cultist-progress-labels">
                  <span>0 ₽</span>
                  <span>
                    {thresholdEval.reached350k
                      ? "✓ 350k (14ч)"
                      : `До 350k: ${formatRub(thresholdEval.missingTo350k)}`}
                  </span>
                  <span>
                    {thresholdEval.reached400k
                      ? "✓ 400k (6ч квесты/убежище)"
                      : `До 400k: ${formatRub(thresholdEval.missingTo400k)}`}
                  </span>
                </div>
              </div>

              <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 8 }}>
                <b>{thresholdEval.tier.title}:</b> {thresholdEval.tier.description}
              </div>

              <div className="cultist-tier-table">
                {CULTIST_THRESHOLDS.map((t) => {
                  const active = t.id === thresholdEval.tier.id;
                  return (
                    <div
                      key={t.id}
                      className={`cultist-tier-row${active ? " active" : ""}`}
                    >
                      <span>
                        {t.maxValue === null
                          ? `≥ ${formatRub(t.minValue)}`
                          : `${formatRub(t.minValue)} – ${formatRub(t.maxValue)}`}
                      </span>
                      <b>{t.timerLabel}</b>
                      <span className="cultist-tier-desc">{t.title}</span>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* CHEAPEST COMBOS */}
            <section className="panel-card">
              <div className="cultist-card-head">
                <h2>Дешёвые наборы с барахолки PvE</h2>
                <div style={{ display: "flex", gap: 4 }}>
                  <button
                    type="button"
                    className={`chip-btn${comboTarget === 400000 ? " active" : ""}`}
                    onClick={() => setComboTarget(400000)}
                  >
                    400k+ (6ч/14ч)
                  </button>
                  <button
                    type="button"
                    className={`chip-btn${comboTarget === 350001 ? " active" : ""}`}
                    onClick={() => setComboTarget(350001)}
                  >
                    350k+ (14ч)
                  </button>
                </div>
              </div>

              <div className="cultist-combo-controls">
                <label className="layer-check" style={{ margin: 0 }}>
                  <input
                    type="checkbox"
                    checked={respectFleaLevel}
                    onChange={(e) => setRespectFleaLevel(e.target.checked)}
                  />
                  <span className="layer-check-label">
                    Только лоты по моему уровню ЧВК ({playerLevel} ур.)
                  </span>
                </label>
                <span style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                  Цель базы: <b>{formatRub(comboResult.requiredRawValue)}</b>
                </span>
              </div>

              {!hasBasePrices ? (
                <div className="cultist-empty-note">
                  В оффлайн-сиде не заполнены базовые стоимости предметов. Нажмите «Обновить цены PvE» справа сверху для загрузки живых данных 4 600+ предметов.
                </div>
              ) : (
                <>
                  {comboResult.bestMixedCombo && (
                    <div className="cultist-mixed-box">
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 600, color: "var(--accent-pmc)" }}>
                          Оптимальная микс-сборка ({comboResult.bestMixedCombo.totalSlots} сл.) ·{" "}
                          {formatRub(comboResult.bestMixedCombo.totalFleaPrice)}
                        </div>
                        <div style={{ fontSize: 12, marginTop: 2 }}>
                          {comboResult.bestMixedCombo.parts
                            .map((p) => `${p.count}× ${p.item.name}`)
                            .join(" + ")}{" "}
                          <span style={{ color: "var(--text-secondary)" }}>
                            (база {formatRub(comboResult.bestMixedCombo.totalBaseValue)})
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => applyComboToSlots(comboResult.bestMixedCombo!)}
                      >
                        В слоты
                      </button>
                    </div>
                  )}

                  <div className="table-wrap" style={{ maxHeight: 310 }}>
                    <table className="price-table">
                      <thead>
                        <tr>
                          <th>Предмет</th>
                          <th className="num">Кол-во</th>
                          <th className="num">База</th>
                          <th className="num">Барахолка PvE</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {comboResult.uniformCombos.length === 0 ? (
                          <tr>
                            <td
                              colSpan={5}
                              style={{
                                textAlign: "center",
                                color: "var(--text-secondary)",
                                padding: 14,
                              }}
                            >
                              Нет доступных наборов для уровня {playerLevel}. Повысьте Ур. ЧВК или снимите фильтр уровня.
                            </td>
                          </tr>
                        ) : (
                          comboResult.uniformCombos.map((c) => {
                            const main = c.parts[0];
                            return (
                              <tr key={main.item.id}>
                                <td>
                                  <div style={{ fontWeight: 500 }}>{main.item.name}</div>
                                  <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                                    По {formatRub(main.fleaPriceEach)} · база{" "}
                                    {formatRub(main.baseValueEach)} · ур.{" "}
                                    {main.item.minFleaLevel ?? 15}+
                                  </div>
                                </td>
                                <td className="num">×{main.count}</td>
                                <td className="num">{formatRub(c.totalBaseValue)}</td>
                                <td className="num" style={{ color: "var(--accent-pmc)", fontWeight: 600 }}>
                                  {formatRub(c.totalFleaPrice)}
                                </td>
                                <td style={{ textAlign: "right" }}>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    onClick={() => applyComboToSlots(c)}
                                  >
                                    В слоты
                                  </button>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </section>
          </div>
        </div>
      ) : (
        /* RECIPES TAB */
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="filters-bar">
            <div style={{ display: "flex", alignItems: "center", gap: 6, flex: 1, minWidth: 220 }}>
              <Search size={14} color="var(--text-secondary)" />
              <input
                data-testid="cultist-recipe-search"
                className="input"
                style={{ width: "100%" }}
                placeholder="Поиск рецепта по жертве или награде (напр. Килла, Смотритель, LEDX, сектант)..."
                value={recipeQuery}
                onChange={(e) => setRecipeQuery(e.target.value)}
              />
            </div>

            <div className="caliber-chips">
              {RECIPE_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`chip-btn${recipeFilter === f.id ? " active" : ""}`}
                  onClick={() => setRecipeFilter(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              className="btn btn-sm"
              disabled={cultistState.usedRecipeIds.length === 0}
              onClick={() =>
                onSaveCultistState({
                  ...cultistState,
                  usedRecipeIds: [],
                })
              }
            >
              <RotateCcw size={12} />
              Сбросить отметки
            </button>
          </div>

          <div className="table-wrap">
            <table className="price-table">
              <thead>
                <tr>
                  <th style={{ width: 64, textAlign: "center" }}>Исп.</th>
                  <th>Что кладём в Круг</th>
                  <th style={{ width: 95 }}>Таймер</th>
                  <th>Гарантированная награда (100%)</th>
                  <th style={{ width: 120 }} />
                </tr>
              </thead>
              <tbody>
                {filteredRecipes.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      style={{
                        textAlign: "center",
                        color: "var(--text-secondary)",
                        padding: 20,
                      }}
                    >
                      Рецепты не найдены.
                    </td>
                  </tr>
                ) : (
                  filteredRecipes.map((r) => {
                    const isUsed = r.oneTime && usedSet.has(r.id);
                    const totalInputFlea = r.inputs.reduce((sum, ref) => {
                      const price = cultistFleaPrice(getRecipeMarketItem(ref, marketById));
                      return sum + (price ?? 0) * ref.count;
                    }, 0);
                    return (
                      <tr
                        key={r.id}
                        className={isUsed ? "cultist-row-used" : ""}
                      >
                        <td style={{ textAlign: "center" }}>
                          {r.oneTime ? (
                            <input
                              type="checkbox"
                              checked={isUsed}
                              onChange={() => toggleRecipeUsed(r.id)}
                              title="Отметить одноразовый рецепт использованным"
                            />
                          ) : (
                            <span
                              title="Повторяемый рецепт (работает каждый раз)"
                              style={{ color: "var(--accent-pmc)", fontWeight: 700 }}
                            >
                              <InfinityIcon size={15} style={{ verticalAlign: "-3px" }} />
                            </span>
                          )}
                        </td>
                        <td>
                          <div style={{ fontWeight: r.highlight ? 600 : 500 }}>
                            {r.inputs
                              .map((i) => `${i.count > 1 ? `${i.count}× ` : ""}${i.nameRu}`)
                              .join(" + ")}
                          </div>
                          {totalInputFlea > 0 && (
                            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                              Цена входа на барахолке PvE: ~{formatRub(totalInputFlea)}
                            </div>
                          )}
                        </td>
                        <td>
                          <span className="flea-lvl-badge unlocked">
                            {formatCultistDuration(r.durationMinutes)}
                          </span>
                        </td>
                        <td>
                          <div>
                            {r.outputs
                              .map((o) => `${o.count > 1 ? `${o.count}× ` : ""}${o.nameRu}`)
                              .join(" + ")}
                          </div>
                          {r.note && (
                            <div style={{ fontSize: 11, color: "var(--text-secondary)", marginTop: 2 }}>
                              {r.note}
                            </div>
                          )}
                        </td>
                        <td style={{ textAlign: "right" }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => loadRecipeIntoCalc(r)}
                          >
                            В калькулятор
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
