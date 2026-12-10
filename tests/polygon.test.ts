import { describe, expect, it } from 'vitest';
import {
  buildPolySection,
  criticalDepth,
  makeSection,
  polyRating,
  polyWetPolygons,
  rowsToPoints,
  solveCompound,
  solvePolyLevel,
  solvePolyNormal,
} from '../src/engine';

const close = (a: number, b: number, rel = 1e-6) => expect(Math.abs(a - b)).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(b)));

// Cauce b = 4, z = 1, h = 2 (n = 0.03); bermas de 20 m y 15 m con talud exterior 2 (n = 0.05)
const POINTS = [
  { x: -30, z: 5 },
  { x: -24, z: 2, n: 0.05 },
  { x: -4, z: 2, n: 0.05, divide: true },
  { x: -2, z: 0, n: 0.03 },
  { x: 2, z: 0, n: 0.03 },
  { x: 4, z: 2, n: 0.03, divide: true },
  { x: 19, z: 2, n: 0.05 },
  { x: 25, z: 5, n: 0.05 },
];
const COMPOUND = { S: 0.001, b: 4, z: 1, h: 2, n: 0.03, left: { width: 20, z: 2, n: 0.05 }, right: { width: 15, z: 2, n: 0.05 } };

describe('sección por coordenadas', () => {
  const ps = buildPolySection(POINTS);

  it('coincide con el módulo de sección compuesta (bermas inundadas y sin inundar)', () => {
    for (const Q of [5, 60]) {
      const a = solvePolyNormal(ps, Q, 0.001);
      const b = solveCompound({ ...COMPOUND, Q });
      close(a.y, b.y, 1e-7);
      close(a.alpha, b.alpha, 1e-6);
      close(a.F, b.F, 1e-3);
    }
    expect(ps.count).toBe(3);
  });

  it('el reparto de caudal suma Q y la inversa por cota devuelve el caudal', () => {
    const r = solvePolyNormal(ps, 60, 0.001);
    close(r.subsections.reduce((s, p) => s + p.Q, 0), 60, 1e-8);
    close(solvePolyLevel(ps, r.W, 0.001).Q, 60, 1e-8);
  });

  it('cota crítica en el cauce = tirante crítico del trapecio', () => {
    const yc = criticalDepth(makeSection({ kind: 'trapezoidal', b: 4, z: 1 }), 10);
    const levels = solvePolyNormal(ps, 10, 0.001).criticalLevels;
    close(levels[0], yc, 1e-5);
  });

  it('detecta desborde y puntos que retroceden', () => {
    expect(() => solvePolyNormal(ps, 5000, 0.001)).toThrow(/desborda/);
    expect(() => buildPolySection([{ x: 0, z: 2 }, { x: 2, z: 0, n: 0.03 }, { x: 1, z: 2 }])).toThrow(/retrocede/);
    expect(() => buildPolySection([{ x: 0, z: 2 }, { x: 2, z: 0 }, { x: 4, z: 2 }])).toThrow(/rugosidad/);
  });

  it('tabla de descarga creciente', () => {
    const t = polyRating(ps, 0.001, 8);
    expect(t).toHaveLength(8);
    for (let i = 1; i < t.length; i++) expect(t[i].Q).toBeGreaterThan(t[i - 1].Q);
  });

  it('polígonos de agua', () => {
    expect(polyWetPolygons(ps, 1)).toHaveLength(1);
    const two = buildPolySection([{ x: 0, z: 2 }, { x: 1, z: 0, n: 0.03 }, { x: 2, z: 1 }, { x: 3, z: 0 }, { x: 4, z: 2 }]);
    expect(polyWetPolygons(two, 0.5)).toHaveLength(2);
  });
});

describe('conversión de la tabla', () => {
  it('diferenciales en cm equivalen a coordenadas absolutas en m', () => {
    const abs = rowsToPoints([{ a: -30, b: 5 }, { a: -24, b: 2 }, { a: -4, b: 2 }], 'm', 'absolutas');
    const dif = rowsToPoints([{ a: -3000, b: 500 }, { a: 600, b: -300 }, { a: 2000, b: 0 }], 'cm', 'diferenciales');
    for (let i = 0; i < 3; i++) {
      close(dif[i].x, abs[i].x, 1e-12);
      close(dif[i].z, abs[i].z, 1e-12);
    }
  });
});
