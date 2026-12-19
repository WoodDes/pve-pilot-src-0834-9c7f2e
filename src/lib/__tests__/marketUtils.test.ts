import { describe, expect, it } from "vitest";
import {
  cyrillicHomoglyphByWord,
  formatFleaSubtitle,
  formatOfferCount,
  formatRub,
  formatScanAge,
  formatTraderBuy,
  getAmmoRankBadge,
  getFleaStatus,
  groupAmmoByCaliber,
  parseAmmoTopQuery,
  searchAmmoTopBlocks,
  searchMarketItems,
} from "../marketUtils";
import type { MarketItem } from "../../types/models";

const SAMPLE: MarketItem[] = [
  {
    id: "ledx",
    name: "Светодиодный трансиллюминатор кожи LEDX",
    shortName: "LEDX",
    enSlug: "ledx skin transilluminator",
    width: 1,
    height: 1,
    fleaPrice: 740000,
    avg24hPrice: 740000,
    lastLowPrice: 750000,
    lastOfferCount: 124,
    lastScan: "2026-12-08T05:18:04.000Z",
    minFleaLevel: 35,
    noFlea: false,
    bestTraderName: "Терапевт",
    bestTraderPrice: 494700,
    pricePerSlot: 740000,
    category: "barter",
    ammo: null,
  },
  {
    id: "bolts",
    name: "Болты",
    shortName: "Болты",
    enSlug: "bolts",
    width: 1,
    height: 1,
    fleaPrice: 24500,
    avg24hPrice: 24500,
    lastLowPrice: 22000,
    lastOfferCount: 2,
    minFleaLevel: 15,
    noFlea: false,
    bestTraderName: "Терапевт",
    bestTraderPrice: 9000,
    pricePerSlot: 24500,
    category: "barter",
    ammo: null,
  },
  {
    id: "igolnik",
    name: "5.45x39мм ППБС гс \"Игольник\"",
    shortName: "ППБС",
    enSlug: "545x39mm ppbs gs igolnik",
    width: 1,
    height: 1,
    fleaPrice: null,
    avg24hPrice: null,
    minFleaLevel: null,
    noFlea: true,
    bestTraderName: "Прапор",
    bestTraderPrice: 520,
    pricePerSlot: 520,
    category: "ammo",
    ammo: {
      caliber: "Caliber545x39",
      caliberLabel: "5.45×39",
      rank: 1,
      totalInCaliber: 13,
      ammoType: "bullet",
      tracer: false,
    },
  },
  {
    id: "bt",
    name: "5.45x39мм БТ гс",
    shortName: "БТ",
    enSlug: "545x39mm bt gs",
    width: 1,
    height: 1,
    fleaPrice: null,
    avg24hPrice: null,
    minFleaLevel: null,
    noFlea: true,
    bestTraderName: "Прапор",
    bestTraderPrice: 310,
    pricePerSlot: 310,
    category: "ammo",
    ammo: {
      caliber: "Caliber545x39",
      caliberLabel: "5.45×39",
      rank: 5,
      totalInCaliber: 13,
      ammoType: "bullet",
      tracer: true,
    },
  },
  {
    id: "sp5",
    name: "9x39мм СП-5 гс",
    shortName: "СП-5",
    enSlug: "9x39mm sp 5 gs",
    width: 1,
    height: 1,
    fleaPrice: 690,
    avg24hPrice: 690,
    lastLowPrice: 680,
    minFleaLevel: 25,
    noFlea: false,
    bestTraderName: "Прапор",
    bestTraderPrice: 205,
    pricePerSlot: 690,
    category: "ammo",
    ammo: {
      caliber: "Caliber9x39",
      caliberLabel: "9×39",
      rank: 6,
      totalInCaliber: 13,
      ammoType: "bullet",
      tracer: false,
    },
  },
  {
    id: "hp_545",
    name: "5.45x39мм HP",
    shortName: "HP",
    enSlug: "545x39mm hp",
    width: 1,
    height: 1,
    fleaPrice: 310,
    avg24hPrice: 310,
    lastLowPrice: 280,
    lastOfferCount: 21,
    minFleaLevel: 25,
    noFlea: false,
    bestTraderName: "Прапор",
    bestTraderPrice: 45,
    pricePerSlot: 310,
    category: "ammo",
    ammo: {
      caliber: "Caliber545x39",
      caliberLabel: "5.45×39",
      rank: 10,
      totalInCaliber: 13,
      ammoType: "bullet",
      tracer: false,
    },
  },
  {
    id: "prs_545",
    name: "5.45x39мм ПРС гс",
    shortName: "ПРС",
    enSlug: "545x39mm prs gs",
    width: 1,
    height: 1,
    fleaPrice: 200,
    avg24hPrice: 200,
    minFleaLevel: 25,
    noFlea: false,
    bestTraderName: "Прапор",
    bestTraderPrice: 30,
    pricePerSlot: 200,
    category: "ammo",
    ammo: {
      caliber: "Caliber545x39",
      caliberLabel: "5.45×39",
      rank: 11,
      totalInCaliber: 13,
      ammoType: "bullet",
      tracer: false,
    },
  },
];

describe("marketUtils", () => {
  it("keeps the first tied matches across batches and picks up a replacement catalog", () => {
    const items = [20, 10, 20, 15, 20, 40, 30, 20, 30, 10].map((price, i) => ({
      ...SAMPLE[1], id: String(i), fleaPrice: price, bestTraderPrice: 0,
    }));
    expect(searchMarketItems(items, "болты", "barter", 4).map(it => it.id)).toEqual(["5", "6", "8", "0"]);
    const updated = items.map(it => ({ ...it, name: "Шайба", shortName: "Шайба", enSlug: "washer" }));
    expect(searchMarketItems(updated, "болты")).toEqual([]);
    expect(searchMarketItems(updated, "washer", "all", 1)).toEqual([updated[5]]);
  });

  it("formats TOP-1 through TOP-10 badges and #11+ without penetration numbers", () => {
    const b1 = getAmmoRankBadge(SAMPLE[2]);
    expect(b1).toEqual({
      label: "ТОП-1",
      subLabel: "из 13 (5.45×39)",
      tier: "tier-s",
    });

    const b5 = getAmmoRankBadge(SAMPLE[3]);
    expect(b5?.label).toBe("ТОП-5");
    expect(b5?.tier).toBe("tier-b");

    const b6 = getAmmoRankBadge(SAMPLE[4]);
    expect(b6?.label).toBe("ТОП-6");
    expect(b6?.tier).toBe("tier-c");

    const b10 = getAmmoRankBadge(SAMPLE[5]);
    expect(b10?.label).toBe("ТОП-10");
    expect(b10?.tier).toBe("tier-c");

    const b11 = getAmmoRankBadge(SAMPLE[6]);
    expect(b11?.label).toBe("#11");
    expect(b11?.tier).toBe("tier-c");

    expect(getAmmoRankBadge(SAMPLE[0])).toBeNull();
  });

  it("computes flea lock status against playerLevel and formats offer counts & scan age", () => {
    expect(getFleaStatus(SAMPLE[0], 20)).toEqual({
      allowed: true,
      locked: true,
      minLevel: 35,
      label: "с 35 ур.",
    });
    expect(getFleaStatus(SAMPLE[0], 35)).toEqual({
      allowed: true,
      locked: false,
      minLevel: 35,
      label: "с 35 ур.",
    });
    expect(getFleaStatus(SAMPLE[1], 15).locked).toBe(false);
    expect(getFleaStatus(SAMPLE[1], 14).locked).toBe(true);
    expect(getFleaStatus(SAMPLE[2], 50)).toEqual({
      allowed: false,
      locked: false,
      minLevel: null,
      label: "Нет на барахолке",
    });

    expect(formatOfferCount(1)).toBe("1 лот");
    expect(formatOfferCount(2)).toBe("2 лота");
    expect(formatOfferCount(21)).toBe("21 лот");
    expect(formatOfferCount(124)).toBe("124 лота");
    expect(formatOfferCount(15)).toBe("15 лотов");
    expect(formatOfferCount(0)).toBe("нет лотов");

    const baseMs = Date.parse("2026-12-08T05:30:04.000Z");
    expect(formatScanAge("2026-12-08T05:18:04.000Z", baseMs)).toBe("12м назад");
    expect(
      formatFleaSubtitle(SAMPLE[0], false, baseMs)
    ).toContain("124 лота");
  });

  it("searches by RU/EN/caliber (incl. x/×/х) and ranks caliber results in TOP order", () => {
    expect(searchMarketItems(SAMPLE, "ledx").map((i) => i.id)).toEqual(["ledx"]);
    expect(searchMarketItems(SAMPLE, "игольник").map((i) => i.id)).toEqual([
      "igolnik",
    ]);
    expect(searchMarketItems(SAMPLE, "", "barter").map((i) => i.id)).toEqual([
      "ledx",
      "bolts",
    ]);
    // Both Cyrillic х and Latin x match 5.45×39 sorted strictly by rank (1, 5, 10, 11)
    expect(searchMarketItems(SAMPLE, "5.45х39").map((i) => i.id)).toEqual([
      "igolnik",
      "bt",
      "hp_545",
      "prs_545",
    ]);
    expect(formatRub(740000)).toContain("₽");
    expect(formatRub(null)).toBe("—");
  });

  it("groups ammo by popular calibers in rank order", () => {
    const groups = groupAmmoByCaliber(SAMPLE);
    expect(groups.map((g) => g.caliberLabel)).toEqual(["5.45×39", "9×39"]);
    expect(groups[0].items.map((i) => i.id)).toEqual([
      "igolnik",
      "bt",
      "hp_545",
      "prs_545",
    ]);
  });

  it("matches items typed in wrong keyboard layout (QWERTY <-> JCUKEN)", () => {
    // "дувч" -> "ledx", "bujkmybr" -> "игольник", "5.45 ,n" -> "5.45 бт"
    expect(searchMarketItems(SAMPLE, "дувч").map((i) => i.id)).toEqual(["ledx"]);
    expect(searchMarketItems(SAMPLE, "bujkmybr").map((i) => i.id)).toEqual([
      "igolnik",
    ]);
    expect(searchMarketItems(SAMPLE, "5.45 ,n").map((i) => i.id)).toEqual(["bt"]);
  });

  it("formats trader buy offers and ranks .308 ME caliber searches", () => {
    expect(
      formatTraderBuy({
        traderName: "Прапор",
        minTraderLevel: 4,
        priceRub: 955,
        currency: "RUB",
        priceRaw: 955,
      })
    ).toBe("Прапор LL4 · 955 ₽");

    expect(
      formatTraderBuy({
        traderName: "Прапор",
        minTraderLevel: 4,
        priceRub: 1424,
        currency: "RUB",
        priceRaw: 1424,
        taskUnlock: true,
      })
    ).toBe("Прапор LL4 · 1\u00a0424 ₽ (квест)");

    expect(formatTraderBuy(null)).toBeNull();

    const with308: MarketItem[] = [
      ...SAMPLE,
      {
        id: "me308",
        name: ".308 ME",
        shortName: "ME",
        enSlug: "308 me",
        width: 1,
        height: 1,
        fleaPrice: null,
        avg24hPrice: null,
        noFlea: true,
        bestTraderName: "Механик",
        bestTraderPrice: 235,
        pricePerSlot: 235,
        category: "ammo",
        ammo: {
          caliber: "Caliber784x49",
          caliberLabel: ".308 ME",
          rank: 1,
          totalInCaliber: 2,
          ammoType: "bullet",
          tracer: false,
        },
      },
    ];
    expect(searchMarketItems(with308, ".308 ME").map((i) => i.id)).toEqual(["me308"]);
  });

  it("matches Cyrillic homoglyphs (м995 -> M995) and strips intent fillers (топ 5.45)", () => {
    const withAp: MarketItem[] = [
      ...SAMPLE,
      {
        id: "m995",
        name: "5.56x45мм M995",
        shortName: "M995",
        enSlug: "556x45mm m995",
        width: 1,
        height: 1,
        fleaPrice: null,
        avg24hPrice: null,
        noFlea: true,
        bestTraderName: "Механик",
        bestTraderPrice: 900,
        pricePerSlot: 900,
        category: "ammo",
        ammo: {
          caliber: "Caliber556x45NATO",
          caliberLabel: "5.56×45",
          rank: 2,
          totalInCaliber: 11,
          ammoType: "bullet",
          tracer: false,
        },
      },
      {
        id: "m855a1",
        name: "5.56x45мм M855A1",
        shortName: "M855A1",
        enSlug: "556x45mm m855a1",
        width: 1,
        height: 1,
        fleaPrice: null,
        avg24hPrice: null,
        noFlea: true,
        bestTraderName: "Миротворец",
        bestTraderPrice: 700,
        pricePerSlot: 700,
        category: "ammo",
        ammo: {
          caliber: "Caliber556x45NATO",
          caliberLabel: "5.56×45",
          rank: 3,
          totalInCaliber: 11,
          ammoType: "bullet",
          tracer: false,
        },
      },
      {
        id: "bp_762",
        name: "7.62x39мм БП гж",
        shortName: "БП",
        enSlug: "762x39mm bp gzh",
        width: 1,
        height: 1,
        fleaPrice: null,
        avg24hPrice: null,
        noFlea: true,
        bestTraderName: "Прапор",
        bestTraderPrice: 800,
        pricePerSlot: 800,
        category: "ammo",
        ammo: {
          caliber: "Caliber762x39",
          caliberLabel: "7.62×39",
          rank: 2,
          totalInCaliber: 10,
          ammoType: "bullet",
          tracer: false,
        },
      },
    ];

    expect(searchMarketItems(withAp, "м995").map((i) => i.id)).toEqual(["m995"]);
    expect(searchMarketItems(withAp, "м855а1").map((i) => i.id)).toEqual(["m855a1"]);
    expect(searchMarketItems(withAp, "топ 5.45").map((i) => i.id)).toEqual([
      "igolnik",
      "bt",
      "hp_545",
      "prs_545",
    ]);
    expect(searchMarketItems(withAp, "патроны 5.45").map((i) => i.id)).toEqual([
      "igolnik",
      "bt",
      "hp_545",
      "prs_545",
    ]);
    expect(searchMarketItems(withAp, "top 7.62").map((i) => i.id)).toEqual(["bp_762"]);
  });

  it("v0.6.4 BUG-13: 7.62x54р homoglyph, two-word calibers, word-level homoglyph, BP rank order & fuzzy fallback", () => {
    const extra: MarketItem[] = [
      ...SAMPLE,
      {
        id: "sn_b_762x54r",
        name: "7.62x54мм R СНБ гж",
        shortName: "СНБ",
        enSlug: "762x54mm r snb gzh",
        width: 1,
        height: 1,
        fleaPrice: null,
        avg24hPrice: null,
        noFlea: true,
        bestTraderName: "Прапор",
        bestTraderPrice: 500,
        pricePerSlot: 500,
        category: "ammo",
        ammo: { caliber: "Caliber762x54R", caliberLabel: "7.62×54R", rank: 2, totalInCaliber: 10, ammoType: "bullet", tracer: false },
      },
      {
        id: "blk_ap",
        name: ".300 Blackout AP",
        shortName: "AP",
        enSlug: "300 blackout ap",
        width: 1,
        height: 1,
        fleaPrice: null,
        avg24hPrice: null,
        noFlea: true,
        bestTraderName: "Миротворец",
        bestTraderPrice: 900,
        pricePerSlot: 900,
        category: "ammo",
        ammo: { caliber: "Caliber762x35", caliberLabel: ".300 BLK", rank: 1, totalInCaliber: 8, ammoType: "bullet", tracer: false },
      },
      {
        id: "acp_ap",
        name: ".45 ACP AP",
        shortName: "AP",
        enSlug: "45 acp ap",
        width: 1,
        height: 1,
        fleaPrice: null,
        avg24hPrice: null,
        noFlea: true,
        bestTraderName: "Миротворец",
        bestTraderPrice: 700,
        pricePerSlot: 700,
        category: "ammo",
        ammo: { caliber: "Caliber1143x23ACP", caliberLabel: ".45 ACP", rank: 1, totalInCaliber: 6, ammoType: "bullet", tracer: false },
      },
      {
        id: "m61_762x51",
        name: "7.62x51мм M61",
        shortName: "M61",
        enSlug: "762x51mm m61",
        width: 1,
        height: 1,
        fleaPrice: null,
        avg24hPrice: null,
        noFlea: true,
        bestTraderName: "Миротворец",
        bestTraderPrice: 1200,
        pricePerSlot: 1200,
        category: "ammo",
        ammo: { caliber: "Caliber762x51", caliberLabel: "7.62×51", rank: 1, totalInCaliber: 8, ammoType: "bullet", tracer: false },
      },
      {
        id: "mag_m4a1",
        name: "Магазин на 30 патронов для M4A1",
        shortName: "STANAG",
        enSlug: "stanag 30-round magazine m4a1",
        width: 1,
        height: 2,
        fleaPrice: 5000,
        avg24hPrice: 5000,
        noFlea: false,
        bestTraderName: "Механик",
        bestTraderPrice: 3000,
        pricePerSlot: 2500,
        category: "mods",
      },
      {
        id: "key_rbbk",
        name: "Ключ РБ-БК",
        shortName: "РБ-БК",
        enSlug: "rb-bk marked key",
        width: 1,
        height: 1,
        fleaPrice: 500000,
        avg24hPrice: 500000,
        noFlea: false,
        bestTraderName: "Терапевт",
        bestTraderPrice: 40000,
        pricePerSlot: 500000,
        category: "keys",
      },
      {
        id: "bp_rank5_exact",
        name: "9x18мм ПМ БП",
        shortName: "БП",
        enSlug: "9x18mm pm bp",
        width: 1,
        height: 1,
        fleaPrice: 400,
        avg24hPrice: 400,
        noFlea: false,
        bestTraderName: "Прапор",
        bestTraderPrice: 200,
        pricePerSlot: 400,
        category: "ammo",
        ammo: { caliber: "Caliber9x18PM", caliberLabel: "9×18", rank: 5, totalInCaliber: 12, ammoType: "bullet", tracer: false },
      },
      {
        id: "bp_rank1_gzh",
        name: "7.62x39мм БП гж",
        shortName: "БП гж",
        enSlug: "762x39mm bp gzh",
        width: 1,
        height: 1,
        fleaPrice: null,
        avg24hPrice: null,
        noFlea: true,
        bestTraderName: "Прапор",
        bestTraderPrice: 800,
        pricePerSlot: 800,
        category: "ammo",
        ammo: { caliber: "Caliber762x39", caliberLabel: "7.62×39", rank: 1, totalInCaliber: 10, ammoType: "bullet", tracer: false },
      },
      {
        id: "defib",
        name: "Портативный дефибриллятор",
        shortName: "Дефибриллятор",
        enSlug: "portable defibrillator",
        width: 1,
        height: 1,
        fleaPrice: 150000,
        avg24hPrice: 150000,
        noFlea: false,
        bestTraderName: "Терапевт",
        bestTraderPrice: 120000,
        pricePerSlot: 150000,
        category: "meds",
      },
    ];

    // 1. caliberKey with Cyrillic 'р' in «топ 7.62x54р»
    const b54r = searchAmmoTopBlocks(extra, "топ 7.62x54р", 10);
    expect(b54r?.map((g) => g.caliberLabel)).toEqual(["7.62×54R"]);

    // 2. parseAmmoTopQuery with «патроны» trigger & two-word calibers
    expect(parseAmmoTopQuery("патроны 7.62")?.caliberKey).toBe("762");
    expect(parseAmmoTopQuery("top .300 blk")?.caliberKey).toBe("300blk");
    expect(parseAmmoTopQuery("патроны .300 blk")?.caliberKey).toBe("300blk");
    expect(parseAmmoTopQuery("топ 45 acp")?.caliberKey).toBe("45acp");
    expect(parseAmmoTopQuery("патроны 7.62 51")?.caliberKey).toBe("762x51");
    expect(searchAmmoTopBlocks(extra, "патроны 7.62", 10)?.map((g) => g.caliberLabel)).toContain("7.62×51");
    expect(searchAmmoTopBlocks(extra, "top .300 blk", 10)?.[0].caliberLabel).toBe(".300 BLK");
    expect(searchAmmoTopBlocks(extra, "патроны .300 blk", 10)?.[0].caliberLabel).toBe(".300 BLK");
    expect(searchAmmoTopBlocks(extra, "топ 45 acp", 10)?.[0].caliberLabel).toBe(".45 ACP");
    expect(searchAmmoTopBlocks(extra, "патроны 7.62 51", 10)?.[0].caliberLabel).toBe("7.62×51");

    // 3. Word-level homoglyph preserves Russian words in «магазин м4а1» and «ключ рб-бк»
    expect(cyrillicHomoglyphByWord("магазин м4а1")).toBe("магазин m4a1");
    expect(cyrillicHomoglyphByWord("ключ рб-бк")).toBe("ключ рб-бк");
    expect(searchMarketItems(extra, "магазин м4а1").map((i) => i.id)).toEqual(["mag_m4a1"]);
    expect(searchMarketItems(extra, "ключ рб-бк").map((i) => i.id)).toEqual(["key_rbbk"]);

    // 4. «топ бп» and «бп» rank TOP-1 «БП гж» ahead of rank #5 exact shortName «БП»
    expect(searchMarketItems(extra, "топ бп")[0].id).toBe("bp_rank1_gzh");
    expect(searchMarketItems(extra, "бп")[0].id).toBe("bp_rank1_gzh");

    // 5. Fuzzy fallback on 0 exact matches: «иголник», «ледх», «дефибрилятор»
    expect(searchMarketItems(extra, "иголник").map((i) => i.id)).toContain("igolnik");
    expect(searchMarketItems(extra, "ледх").map((i) => i.id)).toContain("ledx");
    expect(searchMarketItems(extra, "дефибрилятор").map((i) => i.id)).toContain("defib");
  });
});
