import type {
  CatalogFreshness,
  CatalogFreshnessEntry,
  CatalogFreshnessState,
} from "../types/models";

export const FRESHNESS_TTL_HOURS = 24;

const RANK: Record<CatalogFreshnessState, number> = {
  fresh: 0,
  stale: 1,
  offline: 2,
  missing: 3,
};

export function freshnessRank(state: CatalogFreshnessState): number {
  return RANK[state] ?? RANK.missing;
}

/** The header badge reports the most alarming catalog so a failure cannot hide. */
export function worstFreshnessEntry(
  freshness?: CatalogFreshness
): CatalogFreshnessEntry | undefined {
  if (!freshness) return undefined;
  return [freshness.market, freshness.weapons, freshness.tasks].reduce((worst, entry) =>
    freshnessRank(entry.state) > freshnessRank(worst.state) ? entry : worst
  );
}

export function freshnessLabel(state: CatalogFreshnessState): string {
  switch (state) {
    case "fresh":
      return "свежо";
    case "stale":
      return "устарело >24 ч";
    case "offline":
      return "офлайн-кэш";
    default:
      return "нет данных";
  }
}

export function formatFreshnessAge(
  iso: string | null | undefined,
  now = Date.now()
): string {
  if (!iso) return "";
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "";
  const minutes = Math.floor(Math.max(0, now - time) / 60_000);
  if (minutes < 1) return "только что";
  if (minutes < 60) return `${minutes} мин назад`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} ч назад`;
  return `${Math.floor(hours / 24)} дн. назад`;
}

export interface FreshnessSummary {
  state: CatalogFreshnessState;
  label: string;
  age: string;
  title: string;
}

export function describeFreshness(
  entry?: CatalogFreshnessEntry,
  now = Date.now()
): FreshnessSummary {
  const state: CatalogFreshnessState = entry?.state ?? "missing";
  const label = freshnessLabel(state);
  const age = formatFreshnessAge(entry?.lastSuccessAt, now);
  const parts = [`Состояние: ${label}`];
  if (age) parts.push(`Последнее успешное обновление: ${age}`);
  if (entry?.lastAttemptFailed) parts.push("Последняя синхронизация не удалась");
  if (entry?.lastError) parts.push(entry.lastError);
  return { state, label, age, title: parts.join(". ") };
}
