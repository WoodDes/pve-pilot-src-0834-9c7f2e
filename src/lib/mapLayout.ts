import type L from "leaflet";
export type Box = {left:number;top:number;right:number;bottom:number};
type Point={x:number;y:number};
export function intersect(a:Box,b:Box,pad=2){return a.left < b.right+pad && a.right > b.left-pad && a.top < b.bottom+pad && a.bottom > b.top-pad}
type Facing="right"|"left"|"above"|"below";
export function placeLabel(a:Box,w:number,h:number,view:Box,occupied:Box[]):[Facing,Box]|null {
  const cx=(a.left+a.right)/2,cy=(a.top+a.bottom)/2,g=3;
  const candidates:[Facing,number,number][]=[["right",a.right+g,cy-h/2],["left",a.left-g-w,cy-h/2],["above",cx-w/2,a.top-g-h],["below",cx-w/2,a.bottom+g]];
  for(const [dir,x,y] of candidates){const b={left:x,top:y,right:x+w,bottom:y+h};if(b.left>=view.left+2&&b.top>=view.top+2&&b.right<=view.right-2&&b.bottom<=view.bottom-2&&!occupied.some(o=>o!==a&&intersect(b,o)))return [dir,b]}return null;
}
// Greedy grouping within a Euclidean radius, in world pixels, partitioned by floor.
// A selected marker is never used as a group anchor. The 3×3 neighborhood spans cell edges.
export function clusterQuestPins<T extends {floor:string|null;selected:boolean}>(pins:T[],project:(p:T)=>Point,r=28):T[][] {
  const result:T[][]=[], buckets=new Map<string,{center:Point;members:T[]}[]>();
  for(const row of pins){if(row.selected){result.push([row]);continue}
    const p=project(row),x=Math.floor(p.x/r),y=Math.floor(p.y/r),key=(i:number,j:number)=>JSON.stringify([row.floor,i,j]);
    let nearest:{center:Point;members:T[]}|undefined,dist=r*r;
    for(let i=x-1;i<=x+1;i++)for(let j=y-1;j<=y+1;j++)for(const b of buckets.get(key(i,j))??[]){const d=(p.x-b.center.x)**2+(p.y-b.center.y)**2;if(d<=dist){dist=d;nearest=b}}
    if(nearest)nearest.members.push(row);else{const b={center:p,members:[row]},id=key(x,y);const cell=buckets.get(id);if(cell)cell.push(b);else buckets.set(id,[b]);result.push(b.members)}
  }return result;
}
export function installLabelLayout(map:L.Map,stage:HTMLElement|null){
  const cache=new Map<string,[number,number]>();let frame=0;
  const render=()=>{frame=0;const root=map.getContainer(),view=root.getBoundingClientRect();
    // Move only the interactive badge, not Leaflet's geographic anchor.
    const pins=Array.from(root.querySelectorAll<HTMLElement>(".quest-pin-badge,.user-pin-badge"));
    for(const pin of pins)pin.style.translate="";
    const threats=Array.from(root.querySelectorAll<HTMLElement>(".boss-habitat,.sniper-post"),n=>n.getBoundingClientRect());
    const moves=pins.map(pin=>{const a=pin.getBoundingClientRect();
      const hits=threats.filter(b=>intersect(a,b));
      if(!hits.length)return "";
      const x=Math.ceil(Math.max(...hits.map(b=>b.right))+4-a.left),y=Math.ceil(Math.max(...hits.map(b=>b.bottom))+4-a.top);
      const left=Math.floor(Math.min(...hits.map(b=>b.left))-4-a.right),up=Math.floor(Math.min(...hits.map(b=>b.top))-4-a.bottom);
      for(const [dx,dy] of [[x,0],[left,0],[0,y],[0,up]]){
        const b={left:a.left+dx,right:a.right+dx,top:a.top+dy,bottom:a.bottom+dy};
        if(b.left>=view.left&&b.top>=view.top&&b.right<=view.right&&b.bottom<=view.bottom&&!threats.some(t=>intersect(t,b)))return dx+"px "+dy+"px";
      }
      return "";
    });
    for(let i=0;i<pins.length;i++)pins[i].style.translate=moves[i];
    const shields=Array.from(root.querySelectorAll<HTMLElement>(".extract-pill"),el=>({el,label:el.querySelector<HTMLElement>(".map-nav-label")!,icon:el.querySelector<HTMLElement>(".pilot-shield")!})).filter(x=>x.label&&x.icon);
    // Remove visibility suppression before the read phase. A whole pass runs in one frame.
    for(const row of shields)row.label.hidden=false;
    const priority=(el:HTMLElement)=>Number(el.dataset.priority||0);
    const candidates=shields.map(row=>{const a=row.icon.getBoundingClientRect(),s=a.width/Math.max(1,row.icon.offsetWidth),label=row.label,css=getComputedStyle(label),key=css.font+"|"+label.innerHTML;let size=cache.get(key);
      if(!size){size=[label.offsetWidth,label.offsetHeight];cache.set(key,size)}
      return {...row,a,w:size[0]*s,h:size[1]*s,rank:priority(row.el)};
    }).filter(row=>intersect(row.a,view,0)).sort((a,b)=>b.rank-a.rank||Number(a.el.classList.contains("btr-stop"))-Number(b.el.classList.contains("btr-stop")));
    // Keep the icon at its coordinate; only text placement changes. Include controls outside Leaflet.
    const occupied:Box[]=candidates.map(c=>c.a);for(const node of (stage??root).querySelectorAll<HTMLElement>(".boss-habitat,.sniper-post,.quest-pin-badge,.user-pin-badge,.map-telemetry-hud,.pilot-mode-hud,.map-toolbar,.map-floors-bar,.leaflet-control-zoom,.fit-all-map,.stash-status")){const r=node.getBoundingClientRect();if(r.width&&r.height&&intersect(r,view,0))occupied.push(r)}
    for(const row of candidates){const found=placeLabel(row.a,row.w,row.h,view,occupied);row.label.hidden=!found;if(found){row.el.dataset.facing=found[0];occupied.push(found[1])}}
  };
  const redraw=()=>{if(!frame)frame=requestAnimationFrame(render)};
  redraw();map.on("zoomend moveend resize layeradd layerremove",redraw);
  return()=>{map.off("zoomend moveend resize layeradd layerremove",redraw);cancelAnimationFrame(frame)};
}
