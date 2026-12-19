import {
  FIXED_RECIPE_SINGLE_INPUT_IDS,
  type CultistRecipe,
  type CultistRecipeItemRef,
} from "../data/cultistRecipes";
import type { MarketItem } from "../types/models";

export interface CultistThresholdTier {
  id: string;
  minValue: number;
  maxValue: number | null;
  timerLabel: string;
  title: string;
  description: string;
  tone: "low" | "mid" | "high" | "quest";
}

export const CULTIST_THRESHOLDS: CultistThresholdTier[] = [
  {
    id: "t0",
    minValue: 0,
    maxValue: 10_000,
    timerLabel: "2 ч",
    title: "Базовый ритуал",
    description: "Дешёвый случайный лут (0 – 10 000 ₽)",
    tone: "low",
  },
  {
    id: "t1",
    minValue: 10_001,
    maxValue: 25_000,
    timerLabel: "3 ч",
    title: "Малый ритуал",
    description: "Начальный лут (10 001 – 25 000 ₽)",
    tone: "low",
  },
  {
    id: "t2",
    minValue: 25_001,
    maxValue: 50_000,
    timerLabel: "4 ч",
    title: "Малый+ ритуал",
    description: "Недорогой лут (25 001 – 50 000 ₽)",
    tone: "low",
  },
  {
    id: "t3",
    minValue: 50_001,
    maxValue: 100_000,
    timerLabel: "5 ч",
    title: "Средний ритуал",
    description: "Стандартный обмен (50 001 – 100 000 ₽)",
    tone: "mid",
  },
  {
    id: "t4",
    minValue: 100_001,
    maxValue: 200_000,
    timerLabel: "8 ч",
    title: "Средний+ ритуал",
    description: "Улучшенный пул (100 001 – 200 000 ₽)",
    tone: "mid",
  },
  {
    id: "t5",
    minValue: 200_001,
    maxValue: 350_000,
    timerLabel: "12 ч",
    title: "Крупный ритуал",
    description: "До порога редкого лута (200 001 – 350 000 ₽)",
    tone: "mid",
  },
  {
    id: "t350k",
    minValue: 350_001,
    maxValue: 399_999,
    timerLabel: "14 ч",
    title: "Редкий и ценный лут",
    description: "Повышенный шанс на ключ-карты, ключи, LEDX, броню",
    tone: "high",
  },
  {
    id: "t400k",
    minValue: 400_000,
    maxValue: null,
    timerLabel: "6 ч (25%) / 14 ч (75%)",
    title: "Макс. порог (квесты и убежище)",
    description:
      "25% шанс 6 ч (предметы для активных квестов и убежища) · 75% шанс 14 ч (редкий лут)",
    tone: "quest",
  },
];

export interface TraderCoefficient {
  id: string;
  nameRu: string;
  liveCoef: number;
  classicCoef: number;
}

export const TRADER_COEFFICIENTS: TraderCoefficient[] = [
  { id: "therapist", nameRu: "Терапевт", liveCoef: 0.51, classicCoef: 0.63 },
  { id: "ragman", nameRu: "Барахольщик", liveCoef: 0.5, classicCoef: 0.62 },
  { id: "jaeger", nameRu: "Егерь", liveCoef: 0.48, classicCoef: 0.6 },
  { id: "mechanic", nameRu: "Механик", liveCoef: 0.45, classicCoef: 0.56 },
  { id: "prapor", nameRu: "Прапор", liveCoef: 0.4, classicCoef: 0.5 },
  { id: "ref", nameRu: "Реф", liveCoef: 0.4, classicCoef: 0.6 },
  { id: "skier", nameRu: "Лыжник", liveCoef: 0.39, classicCoef: 0.49 },
  { id: "peacekeeper", nameRu: "Миротворец", liveCoef: 0.36, classicCoef: 0.45 },
  { id: "fence", nameRu: "Скупщик", liveCoef: 0.24, classicCoef: 0.4 },
];

export interface ResolvedBaseValue {
  baseValue: number;
  source: "handbook" | "traderFormula" | "none";
  traderMult: number | null;
}

export function computeBaseValueFromTraderSell(
  sellPriceRub: number,
  multiplier: number
): number {
  if (!Number.isFinite(sellPriceRub) || sellPriceRub <= 0) return 0;
  if (!Number.isFinite(multiplier) || multiplier <= 0) return 0;
  return Math.round(sellPriceRub / multiplier);
}

export function getItemCultistBaseValue(item: MarketItem): ResolvedBaseValue {
  const handbook = item.basePrice ?? 0;
  if (handbook > 0) {
    const traderMult =
      item.bestTraderPrice && item.bestTraderPrice > 0
        ? Math.round((item.bestTraderPrice / handbook) * 100) / 100
        : null;
    return { baseValue: handbook, source: "handbook", traderMult };
  }
  if (item.bestTraderPrice && item.bestTraderPrice > 0) {
    const tName = (item.bestTraderName ?? "").trim().toLowerCase();
    const matchedTrader = TRADER_COEFFICIENTS.find(
      (t) => t.nameRu.toLowerCase() === tName
    );
    const coef = matchedTrader?.liveCoef ?? 0.5;
    return {
      baseValue: Math.round(item.bestTraderPrice / coef),
      source: "traderFormula",
      traderMult: coef,
    };
  }
  return { baseValue: 0, source: "none", traderMult: null };
}

export function getAmuletBonusFraction(
  amuletEnabled: boolean,
  hideoutManagementLevel: number
): number {
  if (!amuletEnabled) return 0;
  const lvl = Number.isFinite(hideoutManagementLevel)
    ? Math.max(0, Math.min(50, hideoutManagementLevel))
    : 0;
  return 0.15 * (1 + lvl * 0.01);
}

export function getRequiredRawBaseValue(
  targetValue: number,
  amuletEnabled: boolean,
  hideoutManagementLevel: number
): number {
  const mult = 1 + getAmuletBonusFraction(amuletEnabled, hideoutManagementLevel);
  return Math.ceil(targetValue / mult);
}

export interface ThresholdEvaluation {
  tier: CultistThresholdTier;
  effectiveValue: number;
  missingTo350k: number;
  missingTo400k: number;
  reached350k: boolean;
  reached400k: boolean;
  progressPct400k: number;
}

export function evaluateCultistThreshold(
  effectiveValue: number
): ThresholdEvaluation {
  const safeVal = Math.max(0, Math.round(effectiveValue));
  let tier = CULTIST_THRESHOLDS[0];
  for (const t of CULTIST_THRESHOLDS) {
    if (
      safeVal >= t.minValue &&
      (t.maxValue === null || safeVal <= t.maxValue)
    ) {
      tier = t;
      break;
    }
  }
  return {
    tier,
    effectiveValue: safeVal,
    missingTo350k: Math.max(0, 350_001 - safeVal),
    missingTo400k: Math.max(0, 400_000 - safeVal),
    reached350k: safeVal >= 350_001,
    reached400k: safeVal >= 400_000,
    progressPct400k: Math.min(100, Math.round((safeVal / 400_000) * 1000) / 10),
  };
}

export interface CultistSlotEntry {
  key: string;
  itemId?: string;
  name: string;
  baseValue: number;
  fleaPrice: number | null;
  source: "market" | "manual";
  traderInfo?: string;
}

export type CultistSelection =
  | { key: string; input: CultistRecipeItemRef }
  | (CultistSlotEntry & { source: "manual" });

export function getRecipeMarketItem(input: CultistRecipeItemRef, market: ReadonlyMap<string, MarketItem>) {
  const primary = input.itemId && market.get(input.itemId);
  if (primary) return primary;
  for (const id of input.altItemIds ?? []) {
    const alternate = market.get(id);
    if (alternate) return alternate;
  }
}

export function cultistFleaPrice(item: MarketItem | undefined) {
  return item && !item.noFlea ? item.fleaPrice ?? item.avg24hPrice ?? null : null;
}

// Keep the user's selection separate from the current quote, including for offline recipes.
export function resolveCultistSlot(selection: CultistSelection, market: ReadonlyMap<string, MarketItem>): CultistSlotEntry {
  if (!("input" in selection)) return selection;
  const { key, input } = selection;
  const item = getRecipeMarketItem(input, market);
  const value = item && getItemCultistBaseValue(item);
  return {
    key,
    itemId: item?.id ?? input.itemId,
    name: item?.name ?? input.nameRu,
    baseValue: value?.baseValue ?? 0,
    fleaPrice: cultistFleaPrice(item),
    source: "market",
    traderInfo: !item ? "Нет в текущем каталоге" : value?.source === "traderFormula" && value.traderMult
      ? `Оценка по ${item.bestTraderName ?? "торговцу"} (${value.traderMult})` : undefined,
  };
}

export function matchCultistRecipe(
  slots: CultistSlotEntry[],
  recipes: CultistRecipe[]
): CultistRecipe | null {
  if (slots.length === 0 || slots.length > 5) return null;

  for (const recipe of recipes) {
    const requiredTotal = recipe.inputs.reduce((s, r) => s + r.count, 0);
    if (requiredTotal !== slots.length) continue;

    // Backtrack greedy matching of slots onto recipe input requirements
    const usedSlots = new Array<boolean>(slots.length).fill(false);
    const expanded: Array<(slot: CultistSlotEntry) => boolean> = [];

    for (const req of recipe.inputs) {
      const validIds = new Set(
        [req.itemId, ...(req.altItemIds ?? [])].filter((id): id is string =>
          Boolean(id)
        )
      );
      const targetName = req.nameRu.trim().toLowerCase();
      const matcher = (slot: CultistSlotEntry) => {
        if (slot.itemId && validIds.has(slot.itemId)) return true;
        const sName = slot.name.trim().toLowerCase();
        return sName === targetName;
      };
      for (let i = 0; i < req.count; i++) {
        expanded.push(matcher);
      }
    }

    const canAssign = (reqIdx: number): boolean => {
      if (reqIdx === expanded.length) return true;
      const fn = expanded[reqIdx];
      for (let s = 0; s < slots.length; s++) {
        if (!usedSlots[s] && fn(slots[s])) {
          usedSlots[s] = true;
          if (canAssign(reqIdx + 1)) return true;
          usedSlots[s] = false;
        }
      }
      return false;
    };

    if (canAssign(0)) return recipe;
  }

  return null;
}

export interface CultistComboItemPart {
  item: MarketItem;
  count: number;
  baseValueEach: number;
  fleaPriceEach: number;
}

export interface CultistComboRecommendation {
  parts: CultistComboItemPart[];
  totalSlots: number;
  totalBaseValue: number;
  totalFleaPrice: number;
  valuePerRuble: number;
  isMixed: boolean;
}

export interface FindCultistCombosOptions {
  targetValue: number;
  amuletEnabled: boolean;
  hideoutManagementLevel: number;
  playerLevel: number;
  respectFleaLevel: boolean;
  limit?: number;
}

export function findCheapestCultistCombos(
  items: MarketItem[],
  options: FindCultistCombosOptions
): {
  requiredRawValue: number;
  uniformCombos: CultistComboRecommendation[];
  bestMixedCombo: CultistComboRecommendation | null;
} {
  const requiredRawValue = getRequiredRawBaseValue(
    options.targetValue,
    options.amuletEnabled,
    options.hideoutManagementLevel
  );
  const limit = options.limit ?? 10;

  interface Candidate {
    item: MarketItem;
    baseValue: number;
    fleaPrice: number;
    ratio: number;
  }

  const eligible: Candidate[] = [];
  for (const item of items) {
    const flea = cultistFleaPrice(item) ?? 0;
    if (flea <= 0) continue;
    if ((item.stackMaxSize ?? 1) > 1) continue;
    if (item.isQuestItem) continue;
    if (item.category === "ammo" || item.category === "weapon") continue;
    if (FIXED_RECIPE_SINGLE_INPUT_IDS.has(item.id)) continue;
    if (item.lastOfferCount != null && item.lastOfferCount < 2) continue;
    if (options.respectFleaLevel) {
      const reqLvl = item.minFleaLevel ?? 15;
      if (reqLvl > options.playerLevel) continue;
    }
    const baseValue = item.basePrice ?? 0;
    if (baseValue <= 0) continue;
    eligible.push({
      item,
      baseValue,
      fleaPrice: flea,
      ratio: baseValue / flea,
    });
  }

  const uniformCombos: CultistComboRecommendation[] = [];
  for (const cand of eligible) {
    if (cand.baseValue * 5 < requiredRawValue) continue;
    const count = Math.max(1, Math.min(5, Math.ceil(requiredRawValue / cand.baseValue)));
    const totalBaseValue = cand.baseValue * count;
    const totalFleaPrice = cand.fleaPrice * count;
    uniformCombos.push({
      parts: [
        {
          item: cand.item,
          count,
          baseValueEach: cand.baseValue,
          fleaPriceEach: cand.fleaPrice,
        },
      ],
      totalSlots: count,
      totalBaseValue,
      totalFleaPrice,
      valuePerRuble: Math.round((totalBaseValue / totalFleaPrice) * 100) / 100,
      isMixed: false,
    });
  }

  uniformCombos.sort(
    (a, b) =>
      a.totalFleaPrice - b.totalFleaPrice ||
      a.totalSlots - b.totalSlots ||
      b.totalBaseValue - a.totalBaseValue
  );
  const topUniform = uniformCombos.slice(0, limit);

  // Branch-and-bound for best <= 5 item mixed combo (efficiency top-20 + cheapest top-10)
  const byEfficiency = [...eligible].sort((a, b) => b.ratio - a.ratio).slice(0, 20);
  const byCheapest = [...eligible]
    .sort((a, b) => a.fleaPrice - b.fleaPrice || b.ratio - a.ratio)
    .slice(0, 10);
  const poolMap = new Map<string, Candidate>();
  for (const c of [...byEfficiency, ...byCheapest]) {
    if (!poolMap.has(c.item.id)) poolMap.set(c.item.id, c);
  }
  const pool = [...poolMap.values()].sort((a, b) => b.ratio - a.ratio);

  const suffixMaxBase = new Array<number>(pool.length + 1).fill(0);
  for (let i = pool.length - 1; i >= 0; i--) {
    suffixMaxBase[i] = Math.max(suffixMaxBase[i + 1], pool[i].baseValue);
  }

  let bestFlea =
    topUniform.length > 0 ? topUniform[0].totalFleaPrice : Number.POSITIVE_INFINITY;
  let bestPicks: number[] | null = null;
  const currentPicks: number[] = [];

  const search = (
    startIdx: number,
    slotsUsed: number,
    curBase: number,
    curFlea: number
  ) => {
    if (curBase >= requiredRawValue) {
      if (
        curFlea < bestFlea ||
        (curFlea === bestFlea &&
          bestPicks !== null &&
          slotsUsed < bestPicks.length)
      ) {
        bestFlea = curFlea;
        bestPicks = [...currentPicks];
      }
      return;
    }
    if (slotsUsed >= 5 || startIdx >= pool.length) return;
    if (curFlea >= bestFlea) return;

    const remainingSlots = 5 - slotsUsed;
    const maxExtraBase = remainingSlots * suffixMaxBase[startIdx];
    if (curBase + maxExtraBase < requiredRawValue) return;

    // Admissible lower bound on extra flea cost using pool[startIdx].ratio (max remaining ratio)
    const maxRemainingRatio = pool[startIdx].ratio;
    if (maxRemainingRatio > 0) {
      const minExtraFlea = (requiredRawValue - curBase) / maxRemainingRatio;
      if (curFlea + minExtraFlea >= bestFlea) return;
    }

    for (let i = startIdx; i < pool.length; i++) {
      const cand = pool[i];
      if (curFlea + cand.fleaPrice >= bestFlea) continue;
      currentPicks.push(i);
      search(i, slotsUsed + 1, curBase + cand.baseValue, curFlea + cand.fleaPrice);
      currentPicks.pop();
    }
  };

  if (pool.length > 0) {
    search(0, 0, 0, 0);
  }

  let bestMixedCombo: CultistComboRecommendation | null = null;
  if (bestPicks && (bestPicks as number[]).length > 0) {
    const counts = new Map<number, number>();
    for (const idx of bestPicks as number[]) {
      counts.set(idx, (counts.get(idx) ?? 0) + 1);
    }
    if (counts.size >= 2) {
      const parts: CultistComboItemPart[] = [];
      let totalBaseValue = 0;
      let totalFleaPrice = 0;
      let totalSlots = 0;
      for (const [idx, count] of counts.entries()) {
        const cand = pool[idx];
        parts.push({
          item: cand.item,
          count,
          baseValueEach: cand.baseValue,
          fleaPriceEach: cand.fleaPrice,
        });
        totalBaseValue += cand.baseValue * count;
        totalFleaPrice += cand.fleaPrice * count;
        totalSlots += count;
      }
      parts.sort((a, b) => b.baseValueEach - a.baseValueEach);
      bestMixedCombo = {
        parts,
        totalSlots,
        totalBaseValue,
        totalFleaPrice,
        valuePerRuble: Math.round((totalBaseValue / totalFleaPrice) * 100) / 100,
        isMixed: true,
      };
    }
  }

  return {
    requiredRawValue,
    uniformCombos: topUniform,
    bestMixedCombo,
  };
}

export function formatCultistDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} мин`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (m === 0) return `${h} ч`;
  return `${h} ч ${m.toString().padStart(2, "0")} мин`;
}
