import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { colName, guessColumns, readXlsx, sheetPoints } from '../src/engine';

const load = () => {
  const b = readFileSync(new URL('./fixtures/puntos.xlsx', import.meta.url));
  return readXlsx(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
};

describe('lector de Excel (.xlsx)', () => {
  it('lee las hojas en el orden del libro, con nombres y textos', async () => {
    const sheets = await load();
    expect(sheets.map((s) => s.name)).toEqual(['Notas & otros', 'Sección']);
    const rows = sheets[1].rows;
    expect(rows[1][1]).toBe('Sección km 1+000');
    expect(rows[3].slice(5, 8)).toEqual(['Punto', 'X (m)', 'Y (m)']);
    expect(rows[11][5]).toBe('fin');
  });

  it('elige X e Y por el encabezado y salta la numeración de puntos', async () => {
    const rows = (await load())[1].rows;
    const g = guessColumns(rows);
    expect([colName(g.x), colName(g.y)]).toEqual(['G', 'H']);
    expect(g.headerRow).toBe(3);
    expect(sheetPoints(rows, g.x, g.y)).toEqual([[-2, 1], [0, 0], [4, 0.01], [8, 0.05], [12, 0.2], [14, 1]]);
  });

  it('sin encabezado: salta una columna 1, 2, 3…', () => {
    const rows = [[1, 0, 5], [2, 1.5, 4], [3, 3.2, 4.5]];
    const g = guessColumns(rows);
    expect([g.x, g.y]).toEqual([1, 2]);
  });

  it('rechaza hojas sin dos columnas numéricas y archivos que no son .xlsx', async () => {
    const sheets = await load();
    expect(() => guessColumns(sheets[0].rows)).toThrow(/dos columnas/);
    await expect(readXlsx(new TextEncoder().encode('x,y\n1,2').buffer)).rejects.toThrow(/xlsx/);
    await expect(readXlsx(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]).buffer)).rejects.toThrow(/\.xls antiguo/);
  });
});
