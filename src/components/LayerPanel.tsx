import { useEffect, useRef } from "react";
import { MapPin, Route } from "lucide-react";
import type { MapLayerVisibility, RaidSide } from "../types/models";
import { glyphColor, layerGlyph } from "../lib/tacticalGlyph";

type Key = keyof MapLayerVisibility;
export const layerGroups: readonly (readonly [string, readonly (readonly [Key,string,string?])[]])[] = [
  ["Выходы", [["extractsPmc","ЧВК"],["extractsScav","Дикий"],["extractsShared","Совм. / Платные"],["transits","Транзиты"]]],
  ["Навигация", [["quests","Квесты"],["btrStops","БТР"],["userMarkers","Метки"],["playerTrail","След"],["showRoute","Маршрут"]]],
  ["Угрозы", [["spawnsBossSniper","Боссы"],["cultists","Сектанты","Сектанты · только ночью"],["sniperPosts","Снайперы","Снайперы и пулемётчики"],["archivedGuns","Установки","Архивные установки, не текущая угроза"]]],
  ["Спавны", [["spawnsPmc","ЧВК"],["spawnsScav","Дикие","Дикие и боты"]]],
  ["Поиск", [["locks","Ключи"],["stashes","Схроны","Возможные места схронов"]]],
];
export function setLayerGroup(layers:MapLayerVisibility, keys:readonly Key[], enabled:boolean):MapLayerVisibility {
  const next = {...layers, cultists: layers.cultists ?? layers.spawnsBossSniper, sniperPosts: layers.sniperPosts ?? layers.spawnsBossSniper};
  for (const key of keys) next[key]=enabled;
  return next;
}
function Mini({id}:{id:Key}) {
  const name=layerGlyph(id);
  if(!name)return id==="showRoute"?<Route size={16} color="#E0B44B"/>:<MapPin size={16} color="#E6E1D5"/>;
  return <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" style={{color:glyphColor[name]}}><use href={"#icon-"+name}/></svg>;
}
export function LayerPanel({layers,onChange,side,onSide,onClose,hasBtr,hasArchive}:{layers:MapLayerVisibility;onChange:(l:MapLayerVisibility)=>void;side:RaidSide|"all";onSide:(s:RaidSide|"all")=>void;onClose:()=>void;hasBtr:boolean;hasArchive:boolean}) {
  const ref=useRef<HTMLDivElement>(null);
  useEffect(()=>{const prev=document.activeElement;ref.current?.querySelector<HTMLButtonElement>("button[aria-pressed=true]")?.focus({preventScroll:true});return()=>{if(prev instanceof HTMLElement&&prev.isConnected)prev.focus({preventScroll:true})}},[]);
  const available=(k:Key)=>(k!=="btrStops"||hasBtr)&&(k!=="archivedGuns"||hasArchive);
  const enabled=(k:Key)=>!!(layers[k]??((k==="cultists"||k==="sniperPosts")&&layers.spawnsBossSniper));
  return <div className="pilot-layer-panel" ref={ref} onKeyDown={e=>{e.stopPropagation();if(e.key==="Escape"){e.preventDefault();onClose()}}}>
    <strong>{side==="scav"?"Набор Дикого":side==="pmc"?"Набор ЧВК":"Все стороны · набор ЧВК"}</strong>
    <div className="side-pill-group">{(["all","pmc","scav"] as const).map((s,i)=><button type="button" key={s} data-testid={"map-side-"+s} aria-pressed={s===side||(s==="all"&&side==="unknown")} className={"side-pill-btn"+(s===side||(s==="all"&&side==="unknown")?" active":"")} onClick={()=>onSide(s)}>{["Все","ЧВК","Дикий"][i]}</button>)}</div>
    {layerGroups.map(([label,rows],i)=>{const keys=rows.map(r=>r[0]).filter(available), count=keys.filter(enabled).length,all=count>0&&count===keys.length;
      return <section key={label} className="pilot-layer-group"><button type="button" role="checkbox" className="pilot-layer-head" aria-checked={all?true:count?"mixed":false} disabled={!keys.length} onClick={()=>onChange(setLayerGroup(layers,keys,!all))}>{!i&&<Mini id="extractsPmc"/>}{label}<span aria-hidden="true" className="layer-track"/></button><div className="pilot-layer-pills">{rows.map(([k,title,desc])=><button type="button" key={k} data-layer={k} className="pilot-layer-pill" aria-label={label+": "+(desc??title)} aria-pressed={enabled(k)} disabled={!available(k)} title={!available(k)?"На этой карте нет данных для слоя":desc??title} onClick={()=>onChange(setLayerGroup(layers,[k],!enabled(k)))}>{!!i&&<Mini id={k}/>}<span>{title}</span></button>)}</div></section>;
    })}
  </div>;
}
