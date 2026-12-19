const NS = "http://www.w3.org/2000/svg";
const elements = new Set("svg g defs path circle ellipse line polyline polygon rect text tspan title desc symbol use clipPath mask pattern linearGradient radialGradient stop style".split(" "));
const attributes = new Set(("id class viewBox preserveAspectRatio d x y x1 x2 y1 y2 cx cy r rx ry dx dy width height points transform " +
  "gradientUnits gradientTransform patternUnits patternTransform patternContentUnits fx fy offset spreadMethod clipPathUnits " +
  "data-keep-with-group data-name data-map").split(" "));
const paint = new Set(("fill stroke color fill-opacity stroke-opacity opacity stroke-width stroke-dasharray stroke-dashoffset stroke-linecap " +
  "stroke-linejoin stroke-miterlimit fill-rule clip-rule clip-path mask font-family font-size font-weight text-anchor " +
  "stop-color stop-opacity vector-effect dominant-baseline").split(" "));
const localRef = /^#[\w.-]+$/;
const safeValue = (value: string) => /^[\w.,%# +\-]+$/.test(value) || /^url\(#[\w.-]+\)$/.test(value)
  || /^rgba?\([\d.,% ]+\)$/.test(value);

function declarations(source: string) {
  const clean: string[] = [];
  for (const pair of source.split(";")) {
    const [key, value, extra] = pair.split(":").map(s => s.trim());
    if (!extra && paint.has(key) && value && safeValue(value)) clean.push(`${key}:${value}`);
  }
  return clean.join(";");
}

// Accept the class rules used by the map files. Scope them to this overlay.
function styles(source: string) {
  const rules: string[] = [];
  for (const rule of source.split("}")) {
    const [selector, body, extra] = rule.split("{");
    if (!body || extra || !/^\.[\w-]+$/.test(selector.trim())) continue;
    const style = declarations(body);
    if (style) rules.push(`.eft-svg-overlay ${selector.trim()}{${style}}`);
  }
  return rules.join("\n");
}

/** Both online and cached SVGs pass through the same detached document. */
export function parseMapSvg(text: string): SVGSVGElement {
  if (text.length > 16 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(text)) {
    throw new Error("Формат или размер SVG не поддерживается");
  }
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const root = doc.documentElement;
  if (root.namespaceURI !== NS || root.localName !== "svg" || doc.querySelector("parsererror")) {
    throw new Error("Повреждён SVG карты");
  }
  const svg = document.createElementNS(NS, "svg");
  const viewBox = root.getAttribute("viewBox");
  if (viewBox) svg.setAttribute("viewBox", viewBox);
  let count = 0;
  const filter = (parent: Element, depth: number, inText = false) => {
    if (depth > 96) throw new Error("Слишком много вложенных слоёв карты");
    for (let child = parent.firstChild, next: ChildNode | null; child; child = next) {
      next = child.nextSibling;
      if (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE) {
        if (!inText && !/\S/.test(child.nodeValue ?? "")) child.remove();
        continue;
      }
      if (!(child instanceof Element) || child.namespaceURI !== NS || !elements.has(child.localName)) {
        child.remove();
        continue;
      }
      if (++count > 180000) throw new Error("Слишком много элементов карты");
      // Avoid materialising a DOM Attr node for each path attribute.
      for (const name of child.getAttributeNames()) {
        if (attributes.has(name)) continue;
        const value = child.getAttribute(name) ?? "";
        if (paint.has(name) && safeValue(value)) continue;
        if ((name === "href" || name === "xlink:href") && localRef.test(value)) continue;
        if (name === "style") child.setAttribute(name, declarations(value));
        else child.removeAttribute(name);
      }
      if (child.localName === "style") child.textContent = styles(child.textContent ?? "");
      else filter(child, depth + 1, inText || /^(text|tspan|title|desc)$/.test(child.localName));
    }
  };
  filter(root, 0);
  while (root.firstChild) svg.appendChild(root.firstChild);
  return svg;
}
