import type { CatalogTask, QuestProgress, QuestStatus } from "../types/models";
import { computeQuestStatuses } from "./questEngine";
import { blockedBranches, questForks } from "../data/questForks";

// Verified complete-event directions from the 2026-12-18 PvE triage. These
// are advisory only: never serialize them as choices or blocked branches.
type AffectedQuest = readonly [id: string, label: string];
interface CompletionRisk {
  source: string;
  guidance: string;
  targets: readonly AffectedQuest[];
}

const CHOICE = "5edac34d0bb72a50635c2bfa";
const SADIST = "5edab4b1218d181e29451435";
const WHEELS = "673f4e956f1b89c7bc0f56ef";
const SANITAR = "До убийства Санитара: его убийство на Берегу проваливает «Сложный выбор». Решите до рейда, нужен ли вам этот квест.";
const WHEELS_NOTE = "Выбор делается здесь, а не при сдаче «Поменять батарейку». Завершение «Шиномонтажки» ведёт к «Скорой расплате», а провал при закладке открывает путь через «Вторую попытку» к «Неизбежному ответу». Pilot не записывает провал по догадке.";

const independence: CompletionRisk = {
  source: "Цена независимости",
  guidance: "Незаконченные этапы альтернативной цепочки под угрозой. Уже сданные этапы не меняются.",
  targets: [
    ["6745fae369a58fceba10343d", "Выше головы"],
    ["674600a366e6a521aa05eb66", "Отклонение от маршрута"],
    ["674602307e3818d5bb069489", "Подстелить соломку"],
    ["6746053b5b555b53460d9896", "Ключевой партнёр"],
    ["674605df60a98cad1b0ec799", "Убойный аргумент"],
  ],
};

const risks: ReadonlyMap<string, CompletionRisk> = new Map([
  [CHOICE, { source: "Сложный выбор", guidance: SANITAR, targets: [[SADIST, "Путь охотника. Садист"]] }],
  ["673f6027352b4da8e00322d2", { source: "Неизбежный ответ",
    guidance: "Пути расходятся раньше, в «Шиномонтажке». Проверьте в игре, какая ветка у вас открыта.", targets: [
    ["6745fcded0fbbc74ca0f721d", "Скорая расплата"],
  ] }],
  ["6744a9dfef61d56e020b5c4a", { source: "Поменять батарейку (ветка «Неизбежного ответа»)",
    guidance: "Одноимённые задания относятся к разным путям «Шиномонтажки». На этом этапе не требуется выбирать новую ветку.", targets: [
    ["6744a728352b4da8e003eda9", "Поменять батарейку (ветка «Скорой расплаты»)"],
    ["673f61a066e6a521aa04b62b", "Заказ со стороны"],
  ] }],
  ["6744ab1def61d56e020b5c56", { source: "Закрыть небо",
    guidance: "Если хотите получить обе награды, сначала сдайте «Непыльную подработку».", targets: [
    ["6745fdddd3346c216702e0bf", "Непыльная подработка"],
  ] }],
  ["6744af0969a58fceba101fed", independence],
  ["6745cbee909d2013670a4a55", independence],
]);

function completionWarning(id: string, statuses: ReadonlyMap<string, QuestStatus>): string | undefined {
  const risk = risks.get(id);
  if (!risk) return;
  const relevant = risk.targets.flatMap(([target, label]) => {
    const status = statuses.get(target);
    return status === "active" || status === "available"
      ? [`«${label}» (${status === "active" ? "активен" : "доступен"})`] : [];
  });
  if (!relevant.length) return;
  let message = `Сдача «${risk.source}» может провалить: ${relevant.join(", ")}. ${risk.guidance}`;
  if (id === "6744a9dfef61d56e020b5c4a" && ["active", "available"].includes(statuses.get("673f61a066e6a521aa04b62b") ?? "")) {
    message += " Чтобы сохранить награду за «Заказ со стороны», сдайте его раньше.";
  }
  if (risk === independence) {
    const later = risk.targets.filter(([target]) => statuses.get(target) === "locked");
    if (later.length) message += " Сейчас ещё закрыты в этой цепочке: " +
      later.map(([, label]) => `«${label}»`).join(", ") + ".";
  }
  return message;
}

// Card-only information belongs before the objective, not as an invented
// reverse hand-in edge. No extra subscriptions, IPC or catalog walk per card.
export function questCardWarning(id: string, statuses: ReadonlyMap<string, QuestStatus>): string | undefined {
  if (statuses.get(id) === "completed") return;
  const warning = completionWarning(id, statuses);
  if (warning) return warning;
  if ((id === SADIST || id === CHOICE) && statuses.has(CHOICE) && statuses.get(CHOICE) !== "completed") return SANITAR;
  if (id === WHEELS) return WHEELS_NOTE;
  // For a later, currently locked step, offer context rather than asserting
  // reachability or prompting for a decision based on unknown failure facts.
  const risk = risks.get(id);
  if (risk) {
    const later = risk.targets.filter(([target]) => statuses.get(target) === "locked");
    if (later.length) return "Справка: если эти задания откроются, их стоит проверить до сдачи: " +
      later.map(([, label]) => `«${label}»`).join(", ") + ".";
  }
}

// Call only on a manual transition to completed, including bulk prerequisite completion.
// Import/rollback/log sync faithfully represent a different or observed history.
export function planFork(base: QuestProgress, next: QuestProgress, tasks: readonly CatalogTask[]) {
  const newlyDone = next.completedQuestIds.filter(id => !base.completedQuestIds.includes(id));
  const blocked=blockedBranches(base.forkChoices);
  if([...newlyDone,...next.activeQuestIds.filter(id=>!base.activeQuestIds.includes(id))].some(id=>blocked.has(id))) throw new Error("Выбрана другая ветка: несовместимые ветки. Для изменения восстановите снимок до развилки.");
  const choices = { ...base.forkChoices };
  const warnings: string[] = [];
  for (const fork of questForks) {
    const chosen = fork.branches.filter(b => b.ids.some(id => newlyDone.includes(id)));
    if (!chosen.length) continue;
    const previous = fork.branches.filter(b => b.ids.some(id => base.completedQuestIds.includes(id)));
    const branch = chosen[0];
    if (chosen.length !== 1 || previous.some(b => b.key !== branch.key) ||
        (choices[fork.id] && choices[fork.id] !== branch.key)) {
      throw new Error(fork.title + ": несовместимые ветки. Для изменения выбора восстановите снимок до развилки.");
    }
    if (choices[fork.id] === branch.key) continue;
    choices[fork.id] = branch.key;
    const lookup = (ids: readonly string[], fallback: string) => tasks.find(t => ids.includes(t.id))?.name ?? fallback;
    const t = tasks.find(t => branch.ids.some(id => id === t.id && newlyDone.includes(id)));
    const standing = t?.finishRewards?.traderStanding ?? [];
    warnings.push(fork.title + " → " + (t?.name ?? branch.label) + "\nБудут недоступны: " +
      fork.branches.filter(b => b.key !== branch.key).map(b => lookup(b.ids, b.label)).join(", ") +
      "\nРепутация: " + (standing.length ? standing.map(s => s.trader.name + " " + (s.standing > 0 ? "+" : "") + s.standing).join(", ") : "числовое изменение не указано в каталоге") +
      ". Награды несданных веток получить нельзя.");
  }
  const requiresSnapshot = warnings.length > 0; // only a new symmetric fork choice
  if (newlyDone.some(id => risks.has(id))) {
    const before = computeQuestStatuses(tasks, base);
    for (const id of newlyDone) {
      const message = completionWarning(id, before);
      if (message && !warnings.includes(message)) warnings.push(message);
    }
  }
  return { progress: requiresSnapshot ? { ...next, forkChoices: choices } : next, warnings, requiresSnapshot };
}
