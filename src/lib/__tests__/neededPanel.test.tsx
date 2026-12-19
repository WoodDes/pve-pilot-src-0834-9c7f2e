import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NeededItemsPanel } from "../../components/NeededItems";
import { TopBar } from "../../components/TopBar";
import type { CatalogTask, ItemStock, MarketItem } from "../../types/models";
import { ItemStockEditor } from "../itemStockEditor";
import { buildNeededItems, filterNeededItems } from "../neededItems";
import { ProgressQueue } from "../progressQueue";
import { computeQuestStatuses } from "../questEngine";
import { getBootstrapState, stockScope } from "../tauriBridge";

describe("Вкладка нужных предметов", () => {
  it("доступна из навигации с русским названием", () => {
    const noop = vi.fn();
    const html = renderToStaticMarkup(<TopBar
      maps={[]} selectedMapKey="" onSelectMap={noop} activeQuestsCountByMap={{}}
      activeTab="needed" onChangeTab={noop} compactMode={false} onToggleCompact={noop}
      mapMode={false} onToggleMapMode={noop} alwaysOnTop={false} onToggleAlwaysOnTop={noop}
      globalHotkey="" mapModeHotkey="" watcherStatus={{
        gameMode: "PVE", profileId: null, logsWatching: false, logsPath: "", activeSession: null,
        screensWatching: false, screensPath: "",
      }}
      onOpenSearch={noop} onMinimize={noop} onToggleMaximize={noop} onClose={noop} onStartDrag={noop}
    />);
    expect(html).toContain("Нужные предметы");
    expect(html).toContain('class="nav-tab active"');
  });

  it("показывает по кэшу фильтры, обе пары кнопок, цену, нехватку и список источников", () => {
    const item = { id: "i", name: "Кабель" };
    const task: CatalogTask = {
      id: "q", name: "Поручение", trader: { name: "Торговец" }, minPlayerLevel: 1,
      kappaRequired: false, taskRequirements: [], objectives: [{
        id: "o", optional: false, type: "giveItem", description: "", count: 2,
        foundInRaid: true, items: [item], maps: [],
      }],
    };
    const market: MarketItem[] = [{
      ...item, shortName: "Провод", width: 1, height: 1, enSlug: "", noFlea: false,
      category: "", pricePerSlot: 500, fleaPrice: 500,
    }];
    const html = renderToStaticMarkup(<NeededItemsPanel
      catalog={{ source: "test", updatedAt: "", maps: [], tasks: [task], hideout: [{
        id: "s:1", name: "Верстак", requirements: [{ item, count: 3, foundInRaid: false }],
      }] }}
      statuses={new Map([["q", "active"]])} completedIds={[]} market={market}
      stock={{ i: { fir: 3, regular: 1 } }} onChange={vi.fn()}
    />);
    for (const label of ["Поиск", "Только FiR", "Для активных квестов", "Не хватает", "Кабель",
      "500 ₽", "Поручение", "Верстак", "1 обычн.", "FiR в схроне", "Обычные в схроне"]) {
      expect(html).toContain(label);
    }
    expect(html.match(/type="number"/g)).toHaveLength(2);
    expect(html.match(/>\+1<\/button>/g)).toHaveLength(2);
    expect(html.match(/>−1<\/button>/g)).toHaveLength(2);
  });

  it("из офлайн-кэша проходит правки, повторное открытие вкладки и совместные фильтры", async () => {
    const item = { id: "i", name: "Кабель" };
    const goal = (id: string, type: string, foundInRaid: boolean) => ({
      id, type, foundInRaid, items: [item], count: 2, optional: false, maps: [], description: "",
    });
    const data = new Map([
      ["tarkov_pve_pilot_catalog", JSON.stringify({
        source: "test", updatedAt: "", maps: [{ id: "m" }],
        tasks: [{ id: "q", name: "Сеть", objectives: [goal("a", "findItem", true), goal("b", "giveItem", false)] }],
        hideout: [{ id: "s", name: "Верстак", requirements: [{ item, count: 3, foundInRaid: false }] }],
      })],
      ["tarkov_pve_pilot_progress", JSON.stringify({
        playerLevel: 2, activeQuestIds: ["q"], completedQuestIds: [], completedObjectiveIds: [],
        lockedOverrideIds: [], lastPveProfileId: null,
      })],
    ]);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("window", { navigator: { locks: { request: async (_key: string, work: () => unknown) => work() } } });
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    });
    try {
      const queue = new ProgressQueue();
      const { cachedCatalog, questProgress } = await getBootstrapState();
      const catalog = cachedCatalog!;
      const scope = stockScope(questProgress);
      const first = new ItemStockEditor(scope, queue, vi.fn());
      await first.load();
      void first.change(item.id, "fir", 3);
      void first.change(item.id, "regular", "+1");
      first.close();
      let stock: ItemStock = {};
      const next = new ItemStockEditor(scope, queue, state => { stock = state.stock ?? {}; });
      await next.load();
      const statuses = computeQuestStatuses(catalog.tasks, questProgress);
      const { rows } = buildNeededItems(catalog, statuses, [], [], stock);
      expect(filterNeededItems(rows, {
        activeOnly: true, firOnly: true, missingOnly: true, query: "Верстак",
      })).toMatchObject([{ id: "i", missing: { fir: 0, regular: 1 } }]);
      const html = renderToStaticMarkup(<NeededItemsPanel
        catalog={catalog} statuses={statuses} completedIds={[]} market={[]} stock={stock} onChange={vi.fn()}
      />);
      expect(html).toContain("Не хватает 1 обычн.");
      expect(html).toContain('value="3"');
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
