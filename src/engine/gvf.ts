/**
 * Flujo gradualmente variado (curvas de remanso) en canales prismáticos.
 * Convención: x crece hacia aguas abajo; x = 0 en la sección de control (tirante inicial).
 * La cota de fondo es 0 en el control: z(x) = −S0·x.
 */
import { conveyanceFactor, criticalDepth, flowState, frictionSlope, normalDepth } from './flow';
import { isBounded, Section } from './sections';
import { adaptiveSimpson, assertNonNegative, assertPositive, bracketUp, brent, G, HydraulicError } from './solvers';

export type GvfMethod = 'directo' | 'tramos-fijos' | 'integracion-grafica' | 'bakhmeteff';

export const GVF_METHOD_LABELS: Record<GvfMethod, string> = {
  directo: 'Método directo por tramos',
  'tramos-fijos': 'Método de tramos fijos (paso estándar)',
  'integracion-grafica': 'Método de integración gráfica',
  bakhmeteff: 'Método de integración directa (Bakhmeteff – Ven Te Chow)',
};

export interface GvfPoint {
  x: number;
  y: number;
  /** Cota de fondo */
  z: number;
  /** Cota de la superficie de agua */
  ws: number;
  A: number;
  V: number;
  E: number;
  F: number;
  Sf: number;
}

export interface ProfileClass {
  /** M, S, C, H o A */
  slopeType: 'M' | 'S' | 'C' | 'H' | 'A';
  zone: 1 | 2 | 3;
  name: string;
  slopeName: string;
  yn?: number;
  yc: number;
}

export interface GvfResult {
  method: GvfMethod;
  profile: ProfileClass;
  points: GvfPoint[];
  /** Longitud total (positiva) */
  length: number;
  /** Sentido del cálculo */
  direction: 'aguas arriba' | 'aguas abajo';
  notes: string[];
}

export interface GvfInput {
  section: Section;
  Q: number;
  n: number;
  /** Pendiente de fondo (puede ser 0 o negativa) */
  S0: number;
  /** Tirante en la sección de control */
  yStart: number;
}

const SLOPE_NAMES = {
  M: 'Pendiente suave (yn > yc)',
  S: 'Pendiente fuerte (yn < yc)',
  C: 'Pendiente crítica (yn = yc)',
  H: 'Pendiente horizontal',
  A: 'Pendiente adversa',
} as const;

export function classifyProfile(section: Section, Q: number, n: number, S0: number, y: number): ProfileClass {
  const yc = criticalDepth(section, Q);
  let yn: number | undefined;
  let slopeType: ProfileClass['slopeType'];
  if (S0 > 0) {
    yn = normalDepth(section, Q, n, S0);
    const rel = (yn - yc) / yc;
    slopeType = Math.abs(rel) < 1e-3 ? 'C' : rel > 0 ? 'M' : 'S';
  } else {
    slopeType = S0 === 0 ? 'H' : 'A';
  }
  let zone: 1 | 2 | 3;
  switch (slopeType) {
    case 'M':
      zone = y > yn! ? 1 : y > yc ? 2 : 3;
      break;
    case 'S':
      zone = y > yc ? 1 : y > yn! ? 2 : 3;
      break;
    case 'C':
      zone = y > yc ? 1 : 3;
      break;
    default:
      zone = y > yc ? 2 : 3;
  }
  return { slopeType, zone, name: `${slopeType}${zone}`, slopeName: SLOPE_NAMES[slopeType], yn, yc };
}

function point(section: Section, Q: number, n: number, S0: number, x: number, y: number): GvfPoint {
  const st = flowState(section, Q, y);
  const z = -S0 * x;
  return { x, y, z, ws: z + y, A: st.A, V: st.V, E: st.E, F: st.F, Sf: frictionSlope(section, Q, y, n) };
}

function validate(inp: GvfInput): void {
  assertPositive('El caudal Q', inp.Q);
  assertPositive('La rugosidad n', inp.n);
  assertPositive('El tirante inicial', inp.yStart);
  if (!Number.isFinite(inp.S0)) throw new HydraulicError('La pendiente S0 no es válida.');
  if (inp.yStart >= inp.section.maxDepth) throw new HydraulicError('El tirante inicial supera la altura de la sección.');
}

/** Comprueba que el tramo [yStart, yEnd] no cruce yn ni yc (asíntotas del perfil). */
function checkSameZone(profile: ProfileClass, yStart: number, yEnd: number): void {
  const limits = [profile.yc, profile.yn].filter((v): v is number => v !== undefined);
  for (const L of limits) {
    if ((yStart - L) * (yEnd - L) < 0) {
      throw new HydraulicError(
        `Los tirantes inicial y final deben estar en la misma zona: el tramo cruza ${L === profile.yc ? 'el tirante crítico' : 'el tirante normal'} (${L.toFixed(4)} m).`,
      );
    }
    if (Math.abs(yEnd - L) < 1e-9) throw new HydraulicError('El tirante final no puede ser igual a yn o yc (el perfil tiende a ellos asintóticamente).');
  }
}

function finish(method: GvfMethod, profile: ProfileClass, points: GvfPoint[], notes: string[]): GvfResult {
  const last = points[points.length - 1].x;
  return { method, profile, points, length: Math.abs(last), direction: last < 0 ? 'aguas arriba' : 'aguas abajo', notes };
}

/** Método directo por tramos: se fijan los tirantes y se calculan las distancias. */
export function directStep(inp: GvfInput & { yEnd: number; steps: number }): GvfResult {
  validate(inp);
  const { section, Q, n, S0, yStart, yEnd } = inp;
  const steps = Math.max(1, Math.round(inp.steps));
  assertPositive('El tirante final', yEnd);
  const profile = classifyProfile(section, Q, n, S0, yStart);
  checkSameZone(profile, yStart, yEnd);
  const pts: GvfPoint[] = [point(section, Q, n, S0, 0, yStart)];
  for (let i = 1; i <= steps; i++) {
    const y = yStart + ((yEnd - yStart) * i) / steps;
    const prev = pts[i - 1];
    const E = flowState(section, Q, y).E;
    const Sf = frictionSlope(section, Q, y, n);
    const denom = S0 - (prev.Sf + Sf) / 2;
    if (Math.abs(denom) < 1e-14) throw new HydraulicError('S0 − Sf es nulo en un tramo: el tirante final está demasiado cerca del normal.');
    const dx = (E - prev.E) / denom;
    pts.push(point(section, Q, n, S0, prev.x + dx, y));
  }
  return finish('directo', profile, pts, []);
}

/** Método de integración gráfica: x = ∫ (1 − Q²T/gA³) / (S0 − Sf) dy (regla del trapecio). */
export function graphicalIntegration(inp: GvfInput & { yEnd: number; steps: number }): GvfResult {
  validate(inp);
  const { section, Q, n, S0, yStart, yEnd } = inp;
  const steps = Math.max(1, Math.round(inp.steps));
  assertPositive('El tirante final', yEnd);
  const profile = classifyProfile(section, Q, n, S0, yStart);
  checkSameZone(profile, yStart, yEnd);
  const integrand = (y: number) => {
    const g = section.geometry(y);
    const num = 1 - (Q * Q * g.T) / (G * g.A * g.A * g.A);
    return num / (S0 - frictionSlope(section, Q, y, n));
  };
  const pts: GvfPoint[] = [point(section, Q, n, S0, 0, yStart)];
  let fPrev = integrand(yStart);
  let x = 0;
  for (let i = 1; i <= steps; i++) {
    const y0 = yStart + ((yEnd - yStart) * (i - 1)) / steps;
    const y = yStart + ((yEnd - yStart) * i) / steps;
    const f = integrand(y);
    x += ((fPrev + f) / 2) * (y - y0);
    fPrev = f;
    pts.push(point(section, Q, n, S0, x, y));
  }
  return finish('integracion-grafica', profile, pts, []);
}

/**
 * Método de tramos fijos (paso estándar): se fijan las distancias y se calculan los tirantes
 * resolviendo la ecuación de la energía en cada tramo.
 */
export function standardStep(
  inp: GvfInput & { dx: number; length: number; direction?: 'auto' | 'aguas arriba' | 'aguas abajo' },
): GvfResult {
  validate(inp);
  const { section, Q, n, S0, yStart } = inp;
  assertPositive('El incremento Δx', inp.dx);
  assertPositive('La longitud total', inp.length);
  assertNonNegative('La longitud total', inp.length);
  const profile = classifyProfile(section, Q, n, S0, yStart);
  const yc = profile.yc;
  const subcritical = yStart > yc;
  const dir = !inp.direction || inp.direction === 'auto' ? (subcritical ? 'aguas arriba' : 'aguas abajo') : inp.direction;
  const sign = dir === 'aguas arriba' ? -1 : 1;
  const steps = Math.min(5000, Math.ceil(inp.length / inp.dx - 1e-9));
  const notes: string[] = [];
  if (subcritical && sign > 0) notes.push('Atención: el flujo subcrítico se controla desde aguas abajo; calcular hacia aguas abajo no es lo usual.');
  if (!subcritical && sign < 0) notes.push('Atención: el flujo supercrítico se controla desde aguas arriba; calcular hacia aguas arriba no es lo usual.');

  const pts: GvfPoint[] = [point(section, Q, n, S0, 0, yStart)];
  for (let i = 1; i <= steps; i++) {
    const prev = pts[i - 1];
    const d = sign * Math.min(inp.dx, inp.length - Math.abs(prev.x));
    if (Math.abs(d) < 1e-12) break;
    const f = (y: number) => {
      const E = flowState(section, Q, y).E;
      const Sf = frictionSlope(section, Q, y, n);
      return E - prev.E - (S0 - (prev.Sf + Sf) / 2) * d;
    };
    let lo: number;
    let hi: number;
    if (subcritical) {
      lo = yc * (1 + 1e-9);
      if (isBounded(section)) {
        hi = section.maxDepth * (1 - 1e-9);
      } else {
        try {
          [lo, hi] = bracketUp(f, lo, Math.max(prev.y * 1.5, yc * 2));
        } catch {
          notes.push('No se encontró solución en un tramo; cálculo detenido.');
          break;
        }
      }
    } else {
      lo = yc * 1e-3;
      hi = yc * (1 - 1e-9);
    }
    if (f(lo) * f(hi) > 0) {
      notes.push(`El perfil alcanza el tirante crítico cerca de x = ${prev.x.toFixed(2)} m: no hay solución con flujo gradualmente variado más allá (posible resalto o caída).`);
      break;
    }
    const y = brent(f, lo, hi);
    pts.push(point(section, Q, n, S0, prev.x + d, y));
  }
  return finish('tramos-fijos', profile, pts, notes);
}

// ---------------------------------------------------------------------------
// Integración directa de Bakhmeteff – Ven Te Chow
// ---------------------------------------------------------------------------

/**
 * Función de flujo variado F(u, N) = ∫ du / (1 − u^N).
 * u < 1: integral desde 0; u > 1: ∫ de u a ∞ de dt/(t^N − 1) (las constantes se cancelan
 * al restar dos secciones de la misma zona).
 */
export function variedFlowFunction(u: number, N: number): number {
  if (!(u > 0) || u === 1) throw new HydraulicError('F(u, N) no está definida para u = 1.');
  if (u < 1) return adaptiveSimpson((t) => 1 / (1 - Math.pow(t, N)), 0, u, 1e-11);
  // Cambio t = 1/s: ∫₀^{1/u} s^(N−2)/(1 − s^N) ds
  const top = 1 / u;
  const g = (s: number) => Math.pow(s, N - 2) / (1 - Math.pow(s, N));
  if (N >= 2) return adaptiveSimpson(g, 0, top, 1e-11);
  if (N <= 1) throw new HydraulicError('Exponente hidráulico demasiado bajo para la integración directa.');
  const eps = Math.min(1e-6, top / 2);
  return Math.pow(eps, N - 1) / (N - 1) + adaptiveSimpson(g, eps, top, 1e-11);
}

/** Exponentes hidráulicos: N (K² ∝ y^N, conducción) y M (Z² ∝ y^M, flujo crítico). */
export function hydraulicExponents(section: Section, y: number): { N: number; M: number } {
  const h = y * 1e-4;
  const lnK = (v: number) => Math.log(conveyanceFactor(section, v));
  const lnZ = (v: number) => {
    const g = section.geometry(v);
    return Math.log(g.A * Math.sqrt(g.A / g.T));
  };
  const dl = Math.log(y + h) - Math.log(y - h);
  return { N: (2 * (lnK(y + h) - lnK(y - h))) / dl, M: (2 * (lnZ(y + h) - lnZ(y - h))) / dl };
}

/**
 * Bakhmeteff – Ven Te Chow: x = (yn/S0)[u − F(u,N) + (yc/yn)^M (J/N) F(v,J)],
 * u = y/yn, v = u^(N/J), J = N/(N − M + 1). Los exponentes se evalúan en el tirante medio de cada tramo.
 */
export function directIntegration(inp: GvfInput & { yEnd: number; steps: number }): GvfResult {
  validate(inp);
  const { section, Q, n, S0, yStart, yEnd } = inp;
  if (!(S0 > 0)) throw new HydraulicError('La integración directa de Ven Te Chow requiere pendiente positiva (perfiles M, S o C). Use otro método para H o A.');
  const steps = Math.max(1, Math.round(inp.steps));
  assertPositive('El tirante final', yEnd);
  const profile = classifyProfile(section, Q, n, S0, yStart);
  checkSameZone(profile, yStart, yEnd);
  if (profile.slopeType === 'C') throw new HydraulicError('Con pendiente crítica (yn = yc) use otro método.');
  const yn = profile.yn!;
  const yc = profile.yc;
  const pts: GvfPoint[] = [point(section, Q, n, S0, 0, yStart)];
  const notes: string[] = [];
  let Nmin = Infinity;
  let Nmax = -Infinity;
  for (let i = 1; i <= steps; i++) {
    const ya = yStart + ((yEnd - yStart) * (i - 1)) / steps;
    const yb = yStart + ((yEnd - yStart) * i) / steps;
    const { N, M } = hydraulicExponents(section, (ya + yb) / 2);
    Nmin = Math.min(Nmin, N);
    Nmax = Math.max(Nmax, N);
    const J = N / (N - M + 1);
    if (!(J > 1)) throw new HydraulicError('Exponentes hidráulicos fuera del rango del método (J ≤ 1). Use otro método.');
    const X = (y: number) => {
      const u = y / yn;
      return u - variedFlowFunction(u, N) + Math.pow(yc / yn, M) * (J / N) * variedFlowFunction(Math.pow(u, N / J), J);
    };
    const dx = (yn / S0) * (X(yb) - X(ya));
    pts.push(point(section, Q, n, S0, pts[i - 1].x + dx, yb));
  }
  notes.push(
    `Método aproximado: supone los exponentes hidráulicos constantes en cada tramo (evaluados en su tirante medio). N varía entre ${Nmin.toFixed(3)} y ${Nmax.toFixed(3)}; cuanto más varía, más se aparta de los métodos numéricos.`,
  );
  return finish('bakhmeteff', profile, pts, notes);
}
