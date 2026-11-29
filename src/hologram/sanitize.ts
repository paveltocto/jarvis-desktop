/**
 * Cleans HTML written by the model before it is shown. The frame it goes into
 * has no scripts and no network (`sandbox` and CSP); this is a second layer
 * that keeps only elements which cannot load or navigate anywhere, such as
 * by a link, a refresh tag or a DNS hint. Anything not listed is dropped.
 */

const HTML_ELEMENTS =
  "abbr article aside b blockquote br caption cite code col colgroup dd del details dfn div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hr i img ins kbd li main mark meter nav ol p pre progress q s samp section small span strong sub summary sup table tbody td tfoot th thead time tr u ul var wbr";
/** Drawing only: no `use`, `image`, `foreignObject` or animation. */
const SVG_ELEMENTS =
  "svg g path rect circle ellipse line polyline polygon text tspan title desc defs linearGradient radialGradient stop";
const ATTRIBUTES =
  "alt aria-hidden aria-label class colspan cx cy d dir dx dy fill fill-opacity font-family font-size font-weight gradientTransform gradientUnits height id lang max min offset open opacity points preserveAspectRatio r role rowspan rx ry scope span start stop-color stop-opacity stroke stroke-dasharray stroke-linecap stroke-linejoin stroke-width style text-anchor title transform value viewBox width x x1 x2 y y1 y2";

const allowedElements = new Set(`${HTML_ELEMENTS} ${SVG_ELEMENTS}`.split(" "));
const allowedAttributes = new Set(ATTRIBUTES.split(" "));

const FRAME_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:";
const BASE_STYLE =
  "body{margin:16px;background:#0a0e14;color:#f0f6fc;font:14px/1.5 -apple-system,'Segoe UI',sans-serif;overflow-wrap:anywhere}table{border-collapse:collapse}td,th{border:1px solid #2a3a4d;padding:4px 10px;text-align:left}img,svg{max-width:100%}";

/** The only source an image may have. */
function isEmbeddedImage(value: string): boolean {
  return /^data:image\/(png|jpeg|gif|webp|svg\+xml)[;,]/i.test(value.trim());
}

function cleanChildren(parent: Element): void {
  for (const child of [...parent.children]) clean(child);
}

function clean(element: Element): void {
  // A link keeps its text and loses everything else.
  if (element.localName === "a") {
    const text = element.ownerDocument.createElement("span");
    text.append(...element.childNodes);
    element.replaceWith(text);
    cleanChildren(text);
    return;
  }
  if (element.localName === "style") return;
  if (!allowedElements.has(element.localName)) {
    element.remove();
    return;
  }
  for (const { name, value } of [...element.attributes]) {
    const image = name === "src" && element.localName === "img" && isEmbeddedImage(value);
    if (!image && !allowedAttributes.has(name)) element.removeAttribute(name);
  }
  cleanChildren(element);
}

/** The whole document for the sandboxed frame. */
export function frameDocument(html: string): string {
  // Parsing this way runs nothing and loads nothing.
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const headStyles = [...parsed.head.querySelectorAll("style")].map((style) => style.outerHTML);
  cleanChildren(parsed.body);
  return [
    "<!doctype html><html><head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}">`,
    `<style>${BASE_STYLE}</style>`,
    ...headStyles,
    "</head><body>",
    parsed.body.innerHTML,
    "</body></html>",
  ].join("");
}
