import { searchAlias, isExitQuery, exitCode, loadAliases, lookupAliases, splitSpotlight, normalizeAlias,
  exactShortItems, canActivateSearch, needsSpotlightMarket, scopedAliasMode, type AliasCore, type AliasHit } from "../lib/aliases";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { KeyRound, Lock, MapPin, Search, X } from "lucide-react";
import {
  formatFleaSubtitle,
  formatRub,
  getAmmoRankBadge,
  getFleaStatus,
  searchAmmoTopBlocks,
  searchMarketItems,
  swapKeyboardLayout,
} from "../lib/marketUtils";
import {
  cycleKeyboardLayout,
  getKeyboardLayout,
} from "../lib/tauriBridge";
import type {
  CatalogMap,
  CatalogTask,
  MarketItem,
  QuestStatus,
  UserMarker,
  Vec3,
} from "../types/models";
import {
  extractObjectiveKeys,
  searchTasks,
} from "../lib/questEngine";
import { computeObjectivePoint } from "../lib/mapProjection";

const commands = [
  ["map","Карта"], ["quests","Журнал квестов"], ["settings","Настройки"], ["prices","Барахолка"], ["ammo","Патроны"],
] as const;
type CommandTab = (typeof commands)[number][0];

interface QuickSearchModalProps {
  open: boolean;
  onClose: (keepNormalWindow?: boolean) => void;
  tasks: CatalogTask[];
  maps: CatalogMap[];
  statuses: Map<string, QuestStatus>;
  userMarkers: UserMarker[];
  marketItems: MarketItem[];
  activeMapKey?: string;
  onMarketDemand?: (needed: boolean) => void;
  onOpenMap?: (key: string) => void;
  onCommand?: (tab: CommandTab) => void;
  playerLevel: number;
  standaloneOverlay?: boolean;
  onFocusMapPoint: (
    mapKey: string,
    pos: Vec3,
    floorName?: string | null
  ) => void;
  onOpenInJournal: (taskId: string) => void;
}

const STATUS_RU: Record<QuestStatus, string> = {
  active: "Активен",
  available: "Доступен",
  completed: "Выполнен",
  locked: "Закрыт",
};

export function QuickSearchModal({
  open,
  onClose,
  tasks,
  maps,
  statuses,
  userMarkers,
  marketItems,
  activeMapKey, onMarketDemand, onOpenMap, onCommand,
  playerLevel,
  standaloneOverlay = false,
  onFocusMapPoint,
  onOpenInJournal,
}: QuickSearchModalProps) {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const [core, setCore] = useState<AliasCore | null>(null);
  const [coreFailed, setCoreFailed] = useState(false);
  const [explicit, setExplicit] = useState(false);
  const [chosen, setChosen] = useState("");
  const {domain, term} = splitSpotlight(query);
  const word = searchAlias(term);
  const codeFirst = domain === "exits" || isExitQuery(term);
  const wantAliases = open && !!term && !codeFirst && (domain === "all" || domain === "items");
  useEffect(() => {
    if (!wantAliases || core || coreFailed) return;
    let live = true;
    void loadAliases().then(data => { if (live) setCore(data); }).catch(() => { if (live) setCoreFailed(true); });
    return () => { live = false; };
  }, [wantAliases, core, coreFailed]);
  const hits = useMemo(() => lookupAliases(core, term, domain, maps, activeMapKey), [core, term, domain, maps, activeMapKey]);
  const cmd = useMemo(() => !onCommand || (domain !== "commands" && domain !== "all") ? [] : commands.filter(([,name]) =>
    domain === "commands" ? normalizeAlias(name).includes(term) : !!word && normalizeAlias(name).startsWith(word)), [domain, term, word, onCommand]);
  const chooseHit = (hit: AliasHit) => {
    if (hit.map && onOpenMap) { onOpenMap(hit.map.normalizedName); onClose(true); }
    else setChosen(hit.id);
  };
  const [layoutCode, setLayoutCode] = useState("RU");
  const layoutCodeRef = useRef("RU");
  layoutCodeRef.current = layoutCode;
  const inputRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<Array<HTMLElement | null>>([]);

  useEffect(() => {
    if (open) {
      const origin = document.activeElement;
      setQuery("");
      setActiveIdx(0);
      void getKeyboardLayout().then((code) => setLayoutCode(code));
      const t1 = setTimeout(() => inputRef.current?.focus(), 20);
      const t2 = setTimeout(() => {
        inputRef.current?.focus();
        void getKeyboardLayout().then((code) => setLayoutCode(code));
      }, 95);
      return () => {
        clearTimeout(t1);
        clearTimeout(t2);
        if (!standaloneOverlay && origin instanceof HTMLElement && origin.isConnected) origin.focus();
      };
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let layoutTimer: number | null = null;
    const onGlobalKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose(false);
        return;
      }
      if (
        (e.key === "Shift" && e.altKey) ||
        (e.key === "Alt" && e.shiftKey)
      ) {
        const before = layoutCodeRef.current;
        if (layoutTimer !== null) window.clearTimeout(layoutTimer);
        layoutTimer = window.setTimeout(async () => {
          const after = await getKeyboardLayout();
          if (after === before) {
            const switched = await cycleKeyboardLayout();
            setLayoutCode(switched);
          } else {
            setLayoutCode(after);
          }
          inputRef.current?.focus();
        }, 45);
      }
    };
    const onGlobalKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Alt") {
        // Prevent WebView2 menu bar steal on Alt release
        e.preventDefault();
        inputRef.current?.focus();
        void getKeyboardLayout().then((code) => setLayoutCode(code));
      }
    };
    window.addEventListener("keydown", onGlobalKey);
    window.addEventListener("keyup", onGlobalKeyUp);
    return () => {
      if (layoutTimer !== null) window.clearTimeout(layoutTimer);
      window.removeEventListener("keydown", onGlobalKey);
      window.removeEventListener("keyup", onGlobalKeyUp);
    };
  }, [open, onClose]);


  /** «top 7.62» / «топ 5.45» → blocks per caliber (TOP-10 inside each caliber). */
  const ammoBlocks = useMemo(() => {
    const q = term;
    if (!q || hits.length || codeFirst || (domain !== "items" && domain !== "all")) return null;
    const blocks = searchAmmoTopBlocks(marketItems, q, 10);
    return blocks && blocks.length > 0 ? blocks : null;
  }, [marketItems, term, hits, domain, codeFirst]);

  const matchingTasks = useMemo(() => {
    if (codeFirst || (domain !== "all" && domain !== "quests") || (hits.length && domain === "all") || (!term && standaloneOverlay)) return [];
    return searchTasks(tasks, word, 10);
  }, [tasks, domain, codeFirst, hits.length, term, word, standaloneOverlay]);

  const matchingExtracts = useMemo(() => {
    const q = word;
    if ((domain !== "all" && domain !== "exits") || (!q && domain !== "exits") || hits.length) return [];
    const qSwap = swapKeyboardLayout(q);
    const out: Array<{
      mapKey: string;
      mapName: string;
      name: string;
      nameEn?: string | null;
      faction: string;
      pos: Vec3;
    }> = [];
    for (const m of maps) {
      for (const ex of m.extracts) {
        if (!ex.position) continue;
        const nL = ex.name.toLowerCase();
        const enL = (ex.nameEn ?? "").toLowerCase();
        const mL = m.name.toLowerCase();
        if (
          (isExitQuery(q) && [nL,enL].some(n=>exitCode(n).startsWith(exitCode(q)))) || nL.includes(q) ||
          (enL && enL.includes(q)) ||
          mL.includes(q) ||
          (qSwap !== q && (nL.includes(qSwap) || (enL && enL.includes(qSwap)) || mL.includes(qSwap)))
        ) {
          out.push({
            mapKey: m.normalizedName,
            mapName: m.name,
            name: ex.name,
            nameEn: ex.nameEn,
            faction: ex.faction,
            pos: ex.position,
          });
        }
      }
    }
    if(isExitQuery(q))out.sort((a,b)=>Number(![a.name,a.nameEn??""].some(n=>exitCode(n).startsWith(exitCode(q))))-Number(![b.name,b.nameEn??""].some(n=>exitCode(n).startsWith(exitCode(q)))));
    return out.slice(0, 6);
  }, [maps, word, domain, hits.length]);

  const matchingMarkers = useMemo(() => {
    const q = term;
    if (!q || domain !== "all" || codeFirst || hits.length) return [];
    const qSwap = swapKeyboardLayout(q);
    return userMarkers
      .filter((m) => {
        const t = m.title.toLowerCase();
        const n = m.note.toLowerCase();
        return (
          t.includes(q) ||
          n.includes(q) ||
          (qSwap !== q && (t.includes(qSwap) || n.includes(qSwap)))
        );
      })
      .slice(0, 5);
  }, [userMarkers, term, domain, codeFirst, hits.length]);

  const knownItemQuery = word === "ledx" || /^топ\s|^top\s|^\d+[.,]\d+(?:[xх×]\d+)?/u.test(term);
  // The mixed map + paper-plan case already has both labels. Only selecting the item needs prices.
  const skipGlobalMarket = domain === "all" && ((scopedAliasMode(core,term) !== 0 && !hits.length) || (hits.some(h=>h.map) && !hits.some(h=>h.id===chosen && !h.map)));
  const marketNeeded = !skipGlobalMarket && needsSpotlightMarket(domain, term, hits, !knownItemQuery && !!(cmd.length || matchingTasks.length || matchingExtracts.length || matchingMarkers.length), !!core || coreFailed);
  useEffect(() => {
    if (!open || !marketNeeded) { onMarketDemand?.(false); return; }
    const timer = window.setTimeout(() => onMarketDemand?.(true), 160);
    return () => { window.clearTimeout(timer); onMarketDemand?.(false); };
  }, [open, marketNeeded, onMarketDemand]);
  const matchingMarket = useMemo(() => {
    if (!marketNeeded || hits.length) return [];
    return word.length < 3 ? exactShortItems(marketItems, word) : searchMarketItems(marketItems, word, "all", 12);
  }, [marketNeeded, hits.length, marketItems, word]);
  const aliasPrices = useMemo(() => {
    const ids = new Set(hits.filter(hit => hit.type !== "map").map(hit => hit.id));
    const prices = new Map<string,MarketItem>();
    if (ids.size) for (const item of marketItems) if (ids.has(item.id)) prices.set(item.id,item);
    return prices;
  }, [hits,marketItems]);
  const ambiguous = hits.length > 1;


  const taskPinnedMap = useMemo(() => {
    const map = new Map<string, { mapKey: string; pos: Vec3; floorName?: string | null }>();
    for (const t of matchingTasks) {
      const firstPinned = t.objectives
        .map((o) => {
          const mk = o.maps[0]?.normalizedName ?? t.map?.normalizedName;
          if (!mk) return null;
          const pt = computeObjectivePoint(o, mk);
          return pt ? { mapKey: mk, ...pt } : null;
        })
        .find(Boolean);
      if (firstPinned) map.set(t.id, firstPinned);
    }
    return map;
  }, [matchingTasks]);

  const navActions = useMemo(() => {
    const actions: Array<() => void> = [
      ...cmd.map(([tab]) => () => { onCommand?.(tab); onClose(true); }),
      ...hits.map(hit => () => chooseHit(hit)),
    ];
    if (ammoBlocks) {
      for (const g of ammoBlocks) {
        for (const _item of g.items) actions.push(() => {});
      }
    } else {
      for (const _item of matchingMarket) actions.push(() => {});
    }
    for (const t of matchingTasks) {
      const pinned = taskPinnedMap.get(t.id);
      actions.push(() => {
        if (pinned) {
          onFocusMapPoint(pinned.mapKey, pinned.pos, pinned.floorName);
        } else {
          onOpenInJournal(t.id);
        }
        onClose(true);
      });
    }
    const exitActions:Array<()=>void>=[];
    for (const ex of matchingExtracts) {
      exitActions.push(() => {
        onFocusMapPoint(ex.mapKey, ex.pos, null);
        onClose(true);
      });
    }
    if(codeFirst)actions.unshift(...exitActions);else actions.push(...exitActions);
    for (const m of matchingMarkers) {
      actions.push(() => {
        onFocusMapPoint(m.mapKey, { x: m.x, y: m.y, z: m.z }, m.floorName);
        onClose(true);
      });
    }
    return actions;
  }, [
    cmd, hits, onCommand, onOpenMap, codeFirst,ammoBlocks,
    matchingMarket,
    matchingTasks,
    taskPinnedMap,
    matchingExtracts,
    matchingMarkers,
    onFocusMapPoint,
    onOpenInJournal,
    onClose,
  ]);

  useEffect(() => {
    setActiveIdx(0); setExplicit(false); setChosen("");
  }, [query, hits]);

  useEffect(() => {
    if (navActions.length > 0 && activeIdx >= navActions.length) {
      setActiveIdx(navActions.length - 1);
    }
  }, [navActions.length, activeIdx]);

  useEffect(() => {
    if (!open) return;
    const el = rowRefs.current[activeIdx];
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [open, activeIdx, navActions.length]);

  const activeRowStyle = (isActive: boolean): CSSProperties | undefined =>
    isActive
      ? {
          outline: "1px solid var(--accent-amber)",
          background: "rgba(217, 164, 65, 0.12)",
        }
      : undefined;

  const renderMarketRow = (item: MarketItem, navIdx: number) => {
    const rankBadge = getAmmoRankBadge(item);
    const flea = getFleaStatus(item, playerLevel);
    const fleaSub = formatFleaSubtitle(item, true);
    const slots = Math.max(1, item.width * item.height);
    const isActive = activeIdx === navIdx;
    return (
      <div
        key={item.id}
        ref={(el) => {
          rowRefs.current[navIdx] = el;
        }}
        data-active={isActive ? "true" : undefined}
        className="search-result-row spotlight-price-row"
        style={{ cursor: "default", ...activeRowStyle(isActive) }}
        onMouseEnter={() => setActiveIdx(navIdx)}
      >
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="price-item-name">
            <span className="quest-name">{item.name}</span>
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
          <div className="quest-meta">
            <span>{item.shortName}</span>
            <span>· {slots} яч.</span>
            {item.bestTraderName && item.bestTraderPrice ? (
              <span>
                · {item.bestTraderName}:{" "}
                <b>{formatRub(item.bestTraderPrice)}</b>
              </span>
            ) : null}
            {item.buyFromTrader ? (
              <span style={{ color: "var(--accent-amber)" }}>
                · Купить: {item.buyFromTrader.traderName} LL
                {item.buyFromTrader.minTraderLevel} (
                {formatRub(item.buyFromTrader.priceRub)}
                {item.buyFromTrader.taskUnlock ? ", квест" : ""})
              </span>
            ) : null}
          </div>
        </div>
        <div className="spotlight-price-col">
          <div className="spotlight-flea">
            {item.noFlea ? "Нет на барахолке" : formatRub(item.fleaPrice)}
          </div>
          <div className="price-item-sub">
            {fleaSub ? `${fleaSub} · ` : ""}
            {formatRub(item.pricePerSlot)} / слот
          </div>
        </div>
      </div>
    );
  };

  if (!open) return null;

  return (
    <div
      className={standaloneOverlay ? "spotlight-shell" : "modal-backdrop"}
      onClick={() => onClose(false)}
    >
      <div
        className={standaloneOverlay ? "modal-box spotlight-box" : "modal-box"}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Quick-Spotlight: цены, патроны, квесты"
      >
        <div className="modal-header">
          <Search size={16} color="#d9a441" />
          <input
            ref={inputRef}
            className="input"
            style={{ flex: 1, border: "none", background: "transparent" }}
            placeholder="LEDX, 5.45x39, Игольник, квест, ключ или выход... (Esc — закрыть)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                if (navActions.length) { setActiveIdx(i => ambiguous && !explicit ? 0 : (i+1) % navActions.length); setExplicit(true); }
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                if (navActions.length) { setActiveIdx(i => ambiguous && !explicit ? navActions.length-1 : (i-1+navActions.length) % navActions.length); setExplicit(true); }
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (canActivateSearch(ambiguous, explicit)) navActions[activeIdx]?.();
              }
            }}
          />
          <button
            type="button"
            className="btn btn-sm layout-pill-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={async () => {
              const next = await cycleKeyboardLayout();
              setLayoutCode(next);
              inputRef.current?.focus();
            }}
            title="Переключить раскладку (Alt+Shift или автопоиск в обеих раскладках)"
          >
            {layoutCode}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-icon"
            onClick={() => onClose(false)}
            aria-label="Закрыть поиск"
          >
            <X size={14} />
          </button>
        </div>

        <div className="modal-body">
          {(() => {
            rowRefs.current = [];
            let cursor = 0;
            const extractRows = () => matchingExtracts.length > 0 && (
                  <>
                    <div className="section-label">Выходы</div>
                    {matchingExtracts.map((ex, i) => {
                      const navIdx = cursor++;
                      const isActive = activeIdx === navIdx;
                      return (
                        <button
                          key={`${ex.mapKey}-${ex.name}-${i}`}
                          ref={(el) => {
                            rowRefs.current[navIdx] = el;
                          }}
                          data-active={isActive ? "true" : undefined}
                          type="button"
                          className="search-result-row"
                          style={activeRowStyle(isActive)}
                          onMouseEnter={() => setActiveIdx(navIdx)}
                          onClick={() => {
                            onFocusMapPoint(ex.mapKey, ex.pos, null);
                            onClose(true);
                          }}
                        >
                          <div>
                            <div className="quest-name">
                              {ex.name}
                              {ex.nameEn && ex.nameEn !== ex.name ? (
                                <span style={{ color: "var(--text-secondary)", fontWeight: 400 }}>
                                  {" "}
                                  ({ex.nameEn})
                                </span>
                              ) : null}
                            </div>
                            <div className="quest-meta">
                              {ex.mapName} ·{" "}
                              {ex.faction === "pmc"
                                ? "ЧВК"
                                : ex.faction === "scav"
                                ? "Дикий"
                                : "Общий"}
                            </div>
                          </div>
                          <MapPin size={14} color="#5aa869" />
                        </button>
                      );
                    })}
                  </>
                );
            return (
              <>
                {codeFirst && extractRows()}
                {cmd.length > 0 && <div className="section-label">Команды</div>}
                {cmd.map(([tab,label]) => {
                  const idx = cursor++;
                  return <button type="button" className="search-result-row" key={tab} ref={el => { rowRefs.current[idx]=el; }} style={activeRowStyle(activeIdx===idx)} onClick={() => navActions[idx]?.()}>{label}</button>;
                })}
                {ambiguous && <div role="status" className="section-label">Несколько значений. Выберите стрелками и Enter или щёлкните строку.</div>}
                {hits.map((hit,i) => {
                  const idx = cursor++, item = aliasPrices.get(hit.id);
                  const active = activeIdx === idx && (!ambiguous || explicit);
                  return <div key={hit.id}>
                    {(!i || hits[i-1].group !== hit.group) && <div className="section-label">{hit.group}</div>}
                    <button type="button" className="search-result-row" ref={el => { rowRefs.current[idx]=el; }} style={activeRowStyle(active)} data-active={active || undefined} onClick={() => {setActiveIdx(idx);setExplicit(true);chooseHit(hit);}}>
                      <span>{hit.name}{hit.maps.length > 0 && <small> · {hit.maps.map(m=>m.name).join(", ")}</small>}</span>
                      {item?.fleaPrice != null && <small>{formatRub(item.fleaPrice)}</small>}
                    </button>
                    {chosen === hit.id && <div className="quest-meta">{item ? `${item.shortName} · ${formatFleaSubtitle(item,true) || "Цена не указана"}` : "Нет цены в локальном кэше"}</div>}
                  </div>;
                })}
                {domain === "all" && term === "ключ" && <p>Уточните название или номер ключа. Для поиска цен введите «предмет: ключ».</p>}
                {ammoBlocks && (
                  <div data-testid="spotlight-ammo-blocks">
                    {ammoBlocks.map((g) => (
                      <div key={g.caliberLabel} data-testid={`spotlight-caliber-block-${g.caliberLabel}`}>
                        <div className="section-label">
                          {g.caliberLabel} — ТОП-{g.items.length} патронов PvE
                        </div>
                        {g.items.map((item) => renderMarketRow(item, cursor++))}
                      </div>
                    ))}
                  </div>
                )}

                {!ammoBlocks && matchingMarket.length > 0 && (
                  <>
                    <div className="section-label">
                      {query.trim()
                        ? "Цены PvE (ср. 24ч) и рейтинг патронов"
                        : "Популярные позиции PvE (ср. 24ч)"}
                    </div>
                    {matchingMarket.map((item) => renderMarketRow(item, cursor++))}
                  </>
                )}

                {matchingTasks.length > 0 && (
                  <>
                    <div className="section-label">Квесты и ключи</div>
                    {matchingTasks.map((t) => {
                      const navIdx = cursor++;
                      const isActive = activeIdx === navIdx;
                      const st = statuses.get(t.id) ?? "available";
                      const keys = Array.from(
                        new Set(t.objectives.flatMap((o) => extractObjectiveKeys(o)))
                      );
                      const firstPinned = taskPinnedMap.get(t.id);

                      return (
                        <div
                          key={t.id}
                          ref={(el) => {
                            rowRefs.current[navIdx] = el;
                          }}
                          data-active={isActive ? "true" : undefined}
                          className="search-result-row"
                          style={{ cursor: "default", ...activeRowStyle(isActive) }}
                          onMouseEnter={() => setActiveIdx(navIdx)}
                        >
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div className="quest-name">{t.name}</div>
                            <div className="quest-meta">
                              <span>{t.trader.name}</span>
                              {t.map && <span>· {t.map.name}</span>}
                              <span className={`badge badge-${st}`}>
                                {STATUS_RU[st]}
                              </span>
                              {keys.slice(0, 2).map((k) => (
                                <span key={k} className="badge badge-key">
                                  <KeyRound size={10} />
                                  {k}
                                </span>
                              ))}
                            </div>
                          </div>
                          <div style={{ display: "flex", gap: 4 }}>
                            {firstPinned && (
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={() => {
                                  onFocusMapPoint(
                                    firstPinned.mapKey,
                                    firstPinned.pos,
                                    firstPinned.floorName
                                  );
                                  onClose(true);
                                }}
                              >
                                <MapPin size={12} />
                                На карту
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                onOpenInJournal(t.id);
                                onClose(true);
                              }}
                            >
                              В журнал
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </>
                )}

                {!codeFirst && extractRows()}

                {matchingMarkers.length > 0 && (
                  <>
                    <div className="section-label">Мои метки</div>
                    {matchingMarkers.map((m) => {
                      const navIdx = cursor++;
                      const isActive = activeIdx === navIdx;
                      return (
                        <button
                          key={m.id}
                          ref={(el) => {
                            rowRefs.current[navIdx] = el;
                          }}
                          data-active={isActive ? "true" : undefined}
                          type="button"
                          className="search-result-row"
                          style={activeRowStyle(isActive)}
                          onMouseEnter={() => setActiveIdx(navIdx)}
                          onClick={() => {
                            onFocusMapPoint(
                              m.mapKey,
                              { x: m.x, y: m.y, z: m.z },
                              m.floorName
                            );
                            onClose(true);
                          }}
                        >
                          <div>
                            <div className="quest-name">{m.title}</div>
                            {m.note && <div className="quest-meta">{m.note}</div>}
                          </div>
                          <MapPin size={14} color={m.color} />
                        </button>
                      );
                    })}
                  </>
                )}

                {!hits.length && !cmd.length && matchingMarket.length === 0 &&
                  !ammoBlocks &&
                  matchingTasks.length === 0 &&
                  matchingExtracts.length === 0 &&
                  matchingMarkers.length === 0 && (
                    <div style={{ padding: 18, color: "var(--text-secondary)" }}>
                      Ничего не найдено. Уточните область: «предмет:», «квест:», «выход:» или «команды».
                    </div>
                  )}
              </>
            );
          })()}
        </div>
      </div>
    </div>
  );
}
