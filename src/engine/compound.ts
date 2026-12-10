/**
 * Canales con rugosidad compuesta (n distinto en solera y taludes) y
 * secciones compuestas (cauce principal + llanuras de inundación).
 */
import { regimeOf, Regime } from './flow';
import { assertNonNegative, assertPositive, bracketUp, brent, G, HydraulicError } from './solvers';

// ---------------------------------------------------------------------------
// Rugosidad compuesta en canal trapezoidal
// ---------------------------------------------------------------------------

export type CompositeMethod = 'horton-einstein' | 'pavlovskii';

export const COMPOSITE_METHOD_LABELS: Record<CompositeMethod, string> = {
  'horton-einstein': 'Horton – Einstein: n = [Σ Pᵢ nᵢ^1.5 / P]^(2/3)',
  pavlovskii: 'Pavlovskii – Einstein – Banks: n = [Σ Pᵢ nᵢ² / P]^(1/2)',
};

export interface CompositeRoughnessInput {
  Q: number;
  S: number;
  b: number;
  /** Talud izquierdo y derecho */
  z1: number;
  z2: number;
  /** Rugosidad de solera, talud izquierdo, talud derecho */
  nb: number;
  n1: number;
  n2: number;
  method: CompositeMethod;
}

export interface CompositeRoughnessResult {
  y: number;
  A: number;
  P: number;
  R: number;
  T: number;
  V: number;
  F: number;
  E: number;
  regime: Regime;
  nEq: number;
  parts: { name: string; P: number; n: number }[];
}

function compositeAt(inp: CompositeRoughnessInput, y: number) {
  const { b, z1, z2, nb, n1, n2 } = inp;
  const P1 = y * Math.sqrt(1 + z1 * z1);
  const P2 = y * Math.sqrt(1 + z2 * z2);
  const P = b + P1 + P2;
  const A = b * y + ((z1 + z2) * y * y) / 2;
  const T = b + (z1 + z2) * y;
  const parts = [
    { name: 'Solera', P: b, n: nb },
    { name: 'Talud izquierdo', P: P1, n: n1 },
    { name: 'Talud derecho', P: P2, n: n2 },
  ];
  const nEq =
    inp.method === 'horton-einstein'
      ? Math.pow(parts.reduce((s, p) => s + p.P * Math.pow(p.n, 1.5), 0) / P, 2 / 3)
      : Math.sqrt(parts.reduce((s, p) => s + p.P * p.n * p.n, 0) / P);
  return { A, P, T, nEq, parts };
}

export function solveCompositeRoughness(inp: CompositeRoughnessInput): CompositeRoughnessResult {
  assertPositive('El caudal Q', inp.Q);
  assertPositive('La pendiente S', inp.S);
  assertNonNegative('El ancho b', inp.b);
  assertNonNegative('El talud izquierdo', inp.z1);
  assertNonNegative('El talud derecho', inp.z2);
  assertPositive('n de solera', inp.nb);
  assertPositive('n del talud izquierdo', inp.n1);
  assertPositive('n del talud derecho', inp.n2);
  if (inp.b === 0 && inp.z1 + inp.z2 === 0) throw new HydraulicError('La sección no tiene ancho.');
  const f = (y: number) => {
    const c = compositeAt(inp, y);
    return (c.A * Math.pow(c.A / c.P, 2 / 3) * Math.sqrt(inp.S)) / c.nEq - inp.Q;
  };
  const [lo, hi] = bracketUp(f, 1e-9, 1);
  const y = brent(f, lo, hi);
  const c = compositeAt(inp, y);
  const V = inp.Q / c.A;
  const F = V / Math.sqrt((G * c.A) / c.T);
  return {
    y,
    A: c.A,
    P: c.P,
    R: c.A / c.P,
    T: c.T,
    V,
    F,
    E: y + (V * V) / (2 * G),
    regime: regimeOf(F),
    nEq: c.nEq,
    parts: c.parts,
  };
}

// ---------------------------------------------------------------------------
// Sección compuesta: cauce principal trapezoidal + bermas (llanuras) laterales
// ---------------------------------------------------------------------------

export interface Floodplain {
  /** Ancho de la berma (m); 0 = sin berma */
  width: number;
  /** Talud exterior de la berma */
  z: number;
  n: number;
}

export interface CompoundInput {
  Q: number;
  S: number;
  /** Cauce principal */
  b: number;
  z: number;
  /** Profundidad del cauce principal hasta las bermas */
  h: number;
  n: number;
  left: Floodplain;
  right: Floodplain;
}

export interface Subsection {
  name: string;
  A: number;
  P: number;
  R: number;
  n: number;
  Q: number;
  V: number;
}

export interface CompoundResult {
  y: number;
  A: number;
  T: number;
  V: number;
  /** Coeficiente de Coriolis */
  alpha: number;
  /** Coeficiente de Boussinesq */
  beta: number;
  E: number;
  /** Froude de sección compuesta (Blalock y Sturm) */
  F: number;
  subsections: Subsection[];
  /** Tirantes críticos (mínimos de energía específica) */
  criticalDepths: number[];
}

function compoundAt(inp: CompoundInput, y: number) {
  const { b, z, h } = inp;
  const k = Math.sqrt(1 + z * z);
  const subs: Omit<Subsection, 'Q' | 'V'>[] = [];
  let T: number;
  if (y <= h) {
    const A = b * y + z * y * y;
    const P = b + 2 * y * k;
    subs.push({ name: 'Cauce principal', A, P, R: A / P, n: inp.n });
    T = b + 2 * z * y;
  } else {
    const d = y - h;
    const Tb = b + 2 * z * h;
    const A = b * h + z * h * h + Tb * d;
    const P = b + 2 * h * k;
    subs.push({ name: 'Cauce principal', A, P, R: A / P, n: inp.n });
    T = Tb;
    for (const [name, fp] of [
      ['Berma izquierda', inp.left],
      ['Berma derecha', inp.right],
    ] as const) {
      if (fp.width <= 0) {
        // Sin berma: el cauce continúa con su talud; se suma al principal.
        const extraA = (z * d * d) / 2;
        const extraP = d * k;
        subs[0].A += extraA;
        subs[0].P += extraP;
        subs[0].R = subs[0].A / subs[0].P;
        T += z * d;
        continue;
      }
      const Af = fp.width * d + (fp.z * d * d) / 2;
      const Pf = fp.width + d * Math.sqrt(1 + fp.z * fp.z);
      subs.push({ name, A: Af, P: Pf, R: Af / Pf, n: fp.n });
      T += fp.width + fp.z * d;
    }
  }
  return { subs, T };
}

export function solveCompound(inp: CompoundInput): CompoundResult {
  assertPositive('El caudal Q', inp.Q);
  assertPositive('La pendiente S', inp.S);
  assertNonNegative('El ancho b', inp.b);
  assertNonNegative('El talud z', inp.z);
  assertPositive('La profundidad del cauce h', inp.h);
  assertPositive('n del cauce', inp.n);
  for (const fp of [inp.left, inp.right]) {
    assertNonNegative('El ancho de berma', fp.width);
    assertNonNegative('El talud de berma', fp.z);
    if (fp.width > 0) assertPositive('n de la berma', fp.n);
  }
  const sqS = Math.sqrt(inp.S);
  const qOf = (y: number) =>
    compoundAt(inp, y).subs.reduce((s, p) => s + (p.A * Math.pow(p.R, 2 / 3) * sqS) / p.n, 0);
  const f = (y: number) => qOf(y) - inp.Q;
  const [lo, hi] = bracketUp(f, 1e-9, Math.max(inp.h, 0.5));
  const y = brent(f, lo, hi);
  const { subs, T } = compoundAt(inp, y);
  const subsections: Subsection[] = subs.map((p) => {
    const Q = (p.A * Math.pow(p.R, 2 / 3) * sqS) / p.n;
    return { ...p, Q, V: Q / p.A };
  });
  const A = subsections.reduce((s, p) => s + p.A, 0);
  const V = inp.Q / A;
  const alpha = subsections.reduce((s, p) => s + p.V ** 3 * p.A, 0) / (V ** 3 * A);
  const beta = subsections.reduce((s, p) => s + p.V ** 2 * p.A, 0) / (V ** 2 * A);
  const F = compoundFroude(inp, y);
  return { y, A, T, V, alpha, beta, E: y + (alpha * V * V) / (2 * G), F, subsections, criticalDepths: compoundCriticalDepths(inp, Math.max(3 * inp.h, 2 * y)) };
}

/** Energía específica de la sección compuesta, E = y + α Q²/(2 g A²), con α de las subsecciones. */
export function compoundEnergy(inp: CompoundInput, y: number): number {
  const { subs } = compoundAt(inp, y);
  let A = 0;
  let K = 0;
  let K3A2 = 0;
  for (const p of subs) {
    const k = (p.A * Math.pow(p.R, 2 / 3)) / p.n;
    A += p.A;
    K += k;
    K3A2 += (k * k * k) / (p.A * p.A);
  }
  const alpha = (K3A2 * A * A) / (K * K * K);
  return y + (alpha * inp.Q * inp.Q) / (2 * G * A * A);
}

/**
 * Froude de sección compuesta (Blalock y Sturm): dE/dy = 1 − Fc², con α variable con el tirante.
 * Fc < 1 subcrítico, Fc > 1 supercrítico.
 */
export function compoundFroude(inp: CompoundInput, y: number): number {
  const h = Math.max(1e-6, y * 1e-5);
  const lo = Math.max(y - h, y * 0.5);
  const dE = (compoundEnergy(inp, y + h) - compoundEnergy(inp, lo)) / (y + h - lo);
  return Math.sqrt(Math.max(0, 1 - dE));
}

/**
 * Tirantes críticos de la sección compuesta: mínimos locales de la energía específica.
 * Puede haber más de uno (uno en el cauce y otro con las bermas inundadas).
 */
export function compoundCriticalDepths(inp: CompoundInput, yMax: number): number[] {
  const N = 600;
  const E = (y: number) => compoundEnergy(inp, y);
  const ys: number[] = [];
  const es: number[] = [];
  for (let i = 1; i <= N; i++) {
    const y = (yMax * i) / N;
    ys.push(y);
    es.push(E(y));
  }
  const out: number[] = [];
  for (let i = 1; i < N - 1; i++) {
    if (es[i] <= es[i - 1] && es[i] < es[i + 1]) {
      // Refinar por sección áurea en [y(i−1), y(i+1)]
      let a = ys[i - 1];
      let b = ys[i + 1];
      const gr = (Math.sqrt(5) - 1) / 2;
      for (let k = 0; k < 80; k++) {
        const c = b - gr * (b - a);
        const d = a + gr * (b - a);
        if (E(c) < E(d)) b = d;
        else a = c;
      }
      out.push((a + b) / 2);
    }
  }
  return out;
}
