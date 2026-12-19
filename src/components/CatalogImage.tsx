import {useState, type ImgHTMLAttributes} from "react";
import {Box,Layers3,PackageOpen} from "lucide-react";
export function CatalogImage({src,kind="base",...rest}:ImgHTMLAttributes<HTMLImageElement>&{kind?:"base"|"part"|"preset"}){
 const [failed,setFailed]=useState<string>();const Icon=kind==="part"?Layers3:kind==="preset"?PackageOpen:Box;
 return !src||failed===src?<span className="catalog-offline-art" role="img" aria-label={kind==="part"?"Игровой модуль":kind==="preset"?"Игровой пресет":"Игровой предмет"}><Icon aria-hidden="true" size={26}/></span>:<img {...rest} src={src} onError={()=>setFailed(src)}/>;
}
