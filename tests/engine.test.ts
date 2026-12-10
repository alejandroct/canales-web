import { describe, expect, it } from 'vitest';
import {
  conjugateDepth,
  criticalDepth,
  directStep,
  flowState,
  G,
  graphicalIntegration,
  makeSection,
  manningQ,
  maxConveyanceDepth,
  normalDepth,
  solveCompositeRoughness,
  solveCompound,
  solveDesign,
  solveEfficientSection,
  solveJump,
  standardStep,
  weirFlow,
  weirHead,
} from '../src/engine';

const close = (a: number, b: number, rel = 1e-6) => expect(Math.abs(a - b)).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(b)));

describe('geometría', () => {
  it('trapezoidal', () => {
    const g = makeSection({ kind: 'trapezoidal', b: 2, z: 1.5 }).geometry(1);
    close(g.A, 3.5);
    close(g.P, 2 + 2 * Math.sqrt(3.25));
    close(g.T, 5);
    close(g.Ay, 2 / 2 + (1.5 * 1) / 3);
  });

  it('circular: media sección y llena', () => {
    const D = 1;
    const s = makeSection({ kind: 'circular', D });
    const half = s.geometry(0.5);
    close(half.A, Math.PI / 8);
    close(half.P, Math.PI / 2);
    close(half.T, 1);
    close(half.Ay, (Math.PI / 8) * ((4 * 0.5) / (3 * Math.PI)));
    const full = s.geometry(1);
    close(full.A, Math.PI / 4);
    close(full.P, Math.PI);
  });

  it('herradura llena: A = 0.8293 D², P = 3.2670 D', () => {
    const g = makeSection({ kind: 'herradura', D: 2 }).geometry(2);
    close(g.A / 4, 0.8293, 2e-4);
    close(g.P / 2, 3.267, 2e-4);
  });

  it('herradura: el momento estático coincide con la integración directa', () => {
    const s = makeSection({ kind: 'herradura', D: 1 });
    const y = 0.7;
    const g = s.geometry(y);
    // A·ȳ = ∫ A(η) dη de 0 a y
    let m = 0;
    const N = 2000;
    for (let i = 0; i < N; i++) m += s.geometry(((i + 0.5) * y) / N).A * (y / N);
    close(g.Ay, m, 1e-4);
  });

  it('parabólica: A = 2/3·T·y', () => {
    const g = makeSection({ kind: 'parabolica', k: 0.5 }).geometry(1);
    close(g.T, 2);
    close(g.A, 4 / 3);
  });
});

describe('tirante normal y crítico', () => {
  it('Ven Te Chow ej. 6-2: b = 20 ft, z = 2, n = 0.025, S = 0.0016, Q = 400 cfs → yn ≈ 3.36 ft', () => {
    const ft = 0.3048;
    const s = makeSection({ kind: 'trapezoidal', b: 20 * ft, z: 2 });
    const yn = normalDepth(s, 400 * ft ** 3, 0.025, 0.0016);
    expect(yn / ft).toBeCloseTo(3.36, 2);
  });

  it('cumple Manning en todas las secciones', () => {
    const specs = [
      { kind: 'rectangular', b: 1.2 },
      { kind: 'trapezoidal', b: 1, z: 1.5 },
      { kind: 'triangular', z: 1 },
      { kind: 'circular', D: 1.5 },
      { kind: 'parabolica', k: 0.8 },
      { kind: 'herradura', D: 2 },
    ] as const;
    for (const spec of specs) {
      const s = makeSection(spec);
      const yn = normalDepth(s, 1.2, 0.014, 0.001);
      close(manningQ(s, yn, 0.014, 0.001), 1.2, 1e-8);
      const yc = criticalDepth(s, 1.2);
      const g = s.geometry(yc);
      close((g.A ** 3) / g.T, 1.44 / G, 1e-8);
      close(flowState(s, 1.2, yc).F, 1, 1e-6);
    }
  });

  it('rectangular: yc = (q²/g)^(1/3)', () => {
    close(criticalDepth(makeSection({ kind: 'rectangular', b: 2 }), 4), Math.cbrt(4 / G));
  });

  it('circular: caudal máximo a y/D ≈ 0.938 y error si se excede', () => {
    const s = makeSection({ kind: 'circular', D: 1 });
    expect(maxConveyanceDepth(s).y).toBeCloseTo(0.938, 3);
    const qmax = manningQ(s, maxConveyanceDepth(s).y, 0.013, 0.001);
    expect(() => normalDepth(s, qmax * 1.01, 0.013, 0.001)).toThrow(/capacidad/);
  });
});

describe('resalto hidráulico', () => {
  it('rectangular: ecuación de Bélanger', () => {
    const s = makeSection({ kind: 'rectangular', b: 3 });
    const Q = 12;
    const y1 = 0.3;
    const F1 = Q / (3 * y1) / Math.sqrt(G * y1);
    const y2 = (y1 / 2) * (Math.sqrt(1 + 8 * F1 * F1) - 1);
    close(conjugateDepth(s, Q, y1), y2, 1e-8);
    const r = solveJump(s, Q, y2, 'y2');
    close(r.y1.y, y1, 1e-7);
    close(r.dE, (y2 - y1) ** 3 / (4 * y1 * y2), 1e-6);
  });

  it('trapezoidal: conserva la fuerza específica', () => {
    const s = makeSection({ kind: 'trapezoidal', b: 2, z: 1 });
    const r = solveJump(s, 8, 0.4, 'y1');
    close(r.y1.M, r.y2.M, 1e-8);
    expect(r.lengths.some((l) => l.author === 'Sieñchin')).toBe(true);
  });
});

describe('curvas de remanso', () => {
  const section = makeSection({ kind: 'trapezoidal', b: 3, z: 1.5 });
  const base = { section, Q: 6, n: 0.025, S0: 0.0008 };

  it('M1: los tres métodos dan longitudes coherentes', () => {
    const yn = normalDepth(section, 6, 0.025, 0.0008);
    const yEnd = yn * 1.02;
    const d = directStep({ ...base, yStart: 2.5, yEnd, steps: 400 });
    const gi = graphicalIntegration({ ...base, yStart: 2.5, yEnd, steps: 400 });
    expect(d.profile.name).toBe('M1');
    expect(d.direction).toBe('aguas arriba');
    close(gi.length, d.length, 5e-3);
    const ss = standardStep({ ...base, yStart: 2.5, dx: d.length / 400, length: d.length });
    close(ss.points[ss.points.length - 1].y, yEnd, 5e-3);
  });

  it('S2: se calcula hacia aguas abajo y tiende a yn', () => {
    const steep = { section, Q: 6, n: 0.014, S0: 0.02 };
    const yc = criticalDepth(section, 6);
    const yn = normalDepth(section, 6, 0.014, 0.02);
    const r = standardStep({ ...steep, yStart: yc * 0.999, dx: 1, length: 200 });
    expect(r.profile.name).toBe('S2');
    expect(r.direction).toBe('aguas abajo');
    close(r.points[r.points.length - 1].y, yn, 1e-3);
  });

  it('rechaza un tramo que cruza yn', () => {
    const yn = normalDepth(section, 6, 0.025, 0.0008);
    expect(() => directStep({ ...base, yStart: yn * 1.5, yEnd: yn * 0.9, steps: 10 })).toThrow(/misma zona/);
  });
});

describe('secciones compuestas y rugosidad compuesta', () => {
  it('rugosidad compuesta con n iguales = tirante normal', () => {
    const r = solveCompositeRoughness({ Q: 3, S: 0.001, b: 1.5, z1: 1, z2: 1, nb: 0.015, n1: 0.015, n2: 0.015, method: 'horton-einstein' });
    close(r.y, normalDepth(makeSection({ kind: 'trapezoidal', b: 1.5, z: 1 }), 3, 0.015, 0.001), 1e-8);
    close(r.nEq, 0.015, 1e-10);
  });

  it('sección compuesta: bajo las bermas coincide con el trapecio, y el caudal se reparte', () => {
    const inp = {
      Q: 2,
      S: 0.001,
      b: 2,
      z: 1,
      h: 2,
      n: 0.03,
      left: { width: 20, z: 2, n: 0.05 },
      right: { width: 15, z: 2, n: 0.05 },
    };
    const low = solveCompound(inp);
    close(low.y, normalDepth(makeSection({ kind: 'trapezoidal', b: 2, z: 1 }), 2, 0.03, 0.001), 1e-8);
    const high = solveCompound({ ...inp, Q: 60 });
    expect(high.y).toBeGreaterThan(2);
    close(high.subsections.reduce((s, p) => s + p.Q, 0), 60, 1e-8);
    expect(high.alpha).toBeGreaterThan(1);
  });
});

describe('diseño', () => {
  it('ancho de solera y diámetro reproducen el tirante', () => {
    const r = solveDesign({ spec: { kind: 'trapezoidal', b: 0, z: 1 }, unknown: 'b', y: 0.8, Q: 2, n: 0.014, S: 0.0005 });
    close(normalDepth(makeSection(r.spec), 2, 0.014, 0.0005), 0.8, 1e-7);
    const c = solveDesign({ spec: { kind: 'circular', D: 1 }, unknown: 'D', y: 0.5, Q: 0.4, n: 0.013, S: 0.002 });
    close(normalDepth(makeSection(c.spec), 0.4, 0.013, 0.002), 0.5, 1e-7);
  });

  it('máxima eficiencia hidráulica: R = y/2', () => {
    const r = solveEfficientSection(3, 0.014, 0.001, 1, 'meh');
    close(r.state.R, r.y / 2, 1e-8);
    const rect = solveEfficientSection(3, 0.014, 0.001, 0, 'meh');
    close(rect.b, 2 * rect.y, 1e-10);
  });
});

describe('vertederos y orificios', () => {
  it('Thomson 90°: Q ≈ 1.4 H^(5/2)', () => {
    expect(weirFlow('triangular', 1, { angle: 90, C: 0.593 }).Q).toBeCloseTo(1.4, 2);
  });

  it('carga a partir del caudal (inversa)', () => {
    for (const kind of ['rect-francis', 'rect-general', 'triangular', 'cipolletti', 'cresta-ancha', 'orificio-circular', 'orificio-rectangular'] as const) {
      const H = 0.35;
      const { Q } = weirFlow(kind, H, {});
      close(weirHead(kind, Q, {}).H, H, 1e-8);
    }
  });
});
