// UI contract: every UI widget / chart is mounted the same way.
import type { Store } from '../state';
import type { Backend } from '../types';

export interface Ctx {
  store: Store;
  backend: Backend;
  /** Fly the map to a point (wired by main.ts to MapView.flyTo). */
  flyTo(lat: number, lon: number, zoom?: number): void;
}

export interface Component {
  destroy(): void;
}

export type Mount = (el: HTMLElement, ctx: Ctx) => Component;

/** Tiny DOM helper: h('div', {class: 'x'}, child...) */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number | boolean | undefined> = {},
  ...children: (Node | string | null | undefined)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c != null) el.append(c);
  return el;
}
