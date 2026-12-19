import {useEffect,useRef,useState} from "react";
import type {AutoBuildClient} from "../lib/autoBuildClient";
import type {AvailabilityProfile} from "../lib/buildRules";
import type {GameBuildResult} from "../lib/gunsmithSolver";
import {gameCategoryMembers,gameInventorySizes,gunsmithMaster12,gunsmithQuests} from "../data/gunsmithQuests";

export default function GunsmithPanel({taskId,client,source,availability,onApply,onClose}:{taskId:string;client:AutoBuildClient|null;source:string;availability:AvailabilityProfile;onApply:(base:string,slots:Record<string,string>)=>void;onClose:()=>void}){
 const q=gunsmithQuests.find(x=>x.id===taskId), [step,setStep]=useState(0), [busy,setBusy]=useState(false),[result,setResult]=useState<GameBuildResult|null>(null),[err,setErr]=useState("");
 const seq=useRef(0);useEffect(()=>()=>{seq.current++},[]);
 const objective=q?.objectives[step];
 if(taskId===gunsmithMaster12.id)return <section className="pilot-build-panel" aria-label="Оружейник" data-testid="gunsmith-panel">
  <header><strong>{gunsmithMaster12.title}</strong> <button type="button" className="btn btn-sm" onClick={onClose}>Закрыть</button></header>
  <p>Отдельное игровое задание: {gunsmithMaster12.objectiveIds.length} подцели. Оно не входит в исторические части 1–25 и не требуется для Каппы в сохранённом PvE-срезе.</p>
  <p>Подцели доступны в журнале. Автоматический расчёт этой отдельной задачи не заявлен.</p>
 </section>;
 if(!q)return null;
 return <section className="pilot-build-panel" aria-label="Оружейник" data-testid="gunsmith-panel">
  <header><strong>Оружейник · часть {q.part}</strong> <small>{q.legacyKappaRequired?"Исторический ориентир 1.0.1+: обязательная":"Исторический ориентир 1.0.1+: необязательная"} · {q.patch}</small><button className="btn btn-sm" onClick={onClose}>Закрыть</button></header>
  <p>В этом PvE-срезе не требуется для Каппы{q.faction!=="Any"?" · "+q.faction:""}. Результат сравнивает игровые варианты и не подтверждает сдачу в клиенте. Источник предметов: {source || "каталог загружается"}.</p>{q.disagreement&&<p role="note">{q.part===23?"В копии Wiki есть дополнительный предел массы. Здесь использована PvE-выгрузка без такого предела. Приём в игре не подтверждён.":"В гайдах встречаются другие условия; расчёт использует сохранённую PvE-выгрузку."}</p>}
  {q.objectives.length>1&&<label>Подцель <select value={step} className="input" onChange={e=>{seq.current++;setStep(Number(e.target.value));setResult(null);setErr("");setBusy(false)}}>{q.objectives.map((o,i)=><option key={o.id} value={i}>{i+1} из {q.objectives.length}</option>)}</select></label>}
  <button className="btn btn-sm btn-primary" disabled={!objective||!client||busy} onClick={async()=>{
    if(!objective||!client)return;const id=++seq.current;setBusy(true);setResult(null);setErr("");
    try{const r=await client.run({weaponId:objective.base,goal:"budget",budgetRub:0,practical:false,sightMode:"any",allowExpensive:true,availability:{...availability,allowQuestLocked:false},gunsmith:{objective,categories:Object.fromEntries(objective.groups.map(g=>[g,gameCategoryMembers[g]??[]])),sizes:gameInventorySizes}});if(id===seq.current)setResult(r.result.gunsmith??null)}
    catch{if(id===seq.current)setErr("Расчёт недоступен")}
    finally{if(id===seq.current)setBusy(false)}
  }}>{busy?"Считается…":"Рассчитать игровые варианты"}</button>
  {err&&<p role="alert">{err}</p>}{!objective&&<p role="status">Нет подтверждённых условий для этой цели.</p>}
  {result&&<div role="status" data-state={result.status}><strong>{result.status==="available"?(result.mode==="preset"?"Проверен каталоговый игровой пресет":"Найден расчётный игровой вариант"):result.status==="no_candidate"?"Подходящий вариант не найден в текущем кэше":"Не все условия можно проверить"}</strong><p>Проверено: {result.checked}{result.bounded?" · достигнут лимит поиска":""}{result.price!==null?" · "+result.price.toLocaleString("ru")+" ₽":""}</p>{result.manual.length>0&&<ul>{result.manual.map(m=><li key={m}>{m}</li>)}</ul>}{objective&&result.price!==null&&<button className="btn btn-sm" onClick={()=>onApply(objective.base,result.slots)}>Открыть игровой вариант</button>}</div>}
 </section>;
}
