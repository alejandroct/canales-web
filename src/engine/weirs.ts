/** Vertederos y orificios. Cada estructura puede resolverse para Q (dada la carga) o para la carga (dado Q). */
import { assertNonNegative, assertPositive, bracketUp, brent, G, HydraulicError } from './solvers';

export type WeirKind =
  | 'rect-francis'
  | 'rect-general'
  | 'triangular'
  | 'cipolletti'
  | 'cresta-ancha'
  | 'orificio-circular'
  | 'orificio-rectangular';

export interface WeirParams {
  /** Longitud de cresta (m) */
  L?: number;
  /** Número de contracciones laterales (Francis) */
  contractions?: number;
  /** Coeficiente de descarga Cd o C según la fórmula */
  C?: number;
  /** Ángulo del vertedero triangular (grados) */
  angle?: number;
  /** Diámetro del orificio (m) */
  d?: number;
  /** Ancho y alto del orificio rectangular (m) */
  a?: number;
  h?: number;
}

export interface WeirDef {
  label: string;
  formula: string;
  headLabel: string;
  params: { key: keyof WeirParams; label: string; default: number; integer?: boolean }[];
  q: (H: number, p: Required<WeirParams>) => number;
}

export const WEIRS: Record<WeirKind, WeirDef> = {
  'rect-francis': {
    label: 'Vertedero rectangular de pared delgada (Francis)',
    formula: 'Q = 1.84 (L − 0.1·n·H) H^(3/2)',
    headLabel: 'Carga H sobre la cresta (m)',
    params: [
      { key: 'L', label: 'Longitud de cresta L (m)', default: 1 },
      { key: 'contractions', label: 'Contracciones laterales n (0, 1 o 2)', default: 2, integer: true },
    ],
    q: (H, p) => 1.84 * (p.L - 0.1 * p.contractions * H) * Math.pow(H, 1.5),
  },
  'rect-general': {
    label: 'Vertedero rectangular (fórmula general)',
    formula: 'Q = (2/3) Cd √(2g) L H^(3/2)',
    headLabel: 'Carga H sobre la cresta (m)',
    params: [
      { key: 'L', label: 'Longitud de cresta L (m)', default: 1 },
      { key: 'C', label: 'Coeficiente de descarga Cd', default: 0.62 },
    ],
    q: (H, p) => (2 / 3) * p.C * Math.sqrt(2 * G) * p.L * Math.pow(H, 1.5),
  },
  triangular: {
    label: 'Vertedero triangular de pared delgada',
    formula: 'Q = (8/15) Cd √(2g) tan(θ/2) H^(5/2)',
    headLabel: 'Carga H sobre el vértice (m)',
    params: [
      { key: 'angle', label: 'Ángulo θ (°)', default: 90 },
      { key: 'C', label: 'Coeficiente de descarga Cd', default: 0.59 },
    ],
    q: (H, p) => (8 / 15) * p.C * Math.sqrt(2 * G) * Math.tan(((p.angle / 2) * Math.PI) / 180) * Math.pow(H, 2.5),
  },
  cipolletti: {
    label: 'Vertedero trapezoidal Cipolletti (taludes 1:4)',
    formula: 'Q = 1.859 L H^(3/2)',
    headLabel: 'Carga H sobre la cresta (m)',
    params: [{ key: 'L', label: 'Longitud de cresta L (m)', default: 1 }],
    q: (H, p) => 1.859 * p.L * Math.pow(H, 1.5),
  },
  'cresta-ancha': {
    label: 'Vertedero de cresta ancha / perfil Creager',
    formula: 'Q = C L H^(3/2)',
    headLabel: 'Carga H sobre la cresta (m)',
    params: [
      { key: 'L', label: 'Longitud de cresta L (m)', default: 1 },
      { key: 'C', label: 'Coeficiente C (1.45–1.71 cresta ancha; ≈2.2 Creager)', default: 1.71 },
    ],
    q: (H, p) => p.C * p.L * Math.pow(H, 1.5),
  },
  'orificio-circular': {
    label: 'Orificio circular',
    formula: 'Q = Cd (π d²/4) √(2 g h)',
    headLabel: 'Carga h sobre el centro del orificio o desnivel si es sumergido (m)',
    params: [
      { key: 'd', label: 'Diámetro d (m)', default: 0.2 },
      { key: 'C', label: 'Coeficiente de descarga Cd', default: 0.6 },
    ],
    q: (H, p) => p.C * ((Math.PI * p.d * p.d) / 4) * Math.sqrt(2 * G * H),
  },
  'orificio-rectangular': {
    label: 'Orificio rectangular',
    formula: 'Q = Cd (a·h) √(2 g H)',
    headLabel: 'Carga H sobre el centro del orificio o desnivel si es sumergido (m)',
    params: [
      { key: 'a', label: 'Ancho a (m)', default: 0.3 },
      { key: 'h', label: 'Alto h (m)', default: 0.2 },
      { key: 'C', label: 'Coeficiente de descarga Cd', default: 0.6 },
    ],
    q: (H, p) => p.C * p.a * p.h * Math.sqrt(2 * G * H),
  },
};

export interface WeirResult {
  Q: number;
  H: number;
}

function fill(def: WeirDef, p: WeirParams): Required<WeirParams> {
  const out: Required<WeirParams> = { L: 0, contractions: 0, C: 0, angle: 0, d: 0, a: 0, h: 0 };
  for (const prm of def.params) {
    const v = p[prm.key] ?? prm.default;
    if (prm.key === 'contractions') {
      if (![0, 1, 2].includes(v)) throw new HydraulicError('Las contracciones deben ser 0, 1 o 2.');
    } else if (prm.key === 'angle') {
      if (!(v > 0 && v < 180)) throw new HydraulicError('El ángulo debe estar entre 0° y 180°.');
    } else {
      assertPositive(prm.label, v);
    }
    out[prm.key] = v;
  }
  return out;
}

export function weirFlow(kind: WeirKind, H: number, params: WeirParams): WeirResult {
  const def = WEIRS[kind];
  assertNonNegative('La carga', H);
  const p = fill(def, params);
  const Q = def.q(H, p);
  if (Q < 0) throw new HydraulicError('Carga demasiado alta para la longitud de cresta (contracciones).');
  return { Q, H };
}

export function weirHead(kind: WeirKind, Q: number, params: WeirParams): WeirResult {
  const def = WEIRS[kind];
  assertPositive('El caudal Q', Q);
  const p = fill(def, params);
  const f = (H: number) => def.q(H, p) - Q;
  let hiLimit = 1e4;
  if (kind === 'rect-francis' && p.contractions > 0) {
    // Q(H) crece hasta H = 0.6·L/(0.1·n): buscar solo en la rama creciente.
    hiLimit = (0.6 * p.L) / (0.1 * p.contractions);
    if (f(hiLimit) < 0) throw new HydraulicError('El caudal excede lo que admite la fórmula de Francis para esa longitud de cresta.');
    return { Q, H: brent(f, 0, hiLimit) };
  }
  const [a, b] = bracketUp(f, 0, 1, hiLimit);
  return { Q, H: brent(f, a, b) };
}
