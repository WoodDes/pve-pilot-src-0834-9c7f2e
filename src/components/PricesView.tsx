import { Lock, RefreshCw, Search, Tag } from "lucide-react";
import { lazy, Suspense, useMemo, useState } from "react";
import {
  formatFleaSubtitle,
  formatRub,
  getAmmoRankBadge,
  getFleaStatus,
  searchMarketItems,
} from "../lib/marketUtils";
import type { CatalogFreshnessEntry, MarketCatalog } from "../types/models";
import { FreshnessPill } from "./CatalogFreshnessBadge";

const ProfitLens = lazy(() => import("./ProfitLens").then(m=>({default:m.ProfitLens})));
interface PricesViewProps {
  progress: import("../types/models").QuestProgress;
  traders?:Record<string,number>;
  market: MarketCatalog;
  playerLevel: number;
  onUpdatePlayerLevel: (lvl: number) => void;
  syncing: boolean;
  onSyncMarket: () => Promise<void>;
  freshness?: CatalogFreshnessEntry;
}

const CATEGORIES: Array<{ id: string; label: string }> = [
  { id: "all", label: "Все" },
  { id: "barter", label: "Бартер / Лут" },
  { id: "key", label: "Ключи" },
  { id: "ammo", label: "Патроны" },
  { id: "meds", label: "Медицина" },
];

export function PricesView({
  market,
  playerLevel, progress, traders,
  onUpdatePlayerLevel,
  syncing,
  onSyncMarket,
  freshness,
}: PricesViewProps) {
  const [query, setQuery] = useState("");
  const [lens,setLens]=useState(false);
  const [category, setCategory] = useState("all");

  const filtered = useMemo(
    () => searchMarketItems(market.items, query, category, 120),
    [market.items, query, category]
  );

  const isSeedOnly = market.source.startsWith("seed:");

  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">
            <Tag size={18} style={{ verticalAlign: "-3px", marginRight: 6 }} />
            Цены PvE-барахолки и торговцев
          </h1>
          <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
            tarkov.dev PvE · главная цена — средняя за 24ч · в базе {market.items.length} уникальных поз.
            {isSeedOnly ? " (нажмите «Обновить», чтобы загрузить все ~4 600 предметов)" : ""}
          </div>
          <div className="prices-freshness">
            <FreshnessPill entry={freshness} label="Кэш цен" />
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
            title="Используется для расчёта доступности лотов на барахолке (15–40 ур.)"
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

      <div className="economy-switch"><button type="button" className="chip-btn" aria-pressed={!lens} onClick={()=>setLens(false)}>Каталог цен</button><button type="button" className="chip-btn" aria-pressed={lens} onClick={()=>setLens(true)}>Profit Lens · Арбитраж</button></div>
      {lens?<Suspense fallback={<p role="status">Загрузка расчётов…</p>}><ProfitLens market={market} progress={progress} traders={traders} freshness={freshness}/></Suspense>:<>
      <div className="filters-bar">
        <div style={{ display: "flex", alignItems: "center", gap: 6, flex: 1, minWidth: 220 }}>
          <Search size={14} color="var(--text-secondary)" />
          <input
            className="input"
            style={{ width: "100%" }}
            placeholder="Поиск по названию или калибру (рус / англ / сокр., например: LEDX, 5.45, ключ)..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className="caliber-chips">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`chip-btn${category === c.id ? " active" : ""}`}
              onClick={() => setCategory(c.id)}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      <div className="table-wrap">
        <table className="price-table">
          <thead>
            <tr>
              <th>Предмет</th>
              <th className="num">Барахолка PvE (ср. 24ч)</th>
              <th className="num">₽ / слот</th>
              <th>Торговцы</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={4} style={{ textAlign: "center", color: "var(--text-secondary)", padding: 20 }}>
                  Ничего не найдено по вашему запросу.
                </td>
              </tr>
            ) : (
              filtered.map((item) => {
                const slots = Math.max(1, item.width * item.height);
                const rankBadge = getAmmoRankBadge(item);
                const flea = getFleaStatus(item, playerLevel);
                const fleaSub = formatFleaSubtitle(item, false);
                return (
                  <tr key={item.id}>
                    <td>
                      <div className="price-item-name">
                        <span>{item.name}</span>
                        {rankBadge && (
                          <span className={`ammo-rank-badge ${rankBadge.tier}`}>
                            {rankBadge.label} · {item.ammo!.caliberLabel}
                          </span>
                        )}
                        <span
                          className={`flea-lvl-badge ${
                            !flea.allowed
                              ? "banned"
                              : flea.locked
                                ? "locked"
                                : "unlocked"
                          }`}
                        >
                          {flea.locked && <Lock size={10} />}
                          {flea.label}
                        </span>
                      </div>
                      <div className="price-item-sub">
                        {item.shortName} · {item.width}×{item.height} ({slots} яч.)
                      </div>
                    </td>
                    <td className="num">
                      {item.noFlea ? (
                        <span className="muted-tag">Нет на барахолке</span>
                      ) : (
                        <>
                          <div>{formatRub(item.fleaPrice)}</div>
                          {fleaSub && <div className="price-item-sub">{fleaSub}</div>}
                        </>
                      )}
                    </td>
                    <td className="num">
                      <span className="pps-value">{formatRub(item.pricePerSlot)}</span>
                    </td>
                    <td>
                      {item.bestTraderName && item.bestTraderPrice ? (
                        <div>
                          Продать: {item.bestTraderName} · {formatRub(item.bestTraderPrice)}
                        </div>
                      ) : (
                        <span className="muted-tag">Продать: —</span>
                      )}
                      {item.buyFromTrader && (
                        <div className="trader-buy-line">
                          Купить: {item.buyFromTrader.traderName} LL
                          {item.buyFromTrader.minTraderLevel} ·{" "}
                          {formatRub(item.buyFromTrader.priceRub)}
                          {item.buyFromTrader.taskUnlock ? " (квест)" : ""}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      </>}
    </div>
  );
}
