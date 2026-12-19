export interface CultistRecipeItemRef {
  itemId?: string;
  altItemIds?: string[];
  nameRu: string;
  count: number;
}

export type CultistRecipeCategory =
  | "figurines"
  | "items"
  | "seasonal"
  | "repeatable";

export interface CultistRecipe {
  id: string;
  category: CultistRecipeCategory;
  oneTime: boolean;
  durationMinutes: number;
  inputs: CultistRecipeItemRef[];
  outputs: CultistRecipeItemRef[];
  note?: string;
  highlight?: boolean;
}

export const CULTIST_RECIPES: CultistRecipe[] = [
  // ===== ФИГУРКИ (36 одноразовых) =====
  {
    id: "fig_killa",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    highlight: true,
    inputs: [
      {
        itemId: "66572c82ad599021091c6118",
        nameRu: "Фигурка Киллы",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5c0e874186f7745dc7616606",
        nameRu: 'Бронешлем "Маска-1Щ" (Killa Edition)',
        count: 1,
      },
      {
        itemId: "5c0e842486f77443a74d2976",
        nameRu: 'Бронезабрало для шлема "Маска-1Щ" (Killa Edition)',
        count: 1,
      },
    ],
  },
  {
    id: "fig_tagilla",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    highlight: true,
    inputs: [
      {
        itemId: "66572cbdad599021091c611a",
        nameRu: "Фигурка Тагиллы",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "60a7ad3a0c5cb24b0134664a",
        nameRu: 'Сварочная маска Тагиллы "Горилла"',
        count: 1,
      },
      {
        itemId: "60a7ad2a2198820d95707a2e",
        nameRu: 'Сварочная маска Тагиллы "УБЕЙ"',
        count: 1,
      },
    ],
    note: "Случайно одна из двух масок",
  },
  {
    id: "fig_reshala",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    highlight: true,
    inputs: [
      {
        itemId: "66572be36a723f7f005a066e",
        nameRu: "Фигурка Решалы",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5b3b713c5acfc4330140bd8d",
        nameRu: "Пистолет ТТ-33 7.62x25 ТТ (Золотой)",
        count: 1,
      },
    ],
  },
  {
    id: "fig_lightkeeper",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    highlight: true,
    inputs: [
      {
        itemId: "68f25fdf928cd23ddf0471fb",
        nameRu: "Фигурка Смотритель",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "64d0b40fbe2eed70e254e2d4",
        altItemIds: ["67d2c2aec4d4d19af00f9ba8"],
        nameRu: "Амулет Посвященного",
        count: 1,
      },
    ],
    note: "Даёт Амулет Посвящённого (+15% к ценности круга, 7 зарядов)!",
  },
  {
    id: "fig_cultist_5",
    category: "figurines",
    oneTime: true,
    durationMinutes: 666,
    highlight: true,
    inputs: [
      {
        itemId: "655c669103999d3c810c025b",
        nameRu: "Фигурка Сектанта",
        count: 5,
      },
    ],
    outputs: [
      {
        itemId: "5fc64ea372b0dd78d51159dc",
        nameRu: "Нож сектанта",
        count: 1,
      },
    ],
  },
  {
    id: "fig_cultist_1",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "655c669103999d3c810c025b",
        nameRu: "Фигурка Сектанта",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "635267ab3c89e2112001f826",
        nameRu: 'Маска "Череп"',
        count: 1,
      },
    ],
  },
  {
    id: "fig_pointy_guy",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    highlight: true,
    inputs: [
      {
        itemId: "679b9d6390622daf9708da76",
        nameRu: "Фигурка угловатого",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "64d4b23dc1b37504b41ac2b6",
        nameRu: "Ржавый окровавленный ключ",
        count: 1,
      },
    ],
  },
  {
    id: "fig_labyrinth_5",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    highlight: true,
    inputs: [
      {
        itemId: "679b9d4b3374fb14f40efe6d",
        nameRu: "Фигурка графа Кровопийцы",
        count: 1,
      },
      {
        itemId: "679b9cce4e4ed4b3b40ae5c5",
        nameRu: "Фигурка грешника",
        count: 1,
      },
      {
        itemId: "679b9d43597ba2ed120c3d44",
        nameRu: "Фигурка Пети Крюкера",
        count: 1,
      },
      {
        itemId: "679b9d6390622daf9708da76",
        nameRu: "Фигурка угловатого",
        count: 1,
      },
      {
        itemId: "679b9d55708cfcb2060b9ae3",
        nameRu: "Фигурка ксеноформа",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "67ea616a74f765cefd009fb7",
        nameRu: 'Сварочная маска Тагиллы "ЗАБЕЙ" (реплика)',
        count: 1,
      },
    ],
  },
  {
    id: "fig_mastichin",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    highlight: true,
    inputs: [
      {
        itemId: "68f261f6928cd23ddf0471fd",
        nameRu: "Фигурка Мастехина",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "664d3ddfdda2e85aca370d75",
        nameRu: "Ключ от убежища Ворона",
        count: 1,
      },
      {
        itemId: "675aaab74bca0b001d02f356",
        nameRu: 'Записка с кодовым словом "Ворон"',
        count: 1,
      },
      {
        itemId: "5e54f62086f774219b0f1937",
        nameRu: "Статуэтка ворона",
        count: 1,
      },
    ],
  },
  {
    id: "fig_bd_operator",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    highlight: true,
    inputs: [
      {
        itemId: "6ad9cd192b8132e9720f993a",
        nameRu: "Фигурка Black Division Operator",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "68947a4be4bf255d1b0ca746",
        nameRu:
          'Чехол для бронеплит First Spear "Siege-R Optimized M.A.S.S." (Black Division)',
        count: 1,
      },
    ],
  },
  {
    id: "fig_bd_leader",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    highlight: true,
    inputs: [
      {
        itemId: "6ad9cce9e1f879d17605ca33",
        nameRu: "Фигурка Black Division Team Leader",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "689479a4a733b1602007e2eb",
        nameRu:
          'Чехол для бронеплит Spiritus Systems "LV-119" (Black Division, Облегченный)',
        count: 1,
      },
    ],
  },
  {
    id: "fig_bd_trio",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "6ad9cd192b8132e9720f993a",
        nameRu: "Фигурка Black Division Operator",
        count: 1,
      },
      {
        itemId: "6ad9cce9e1f879d17605ca33",
        nameRu: "Фигурка Black Division Team Leader",
        count: 1,
      },
      {
        itemId: "6ad9cf0b5394c084310cac90",
        nameRu: "Фигурка Wedge",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "617aa4dd8166f034d57de9c5",
        nameRu: "Дымовая граната M18 (Зеленый)",
        count: 4,
      },
      {
        itemId: "6a8c4c7999baf8bd5802f7fe",
        nameRu: "Набор инструментов «Судак-тудак»",
        count: 1,
      },
    ],
  },
  {
    id: "fig_wedge",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "6ad9cf0b5394c084310cac90",
        nameRu: "Фигурка Wedge",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "69f07893e761ac1c200ae15b",
        nameRu: "Газовая граната CS Model 8230",
        count: 1,
      },
    ],
  },
  {
    id: "fig_bear",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "655c652d60d0ac437100fed7",
        nameRu: "Фигурка бойца BEAR",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "590c657e86f77412b013051d",
        nameRu: "Аптечка Grizzly",
        count: 1,
      },
    ],
  },
  {
    id: "fig_usec",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "655c663a6689c676ce57af85",
        nameRu: "Фигурка бойца USEC",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5c0e655586f774045612eeb2",
        nameRu: 'Бронежилет HighCom "Trooper TFO" (MultiCam)',
        count: 1,
      },
    ],
  },
  {
    id: "fig_btr",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "68f2608301fb9de974058be6",
        nameRu: "Фигурка БТР",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5d0379a886f77420407aa271",
        nameRu: "Снаряд ОФЗ 30x165мм",
        count: 1,
      },
    ],
  },
  {
    id: "fig_ded_moroz",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "655c67ab0d37ca5135388f4b",
        nameRu: "Фигурка Деда Мороза",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "61b9e1aaef9a1b5d6a79899a",
        nameRu: "Новогодний мешок",
        count: 1,
      },
    ],
  },
  {
    id: "fig_den",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "66572b8d80b1cd4b6a67847f",
        nameRu: "Фигурка Дэна",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5bc9b9ecd4351e3bac122519",
        nameRu: "Масло для бороды Deadlyslob's",
        count: 1,
      },
      {
        itemId: "62a09dd4621468534a797ac7",
        nameRu: "Рыжая накладная борода Baddie",
        count: 1,
      },
    ],
    note: "2 предмета случайно из этих двух",
  },
  {
    id: "fig_elvisvista",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "690c70a2a1461a01d605a1bd",
        nameRu: "Фигурка Elvisvista",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "572b7d8524597762b472f9d1",
        nameRu: "Кепка-бейсболка",
        count: 1,
      },
      {
        itemId: "690c70a2a1461a01d605a1bd",
        nameRu: "Фигурка Elvisvista",
        count: 1,
      },
    ],
  },
  {
    id: "fig_fence",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "68f25da3b84c6e1f8a09cffb",
        nameRu: "Фигурка Скупщик",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "68f25da3b84c6e1f8a09cffb",
        nameRu: "Фигурка Скупщик",
        count: 3,
      },
    ],
  },
  {
    id: "fig_hideout_cat",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "68f260d7b84c6e1f8a09cffd",
        nameRu: "Фигурка Кота",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "59e3658a86f7741776641ac4",
        nameRu: "Статуэтка кота",
        count: 1,
      },
    ],
  },
  {
    id: "fig_jaeger",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "68f25faa22c8979ee308f4da",
        nameRu: "Фигурка Егерь",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "60db29ce99594040e04c4a27",
        nameRu: "Ружье МЦ-255-12 12к",
        count: 1,
      },
      {
        itemId: "635a758bfefc88a93f021b8a",
        nameRu: 'Палка говяжьей колбасы "Соленый Пёс"',
        count: 1,
      },
    ],
  },
  {
    id: "fig_mechanic",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "68f25f1201fb9de974058be4",
        nameRu: "Фигурка Механик",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "57347c77245977448d35f6e2",
        nameRu: "Гайки",
        count: 2,
      },
      {
        itemId: "544fb5454bdc2df8738b456a",
        nameRu: "Мультитул Leatherman",
        count: 1,
      },
    ],
  },
  {
    id: "fig_mutkevich",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "655c66e40b2de553b618d4b8",
        nameRu: "Фигурка Депутата Муткевича",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5d40407c86f774318526545a",
        nameRu: 'Бутылка водки "Тарковская"',
        count: 3,
      },
    ],
  },
  {
    id: "fig_peacekeeper",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "68f25eef19a2b503d70dc291",
        nameRu: "Фигурка Миротворец",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5ab8e4ed86f7742d8e50c7fa",
        nameRu: "Бронежилет MF-UNTAR",
        count: 2,
      },
    ],
  },
  {
    id: "fig_prapor",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "68f25c64b2b53abd200b954f",
        nameRu: "Фигурка Прапор",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5bc9be8fd4351e00334cae6e",
        nameRu: "Коробка с чаем 42 Signature Blend English Tea",
        count: 1,
      },
    ],
  },
  {
    id: "fig_ragman",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "68f25f3a5d977110860c3350",
        nameRu: "Фигурка Барахольщик",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5ab8f85d86f7745cd93a1cf5",
        nameRu: "Арафатка (Зеленая)",
        count: 1,
      },
      {
        itemId: "5aa2b923e5b5b000137b7589",
        nameRu: "Очки с круглой оправой",
        count: 1,
      },
      {
        itemId: "5aa2b9aee5b5b00015693121",
        nameRu: 'Очки RayBench "Hipster Reserve"',
        count: 1,
      },
      {
        itemId: "5ab8f4ff86f77431c60d91ba",
        nameRu: "Балаклава Призрак",
        count: 1,
      },
    ],
    note: "4 случайных предмета из этого списка",
  },
  {
    id: "fig_ryzhy",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "655c67782a1356436041c9c5",
        nameRu: "Фигурка Рыжего",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5ed5166ad380ab312177c100",
        nameRu: 'Коктейль "Обдолбос"',
        count: 1,
      },
      {
        itemId: "59e3577886f774176a362503",
        nameRu: "Пачка сахара",
        count: 1,
      },
    ],
  },
  {
    id: "fig_scav",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "655c673673a43e23e857aebd",
        nameRu: "Фигурка Дикого",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "56e335e4d2720b6c058b456d",
        nameRu: "Рюкзак Дикого",
        count: 1,
      },
      {
        itemId: "572b7adb24597762ae139821",
        nameRu: "Жилет Дикого",
        count: 1,
      },
    ],
    note: "2 предмета случайно из этих двух",
  },
  {
    id: "fig_skier",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "68f25eba19a2b503d70dc28f",
        nameRu: "Фигурка Лыжник",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5b4329075acfc400153b78ff",
        nameRu: "Шапка с помпоном",
        count: 1,
      },
      {
        itemId: "56742c324bdc2d150f8b456d",
        nameRu: "Разбитый смартфон GPhone",
        count: 1,
      },
    ],
  },
  {
    id: "fig_therapist",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "68f25ce9b2b53abd200b9551",
        nameRu: "Фигурка Терапевт",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "544fb45d4bdc2dee738b4568",
        nameRu: "Аптечка Salewa First Aid Kit",
        count: 1,
      },
    ],
  },
  {
    id: "fig_walking_tank",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "68f26124b84c6e1f8a09cfff",
        nameRu: "Фигурка Ходячий Танк",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "59e7635f86f7742cbf2c1095",
        nameRu: 'Бронежилет БНТИ "Модуль-3М"',
        count: 2,
      },
      {
        itemId: "5bf3e03b0db834001d2c4a9c",
        nameRu: "Автомат Калашникова АК-74 5.45x39",
        count: 2,
      },
    ],
  },
  {
    id: "fig_xenoalien",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "679b9d55708cfcb2060b9ae3",
        nameRu: "Фигурка ксеноформа",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "590c346786f77423e50ed342",
        nameRu: "Монтажная пена Xenomorph",
        count: 1,
      },
    ],
  },
  {
    id: "fig_petya",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "679b9d43597ba2ed120c3d44",
        nameRu: "Фигурка Пети Крюкера",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "62a09e974f842e1bd12da3f0",
        nameRu:
          'Видеокассета с фильмом "Киборг-убийца" из проката "Проходимец"',
        count: 1,
      },
    ],
  },
  {
    id: "fig_nailhead",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "679b9cce4e4ed4b3b40ae5c5",
        nameRu: "Фигурка грешника",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "590c31c586f774245e3141b2",
        nameRu: "Пачка гвоздей",
        count: 1,
      },
    ],
  },
  {
    id: "fig_bloodsucker",
    category: "figurines",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "679b9d4b3374fb14f40efe6d",
        nameRu: "Фигурка графа Кровопийцы",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5b4335ba86f7744d2837a264",
        nameRu: "Набор для переливания крови",
        count: 1,
      },
    ],
  },

  // ===== ПРЕДМЕТЫ, КЛЮЧИ И КОНТЕЙНЕРЫ (19 одноразовых) =====
  {
    id: "item_kerman_cat",
    category: "items",
    oneTime: true,
    durationMinutes: 66,
    highlight: true,
    inputs: [
      {
        itemId: "6638a5474e92f038531e210e",
        nameRu: "Голограмма кота Mr Kerman",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "6638a5474e92f038531e210e",
        nameRu: "Голограмма кота Mr Kerman",
        count: 1,
      },
      {
        itemId: "5c94bbff86f7747ee735c08f",
        nameRu: "Ключ-карта доступа в TerraGroup Labs",
        count: 1,
      },
    ],
  },
  {
    id: "item_relax_key",
    category: "items",
    oneTime: true,
    durationMinutes: 66,
    highlight: true,
    inputs: [
      {
        itemId: "6582dbf0b8d7830efc45016f",
        nameRu: "Ключ от комнаты для расслаблений",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5d1b376e86f774252519444e",
        nameRu: 'Бутылка самогона "Лютый Топорист"',
        count: 1,
      },
    ],
  },
  {
    id: "item_ledx_blue",
    category: "items",
    oneTime: true,
    durationMinutes: 666,
    highlight: true,
    inputs: [
      {
        itemId: "5c0530ee86f774697952d952",
        nameRu: "Светодиодный трансиллюминатор кожи LEDX",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "6389c8c5dbfd5e4b95197e6b",
        nameRu: "Документы компании TerraGroup",
        count: 1,
      },
    ],
  },
  {
    id: "item_bitcoin_tetriz",
    category: "items",
    oneTime: true,
    durationMinutes: 666,
    inputs: [
      {
        itemId: "59faff1d86f7746c51718c9c",
        nameRu: "Монета Биткоина",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5e2aedd986f7746d404f3aa4",
        nameRu: "Литиевая аккумуляторная батарейка GreenBat",
        count: 2,
      },
      {
        itemId: "5c12620d86f7743f8b198b72",
        nameRu: "Электронная игра Тетриз",
        count: 2,
      },
    ],
  },
  {
    id: "item_labrys_notes",
    category: "items",
    oneTime: true,
    durationMinutes: 66,
    highlight: true,
    inputs: [
      {
        itemId: "679b992329acd1f2f60985a5",
        nameRu: "Отчёты Labrys о проведённых испытаниях",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "679b9819a2f2dd4da9023512",
        nameRu: "Ключ-карта Labrys",
        count: 1,
      },
    ],
  },
  {
    id: "item_tank_battery",
    category: "items",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "5d03794386f77420415576f5",
        nameRu: "Военный аккумулятор 6-СТЭН-140-М",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "6939948dc2ceb9acd7082eb2",
        nameRu: "Ключ от сортира в старом доме",
        count: 1,
      },
    ],
  },
  {
    id: "item_domontovich",
    category: "items",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "6937f02dfd6488bb27024839",
        nameRu: "Ушанка Домонтовича",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "63a39ce4cd6db0635c1975fa",
        nameRu: "Ключ от кабинета начальника отдела снабжения",
        count: 1,
      },
      {
        itemId: "620109578d82e67e7911abf2",
        nameRu: "Сигнальный пистолет ЗиД СП-81 26x75",
        count: 1,
      },
      {
        itemId: "5d403f9186f7743cac3f229b",
        nameRu: "Бутылка виски Dan Jackiel",
        count: 1,
      },
    ],
  },
  {
    id: "item_duck_pate",
    category: "items",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "69774bb0a247161ff1068335",
        nameRu: "Банка утиного паштета",
        count: 5,
      },
    ],
    outputs: [
      {
        itemId: "697cddb414e932098005748d",
        nameRu: "Фигурка Утки",
        count: 1,
      },
    ],
  },
  {
    id: "item_tigzresq",
    category: "items",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "6937ecf8628ee476240c07cb",
        nameRu: "Шина Tigzresq",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "62a09cfe4f842e1bd12da3e4",
        nameRu: "Золотое яйцо",
        count: 1,
      },
    ],
  },
  {
    id: "item_nut_sack",
    category: "items",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "69398e94ca94fd2877039504",
        nameRu: 'Балаклава "Nut Sack"',
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5c06c6a80db834001b735491",
        nameRu: "Шлем стальной СШ-68 (Олива)",
        count: 1,
      },
      {
        itemId: "60a7acf20c5cb24b01346648",
        nameRu: "Кепка BOSS",
        count: 1,
      },
      {
        itemId: "59e7708286f7742cbd762753",
        nameRu: "Шапка-ушанка",
        count: 2,
      },
      {
        itemId: "60bf74184a63fc79b60c57f6",
        nameRu: "Шапка Бомбер",
        count: 1,
      },
    ],
  },
  {
    id: "item_dundukk",
    category: "items",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "5aa2b986e5b5b00014028f4c",
        nameRu: "Спортивные солнцезащитные очки Dundukk",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "62a091170b9d3c46de5b6cf2",
        nameRu: "Статуэтка попугая Axel",
        count: 1,
      },
    ],
  },
  {
    id: "item_soap",
    category: "items",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "5c13cd2486f774072c757944",
        nameRu: "Кусок мыла",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "62a0a098de7ac8199358053b",
        nameRu: "Шило",
        count: 1,
      },
    ],
  },
  {
    id: "item_zarya",
    category: "items",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "5a0c27731526d80618476ac4",
        nameRu: 'Светозвуковая граната "Заря"',
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5d1b392c86f77425243e98fe",
        nameRu: "Лампа накаливания",
        count: 2,
      },
    ],
  },
  {
    id: "item_water",
    category: "items",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "5448fee04bdc2dbc018b4567",
        nameRu: "Бутылка воды (0.6л)",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5e2af47786f7746d404f3aaa",
        nameRu: "Флисовая ткань",
        count: 1,
      },
    ],
  },
  {
    id: "item_augmentin",
    category: "items",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "590c695186f7741e566b64a2",
        nameRu: "Таблетки-антибиотики Аугментин",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5fca138c2a7b221b2852a5c6",
        nameRu: "Антидот xTG-12",
        count: 1,
      },
    ],
  },
  {
    id: "item_wd40",
    category: "items",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "590c5c9f86f77477c91c36e7",
        nameRu: "WD-40 (400мл)",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "590c5bbd86f774785762df04",
        nameRu: "WD-40 (100мл)",
        count: 1,
      },
    ],
  },
  {
    id: "item_gamma_unheard",
    category: "items",
    oneTime: true,
    durationMinutes: 6,
    inputs: [
      {
        itemId: "665ee77ccf2d642e98220bca",
        altItemIds: ["5857a8bc2459772bad15db29", "68f8e04eae031982b00e7aaf"],
        nameRu: 'Защищенный контейнер "Гамма" (Unheard)',
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5857a8bc2459772bad15db29",
        nameRu: 'Защищенный контейнер "Гамма" (EoD)',
        count: 1,
      },
    ],
    note: "Смена скина контейнера Гамма",
  },
  {
    id: "item_kappa_desecrated",
    category: "items",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "5c093ca986f7740a1867ab12",
        nameRu: 'Защищенный контейнер "Каппа"',
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "676008db84e242067d0dc4c9",
        nameRu: 'Защищенный контейнер "Каппа" (Осквернённый)',
        count: 1,
      },
    ],
    note: "Осквернённый скин контейнера Каппа",
  },
  {
    id: "item_bd_dogtags",
    category: "items",
    oneTime: true,
    durationMinutes: 355,
    inputs: [
      {
        itemId: "6a461aed7391ab085a093760",
        nameRu: "Догтэг BD •| Феррум",
        count: 5,
      },
    ],
    outputs: [
      {
        itemId: "6a3563dacdaebb512e0a009c",
        nameRu: "Портфель с документами",
        count: 1,
      },
    ],
    note: "5 одинаковых жетонов Black Division (одноразовый рецепт, 5 ч 55 мин)",
  },

  // ===== СЕЗОННЫЕ (5 одноразовых) =====
  {
    id: "seas_pumpkin",
    category: "seasonal",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "634959225289190e5e773b3b",
        nameRu: "Тыква со сладостями",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "59ef13ca86f77445fd0e2483",
        nameRu: "Тактическая тыква",
        count: 1,
      },
    ],
  },
  {
    id: "seas_orn_red",
    category: "seasonal",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "5df8a6a186f77412640e2e80",
        nameRu: "Елочная игрушка в виде шара (Красная)",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5df8a72c86f77412640e2e83",
        nameRu: "Елочная игрушка в виде шара (Серебристая)",
        count: 1,
      },
    ],
  },
  {
    id: "seas_orn_silver",
    category: "seasonal",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "5df8a72c86f77412640e2e83",
        nameRu: "Елочная игрушка в виде шара (Серебристая)",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5df8a77486f77412672a1e3f",
        nameRu: "Елочная игрушка в виде шара (Фиолетовая)",
        count: 1,
      },
    ],
  },
  {
    id: "seas_orn_violet",
    category: "seasonal",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "5df8a77486f77412672a1e3f",
        nameRu: "Елочная игрушка в виде шара (Фиолетовая)",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "5df8a6a186f77412640e2e80",
        nameRu: "Елочная игрушка в виде шара (Красная)",
        count: 1,
      },
    ],
  },
  {
    id: "seas_orn_trio",
    category: "seasonal",
    oneTime: true,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "5df8a6a186f77412640e2e80",
        nameRu: "Елочная игрушка (Красная)",
        count: 1,
      },
      {
        itemId: "5df8a72c86f77412640e2e83",
        nameRu: "Елочная игрушка (Серебристая)",
        count: 1,
      },
      {
        itemId: "5df8a77486f77412672a1e3f",
        nameRu: "Елочная игрушка (Фиолетовая)",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "655c67ab0d37ca5135388f4b",
        nameRu: "Фигурка Деда Мороза",
        count: 2,
      },
    ],
  },

  // ===== ПОВТОРЯЕМЫЕ (7 рецептов) =====
  {
    id: "rep_btc_left",
    category: "repeatable",
    oneTime: false,
    durationMinutes: 11,
    inputs: [
      {
        itemId: "68f11adfcd0babab2c0fb003",
        nameRu: "Левая половинка биткоина",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "68f119c6121d878a2303eee3",
        nameRu: "Правая половинка биткоина",
        count: 1,
      },
    ],
  },
  {
    id: "rep_btc_right",
    category: "repeatable",
    oneTime: false,
    durationMinutes: 11,
    inputs: [
      {
        itemId: "68f119c6121d878a2303eee3",
        nameRu: "Правая половинка биткоина",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "68f11adfcd0babab2c0fb003",
        nameRu: "Левая половинка биткоина",
        count: 1,
      },
    ],
  },
  {
    id: "rep_btc_combine",
    category: "repeatable",
    oneTime: false,
    durationMinutes: 11,
    highlight: true,
    inputs: [
      {
        itemId: "68f11adfcd0babab2c0fb003",
        nameRu: "Левая половинка биткоина",
        count: 1,
      },
      {
        itemId: "68f119c6121d878a2303eee3",
        nameRu: "Правая половинка биткоина",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "59faff1d86f7746c51718c9c",
        nameRu: "Монета Биткоина",
        count: 1,
      },
    ],
  },
  {
    id: "rep_mazoni",
    category: "repeatable",
    oneTime: false,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "6937edb912d456a817083e82",
        nameRu: "Золотая гантель Mazoni",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "6937edb912d456a817083e82",
        nameRu: "Золотая гантель Mazoni",
        count: 1,
      },
    ],
    note: "Возвращает ту же гантель со статусом «Найдено в рейде» (FiR)",
  },
  {
    id: "rep_gamma_lp",
    category: "repeatable",
    oneTime: false,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "68f117b8121d878a2303eee0",
        nameRu: 'Защищенный контейнер "Гамма" (Loui Peeton)',
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "68f117b8121d878a2303eee0",
        nameRu: 'Защищенный контейнер "Гамма" (Loui Peeton)',
        count: 1,
      },
    ],
  },
  {
    id: "rep_pmc_origins",
    category: "repeatable",
    oneTime: false,
    durationMinutes: 66,
    inputs: [
      {
        itemId: "6841b6b674a3c16f5e03d653",
        altItemIds: ["6aa2d19ecff7211b380d9f6f"],
        nameRu: "Фигурка ЧВК Начало",
        count: 1,
      },
    ],
    outputs: [
      {
        itemId: "6841b6b674a3c16f5e03d653",
        nameRu: "Фигурка ЧВК Начало",
        count: 1,
      },
    ],
  },
  {
    id: "rep_ref_5",
    category: "repeatable",
    oneTime: false,
    durationMinutes: 666,
    highlight: true,
    inputs: [
      {
        itemId: "68f26063b2b53abd200b9553",
        nameRu: "Фигурка Реф",
        count: 5,
      },
    ],
    outputs: [
      {
        nameRu:
          "Случайный предмет из Arena BattlePass S0/S1, тактическая карта Таможни или Ref Drop I",
        count: 1,
      },
    ],
    note: "Повторяемый рецепт на награду Arena / Ref",
  },
];

export const ONE_TIME_CULTIST_RECIPES_COUNT = CULTIST_RECIPES.filter(
  (r) => r.oneTime
).length;

export const FIXED_RECIPE_SINGLE_INPUT_IDS: Set<string> = new Set(
  CULTIST_RECIPES.filter((r) => r.inputs.length === 1).flatMap((r) => {
    const inp = r.inputs[0];
    return [inp.itemId, ...(inp.altItemIds ?? [])].filter(
      (id): id is string => Boolean(id)
    );
  })
);
