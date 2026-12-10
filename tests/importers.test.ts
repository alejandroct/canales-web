import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { clipOffsets, dxfToSection, formatStation, parseCadText, parseDxfPolylines, parseLandXmlSections, parseXYText, shapeToSection, splitClosedSection } from '../src/engine';

const fixture = (f: string) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');

describe('LandXML de Civil 3D', () => {
  const als = parseLandXmlSections(fixture('seccion.xml'));
  it('lee alineamientos, estaciones y superficies', () => {
    expect(als).toHaveLength(1);
    expect(als[0].name).toBe('Eje Canal & Dique');
    expect(als[0].sections.map((s) => s.sta)).toEqual([20, 1040.5]);
    const s = als[0].sections[0];
    expect(s.surfaces.map((x) => x.surface)).toEqual(['Terreno Natural', 'Corredor - Superficie']);
    expect(s.surfaces[0].points).toHaveLength(7);
    expect(s.surfaces[0].points[3]).toEqual([2, 98]);
    expect(s.surfaces[1].points).toEqual([[-3, 98.5], [0, 97.5], [3, 98.5]]);
  });
  it('estación con formato km+m', () => {
    expect(formatStation(20)).toBe('0+020.00');
    expect(formatStation(1040.5)).toBe('1+040.50');
  });
  it('rechaza archivos sin secciones o que no son LandXML', () => {
    expect(() => parseLandXmlSections('<LandXML><Alignments/></LandXML>')).toThrow(/secciones transversales/);
    expect(() => parseLandXmlSections('<foo/>')).toThrow(/LandXML/);
  });
});

describe('DXF', () => {
  const pls = parseDxfPolylines(fixture('seccion.dxf'));
  it('lee LWPOLYLINE dentro de bloques y POLYLINE con VERTEX', () => {
    expect(pls).toHaveLength(2);
    expect(pls[0]).toMatchObject({ layer: 'C-SECC-TERRENO', block: '*U12', closed: false });
    expect(pls[0].points).toEqual([[1000, 500], [1006, 470], [1014, 470], [1020, 500]]);
    expect(pls[1]).toMatchObject({ layer: 'MARCO', closed: true });
  });
  it('quita la exageración vertical y ubica la cota del fondo', () => {
    const pts = dxfToSection(pls[0], { verticalExaggeration: 10, bottomElevation: 97 });
    expect(pts).toEqual([[0, 100], [6, 97], [14, 97], [20, 100]]);
  });
  it('sin cota indicada conserva la Y del dibujo', () => {
    expect(dxfToSection(pls[0], { verticalExaggeration: 1 })).toEqual([[0, 500], [6, 470], [14, 470], [20, 500]]);
  });
});

describe('texto y recorte por offsets', () => {
  it('lee CSV con encabezado y coma decimal', () => {
    expect(parseXYText('Offset;Cota\n-5,5;101,2\n0;99\n5;101')).toEqual([[-5.5, 101.2], [0, 99], [5, 101]]);
    expect(parseXYText('x,y\n-5,101\n0,99\n5,101')).toEqual([[-5, 101], [0, 99], [5, 101]]);
  });
  it('recorta interpolando en los bordes', () => {
    const pts = clipOffsets([[-15, 103], [-9, 100], [9, 100], [15, 103]], -12, 12);
    expect(pts[0]).toEqual([-12, 101.5]);
    expect(pts[pts.length - 1]).toEqual([12, 101.5]);
    expect(pts).toHaveLength(4);
  });
});

// Canal dibujado como contorno cerrado (como en Civil 3D): borde superior = superficie de agua
const LIST_EN = `
                  LWPOLYLINE  Layer: "CANAL"
                            Space: Model space
                   Handle = 2a5
            Closed
    Constant width    0.0000
              area   112.3456
         perimeter   245.1234

          at point  X=1000.0000  Y= 101.0000  Z=   0.0000
          at point  X=1005.0000  Y= 100.0000  Z=   0.0000
          at point  X=1060.0000  Y= 100.0300  Z=   0.0000
          at point  X=1115.0000  Y= 100.0500  Z=   0.0000
          at point  X=1120.0000  Y= 101.0000  Z=   0.0000
`;
const LIST_ES = LIST_EN.replace(/at point/g, 'en punto').replace('Closed', 'Cerrada').replace(/(\d)\.(\d)/g, '$1,$2');

describe('polilíneas cerradas y comando LIST', () => {
  it('lee la salida de LIST en inglés y en español (coma decimal)', () => {
    for (const t of [LIST_EN, LIST_ES]) {
      const shape = parseCadText(t);
      expect(shape.closed).toBe(true);
      expect(shape.points).toHaveLength(5);
      expect(shape.points[2]).toEqual([1060, 100.03]);
    }
  });

  it('ignora el centro de los arcos', () => {
    const t = 'at point X=0 Y=1 Z=0\n bulge 0.2\n center X=5 Y=-3 Z=0\n at point X=10 Y=1 Z=0';
    expect(parseCadText(t).points).toEqual([[0, 1], [10, 1]]);
  });

  it('contorno cerrado: fondo = borde inferior, nivel de agua = borde superior', () => {
    const r = shapeToSection(parseCadText(LIST_EN), { verticalExaggeration: 1 });
    expect(r.fromClosed).toBe(true);
    expect(r.points).toEqual([[0, 101], [5, 100], [60, 100.03], [115, 100.05], [120, 101]]);
    expect(r.waterLevel).toBe(101);
    expect(r.waterLevelSpread).toBe(0);
  });

  it('el contorno puede estar dibujado en cualquier sentido y con el primer vértice repetido', () => {
    const ring: [number, number][] = [[120, 101], [0, 101], [5, 100], [115, 100], [120, 101]];
    const { ground, top } = splitClosedSection(ring);
    expect(ground).toEqual([[0, 101], [5, 100], [115, 100], [120, 101]]);
    expect(top).toEqual([[0, 101], [120, 101]]);
  });

  it('pared vertical en el extremo: el fondo incluye la pared', () => {
    const { ground } = splitClosedSection([[0, 2], [0, 0], [4, 0], [4, 2]]);
    expect(ground).toEqual([[0, 2], [0, 0], [4, 0], [4, 2]]);
  });
});

describe('tablas con offsets reales', () => {
  it('Excel/CSV conserva la X; un dibujo CAD se mide desde el primer punto', () => {
    const tab = parseCadText('X\tY\n-2.01\t1.005\n0\t0\n5\t1.005');
    expect(tab.tabular).toBe(true);
    expect(shapeToSection(tab, { verticalExaggeration: 1 }).points[0]).toEqual([-2.01, 1.005]);
    const cad = parseCadText('at point X=100 Y=5\nat point X=110 Y=4\nat point X=120 Y=5');
    expect(shapeToSection(cad, { verticalExaggeration: 1 }).points[0]).toEqual([0, 5]);
  });
});
