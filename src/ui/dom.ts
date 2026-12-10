/** Utilidades DOM mínimas (sin framework). */
import { getStoredText, setStored } from './store';

type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, string | number | boolean | EventListener | undefined>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = String(v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  append(el, children);
  return el;
}

export function append(el: Node, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg';
export function s(tag: string, attrs: Record<string, string | number | undefined> = {}, ...children: (Node | string)[]): SVGElement {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined) el.setAttribute(k, String(v));
  for (const c of children) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  return el;
}

/** Formato numérico al estilo de HCanales: 4 decimales; más cifras para valores pequeños. */
export function fmt(v: number | undefined, digits = 4): string {
  if (v === undefined || Number.isNaN(v)) return '—';
  if (!Number.isFinite(v)) return '∞';
  const a = Math.abs(v);
  if (a !== 0 && a < 0.01) return v.toFixed(Math.max(digits, 6));
  return v.toFixed(digits);
}

// ---------------------------------------------------------------------------
// Campos de formulario
// ---------------------------------------------------------------------------

export interface NumFieldDef {
  key: string;
  label: string;
  value: number;
  unit?: string;
  step?: number;
  hint?: string;
}

export class FieldSet {
  readonly el: HTMLElement;
  private inputs = new Map<string, HTMLInputElement>();
  private listeners: (() => void)[] = [];

  /**
   * @param storeKey prefijo para guardar los valores en el navegador (p. ej. "normal.data");
   *                 sin él, los valores no se guardan.
   */
  constructor(defs: NumFieldDef[], legend?: string, private storeKey?: string) {
    this.el = h('fieldset', { class: 'fields' }, legend ? h('legend', {}, legend) : null);
    this.setFields(defs);
  }

  /** Cambia los campos. Si cambia `storeKey`, los valores no se arrastran del grupo anterior. */
  setFields(defs: NumFieldDef[], storeKey?: string): void {
    const keep = new Map<string, string>();
    if (storeKey !== undefined && storeKey !== this.storeKey) this.storeKey = storeKey;
    else for (const [k, inp] of this.inputs) keep.set(k, inp.value);
    for (const row of Array.from(this.el.querySelectorAll('.num-field'))) row.remove();
    this.inputs.clear();
    for (const d of defs) {
      const id = `f-${Math.random().toString(36).slice(2, 9)}`;
      const inp = h('input', {
        id,
        type: 'number',
        inputmode: 'decimal',
        step: d.step ?? 'any',
        value: keep.get(d.key) ?? (this.storeKey ? getStoredText(`${this.storeKey}.${d.key}`) : undefined) ?? String(d.value),
        oninput: () => {
          if (this.storeKey) setStored(`${this.storeKey}.${d.key}`, inp.value);
          this.emit();
        },
      });
      this.inputs.set(d.key, inp);
      this.el.appendChild(
        h(
          'div',
          { class: 'field num-field' },
          h('label', { for: id }, d.label, d.unit ? h('span', { class: 'unit' }, ` (${d.unit})`) : null),
          inp,
          d.hint ? h('small', { class: 'hint' }, d.hint) : null,
        ),
      );
    }
  }

  get(key: string): number {
    const inp = this.inputs.get(key);
    if (!inp) throw new Error(`Campo desconocido: ${key}`);
    const v = inp.value.trim().replace(',', '.');
    return v === '' ? NaN : Number(v);
  }

  /** Escribe un valor en un campo (y lo guarda). */
  setValue(key: string, value: string): void {
    const inp = this.inputs.get(key);
    if (!inp) return;
    inp.value = value;
    if (this.storeKey) setStored(`${this.storeKey}.${key}`, value);
  }

  has(key: string): boolean {
    return this.inputs.has(key);
  }

  onChange(cb: () => void): void {
    this.listeners.push(cb);
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}

export function select<T extends string>(
  label: string,
  options: [T, string][],
  value: T,
  onChange: (v: T) => void,
  /** Clave para guardar la opción elegida en el navegador. */
  storeKey?: string,
): { el: HTMLElement; get: () => T } {
  const id = `s-${Math.random().toString(36).slice(2, 9)}`;
  const sel = h(
    'select',
    {
      id,
      onchange: () => {
        if (storeKey) setStored(storeKey, sel.value);
        onChange(sel.value as T);
      },
    },
    ...options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)),
  );
  return { el: h('div', { class: 'field' }, h('label', { for: id }, label), sel), get: () => sel.value as T };
}

// ---------------------------------------------------------------------------
// Resultados
// ---------------------------------------------------------------------------

export type Row = [label: string, value: string, unit?: string];

export function kvTable(rows: Row[], caption?: string): HTMLElement {
  return h(
    'table',
    { class: 'kv' },
    caption ? h('caption', {}, caption) : null,
    h(
      'tbody',
      {},
      ...rows.map(([l, v, u]) => h('tr', {}, h('th', { scope: 'row' }, l), h('td', { class: 'num' }, v), h('td', { class: 'unit' }, u ?? ''))),
    ),
  );
}

export function dataTable(head: string[], rows: string[][], caption?: string): HTMLElement {
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      { class: 'data' },
      caption ? h('caption', {}, caption) : null,
      h('thead', {}, h('tr', {}, ...head.map((c) => h('th', { scope: 'col' }, c)))),
      h('tbody', {}, ...rows.map((r) => h('tr', {}, ...r.map((c) => h('td', { class: 'num' }, c))))),
    ),
  );
}

export function errorBox(msg: string): HTMLElement {
  return h('div', { class: 'error', role: 'alert' }, '⚠ ', msg);
}

export function noteBox(msg: string): HTMLElement {
  return h('div', { class: 'note' }, msg);
}

/** Módulo de cálculo: formulario a la izquierda, resultados a la derecha, recálculo en vivo. */
export interface Module {
  id: string;
  title: string;
  short: string;
  el: HTMLElement;
}

export function moduleLayout(
  title: string,
  description: string,
  form: Child[],
  compute: (out: HTMLElement) => void,
): { el: HTMLElement; refresh: () => void } {
  const out = h('div', { class: 'results', 'aria-live': 'polite' });
  const refresh = () => {
    out.replaceChildren();
    try {
      compute(out);
    } catch (e) {
      out.replaceChildren(errorBox(e instanceof Error ? e.message : String(e)));
    }
  };
  let t: number | undefined;
  const schedule = () => {
    clearTimeout(t);
    t = window.setTimeout(refresh, 120);
  };
  const formEl = h('form', { class: 'inputs', onsubmit: (ev: Event) => ev.preventDefault(), oninput: schedule, onchange: schedule }, ...form);
  const el = h('section', { class: 'module' }, h('header', {}, h('h2', {}, title), h('p', { class: 'desc' }, description)), h('div', { class: 'grid' }, formEl, out));
  return { el, refresh };
}
