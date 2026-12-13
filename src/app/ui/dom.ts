export type Child =
  | Node
  | string
  | number
  | null
  | undefined
  | false;

export type Props = Record<
  string,
  string | number | boolean | EventListener | Record<string, string> | undefined
>;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === "class") {
        node.className = String(value);
      } else if (key === "text") {
        node.textContent = String(value);
      } else if (key === "dataset" && typeof value === "object") {
        Object.assign(node.dataset, value);
      } else if (key.startsWith("on") && typeof value === "function") {
        node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
      } else if (
        (key === "value" || key === "checked" || key === "disabled") &&
        node instanceof HTMLInputElement
      ) {
        if (key === "value") node.value = String(value);
        else if (key === "checked") node.checked = Boolean(value);
        else node.disabled = Boolean(value);
      } else if (key === "value" && node instanceof HTMLSelectElement) {
        node.value = String(value);
      } else {
        node.setAttribute(key, String(value));
      }
    }
  }
  append(node, children);
  return node;
}

export function append(parent: Node, children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (child instanceof Node) parent.appendChild(child);
    else parent.appendChild(document.createTextNode(String(child)));
  }
}

export function clear(node: Node): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function button(
  label: string,
  onClick: () => void,
  className = "btn",
): HTMLButtonElement {
  return el("button", { class: className, type: "button", onclick: onClick }, label);
}

export function badge(label: string, className = "badge"): HTMLElement {
  return el("span", { class: className }, label);
}

export function labeled(label: string, control: HTMLElement, hint?: string): HTMLElement {
  return el(
    "label",
    { class: "field" },
    el("span", { class: "field-label" }, label),
    control,
    hint ? el("span", { class: "field-hint" }, hint) : null,
  );
}
