// Single source shared with native progress storage.
import forks from "./questForks.json";
export const questForks = forks;
export function blockedBranches(choices?: Record<string,string>) {
  const blocked=new Set<string>();
  if(choices) for(const {id,branches} of forks){const choice=choices[id]; if(branches.some(b=>b.key===choice))for(const b of branches)if(b.key!==choice)for(const id of b.ids)blocked.add(id);}
  return blocked;
}
