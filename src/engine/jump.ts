/** Resalto hidráulico por conservación de la fuerza específica (momenta). */
import { criticalDepth, flowState, FlowState } from './flow';
import { isBounded, Section } from './sections';
import { assertPositive, bracketUp, brent, HydraulicError } from './solvers';

export interface JumpLength {
  author: string;
  formula: string;
  L: number;
  /** true si la fórmula corresponde al tipo de sección; false = solo referencial */
  applies: boolean;
  /** Para qué secciones se estableció la fórmula */
  scope: string;
}

export interface JumpResult {
  y1: FlowState;
  y2: FlowState;
  yc: number;
  /** Altura del resalto y2 − y1 */
  height: number;
  /** Pérdida de energía E1 − E2 */
  dE: number;
  /** Eficiencia E2/E1 */
  efficiency: number;
  /** Pérdida relativa ΔE/E1 */
  relativeLoss: number;
  type: string;
  lengths: JumpLength[];
}

export function jumpType(F1: number): string {
  if (F1 <= 1) return 'No hay resalto (flujo no supercrítico)';
  if (F1 < 1.7) return 'Resalto ondular';
  if (F1 < 2.5) return 'Resalto débil';
  if (F1 < 4.5) return 'Resalto oscilante';
  if (F1 < 9) return 'Resalto estable (permanente)';
  return 'Resalto fuerte';
}

/** Coeficiente de Sieñchin para la longitud del resalto en canales trapezoidales. */
const SIENCHIN: [number, number][] = [
  [0, 5],
  [0.5, 7.9],
  [0.75, 9.2],
  [1, 10.6],
  [1.25, 12.6],
  [1.5, 15],
];

export function sienchinCoefficient(z: number): number | undefined {
  if (z < 0 || z > 1.5) return undefined;
  for (let i = 0; i < SIENCHIN.length - 1; i++) {
    const [z0, a0] = SIENCHIN[i];
    const [z1, a1] = SIENCHIN[i + 1];
    if (z <= z1) return a0 + ((a1 - a0) * (z - z0)) / (z1 - z0);
  }
  return undefined;
}

/** Tirante conjugado de y (si y < yc devuelve el mayor; si y > yc, el menor). */
export function conjugateDepth(section: Section, Q: number, y: number): number {
  const yc = criticalDepth(section, Q);
  const M0 = flowState(section, Q, y).M;
  const f = (x: number) => flowState(section, Q, x).M - M0;
  if (Math.abs(y - yc) < 1e-9) return yc;
  if (y < yc) {
    if (isBounded(section)) {
      const top = section.maxDepth * (1 - 1e-9);
      if (f(top) < 0) throw new HydraulicError(section.closed ? 'El conjugado mayor excede la altura del conducto (el resalto lo presuriza).' : 'El conjugado mayor desborda la sección.');
      return brent(f, yc, top);
    }
    const [lo, hi] = bracketUp(f, yc, Math.max(2 * yc, 2 * y));
    return brent(f, lo, hi);
  }
  return brent(f, 1e-9, yc);
}

/**
 * Longitudes empíricas del resalto. Se marcan como aplicables las establecidas para la forma
 * de la sección; las de canal rectangular se muestran como referencia en las demás formas.
 */
export function jumpLengths(section: Section, s1: FlowState, s2: FlowState): JumpLength[] {
  const y1 = s1.y;
  const y2 = s2.y;
  const F1 = s1.F;
  const h = y2 - y1;
  const kind = section.spec.kind;
  const rect = kind === 'rectangular';
  const RECT = 'canal rectangular';
  const out: JumpLength[] = [
    { author: 'Smetana', formula: 'L = 6 (y2 − y1)', L: 6 * h, applies: rect, scope: RECT },
    { author: 'Safranez', formula: 'L = 5.9 y1 F1', L: 5.9 * y1 * F1, applies: rect, scope: RECT },
    { author: 'Woycicki', formula: 'L = (y2 − y1)(8 − 0.05 y2/y1)', L: h * (8 - (0.05 * y2) / y1), applies: rect, scope: RECT },
    { author: 'Chertousov', formula: 'L = 10.3 y1 (F1 − 1)^0.81', L: 10.3 * y1 * Math.pow(Math.max(F1 - 1, 0), 0.81), applies: rect, scope: RECT },
  ];
  const Fm1 = Math.max(F1 - 1, 0);
  if (rect) out.push({ author: 'Silvester', formula: 'L = 9.75 y1 (F1 − 1)^1.01', L: 9.75 * y1 * Math.pow(Fm1, 1.01), applies: true, scope: RECT });
  if (kind === 'triangular') out.push({ author: 'Silvester', formula: 'L = 4.26 y1 (F1 − 1)^0.695', L: 4.26 * y1 * Math.pow(Fm1, 0.695), applies: true, scope: 'canal triangular' });
  if (kind === 'parabolica') out.push({ author: 'Silvester', formula: 'L = 11.7 y1 (F1 − 1)^0.832', L: 11.7 * y1 * Math.pow(Fm1, 0.832), applies: true, scope: 'canal parabólico' });
  if (kind === 'trapezoidal' || rect) {
    const spec = section.spec;
    const z = spec.kind === 'trapezoidal' ? (spec.z + (spec.z2 ?? spec.z)) / 2 : 0;
    const A = sienchinCoefficient(z);
    if (A !== undefined) {
      out.push({ author: 'Sieñchin', formula: `L = ${A.toFixed(2)} (y2 − y1)  (z = ${z.toFixed(2)})`, L: A * h, applies: true, scope: 'canal trapezoidal (0 ≤ z ≤ 1.5)' });
    }
  }
  if (kind === 'trapezoidal' && s1.T > 0) {
    out.push({
      author: 'Hsing',
      formula: 'L = 5 y2 [1 + 4 √((T2 − T1)/T1)]',
      L: 5 * y2 * (1 + 4 * Math.sqrt(Math.max(0, (s2.T - s1.T) / s1.T))),
      applies: true,
      scope: 'canal trapezoidal',
    });
  }
  // Primero las aplicables
  return out.sort((a, b) => Number(b.applies) - Number(a.applies));
}

export function solveJump(section: Section, Q: number, known: number, which: 'y1' | 'y2'): JumpResult {
  assertPositive('El caudal Q', Q);
  assertPositive('El tirante conocido', known);
  if (known >= section.maxDepth) throw new HydraulicError('El tirante supera la altura de la sección.');
  const yc = criticalDepth(section, Q);
  if (which === 'y1' && known >= yc) throw new HydraulicError(`y1 debe ser menor que el tirante crítico (yc = ${yc.toFixed(4)} m).`);
  if (which === 'y2' && known <= yc) throw new HydraulicError(`y2 debe ser mayor que el tirante crítico (yc = ${yc.toFixed(4)} m).`);
  const other = conjugateDepth(section, Q, known);
  const [a, b] = which === 'y1' ? [known, other] : [other, known];
  const s1 = flowState(section, Q, a);
  const s2 = flowState(section, Q, b);
  const h = b - a;
  const lengths = jumpLengths(section, s1, s2);
  return {
    y1: s1,
    y2: s2,
    yc,
    height: h,
    dE: s1.E - s2.E,
    efficiency: s2.E / s1.E,
    relativeLoss: (s1.E - s2.E) / s1.E,
    type: jumpType(s1.F),
    lengths,
  };
}
