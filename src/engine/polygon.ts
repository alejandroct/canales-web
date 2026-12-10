/**
 * Sección compuesta definida por coordenadas (x, cota), con rugosidad por tramo y
 * líneas verticales de división en subsecciones (método del canal dividido).
 * Todas las magnitudes en metros.
 */
import { assertPositive, brent, G, HydraulicError } from './solvers';

export interface PolyPoint {
  x: number;
  z: number;
  /** Rugosidad del tramo que llega a este punto desde el anterior (se ignora en el primero). */
  n?: number;
  /** Línea vertical de división de subsecciones en este punto. */
  divide?: boolean;
}

export interface PolySegment {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  n: number;
  sub: number;
}

export interface PolySection {
  points: PolyPoint[];
  segments: PolySegment[];
  /** Abscisas de las líneas de división */
  divisions: number[];
  /** Número de subsecciones */
  count: number;
  zmin: number;
  /** Cota máxima del agua sin desbordar (la menor de las dos márgenes) */
  zmax: number;
}

/** Valida los puntos y arma los tramos. La rugosidad faltante se hereda del tramo anterior. */
export function buildPolySection(points: PolyPoint[]): PolySection {
  if (points.length < 3) throw new HydraulicError('Se necesitan al menos 3 puntos para formar la sección.');
  points.forEach((p, i) => {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) throw new HydraulicError(`Punto ${i + 1}: coordenadas no numéricas.`);
    if (i > 0 && p.x < points[i - 1].x) {
      throw new HydraulicError(`Punto ${i + 1}: x retrocede (${p.x.toFixed(3)} < ${points[i - 1].x.toFixed(3)}). Los puntos deben ir de izquierda a derecha.`);
    }
  });
  const segments: PolySegment[] = [];
  const divisions: number[] = [];
  let sub = 0;
  let n = points[1].n;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (i > 1 && a.divide) {
      sub++;
      divisions.push(a.x);
    }
    if (b.n !== undefined && Number.isFinite(b.n)) n = b.n;
    if (n === undefined || !(n > 0)) throw new HydraulicError(`Tramo ${i}–${i + 1}: falta la rugosidad n.`);
    segments.push({ x1: a.x, z1: a.z, x2: b.x, z2: b.z, n, sub });
  }
  const zs = points.map((p) => p.z);
  const zmin = Math.min(...zs);
  const zmax = Math.min(points[0].z, points[points.length - 1].z);
  if (!(zmax > zmin)) throw new HydraulicError('Las márgenes (primer y último punto) deben estar más altas que el fondo.');
  return { points, segments, divisions, count: sub + 1, zmin, zmax };
}

interface Wet {
  dx: number;
  P: number;
  A: number;
}

/** Parte mojada de un tramo bajo la cota de agua W. */
function wetSegment(s: PolySegment, W: number): Wet | null {
  const { x1, z1, x2, z2 } = s;
  if (z1 >= W && z2 >= W) return null;
  let ax = x1, az = z1, bx = x2, bz = z2;
  if (z1 > W) {
    ax = x1 + ((z1 - W) / (z1 - z2)) * (x2 - x1);
    az = W;
  }
  if (z2 > W) {
    bx = x1 + ((W - z1) / (z2 - z1)) * (x2 - x1);
    bz = W;
  }
  const dx = bx - ax;
  return { dx, P: Math.hypot(dx, bz - az), A: (dx * (W - az + (W - bz))) / 2 };
}

export interface PolySubsection {
  index: number;
  xFrom: number;
  xTo: number;
  A: number;
  P: number;
  T: number;
  R: number;
  /** Rugosidad equivalente de la subsección (Horton–Einstein) */
  n: number;
  /** Conducción K = A R^(2/3) / n */
  K: number;
}

export function polyAt(ps: PolySection, W: number): { subs: PolySubsection[]; A: number; P: number; T: number } {
  const acc = Array.from({ length: ps.count }, () => ({ A: 0, P: 0, T: 0, Pn: 0 }));
  for (const s of ps.segments) {
    const w = wetSegment(s, W);
    if (!w) continue;
    const a = acc[s.sub];
    a.A += w.A;
    a.P += w.P;
    a.T += w.dx;
    a.Pn += w.P * Math.pow(s.n, 1.5);
  }
  const xs = ps.points.map((p) => p.x);
  const bounds = [Math.min(...xs), ...ps.divisions, Math.max(...xs)];
  const subs = acc.map((a, i) => {
    const n = a.P > 0 ? Math.pow(a.Pn / a.P, 2 / 3) : 0;
    const R = a.P > 0 ? a.A / a.P : 0;
    return { index: i + 1, xFrom: bounds[i], xTo: bounds[i + 1], A: a.A, P: a.P, T: a.T, R, n, K: a.A > 0 && n > 0 ? (a.A * Math.pow(R, 2 / 3)) / n : 0 };
  });
  return { subs, A: subs.reduce((s, p) => s + p.A, 0), P: subs.reduce((s, p) => s + p.P, 0), T: subs.reduce((s, p) => s + p.T, 0) };
}

function conveyance(ps: PolySection, W: number): number {
  return polyAt(ps, W).subs.reduce((s, p) => s + p.K, 0);
}

/** Energía específica con coeficiente de Coriolis de las subsecciones. */
export function polyEnergy(ps: PolySection, Q: number, W: number): number {
  const { subs, A } = polyAt(ps, W);
  let K = 0;
  let K3A2 = 0;
  for (const p of subs) {
    if (p.A <= 0) continue;
    K += p.K;
    K3A2 += (p.K * p.K * p.K) / (p.A * p.A);
  }
  const alpha = (K3A2 * A * A) / (K * K * K);
  return W - ps.zmin + (alpha * Q * Q) / (2 * G * A * A);
}

export interface PolyResult {
  /** Cota de la superficie de agua */
  W: number;
  /** Tirante máximo (desde el punto más bajo) */
  y: number;
  Q: number;
  A: number;
  P: number;
  T: number;
  V: number;
  alpha: number;
  beta: number;
  E: number;
  /** Froude de sección compuesta (Blalock–Sturm) */
  F: number;
  subsections: (PolySubsection & { Q: number; V: number })[];
  /** Cotas críticas (mínimos de energía específica) */
  criticalLevels: number[];
}

function resultAt(ps: PolySection, Q: number, S: number, W: number): PolyResult {
  const { subs, A, P, T } = polyAt(ps, W);
  const sq = Math.sqrt(S);
  const subsections = subs.map((p) => {
    const q = p.K * sq;
    return { ...p, Q: q, V: p.A > 0 ? q / p.A : 0 };
  });
  const V = Q / A;
  const wet = subsections.filter((p) => p.A > 0);
  const alpha = wet.reduce((s, p) => s + p.V ** 3 * p.A, 0) / (V ** 3 * A);
  const beta = wet.reduce((s, p) => s + p.V ** 2 * p.A, 0) / (V ** 2 * A);
  const y = W - ps.zmin;
  const h = Math.max(1e-6, y * 1e-5);
  const lo = Math.max(ps.zmin + y * 0.5, W - h);
  const dE = (polyEnergy(ps, Q, W + h) - polyEnergy(ps, Q, lo)) / (W + h - lo);
  return {
    W,
    y,
    Q,
    A,
    P,
    T,
    V,
    alpha,
    beta,
    E: y + (alpha * V * V) / (2 * G),
    F: Math.sqrt(Math.max(0, 1 - dE)),
    subsections,
    criticalLevels: criticalLevels(ps, Q),
  };
}

/** Tirante normal para un caudal dado. */
export function solvePolyNormal(ps: PolySection, Q: number, S: number): PolyResult {
  assertPositive('El caudal Q', Q);
  assertPositive('La pendiente S', S);
  const target = Q / Math.sqrt(S);
  const f = (W: number) => conveyance(ps, W) - target;
  if (f(ps.zmax) < 0) {
    const qmax = conveyance(ps, ps.zmax) * Math.sqrt(S);
    throw new HydraulicError(`El caudal desborda la sección: a cota ${ps.zmax.toFixed(3)} m caben ${qmax.toFixed(3)} m³/s.`);
  }
  const W = brent(f, ps.zmin + 1e-9, ps.zmax);
  return resultAt(ps, Q, S, W);
}

/** Caudal para una cota de agua dada. */
export function solvePolyLevel(ps: PolySection, W: number, S: number): PolyResult {
  assertPositive('La pendiente S', S);
  if (!(W > ps.zmin)) throw new HydraulicError(`La cota de agua debe ser mayor que el fondo (${ps.zmin.toFixed(3)} m).`);
  if (W > ps.zmax + 1e-12) throw new HydraulicError(`La cota de agua supera la margen más baja (${ps.zmax.toFixed(3)} m).`);
  const Q = conveyance(ps, W) * Math.sqrt(S);
  return resultAt(ps, Q, S, W);
}

/** Cotas críticas: mínimos locales de la energía específica entre el fondo y la margen más baja. */
export function criticalLevels(ps: PolySection, Q: number): number[] {
  const N = 400;
  const span = ps.zmax - ps.zmin;
  const Ws: number[] = [];
  const Es: number[] = [];
  for (let i = 1; i <= N; i++) {
    const W = ps.zmin + (span * i) / N;
    Ws.push(W);
    Es.push(polyEnergy(ps, Q, W));
  }
  const out: number[] = [];
  const gr = (Math.sqrt(5) - 1) / 2;
  for (let i = 1; i < N - 1; i++) {
    if (Es[i] <= Es[i - 1] && Es[i] < Es[i + 1]) {
      let a = Ws[i - 1];
      let b = Ws[i + 1];
      for (let k = 0; k < 80; k++) {
        const c = b - gr * (b - a);
        const d = a + gr * (b - a);
        if (polyEnergy(ps, Q, c) < polyEnergy(ps, Q, d)) b = d;
        else a = c;
      }
      out.push((a + b) / 2);
    }
  }
  return out;
}

/** Tabla de descarga (cota – caudal) a intervalos regulares hasta la margen más baja. */
export function polyRating(ps: PolySection, S: number, steps = 10): { W: number; y: number; A: number; Q: number; V: number }[] {
  assertPositive('La pendiente S', S);
  const out = [];
  for (let i = 1; i <= steps; i++) {
    const W = ps.zmin + ((ps.zmax - ps.zmin) * i) / steps;
    const { A } = polyAt(ps, W);
    const Q = conveyance(ps, W) * Math.sqrt(S);
    out.push({ W, y: W - ps.zmin, A, Q, V: A > 0 ? Q / A : 0 });
  }
  return out;
}

/** Polígonos de agua (pueden ser varios si hay cauces separados) para dibujar. */
export function polyWetPolygons(ps: PolySection, W: number): [number, number][][] {
  const polys: [number, number][][] = [];
  let cur: [number, number][] = [];
  for (const s of ps.segments) {
    const { x1, z1, x2, z2 } = s;
    if (z1 < W && cur.length === 0) cur.push([x1, W], [x1, z1]);
    if (z1 >= W && z2 < W) cur = [[x1 + ((W - z1) / (z2 - z1)) * (x2 - x1), W]];
    if (z2 < W) cur.push([x2, z2]);
    else if (z1 < W) {
      cur.push([x1 + ((W - z1) / (z2 - z1)) * (x2 - x1), W]);
      polys.push(cur);
      cur = [];
    }
  }
  if (cur.length) {
    cur.push([ps.segments[ps.segments.length - 1].x2, W]);
    polys.push(cur);
  }
  return polys;
}

// ---------------------------------------------------------------------------
// Conversión de la tabla de entrada
// ---------------------------------------------------------------------------

export type CoordUnit = 'm' | 'cm';
export type CoordMode = 'absolutas' | 'diferenciales';

export interface CoordRow {
  a: number;
  b: number;
  n?: number;
  divide?: boolean;
}

/**
 * Convierte las filas de la tabla a puntos absolutos en metros.
 * Modo diferencial: la primera fila es el punto de partida (x, cota); las siguientes son Δx, Δy.
 */
export function rowsToPoints(rows: CoordRow[], unit: CoordUnit, mode: CoordMode): PolyPoint[] {
  const k = unit === 'cm' ? 0.01 : 1;
  const pts: PolyPoint[] = [];
  rows.forEach((r, i) => {
    const a = r.a * k;
    const b = r.b * k;
    if (mode === 'absolutas' || i === 0) pts.push({ x: a, z: b, n: r.n, divide: r.divide });
    else pts.push({ x: pts[i - 1].x + a, z: pts[i - 1].z + b, n: r.n, divide: r.divide });
  });
  return pts;
}
