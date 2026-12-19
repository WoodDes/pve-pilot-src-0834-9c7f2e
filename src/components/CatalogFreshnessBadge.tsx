import { describeFreshness, worstFreshnessEntry } from "../lib/catalogFreshness";
import type { CatalogFreshness, CatalogFreshnessEntry, CatalogFreshnessState } from "../types/models";

type Tone = "ok" | "warn" | "danger";

function tone(state: CatalogFreshnessState): Tone {
  switch (state) {
    case "fresh":
      return "ok";
    case "stale":
    case "offline":
      return "warn";
    default:
      return "danger";
  }
}

interface FreshnessBadgeProps {
  freshness?: CatalogFreshness;
  onOpenCatalog?: () => void;
}

/** Compact header chip: reports the most alarming of the three catalogs. */
export function FreshnessBadge({ freshness, onOpenCatalog }: FreshnessBadgeProps) {
  const entry = worstFreshnessEntry(freshness);
  const summary = describeFreshness(entry);
  const className = `status-dot-chip freshness-chip ${tone(summary.state)}`;
  const content = (
    <>
      <span className={`dot ${tone(summary.state)}`} />
      <span>{summary.label}</span>
    </>
  );
  if (!onOpenCatalog) {
    return (
      <span className={className} title={summary.title} data-testid="catalog-freshness-badge">
        {content}
      </span>
    );
  }
  return (
    <button
      type="button"
      className={className}
      title={`${summary.title}. Открыть настройки кэшей`}
      onClick={onOpenCatalog}
      data-testid="catalog-freshness-badge"
    >
      {content}
    </button>
  );
}

interface FreshnessPillProps {
  entry?: CatalogFreshnessEntry;
  label?: string;
  now?: number;
}

/** Inline state for one catalog, used by the prices and ammo headers. */
export function FreshnessPill({ entry, label, now }: FreshnessPillProps) {
  const summary = describeFreshness(entry, now);
  return (
    <span
      className={`freshness-pill ${tone(summary.state)}`}
      title={summary.title}
      data-testid="catalog-freshness-pill"
    >
      <span className={`dot ${tone(summary.state)}`} />
      {label && <span className="freshness-pill-label">{label}:</span>}
      <span>{summary.label}</span>
      {summary.age && <span className="freshness-age">· {summary.age}</span>}
    </span>
  );
}

const CATALOGS: Array<{ key: keyof CatalogFreshness; label: string }> = [
  { key: "market", label: "Цены барахолки" },
  { key: "weapons", label: "Каталог оружия" },
  { key: "tasks", label: "Карты и квесты" },
];

/** Detailed per-catalog rows for the settings page. */
export function FreshnessPanel({ freshness }: { freshness?: CatalogFreshness }) {
  return (
    <div className="freshness-panel" data-testid="catalog-freshness-panel">
      {CATALOGS.map(({ key, label }) => {
        const entry = freshness?.[key];
        const summary = describeFreshness(entry);
        return (
          <div className="freshness-row" key={key}>
            <span className={`dot ${tone(summary.state)}`} />
            <span className="freshness-name">{label}</span>
            <span className={`freshness-state ${tone(summary.state)}`}>{summary.label}</span>
            <span className="freshness-age">
              {summary.age || "обновлений ещё не было"}
            </span>
            {entry?.lastError && (
              <span className="freshness-error" title={entry.lastError}>
                {entry.lastError}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
