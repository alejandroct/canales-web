/**
 * Cálculo de otros parámetros de diseño a partir de la ecuación de Manning,
 * y secciones de máxima eficiencia hidráulica / mínima infiltración.
 */
import { conveyanceFactor, flowState, FlowState, criticalDepth } from './flow';
import { makeSection, SectionSpec } from './sections';
import { assertNonNegative, assertPositive, bracketUp, brent, HydraulicError } from './solvers';

export type DesignUnknown = 'Q' | 'S' | 'n' | 'b' | 'z' | 'D' | 'k';

export const DESIGN_UNKNOWN_LABELS: Record<DesignUnknown, string> = {
  Q: 'Caudal Q',
  S: 'Pendiente S',
  n: 'Rugosidad n',
  b: 'Ancho de solera b',
  z: 'Talud z (simétrico)',
  D: 'Diámetro D',
  k: 'Parámetro de la parábola k',
};

/** Incógnitas posibles según el tipo de sección. */
export function unknownsFor(kind: SectionSpec['kind']): DesignUnknown[] {
  const base: DesignUnknown[] = ['Q', 'S', 'n'];
  switch (kind) {
    case 'rectangular':
      return [...base, 'b'];
    case 'trapezoidal':
      return [...base, 'b', 'z'];
    case 'triangular':
      return [...base, 'z'];
    case 'circular':
    case 'herradura':
      return [...base, 'D'];
    case 'parabolica':
      return [...base, 'k'];
    case 'baul':
      return [...base, 'b'];
    case 'irregular':
      return base;
  }
}

export interface DesignInput {
  spec: SectionSpec;
  unknown: DesignUnknown;
  y: number;
  Q: number;
  n: number;
  S: number;
}

export interface DesignResult {
  unknown: DesignUnknown;
  value: number;
  spec: SectionSpec;
  Q: number;
  n: number;
  S: number;
  state: FlowState;
  yc: number;
}

function withParam(spec: SectionSpec, key: DesignUnknown, v: number): SectionSpec {
  // Si se busca el talud, se asume sección simétrica (z1 = z2).
  if (key === 'z') return { ...spec, z: v, z2: v } as SectionSpec;
  return { ...spec, [key]: v } as SectionSpec;
}

export function solveDesign(inp: DesignInput): DesignResult {
  const { unknown, y } = inp;
  let { spec, Q, n, S } = inp;
  assertPositive('El tirante y', y);
  if (unknown !== 'Q') assertPositive('El caudal Q', Q);
  if (unknown !== 'n') assertPositive('La rugosidad n', n);
  if (unknown !== 'S') assertPositive('La pendiente S', S);
  let value: number;

  if (unknown === 'Q' || unknown === 'S' || unknown === 'n') {
    const section = makeSection(spec);
    if (y >= section.maxDepth) throw new HydraulicError('El tirante debe ser menor que la altura de la sección.');
    const K = conveyanceFactor(section, y);
    if (unknown === 'Q') value = Q = (K * Math.sqrt(S)) / n;
    else if (unknown === 'S') value = S = Math.pow((Q * n) / K, 2);
    else value = n = (K * Math.sqrt(S)) / Q;
  } else {
    const target = (Q * n) / Math.sqrt(S);
    const f = (v: number) => conveyanceFactor(makeSection(withParam(spec, unknown, v)), y) - target;
    if (unknown === 'D') {
      const lo = y * (1 + 1e-9);
      const [a, b] = bracketUp(f, lo, 2 * y);
      value = brent(f, a, b);
    } else {
      // b, z, k: el factor de conducción crece con el parámetro.
      const lo = 1e-9;
      if (f(lo) > 0) {
        throw new HydraulicError(`Con ${DESIGN_UNKNOWN_LABELS[unknown]} ≈ 0 la sección ya conduce más que Q: revise los datos.`);
      }
      const [a, b] = bracketUp(f, lo, 1);
      value = brent(f, a, b);
    }
    spec = withParam(spec, unknown, value);
  }
  const section = makeSection(spec);
  return { unknown, value, spec, Q, n, S, state: flowState(section, Q, y, n), yc: criticalDepth(section, Q) };
}

// ---------------------------------------------------------------------------

export type EfficiencyCriterion = 'meh' | 'mi' | 'intermedio';

export const EFFICIENCY_LABELS: Record<EfficiencyCriterion, string> = {
  meh: 'Máxima eficiencia hidráulica: b/y = 2(√(1+z²) − z)',
  mi: 'Mínima infiltración: b/y = 4(√(1+z²) − z)',
  intermedio: 'Intermedia (promedio): b/y = 3(√(1+z²) − z)',
};

export function efficiencyRatio(z: number, c: EfficiencyCriterion): number {
  const base = Math.sqrt(1 + z * z) - z;
  return (c === 'meh' ? 2 : c === 'mi' ? 4 : 3) * base;
}

export interface EfficiencyResult {
  criterion: EfficiencyCriterion;
  ratio: number;
  b: number;
  y: number;
  z: number;
  state: FlowState;
  yc: number;
}

export function solveEfficientSection(Q: number, n: number, S: number, z: number, criterion: EfficiencyCriterion): EfficiencyResult {
  assertPositive('El caudal Q', Q);
  assertPositive('La rugosidad n', n);
  assertPositive('La pendiente S', S);
  assertNonNegative('El talud z', z);
  const m = efficiencyRatio(z, criterion);
  const target = (Q * n) / Math.sqrt(S);
  const sec = (y: number) => makeSection(z === 0 ? { kind: 'rectangular', b: m * y } : { kind: 'trapezoidal', b: m * y, z });
  const f = (y: number) => conveyanceFactor(sec(y), y) - target;
  const [a, b] = bracketUp(f, 1e-6, 1);
  const y = brent(f, a, b);
  const s = sec(y);
  return { criterion, ratio: m, b: m * y, y, z, state: flowState(s, Q, y, n), yc: criticalDepth(s, Q) };
}
