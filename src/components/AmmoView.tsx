import { Crosshair, Lock, RefreshCw, Search } from "lucide-react";
import { useMemo, useState } from "react";
import {
  formatFleaSubtitle,
  formatRub,
  getAmmoRankBadge,
  getFleaStatus,
  groupAmmoByCaliber,
  searchAmmoTopBlocks,
  searchMarketItems,
} from "../lib/marketUtils";
import type { MarketCatalog } from "../types/models";

interface AmmoViewProps {
  market: MarketCatalog;
  playerLevel: number;
  syncing: boolean;
  onSyncMarket: () => Promise<void>;
}

export function AmmoView({
  market,
  playerLevel,
  syncing,
  onSyncMarket,
}: AmmoViewProps) {
  const [selectedCaliber, setSelectedCaliber] = useState<string>("5.45×39");
  const [query, setQuery] = useState("");

  const groups = useMemo(() => groupAmmoByCaliber(market.items), [market.items]);

  const effectiveCaliber = useMemo(() => {
    if (query.trim()) return "ALL";
    if (groups.some((g) => g.caliberLabel === selectedCaliber)) {
      return selectedCaliber;
    }
    return groups[0]?.caliberLabel ?? "ALL";
  }, [groups, selectedCaliber, query]);

  const allAmmo = useMemo(() => groups.flatMap((g) => g.items), [groups]);

  const rows = useMemo(() => {
    const trimmed = query.trim();
    if (trimmed) {
      const blocks = searchAmmoTopBlocks(allAmmo, trimmed, 10);
      if (blocks && blocks.length > 0) {
        return blocks.flatMap((g) => g.items);
      }
      return searchMarketItems(allAmmo, trimmed, "all", 200);
    }
    return groups.find((g) => g.caliberLabel === effectiveCaliber)?.items ?? [];
  }, [groups, allAmmo, effectiveCaliber, query]);

  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">
            <Crosshair size={18} style={{ verticalAlign: "-3px", marginRight: 6 }} />
            Рейтинг патронов по калибрам (ТОП-1 — ТОП-10)
          </h1>
          <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
            Место патрона внутри своего калибра и PvE-цена за штуку (ср. 24ч · tarkov.dev)
          </div>
        </div>

        <button
          type="button"
          className="btn btn-sm"
          disabled={syncing}
          onClick={() => void onSyncMarket()}
        >
          <RefreshCw size={13} className={syncing ? "spin" : ""} />
          {syncing ? "Обновление..." : "Обновить цены"}
        </button>
      </div>

      <div className="filters-bar" style={{ flexDirection: "column", alignItems: "stretch", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Search size={14} color="var(--text-secondary)" />
          <input
            className="input"
            style={{ width: "100%" }}
            placeholder="Поиск патрона по названию или калибру (например: Игольник, M855A1, 5.45x39)..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className="caliber-chips">
          {groups.map((g) => (
            <button
              key={g.caliberLabel}
              type="button"
              className={`chip-btn${
                effectiveCaliber === g.caliberLabel ? " active" : ""
              }`}
              onClick={() => {
                setQuery("");
                setSelectedCaliber(g.caliberLabel);
              }}
            >
              {g.caliberLabel}
            </button>
          ))}
        </div>
      </div>

      <div className="table-wrap">
        <table className="price-table">
          <thead>
            <tr>
              <th>Место в топе</th>
              <th>Патрон</th>
              <th>Купить у торговца</th>
              <th className="num">Барахолка PvE (ср. 24ч)</th>
              <th>Продать торговцу</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5} style={{ textAlign: "center", color: "var(--text-secondary)", padding: 20 }}>
                  Патроны не найдены.
                </td>
              </tr>
            ) : (
              rows.map((item) => {
                const badge = getAmmoRankBadge(item);
                const flea = getFleaStatus(item, playerLevel);
                const fleaSub = formatFleaSubtitle(item, true);
                return (
                  <tr key={item.id}>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {badge && (
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <span className={`ammo-rank-badge ${badge.tier}`}>
                            {badge.label}
                          </span>
                          <span className="price-item-sub">{badge.subLabel}</span>
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="price-item-name">
                        <span>{item.name}</span>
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
                        {item.shortName}
                        {item.ammo?.tracer ? " · Трассер" : ""}
                        {item.ammo?.ammoType === "buckshot" ? " · Картечь" : ""}
                      </div>
                    </td>
                    <td>
                      {item.buyFromTrader ? (
                        <>
                          <div>{formatRub(item.buyFromTrader.priceRub)}</div>
                          <div className="price-item-sub">
                            {item.buyFromTrader.traderName} LL{item.buyFromTrader.minTraderLevel}
                            {item.buyFromTrader.taskUnlock ? " · квест" : ""}
                          </div>
                        </>
                      ) : (
                        <span className="muted-tag">—</span>
                      )}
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
                    <td>
                      {item.bestTraderName && item.bestTraderPrice ? (
                        <>
                          <div>{item.bestTraderName}</div>
                          <div className="price-item-sub">
                            {formatRub(item.bestTraderPrice)}
                          </div>
                        </>
                      ) : (
                        <span className="muted-tag">—</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
