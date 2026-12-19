import type {RaidRecord} from "../types/models";
export function eveningRecap(rows:readonly RaidRecord[], day:Date=new Date()){
 const dayKey=(d:Date)=>[d.getFullYear(),d.getMonth(),d.getDate()].join("-"),key=dayKey(day);
 const list=rows.filter(r=>dayKey(new Date(r.startedAt))===key);
 return {raids:list.length,seconds:list.reduce((n,r)=>n+Math.max(0,r.durationSecs||0),0),completedQuests:new Set(list.flatMap(r=>r.questsCompleted)).size,maps:new Set(list.map(r=>r.mapKey)).size};
}
