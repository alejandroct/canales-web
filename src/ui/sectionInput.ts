import { HydraulicError, SECTION_LABELS, SectionKind, SectionSpec } from '../engine';
import { FieldSet, h, NumFieldDef, select } from './dom';
import { getChoice, getStoredText, setStored } from './store';

export const SECTION_FIELDS: Record<SectionKind, NumFieldDef[]> = {
  rectangular: [{ key: 'b', label: 'Ancho de solera b', unit: 'm', value: 1 }],
  trapezoidal: [
    { key: 'b', label: 'Ancho de solera b', unit: 'm', value: 1 },
    { key: 'z', label: 'Talud izquierdo z1 (H:V)', value: 1.5 },
    { key: 'z2', label: 'Talud derecho z2 (H:V)', value: 1.5, hint: 'Use valores distintos para una sección asimétrica.' },
  ],
  triangular: [
    { key: 'z', label: 'Talud izquierdo z1 (H:V)', value: 1 },
    { key: 'z2', label: 'Talud derecho z2 (H:V)', value: 1, hint: 'Use valores distintos para una sección asimétrica (p. ej. cuneta).' },
  ],
  circular: [{ key: 'D', label: 'Diámetro D', unit: 'm', value: 1 }],
  parabolica: [{ key: 'k', label: 'Parámetro k', unit: 'm', value: 0.5, hint: 'Ecuación de la parábola: x² = 2·k·y' }],
  herradura: [{ key: 'D', label: 'Diámetro D', unit: 'm', value: 2, hint: 'Herradura estándar: bóveda r = D/2, paredes y solera r = D' }],
  baul: [
    { key: 'b', label: 'Ancho b (diámetro de la bóveda)', unit: 'm', value: 2 },
    { key: 'hw', label: 'Altura de paredes verticales hw', unit: 'm', value: 1, hint: 'Altura total = hw + b/2' },
  ],
  irregular: [],
};

const DEFAULT_POINTS = `0	103.0
4	101.5
8	100.2
10	99.6
13	99.8
16	100.5
22	101.2
26	103.1`;

/** Lee pares (x, cota) de un texto: uno por línea, separados por espacio, tabulador o punto y coma. */
export function parsePoints(text: string): [number, number][] {
  const out: [number, number][] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const t = line.trim();
    if (!t || t.startsWith('#')) return;
    let parts = t.split(/[\s;]+/).filter(Boolean);
    if (parts.length === 1 && t.includes(',')) parts = t.split(',');
    if (parts.length < 2) throw new HydraulicError(`Línea ${i + 1}: se esperaban dos valores (x y cota).`);
    const [x, z] = parts.slice(0, 2).map((p) => Number(p.replace(',', '.')));
    if (!Number.isFinite(x) || !Number.isFinite(z)) throw new HydraulicError(`Línea ${i + 1}: valores no numéricos.`);
    out.push([x, z]);
  });
  return out;
}

export class SectionInput {
  readonly el: HTMLElement;
  private kind: SectionKind;
  private fields: FieldSet;
  private exclude: string[] = [];
  private pointsBox: HTMLElement;
  private pointsArea: HTMLTextAreaElement;

  /**
   * @param storeKey prefijo para guardar en el navegador el tipo de sección, sus parámetros
   *                 y los puntos de la sección irregular (p. ej. "normal.sec").
   */
  constructor(kind: SectionKind = 'trapezoidal', private onKindChange?: (k: SectionKind) => void, storeKey?: string) {
    this.kind = storeKey ? getChoice(`${storeKey}.kind`, Object.keys(SECTION_LABELS) as SectionKind[], kind) : kind;
    kind = this.kind;
    this.fields = new FieldSet(this.defs(), 'Sección', storeKey);
    const sel = select<SectionKind>(
      'Tipo de sección',
      (Object.keys(SECTION_LABELS) as SectionKind[]).map((k) => [k, SECTION_LABELS[k]]),
      kind,
      (k) => {
        this.kind = k;
        this.fields.setFields(this.defs());
        this.fields.el.appendChild(this.pointsBox);
        this.pointsBox.hidden = k !== 'irregular';
        this.onKindChange?.(k);
      },
      storeKey ? `${storeKey}.kind` : undefined,
    );
    this.fields.el.insertBefore(sel.el, this.fields.el.children[1] ?? null);
    const id = `p-${Math.random().toString(36).slice(2, 9)}`;
    this.pointsArea = h('textarea', { id, rows: 9, spellcheck: false, class: 'points' }) as HTMLTextAreaElement;
    this.pointsArea.value = (storeKey && getStoredText(`${storeKey}.points`)) || DEFAULT_POINTS;
    if (storeKey) this.pointsArea.addEventListener('input', () => setStored(`${storeKey}.points`, this.pointsArea.value));
    this.pointsBox = h(
      'div',
      { class: 'field' },
      h('label', { for: id }, 'Puntos de la sección: x (m) y cota (m), uno por línea'),
      this.pointsArea,
      h('small', { class: 'hint' }, 'De la margen izquierda a la derecha. Puede pegar dos columnas desde Excel. El tirante se mide desde el punto más bajo.'),
    );
    this.pointsBox.hidden = kind !== 'irregular';
    this.fields.el.appendChild(this.pointsBox);
    this.el = h('div', {}, this.fields.el);
  }

  /** Oculta parámetros (cuando son la incógnita del cálculo de diseño). */
  setExcluded(keys: string[]): void {
    this.exclude = keys;
    this.fields.setFields(this.defs());
    this.fields.el.appendChild(this.pointsBox);
  }

  getKind(): SectionKind {
    return this.kind;
  }

  private defs(): NumFieldDef[] {
    return SECTION_FIELDS[this.kind].filter((d) => !this.exclude.includes(d.key));
  }

  /** Especificación de la sección; los parámetros excluidos valen `fallback`. */
  spec(fallback = 1): SectionSpec {
    const v = (k: string) => (this.fields.has(k) ? this.fields.get(k) : fallback);
    switch (this.kind) {
      case 'rectangular':
        return { kind: 'rectangular', b: v('b') };
      case 'trapezoidal':
        return { kind: 'trapezoidal', b: v('b'), z: v('z'), z2: v('z2') };
      case 'triangular':
        return { kind: 'triangular', z: v('z'), z2: v('z2') };
      case 'circular':
        return { kind: 'circular', D: v('D') };
      case 'parabolica':
        return { kind: 'parabolica', k: v('k') };
      case 'herradura':
        return { kind: 'herradura', D: v('D') };
      case 'baul':
        return { kind: 'baul', b: v('b'), hw: v('hw') };
      case 'irregular':
        return { kind: 'irregular', points: parsePoints(this.pointsArea.value) };
    }
  }
}
