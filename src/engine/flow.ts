/** Tirante normal, tirante crítico y propiedades del flujo para una sección dada. */
import { isBounded, Section } from './sections';
import { assertPositive, bracketUp, brent, G, goldenMax, HydraulicError } from './solvers';

export type Regime = 'Subcrítico' | 'Crítico' | 'Supercrítico';

export interface FlowState {
  y: number;
  A: number;
  P: number;
  R: number;
  T: number;
  /** Tirante hidráulico A/T */
  D: number;
  V: number;
  /** Número de Froude */
  F: number;
  /** Energía específica y + V²/2g */
  E: number;
  /** Fuerza específica (momenta) A·ȳ + Q²/(gA) */
  M: number;
  regime: Regime;
  /** Pendiente de fricción (Manning), si se conoce n */
  Sf?: number;
}

export function regimeOf(F: number): Regime {
  if (Math.abs(F - 1) < 1e-3) return 'Crítico';
  return F < 1 ? 'Subcrítico' : 'Supercrítico';
}

export function flowState(section: Section, Q: number, y: number, n?: number): FlowState {
  const g = section.geometry(y);
  const R = g.P > 0 ? g.A / g.P : 0;
  const V = g.A > 0 ? Q / g.A : Infinity;
  const D = g.T > 0 ? g.A / g.T : Infinity;
  const F = D === Infinity ? 0 : V / Math.sqrt(G * D);
  const st: FlowState = {
    y,
    A: g.A,
    P: g.P,
    R,
    T: g.T,
    D,
    V,
    F,
    E: y + (V * V) / (2 * G),
    M: g.Ay + (Q * Q) / (G * g.A),
    regime: regimeOf(F),
  };
  if (n !== undefined) st.Sf = frictionSlope(section, Q, y, n);
  return st;
}

/** Factor de conducción geométrico A·R^(2/3). */
export function conveyanceFactor(section: Section, y: number): number {
  const g = section.geometry(y);
  if (g.A <= 0 || g.P <= 0) return 0;
  return g.A * Math.pow(g.A / g.P, 2 / 3);
}

export function frictionSlope(section: Section, Q: number, y: number, n: number): number {
  const k = conveyanceFactor(section, y);
  return Math.pow((Q * n) / k, 2);
}

/** Caudal por Manning para un tirante dado. */
export function manningQ(section: Section, y: number, n: number, S: number): number {
  return (conveyanceFactor(section, y) * Math.sqrt(S)) / n;
}

/** Tirante para el que una sección cerrada conduce el caudal máximo. */
export function maxConveyanceDepth(section: Section): { y: number; k: number } {
  const D = section.maxDepth;
  const r = goldenMax((y) => conveyanceFactor(section, y), 0.5 * D, D);
  return { y: r.x, k: r.fx };
}

export function normalDepth(section: Section, Q: number, n: number, S: number): number {
  assertPositive('El caudal Q', Q);
  assertPositive('La rugosidad n', n);
  assertPositive('La pendiente S', S);
  const target = (Q * n) / Math.sqrt(S);
  const f = (y: number) => conveyanceFactor(section, y) - target;
  if (section.closed) {
    const m = maxConveyanceDepth(section);
    if (m.k < target) {
      const qmax = (m.k * Math.sqrt(S)) / n;
      throw new HydraulicError(
        `El caudal excede la capacidad máxima del conducto (Qmáx = ${qmax.toFixed(4)} m³/s a y = ${m.y.toFixed(4)} m).`,
      );
    }
    return brent(f, 1e-9, m.y);
  }
  if (isBounded(section)) {
    if (f(section.maxDepth) < 0) throw new HydraulicError(`El caudal desborda la sección (tirante máximo ${section.maxDepth.toFixed(3)} m).`);
    return brent(f, 1e-9, section.maxDepth);
  }
  const [lo, hi] = bracketUp(f, 1e-9, 1);
  return brent(f, lo, hi);
}

export function criticalDepth(section: Section, Q: number): number {
  assertPositive('El caudal Q', Q);
  const f = (y: number) => {
    const g = section.geometry(y);
    return (g.A * g.A * g.A) / g.T - (Q * Q) / G;
  };
  if (isBounded(section)) {
    const top = section.maxDepth * (1 - 1e-7);
    if (f(top) < 0) throw new HydraulicError(section.closed ? 'No existe tirante crítico dentro del conducto para ese caudal.' : 'El tirante crítico desborda la sección.');
    return brent(f, 1e-9, top);
  }
  const [lo, hi] = bracketUp(f, 1e-9, 1);
  return brent(f, lo, hi);
}

/** Pendiente crítica: pendiente que hace al tirante normal igual al crítico. */
export function criticalSlope(section: Section, Q: number, n: number): number {
  const yc = criticalDepth(section, Q);
  return frictionSlope(section, Q, yc, n);
}

export interface NormalResult {
  normal: FlowState;
  yc: number;
  Sc: number;
  /** Para conductos: relación y/D */
  fill?: number;
}

export function solveNormal(section: Section, Q: number, n: number, S: number): NormalResult {
  const yn = normalDepth(section, Q, n, S);
  const yc = criticalDepth(section, Q);
  return {
    normal: flowState(section, Q, yn, n),
    yc,
    Sc: frictionSlope(section, Q, yc, n),
    fill: section.closed ? yn / section.maxDepth : undefined,
  };
}

export interface CriticalResult {
  critical: FlowState;
  /** Pendiente crítica (si se dio n) */
  Sc?: number;
  /** Energía específica mínima */
  Emin: number;
}

export function solveCritical(section: Section, Q: number, n?: number): CriticalResult {
  const yc = criticalDepth(section, Q);
  const st = flowState(section, Q, yc, n);
  return { critical: st, Sc: n ? frictionSlope(section, Q, yc, n) : undefined, Emin: st.E };
}
