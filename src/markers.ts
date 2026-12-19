import { fields, groups, markerKey, readMarkerStyles } from "./lib/markerTuning";

const names = {quest:"Квесты и группы", sniper:"Снайперы", boss:"Боссы"};
const labels = {far:"Отдаление −1", fit:"Вся карта", near:"Приближение +3", opacity:"Непрозрачность"};
const styles = readMarkerStyles();
const status = document.getElementById("status")!;
const redraw: (() => void)[] = [];
function save() {
  try {
    localStorage.setItem(markerKey, JSON.stringify(styles));
    status.className = "";
    status.textContent = "Сохранено на этом компьютере";
  } catch {
    status.className = "error";
    status.textContent = "Не удалось сохранить настройки значков";
  }
}
for (const group of groups) {
  const panel = document.createElement("fieldset");
  const title = document.createElement("legend");
  title.textContent = names[group];
  panel.append(title);
  for (const key of fields) {
    const row = document.createElement("label");
    const slider = document.createElement("input");
    const value = document.createElement("output");
    slider.type = "range";
    slider.min = "20";
    slider.max = key === "opacity" ? "100" : "160";
    slider.setAttribute("aria-label", names[group] + " · " + labels[key]);
    const update = () => {
      slider.value = String(styles[group][key]);
      value.value = slider.value + "%";
    };
    redraw.push(update);
    update();
    slider.oninput = () => {
      styles[group][key] = slider.valueAsNumber;
      update();
      save();
    };
    row.append(labels[key], slider, value);
    panel.append(row);
  }
  document.querySelector("main")!.append(panel);
}
function preset(compact: boolean) {
  for (const group of groups) {
    styles[group] = compact ? {far:40, fit:55, near:95, opacity:85}
      : {far:100, fit:100, near:100, opacity:100};
  }
  redraw.forEach(fn => fn());
  save();
}
document.getElementById("compact")!.onclick = () => preset(true);
document.getElementById("reset")!.onclick = () => preset(false);
