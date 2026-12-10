import { describe, expect, it } from 'vitest';
import {
  compoundCriticalDepths,
  compoundFroude,
  criticalDepth,
  directIntegration,
  directStep,
  flowState,
  G,
  hydraulicExponents,
  makeSection,
  manningQ,
  normalDepth,
  solveCompound,
  solveDesign,
  solveJump,
  variedFlowFunction,
} from '../src/engine';

const close = (a: number, b: number, rel = 1e-6) => expect(Math.abs(a - b)).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(b)));

describe('taludes distintos (z1 ≠ z2)', () => {
  it('triangular asimétrica: A = (z1+z2)y²/2 y P con cada talud', () => {
    const g = makeSection({ kind: 'triangular', z: 1, z2: 2 }).geometry(1);
    close(g.A, 1.5);
    close(g.T, 3);
    close(g.P, Math.SQRT2 + Math.sqrt(5));
    close(g.Ay, 3 / 6);
  });

  it('trapezoidal asimétrica: Manning y crítico se cumplen', () => {
    const s = makeSection({ kind: 'trapezoidal', b: 1, z: 0.5, z2: 2 });
    const yn = normalDepth(s, 2, 0.015, 0.001);
    close(manningQ(s, yn, 0.015, 0.001), 2, 1e-8);
    close(flowState(s, 2, criticalDepth(s, 2)).F, 1, 1e-6);
  });

  it('sin z2 se comporta como simétrica', () => {
    const a = makeSection({ kind: 'trapezoidal', b: 1, z: 1.5 }).geometry(0.7);
    const b = makeSection({ kind: 'trapezoidal', b: 1, z: 1.5, z2: 1.5 }).geometry(0.7);
    expect(a).toEqual(b);
  });

  it('diseño: el talud despejado es simétrico', () => {
    const r = solveDesign({ spec: { kind: 'triangular', z: 1, z2: 3 }, unknown: 'z', y: 0.5, Q: 0.3, n: 0.014, S: 0.002 });
    expect(r.spec).toMatchObject({ z: r.value, z2: r.value });
  });
});

describe('sección baúl', () => {
  const s = makeSection({ kind: 'baul', b: 2, hw: 1 });
  it('llena: A = b·hw + π r²/2, P = b + 2hw + π r', () => {
    const g = s.geometry(2);
    close(g.A, 2 + Math.PI / 2);
    close(g.P, 2 + 2 + Math.PI);
  });
  it('bajo el arranque de la bóveda es un rectángulo', () => {
    const g = s.geometry(0.6);
    close(g.A, 1.2);
    close(g.Ay, 2 * 0.6 * 0.3);
  });
  it('momento estático en la bóveda por integración directa', () => {
    const y = 1.6;
    let m = 0;
    const N = 4000;
    for (let i = 0; i < N; i++) m += s.geometry(((i + 0.5) * y) / N).A * (y / N);
    close(s.geometry(y).Ay, m, 1e-5);
  });
});

describe('sección irregular por puntos', () => {
  it('reproduce un trapecio', () => {
    const irr = makeSection({ kind: 'irregular', points: [[0, 3], [3, 0], [5, 0], [8, 3]] });
    const tr = makeSection({ kind: 'trapezoidal', b: 2, z: 1 });
    for (const y of [0.4, 1.3, 2.9]) {
      const a = irr.geometry(y);
      const b = tr.geometry(y);
      close(a.A, b.A, 1e-12);
      close(a.P, b.P, 1e-12);
      close(a.T, b.T, 1e-12);
      close(a.Ay, b.Ay, 1e-12);
    }
    close(normalDepth(irr, 4, 0.03, 0.001), normalDepth(tr, 4, 0.03, 0.001), 1e-8);
  });

  it('detecta el desborde', () => {
    const irr = makeSection({ kind: 'irregular', points: [[0, 1], [1, 0], [2, 1.5]] });
    expect(irr.maxDepth).toBe(1);
    expect(() => normalDepth(irr, 50, 0.03, 0.001)).toThrow(/desborda/);
  });

  it('zonas mojadas separadas (dos cauces)', () => {
    const irr = makeSection({ kind: 'irregular', points: [[0, 2], [1, 0], [2, 1], [3, 0], [4, 2]] });
    expect(irr.drawing!.wet(0.5)).toHaveLength(2);
    expect(irr.drawing!.wet(1.5)).toHaveLength(1);
    // cada cauce: taludes 0.5 y 1 → A = (0.5 + 1)·0.5²/2
    close(irr.geometry(0.5).A, 2 * ((1.5 * 0.25) / 2), 1e-12);
  });
});

describe('integración directa Bakhmeteff – Ven Te Chow', () => {
  it('F(u, N) cumple dF/du = 1/(1 − u^N) a ambos lados de u = 1', () => {
    for (const u of [0.5, 0.9, 1.1, 1.6]) {
      const N = 3.5;
      const h = 1e-5;
      const d = (variedFlowFunction(u + h, N) - variedFlowFunction(u - h, N)) / (2 * h);
      close(d, 1 / (1 - Math.pow(u, N)), 1e-5);
    }
    // Serie: F(u, N) = Σ u^(kN+1)/(kN+1) para u < 1
    let series = 0;
    for (let k = 0; k < 60; k++) series += Math.pow(0.5, k * 3.5 + 1) / (k * 3.5 + 1);
    close(variedFlowFunction(0.5, 3.5), series, 1e-9);
  });

  it('exponentes hidráulicos de canal rectangular muy ancho: N = 10/3, M = 3', () => {
    const e = hydraulicExponents(makeSection({ kind: 'rectangular', b: 1e5 }), 1);
    close(e.N, 10 / 3, 1e-4);
    close(e.M, 3, 1e-6);
  });

  // El método supone N y M constantes en cada tramo: es una aproximación clásica, no exacta.
  it('M1 y S2: cercano al método directo por tramos', () => {
    const section = makeSection({ kind: 'trapezoidal', b: 3, z: 1.5 });
    const base = { section, Q: 6, n: 0.025, S0: 0.0008 };
    const yn = normalDepth(section, 6, 0.025, 0.0008);
    const a = directIntegration({ ...base, yStart: 2.5, yEnd: yn * 1.02, steps: 40 });
    const b = directStep({ ...base, yStart: 2.5, yEnd: yn * 1.02, steps: 2000 });
    expect(a.profile.name).toBe('M1');
    close(a.length, b.length, 2e-3);
    const steep = { section, Q: 6, n: 0.014, S0: 0.02 };
    const yc = criticalDepth(section, 6);
    const ynS = normalDepth(section, 6, 0.014, 0.02);
    const c = directIntegration({ ...steep, yStart: yc * 0.99, yEnd: ynS * 1.05, steps: 40 });
    const d = directStep({ ...steep, yStart: yc * 0.99, yEnd: ynS * 1.05, steps: 2000 });
    expect(c.profile.name).toBe('S2');
    close(c.length, d.length, 5e-2);
  });

  it('rechaza pendiente horizontal', () => {
    const section = makeSection({ kind: 'rectangular', b: 2 });
    expect(() => directIntegration({ section, Q: 2, n: 0.015, S0: 0, yStart: 1.5, yEnd: 1.2, steps: 10 })).toThrow(/pendiente positiva/);
  });
});

describe('longitudes de resalto según la sección', () => {
  it('trapezoidal: Hsing y Sieñchin son las aplicables', () => {
    const r = solveJump(makeSection({ kind: 'trapezoidal', b: 2, z: 1 }), 8, 0.4, 'y1');
    const ap = r.lengths.filter((l) => l.applies).map((l) => l.author);
    expect(ap).toEqual(expect.arrayContaining(['Hsing', 'Sieñchin']));
    expect(r.lengths.find((l) => l.author === 'Smetana')!.applies).toBe(false);
  });
  it('triangular y parabólica: Silvester', () => {
    for (const spec of [{ kind: 'triangular', z: 1 }, { kind: 'parabolica', k: 0.5 }] as const) {
      const s = makeSection(spec);
      const yc = criticalDepth(s, 3);
      const r = solveJump(s, 3, yc * 0.5, 'y1');
      expect(r.lengths.filter((l) => l.applies).map((l) => l.author)).toEqual(['Silvester']);
    }
  });
});

describe('sección compuesta: Froude y tirante crítico', () => {
  const inp = { Q: 60, S: 0.001, b: 4, z: 1, h: 2, n: 0.03, left: { width: 20, z: 2, n: 0.05 }, right: { width: 15, z: 2, n: 0.05 } };
  it('bajo las bermas, Froude compuesto = Froude del trapecio', () => {
    const tr = makeSection({ kind: 'trapezoidal', b: 4, z: 1 });
    close(compoundFroude({ ...inp, Q: 5 }, 1.2), flowState(tr, 5, 1.2).F, 1e-4);
  });
  it('el tirante crítico del cauce coincide con el del trapecio y F = 1 allí', () => {
    const tr = makeSection({ kind: 'trapezoidal', b: 4, z: 1 });
    const yc = criticalDepth(tr, 10);
    const cs = compoundCriticalDepths({ ...inp, Q: 10 }, 6);
    expect(cs.length).toBeGreaterThanOrEqual(1);
    close(cs[0], yc, 1e-5);
    close(compoundFroude({ ...inp, Q: 10 }, cs[0]), 1, 1e-3);
  });
  it('resultado completo con bermas inundadas', () => {
    const r = solveCompound(inp);
    expect(r.y).toBeGreaterThan(2);
    expect(r.F).toBeLessThan(1);
    expect(Number.isFinite(G)).toBe(true);
  });
});
