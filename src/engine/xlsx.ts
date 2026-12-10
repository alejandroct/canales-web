/**
 * Lector mínimo de libros de Excel (.xlsx) sin dependencias: descomprime el ZIP con
 * DecompressionStream (navegadores actuales y Node 18+) y lee los valores de las celdas.
 * No evalúa fórmulas: usa el último valor calculado que guardó Excel.
 */
import { HydraulicError } from './solvers';
import { XY } from './importers';

export type Cell = string | number | null;

export interface Sheet {
  name: string;
  /** Filas × columnas (índice 0 = columna A) */
  rows: Cell[][];
}

// ---------------------------------------------------------------------------
// ZIP
// ---------------------------------------------------------------------------

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([data.slice()]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function unzip(buf: ArrayBuffer, wanted: (name: string) => boolean): Promise<Map<string, string>> {
  const bytes = new Uint8Array(buf);
  const dv = new DataView(buf);
  // Fin del directorio central: firma 0x06054b50 en los últimos 64 KiB
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new HydraulicError('El archivo no es un libro de Excel .xlsx válido.');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out = new Map<string, string>();
  for (let k = 0; k < count; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new HydraulicError('El archivo .xlsx está dañado.');
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true);
    const xlen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (!wanted(name)) continue;
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const raw = bytes.subarray(start, start + csize);
    if (method === 0) out.set(name, dec.decode(raw));
    else if (method === 8) out.set(name, dec.decode(await inflateRaw(raw)));
    else throw new HydraulicError(`El .xlsx usa una compresión no soportada (método ${method}).`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// XML de la hoja
// ---------------------------------------------------------------------------

const unescapeXml = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');

/** Texto de todos los <t> dentro de un fragmento (cadenas con formato enriquecido). */
const allText = (xml: string) => [...xml.matchAll(/<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => unescapeXml(m[1])).join('');

const attr = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];

/** "AB12" → índice de columna 27 */
function colIndex(ref: string): number {
  const letters = ref.match(/^[A-Z]+/i)?.[0].toUpperCase() ?? 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function colName(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function parseSheet(xml: string, shared: string[]): Cell[][] {
  const rows: Cell[][] = [];
  for (const rm of xml.matchAll(/<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    const r = Number(attr(rm[1], 'r') ?? rows.length + 1) - 1;
    const row: Cell[] = [];
    let next = 0;
    for (const cm of (rm[2] ?? '').matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const ref = attr(cm[1], 'r');
      const c = ref ? colIndex(ref) : next;
      next = c + 1;
      const t = attr(cm[1], 't');
      const body = cm[2] ?? '';
      const v = body.match(/<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1];
      let val: Cell = null;
      if (t === 's') val = v !== undefined ? (shared[Number(v)] ?? '') : null;
      else if (t === 'inlineStr') val = allText(body);
      else if (t === 'str' || t === 'e') val = v !== undefined ? unescapeXml(v) : null;
      else if (t === 'b') val = v === '1' ? 'VERDADERO' : 'FALSO';
      else if (v !== undefined) {
        const n = Number(v);
        val = Number.isFinite(n) ? n : unescapeXml(v);
      }
      row[c] = val;
    }
    for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = null;
    rows[r] = row;
  }
  for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
  return rows;
}

/** Lee todas las hojas de un .xlsx (en el orden del libro). */
export async function readXlsx(buf: ArrayBuffer): Promise<Sheet[]> {
  const head = new Uint8Array(buf.slice(0, 8));
  if (head[0] === 0xd0 && head[1] === 0xcf) {
    throw new HydraulicError('Es un archivo .xls antiguo: ábralo en Excel y guárdelo como .xlsx (o copie y pegue las columnas).');
  }
  if (!(head[0] === 0x50 && head[1] === 0x4b)) throw new HydraulicError('El archivo no es un libro de Excel .xlsx.');
  const files = await unzip(buf, (n) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(n));
  const wb = files.get('xl/workbook.xml');
  if (!wb) throw new HydraulicError('El archivo no es un libro de Excel .xlsx.');
  const shared = [...(files.get('xl/sharedStrings.xml') ?? '').matchAll(/<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) => allText(m[1]));
  const rels = new Map<string, string>();
  for (const m of (files.get('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], 'Id');
    const target = attr(m[0], 'Target');
    if (id && target) rels.set(id, target.replace(/^\/?(xl\/)?/, 'xl/'));
  }
  const sheets: Sheet[] = [];
  for (const m of wb.matchAll(/<(?:\w+:)?sheet\b[^>]*>/g)) {
    const name = unescapeXml(attr(m[0], 'name') ?? `Hoja${sheets.length + 1}`);
    const rid = m[0].match(/\br:id="([^"]*)"/)?.[1] ?? attr(m[0], 'id');
    const path = (rid && rels.get(rid)) || `xl/worksheets/sheet${sheets.length + 1}.xml`;
    const xml = files.get(path);
    if (xml) sheets.push({ name, rows: parseSheet(xml, shared) });
  }
  if (!sheets.length) throw new HydraulicError('El libro no tiene hojas con datos.');
  return sheets;
}

// ---------------------------------------------------------------------------
// De la hoja a puntos (x, y)
// ---------------------------------------------------------------------------

const toNum = (c: Cell): number | undefined => {
  if (typeof c === 'number') return c;
  if (typeof c === 'string') {
    const t = c.trim().replace(',', '.');
    if (t !== '' && Number.isFinite(Number(t))) return Number(t);
  }
  return undefined;
};

export interface ColumnGuess {
  x: number;
  y: number;
  /** Fila del encabezado (si se encontró) */
  headerRow?: number;
  /** Columnas con al menos 2 números, con su encabezado si lo hay */
  columns: { index: number; label: string; count: number }[];
}

const X_HEADER = /^(x|offset|desplazamiento|distancia|dist\.?|progresiva|abscisa|estaci[oó]n)\b/i;
const Y_HEADER = /^(y|z|cota|elevaci[oó]n|elev\.?|altura|nivel)\b/i;

/** Adivina qué columnas son X e Y: por encabezado; si no, las dos primeras numéricas que no sean una numeración 1, 2, 3… */
export function guessColumns(rows: Cell[][]): ColumnGuess {
  const width = Math.max(0, ...rows.map((r) => r.length));
  const counts = Array.from({ length: width }, (_, c) => rows.filter((r) => toNum(r[c] ?? null) !== undefined).length);
  // Encabezado: la primera fila con texto en alguna columna numérica
  let headerRow: number | undefined;
  for (let r = 0; r < rows.length && headerRow === undefined; r++) {
    const row = rows[r];
    if (row.some((c, i) => typeof c === 'string' && toNum(c) === undefined && c.trim() !== '' && counts[i] >= 2)) headerRow = r;
    else if (row.some((c) => toNum(c) !== undefined)) break;
  }
  const label = (c: number) => {
    const h = headerRow !== undefined ? rows[headerRow][c] : null;
    return `${colName(c)}${typeof h === 'string' && h.trim() ? ` · ${h.trim()}` : ''}`;
  };
  const columns = counts.map((count, index) => ({ index, label: label(index), count })).filter((c) => c.count >= 2);
  if (columns.length < 2) throw new HydraulicError('La hoja no tiene al menos dos columnas con números (X e Y).');
  const head = (c: number) => (headerRow !== undefined ? String(rows[headerRow][c] ?? '').trim() : '');
  let x = columns.find((c) => X_HEADER.test(head(c.index)))?.index;
  let y = columns.find((c) => c.index !== x && Y_HEADER.test(head(c.index)))?.index;
  const isCounter = (c: number) => {
    const v = rows.map((r) => toNum(r[c] ?? null)).filter((n): n is number => n !== undefined);
    return v.length >= 2 && v.every((n, i) => Number.isInteger(n) && (i === 0 || n === v[i - 1] + 1));
  };
  const free = columns.filter((c) => c.index !== x && c.index !== y && !isCounter(c.index) && !/^(n[°º.]?|nro\.?|punto|pto\.?|id|item)$/i.test(head(c.index)));
  if (x === undefined) x = free.shift()?.index ?? columns[0].index;
  if (y === undefined) y = free.find((c) => c.index !== x)?.index ?? columns.find((c) => c.index !== x)!.index;
  return { x, y, headerRow, columns };
}

/** Pares (x, y) de dos columnas, en el orden de las filas; salta filas sin ambos números. */
export function sheetPoints(rows: Cell[][], xCol: number, yCol: number): XY[] {
  const out: XY[] = [];
  for (const r of rows) {
    const x = toNum(r[xCol] ?? null);
    const y = toNum(r[yCol] ?? null);
    if (x !== undefined && y !== undefined) out.push([x, y]);
  }
  if (out.length < 2) throw new HydraulicError('Las columnas elegidas no tienen al menos dos filas con números.');
  return out;
}
