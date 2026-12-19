import type { CatalogMap, RaidRecord } from "../types/models";

export const ALL_RAIDS = "__all__";

export interface RaidHistoryStats {
  total: number;
  completed: number;
  failed: number;
  incomplete: number;
  unknown: number;
  totalDurationSecs: number;
  averageDurationSecs: number;
  lastRaidAt: string | null;
}

/** The backend already returns newest-first; filtering keeps that order. */
export function raidsForMap(records: RaidRecord[], mapKey: string): RaidRecord[] {
  if (mapKey === ALL_RAIDS) return records;
  return records.filter(record => record.mapKey === mapKey);
}

export function raidMapKeys(records: RaidRecord[]): string[] {
  return [...new Set(records.map(record => record.mapKey))].sort((a, b) => a.localeCompare(b, "ru"));
}

export function summarizeRaids(records: RaidRecord[]): RaidHistoryStats {
  let completed = 0;
  let failed = 0;
  let incomplete = 0;
  let unknown = 0;
  let totalDurationSecs = 0;
  for (const record of records) {
    totalDurationSecs += Math.max(0, record.durationSecs || 0);
    switch (record.outcome) {
      case "completed":
        completed += 1;
        break;
      case "cancelled":
      case "disconnected":
        failed += 1;
        break;
      case "incomplete":
        incomplete += 1;
        break;
      default:
        unknown += 1;
    }
  }
  return {
    total: records.length,
    completed,
    failed,
    incomplete,
    unknown,
    totalDurationSecs,
    averageDurationSecs: records.length ? Math.round(totalDurationSecs / records.length) : 0,
    lastRaidAt: records[0]?.startedAt ?? null,
  };
}

export function raidOutcomeLabel(outcome: string): string {
  switch (outcome) {
    case "completed":
      return "Завершён";
    case "cancelled":
      return "Отменён";
    case "disconnected":
      return "Обрыв связи";
    case "incomplete":
      return "Незавершён";
    default:
      return "Неизвестно";
  }
}

export function raidOutcomeTone(outcome: string): "ok" | "warn" | "danger" | "muted" {
  switch (outcome) {
    case "completed":
      return "ok";
    case "cancelled":
    case "disconnected":
      return "danger";
    case "incomplete":
      return "warn";
    default:
      return "muted";
  }
}

export function raidSideLabel(side: RaidRecord["side"]): string {
  switch (side) {
    case "pmc":
      return "ЧВК";
    case "scav":
      return "Дикий";
    default:
      return "Неизвестно";
  }
}

export function raidMapLabel(mapKey: string, maps: CatalogMap[]): string {
  return maps.find(map => map.normalizedName === mapKey)?.name ?? mapKey;
}

export function formatRaidDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) return `${hours} ч ${String(minutes).padStart(2, "0")} мин`;
  if (minutes > 0) return `${minutes} мин ${String(secs).padStart(2, "0")} с`;
  return `${secs} с`;
}

export function formatRaidTime(iso: string): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return iso;
  return new Date(time).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
