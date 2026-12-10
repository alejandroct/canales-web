/**
 * Geometría de las secciones transversales. Todas las magnitudes en metros.
 * y = tirante medido desde el fondo (invert).
 */
import { assertNonNegative, assertPositive, HydraulicError, simpson } from './solvers';

export interface Geometry {
  /** Área hidráulica (m²) */
  A: number;
  /** Perímetro mojado (m) */
  P: number;
  /** Espejo de agua (m) */
  T: number;
  /** Momento estático del área respecto a la superficie libre: A·ȳ (m³) */
  Ay: number;
}

export type SectionSpec =
  | { kind: 'rectangular'; b: number }
  /** z = talud izquierdo; z2 = talud derecho (si se omite, igual a z) */
  | { kind: 'trapezoidal'; b: number; z: number; z2?: number }
  | { kind: 'triangular'; z: number; z2?: number }
  | { kind: 'circular'; D: number }
  | { kind: 'parabolica'; k: number }
  | { kind: 'herradura'; D: number }
  /** Baúl: paredes verticales de altura hw y bóveda semicircular de diámetro b */
  | { kind: 'baul'; b: number; hw: number }
  /** Sección irregular (cauce natural) por puntos (x, cota), de izquierda a derecha */
  | { kind: 'irregular'; points: [number, number][] };

export type SectionKind = SectionSpec['kind'];

export const SECTION_LABELS: Record<SectionKind, string> = {
  rectangular: 'Rectangular',
  trapezoidal: 'Trapezoidal',
  triangular: 'Triangular',
  circular: 'Circular',
  parabolica: 'Parabólica',
  herradura: 'Herradura',
  baul: 'Baúl (bóveda)',
  irregular: 'Irregular (por puntos)',
};

export interface Section {
  spec: SectionSpec;
  /** Tirante máximo (Infinity en secciones abiertas). */
  maxDepth: number;
  closed: boolean;
  geometry(y: number): Geometry;
  /** Abscisas izquierda y derecha del contorno a la altura η (para dibujar). */
  edges(eta: number): [number, number];
  /** Contorno y zonas mojadas explícitas (secciones que no son función simple de η). */
  drawing?: { outline: [number, number][]; wet(y: number): [number, number][][] };
}

/** La sección tiene altura limitada (conducto o cauce con bordes de cota finita). */
export function isBounded(section: Section): boolean {
  return Number.isFinite(section.maxDepth);
}

function trapezoid(b: number, z1: number, z2: number, spec: SectionSpec): Section {
  const k1 = Math.sqrt(1 + z1 * z1);
  const k2 = Math.sqrt(1 + z2 * z2);
  return {
    spec,
    maxDepth: Infinity,
    closed: false,
    geometry(y) {
      return {
        A: b * y + ((z1 + z2) * y * y) / 2,
        P: b + y * (k1 + k2),
        T: b + (z1 + z2) * y,
        Ay: (b * y * y) / 2 + ((z1 + z2) * y * y * y) / 6,
      };
    },
    edges(eta) {
      return [-b / 2 - z1 * eta, b / 2 + z2 * eta];
    },
  };
}

function circular(D: number, spec: SectionSpec): Section {
  const r = D / 2;
  return {
    spec,
    maxDepth: D,
    closed: true,
    geometry(y) {
      const yy = Math.min(Math.max(y, 0), D);
      const theta = 2 * Math.acos(1 - (2 * yy) / D);
      const A = ((theta - Math.sin(theta)) * D * D) / 8;
      const P = (theta * D) / 2;
      const T = D * Math.sin(theta / 2);
      // Distancia del centroide del segmento al centro del círculo.
      const s = Math.sin(theta / 2);
      const d = A > 0 ? (4 * r * s * s * s) / (3 * (theta - Math.sin(theta))) : r;
      const Ay = A * (yy - (r - d));
      return { A, P, T, Ay };
    },
    edges(eta) {
      const e = Math.min(Math.max(eta, 0), D);
      const x = Math.sqrt(Math.max(0, r * r - (e - r) * (e - r)));
      return [-x, x];
    },
  };
}

function parabolic(k: number, spec: SectionSpec): Section {
  return {
    spec,
    maxDepth: Infinity,
    closed: false,
    geometry(y) {
      const T = 2 * Math.sqrt(2 * k * y);
      const A = (2 / 3) * T * y;
      const u = T / 2 / k;
      const P = k * (u * Math.sqrt(1 + u * u) + Math.asinh(u));
      return { A, P, T, Ay: 0.4 * y * A };
    },
    edges(eta) {
      const x = Math.sqrt(2 * k * Math.max(eta, 0));
      return [-x, x];
    },
  };
}

/**
 * Sección herradura estándar de diámetro D: bóveda semicircular de radio r = D/2,
 * paredes y solera en arcos de radio D.
 */
function horseshoe(D: number, spec: SectionSpec): Section {
  const r = D / 2;
  const y1 = (r * (3 - Math.sqrt(7))) / 2; // ≈ 0.0886·D
  const phi1 = Math.acos(1 - y1 / (2 * r));
  const psi1 = Math.asin((r - y1) / (2 * r));

  const width = (eta: number): number => {
    if (eta <= 0) return 0;
    if (eta <= y1) return 4 * r * Math.sin(Math.acos(1 - eta / (2 * r)));
    if (eta <= r) return 2 * (-r + 2 * r * Math.cos(Math.asin((r - eta) / (2 * r))));
    if (eta < 2 * r) return 2 * r * Math.cos(Math.asin((eta - r) / r));
    return 0;
  };
  const perimeter = (y: number): number => {
    if (y <= y1) return 4 * r * Math.acos(1 - y / (2 * r));
    if (y <= r) return 4 * r * phi1 + 4 * r * (psi1 - Math.asin((r - y) / (2 * r)));
    return 4 * r * phi1 + 4 * r * psi1 + 2 * r * Math.asin(Math.min(1, (y - r) / r));
  };
  const breaks = [0, y1, r, 2 * r];
  const integrate = (f: (x: number) => number, y: number): number => {
    let s = 0;
    for (let i = 0; i < breaks.length - 1 && breaks[i] < y; i++) {
      s += simpson(f, breaks[i], Math.min(y, breaks[i + 1]), 64);
    }
    return s;
  };
  return {
    spec,
    maxDepth: D,
    closed: true,
    geometry(y) {
      const yy = Math.min(Math.max(y, 0), D);
      const A = integrate(width, yy);
      const moment = integrate((e) => e * width(e), yy);
      return { A, P: perimeter(yy), T: width(yy), Ay: yy * A - moment };
    },
    edges(eta) {
      const w = width(Math.min(Math.max(eta, 0), D)) / 2;
      return [-w, w];
    },
  };
}

/** Baúl: rectángulo de ancho b y altura hw coronado por un semicírculo de radio b/2. */
function vault(b: number, hw: number, spec: SectionSpec): Section {
  const r = b / 2;
  const H = hw + r;
  const width = (eta: number): number => {
    if (eta <= 0 || eta >= H) return eta <= 0 ? b : 0;
    if (eta <= hw) return b;
    const d = eta - hw;
    return 2 * Math.sqrt(Math.max(0, r * r - d * d));
  };
  return {
    spec,
    maxDepth: H,
    closed: true,
    geometry(y) {
      const yy = Math.min(Math.max(y, 0), H);
      const yr = Math.min(yy, hw);
      const d = Math.max(0, yy - hw);
      const dd = Math.min(d, r);
      const Av = dd * Math.sqrt(r * r - dd * dd) + r * r * Math.asin(dd / r);
      const A = b * yr + Av;
      const P = b + 2 * yr + 2 * r * Math.asin(dd / r);
      // Momento estático: rectángulo analítico + bóveda numérica
      let Ay = b * yr * (yy - yr / 2);
      if (d > 0) Ay += simpson((e) => (yy - e) * width(e), hw, yy, 128);
      return { A, P, T: yy >= H ? 0 : width(yy), Ay };
    },
    edges(eta) {
      const w = (eta <= 0 ? b : width(Math.min(eta, H))) / 2;
      return [-w, w];
    },
  };
}

/** Sección irregular definida por puntos (x, cota) de izquierda a derecha. */
function irregular(points: [number, number][], spec: SectionSpec): Section {
  if (!Array.isArray(points) || points.length < 3) throw new HydraulicError('La sección irregular necesita al menos 3 puntos (x, cota).');
  for (const [x, z] of points) if (!Number.isFinite(x) || !Number.isFinite(z)) throw new HydraulicError('Hay puntos con valores no numéricos.');
  for (let i = 1; i < points.length; i++) {
    if (points[i][0] < points[i - 1][0]) throw new HydraulicError('Las abscisas x deben ir de izquierda a derecha (no decrecientes).');
  }
  const zmin = Math.min(...points.map((p) => p[1]));
  const top = Math.min(points[0][1], points[points.length - 1][1]);
  if (!(top > zmin)) throw new HydraulicError('Los extremos de la sección deben estar más altos que el fondo.');
  // Coordenadas relativas al punto más bajo
  const pts = points.map(([x, z]) => [x, z - zmin] as [number, number]);

  const geometry = (y: number): Geometry => {
    let A = 0;
    let P = 0;
    let T = 0;
    let Ay = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, z1] = pts[i];
      const [x2, z2] = pts[i + 1];
      if (z1 >= y && z2 >= y) continue;
      // Tramo sumergido del segmento
      let ax = x1, az = z1, bx = x2, bz = z2;
      if (z1 > y) {
        const t = (z1 - y) / (z1 - z2);
        ax = x1 + t * (x2 - x1);
        az = y;
      }
      if (z2 > y) {
        const t = (y - z1) / (z2 - z1);
        bx = x1 + t * (x2 - x1);
        bz = y;
      }
      const dx = bx - ax;
      const da = y - az;
      const db = y - bz;
      P += Math.hypot(dx, bz - az);
      T += dx;
      A += (dx * (da + db)) / 2;
      Ay += (dx * (da * da + da * db + db * db)) / 6;
    }
    return { A, P, T, Ay };
  };
  const edges = (eta: number): [number, number] => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, z1] = pts[i];
      const [x2, z2] = pts[i + 1];
      for (const [x, z] of [[x1, z1], [x2, z2]]) if (z <= eta) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
      if ((z1 - eta) * (z2 - eta) < 0) {
        const x = x1 + ((eta - z1) / (z2 - z1)) * (x2 - x1);
        lo = Math.min(lo, x);
        hi = Math.max(hi, x);
      }
    }
    return lo === Infinity ? [0, 0] : [lo, hi];
  };
  const wet = (y: number): [number, number][][] => {
    const polys: [number, number][][] = [];
    let cur: [number, number][] = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, z1] = pts[i];
      const [x2, z2] = pts[i + 1];
      if (z1 < y && cur.length === 0) cur.push([x1, y], [x1, z1]);
      if (z1 >= y && z2 < y) {
        const x = z1 === z2 ? x1 : x1 + ((y - z1) / (z2 - z1)) * (x2 - x1);
        cur = [[x, y]];
      }
      if (z2 < y) cur.push([x2, z2]);
      else if (z1 < y) {
        const x = x1 + ((y - z1) / (z2 - z1)) * (x2 - x1);
        cur.push([x, y]);
        polys.push(cur);
        cur = [];
      }
    }
    if (cur.length) {
      cur.push([pts[pts.length - 1][0], y]);
      polys.push(cur);
    }
    return polys;
  };
  return {
    spec,
    maxDepth: top - zmin,
    closed: false,
    geometry,
    edges,
    drawing: { outline: pts, wet },
  };
}

export function makeSection(spec: SectionSpec): Section {
  switch (spec.kind) {
    case 'rectangular':
      assertPositive('El ancho de solera b', spec.b);
      return trapezoid(spec.b, 0, 0, spec);
    case 'trapezoidal': {
      const z2 = spec.z2 ?? spec.z;
      assertNonNegative('El ancho de solera b', spec.b);
      assertNonNegative('El talud izquierdo z1', spec.z);
      assertNonNegative('El talud derecho z2', z2);
      if (spec.b === 0 && spec.z + z2 === 0) throw new HydraulicError('b y los taludes no pueden ser todos cero.');
      return trapezoid(spec.b, spec.z, z2, spec);
    }
    case 'triangular': {
      const z2 = spec.z2 ?? spec.z;
      assertNonNegative('El talud izquierdo z1', spec.z);
      assertNonNegative('El talud derecho z2', z2);
      if (spec.z + z2 === 0) throw new HydraulicError('Al menos un talud debe ser mayor que cero.');
      return trapezoid(0, spec.z, z2, spec);
    }
    case 'circular':
      assertPositive('El diámetro D', spec.D);
      return circular(spec.D, spec);
    case 'parabolica':
      assertPositive('El parámetro k', spec.k);
      return parabolic(spec.k, spec);
    case 'herradura':
      assertPositive('El diámetro D', spec.D);
      return horseshoe(spec.D, spec);
    case 'baul':
      assertPositive('El ancho b', spec.b);
      assertNonNegative('La altura de paredes hw', spec.hw);
      return vault(spec.b, spec.hw, spec);
    case 'irregular':
      return irregular(spec.points, spec);
  }
}
