import { useEffect, useMemo, useRef, useState } from "react";
import type { CatalogMap, CatalogTask, QuestProgress, QuestStatus, UserMarker, Vec3 } from "../types/models";
import { raidObjectives, type RaidRoute } from "../lib/raidPlanner";
import { makeRaidPlan, raidMarkdown, readRaidPlan, type SharedPlan } from "../lib/raidPlanShare";

interface Props {
  map: CatalogMap;
  tasks: CatalogTask[];
  statuses: Map<string, QuestStatus>;
  progress: QuestProgress;
  markers: UserMarker[];
  route: RaidRoute;
  onFocus: (pos: Vec3) => void;
}

function download(text: string, ext: "md" | "json") {
  const data = new Blob([text], { type: ext === "json" ? "application/json" : "text/markdown;charset=utf-8" });
  if (ext === "json" && data.size > 1024 * 1024) throw new Error("План превышает 1 МиБ. Сократите число меток или целей.");
  const url = URL.createObjectURL(data);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = "raid-plan." + ext;
    link.click();
  } finally { URL.revokeObjectURL(url); }
}

interface Preview { plan: SharedPlan; text: string; id: number }

function ImportedPlan({ plan, text, map, onFocus }: Pick<Props, "map" | "onFocus"> & Preview) {
  const [index, setIndex] = useState(0);
  const exit = map.extracts.find(e => e.id === plan.route.extractId);
  const count = plan.route.stops.length + plan.markers.length;
  const stop = plan.route.stops[index];
  const marker = plan.markers[index - plan.route.stops.length];
  return <>
    <strong>Полученный план · только просмотр</strong>
    <pre style={{ whiteSpace: "pre-wrap", maxHeight: 240, overflow: "auto", fontFamily: "inherit" }}>{text}</pre>
    {count > 0 && <div className="raid-section-head">
      <button className="btn btn-sm" type="button" disabled={index === 0} onClick={() => setIndex(index - 1)}>←</button>
      <button className="btn btn-sm" type="button" onClick={() => onFocus(stop ?? marker)}>
        {stop ? "Точка " + (index + 1) : "Метка " + (index - plan.route.stops.length + 1)} на карте
      </button>
      <button className="btn btn-sm" type="button" disabled={index + 1 >= count} onClick={() => setIndex(index + 1)}>→</button>
    </div>}
    {exit?.position && <button className="btn btn-sm" type="button" onClick={() => onFocus(exit.position!)}>Показать выход</button>}
  </>;
}

export default function RaidPlanShare({ map, tasks, statuses, progress, markers, route, onFocus }: Props) {
  const objectives = useMemo(() => raidObjectives(map.normalizedName, tasks, statuses, progress),
    [map.normalizedName, tasks, statuses, progress]);
  const [excluded, setExcluded] = useState(() => new Set<string>());
  const [message, setMessage] = useState("");
  const [received, setReceived] = useState<Preview | null>(null);
  const [showChoices, setShowChoices] = useState(false);
  const seq = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const key = (task: CatalogTask, id: string) => task.id + ":" + id;
  const partial = useMemo(() => {
    const tasks = new Set<CatalogTask>();
    if (showChoices && excluded.size) {
      for (const { task, objective } of objectives) if (excluded.has(key(task, objective.id))) tasks.add(task);
    }
    return tasks;
  }, [showChoices, excluded, objectives]);
  useEffect(() => {
    setReceived(null);
    setMessage("");
    return () => { seq.current++; };
  }, [map, tasks]);

  async function share(format: "md" | "json" | "copy") {
    try {
      const selected = objectives.filter(({ task, objective }) => !excluded.has(key(task, objective.id)));
      const plan = makeRaidPlan(map, selected, markers, route);
      const text = format === "json" ? JSON.stringify(plan) : raidMarkdown(plan, map, tasks);
      if (format === "copy") {
        if (!navigator.clipboard) throw new Error("Буфер обмена недоступен. Сохраните Markdown.");
        await navigator.clipboard.writeText(text);
        setMessage("План скопирован в буфер обмена.");
      } else {
        download(text, format);
        setMessage("Начата загрузка файла.");
      }
    } catch (error) { setMessage(String(error)); }
  }

  async function load(file: File) {
    const id = ++seq.current;
    try {
      const plan = await readRaidPlan(file, map, tasks);
      if (id !== seq.current) return;
      setReceived({ plan, id, text: raidMarkdown(plan, map, tasks) });
      setMessage("План открыт отдельно. Личные метки и прогресс не изменены.");
    } catch (error) { if (id === seq.current) setMessage(String(error)); }
  }

  return <div className="obj-list" style={{ fontSize: 12 }}>
    <small>Карта, выбранные цели, маршрут и все метки карты по номерам, без названий и заметок.</small>
    <details onToggle={e => setShowChoices(e.currentTarget.open)}>
      <summary style={{ cursor: "pointer" }}>Выбрать квесты и цели ({objectives.length})</summary>
      {showChoices && objectives.map(({ task, objective }, i) => {
        const id = key(task, objective.id);
        const first = objectives[i - 1]?.task !== task;
        return <div key={id}>
          {first && <label className="raid-check-row">
            <input type="checkbox" checked={!partial.has(task)}
              onChange={e => {
                const next = new Set(excluded);
                for (const row of objectives) {
                  if (row.task !== task) continue;
                  if (e.target.checked) next.delete(key(task, row.objective.id));
                  else next.add(key(task, row.objective.id));
                }
                setExcluded(next);
              }} />
            <strong>{task.name}</strong>
          </label>}
          <label className="raid-check-row" style={{ marginLeft: 16 }}>
            <input type="checkbox" checked={!excluded.has(id)} onChange={e => {
              const next = new Set(excluded);
              if (e.target.checked) next.delete(id);
              else next.add(id);
              setExcluded(next);
            }} />
            {objective.description}
          </label>
        </div>;
      })}
    </details>
    <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
      <button type="button" className="btn btn-sm" onClick={() => void share("json")}>Сохранить JSON</button>
      <button type="button" className="btn btn-sm" onClick={() => void share("md")}>Markdown</button>
      <button type="button" className="btn btn-sm" onClick={() => void share("copy")}>Скопировать для Discord</button>
      <button type="button" className="btn btn-sm" onClick={() => input.current?.click()}>Открыть JSON</button>
      <input hidden type="file" ref={input} accept=".json,application/json" onChange={e => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) void load(file);
      }} />
    </div>
    {message && <span role="status">{message}</span>}
    {received && <>
      <ImportedPlan key={received.id} {...received} map={map} onFocus={onFocus} />
      <button className="btn btn-sm" type="button" onClick={() => { setReceived(null); setMessage(""); }}>Закрыть план</button>
    </>}
  </div>;
}
