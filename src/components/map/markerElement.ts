export function domEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
/**
 * Marker root for MapLibre. MapLibre positions it via `transform`, so it must not carry
 * transitions or transforms of its own; the visible pin is the inner element.
 */
export function markerElement(pinClassName: string): HTMLDivElement {
  const el = document.createElement('div');
  const pin = document.createElement('div');
  pin.className = pinClassName;
  el.appendChild(pin);
  return el;
}
