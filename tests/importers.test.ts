import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { clipOffsets, dxfToSection, formatStation, parseDxfPolylines, parseLandXmlSections, parseXYText } from '../src/engine';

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
  it('rechaza polilíneas cerradas', () => {
    expect(() => dxfToSection(pls[1], { verticalExaggeration: 1 })).toThrow(/cerrada/);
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
