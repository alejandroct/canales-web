/**
 * Lectura de secciones transversales exportadas desde Civil 3D (u otros programas):
 * - LandXML: <Alignment><CrossSects><CrossSect sta=".."><CrossSectSurf name=".."><PntList2D>offset cota ...
 *   y <DesignCrossSectSurf> con <CrossSectPnt>offset cota</CrossSectPnt> (superficies de corredor).
 * - DXF ASCII: polilíneas (LWPOLYLINE y POLYLINE/VERTEX), también dentro de bloques.
 * - Texto/CSV: dos columnas (offset, cota).
 * Sin dependencias del DOM, para poder probarlo en Node.
 */
import { HydraulicError } from './solvers';

export type XY = [number, number];

// ---------------------------------------------------------------------------
// LandXML
// ---------------------------------------------------------------------------

export interface LandXmlSurfaceSection {
  surface: string;
  points: XY[];
}

export interface LandXmlCrossSection {
  /** Estación (m) */
  sta: number;
  name: string;
  surfaces: LandXmlSurfaceSection[];
}

export interface LandXmlAlignment {
  name: string;
  sections: LandXmlCrossSection[];
}

const attr = (tag: string, name: string): string | undefined => {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m ? (m[2] ?? m[3]) : undefined;
};

const decode = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Bloques <tag ...>...</tag> (sin anidamiento del mismo tag), con la etiqueta de apertura. */
function blocks(xml: string, tag: string): { open: string; body: string }[] {
  const out: { open: string; body: string }[] = [];
  const re = new RegExp(`<(?:\\w+:)?${tag}\\b([^>]*?)(/?)>`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[2] === '/') {
      out.push({ open: m[0], body: '' });
      continue;
    }
    const close = new RegExp(`</(?:\\w+:)?${tag}\\s*>`, 'g');
    close.lastIndex = re.lastIndex;
    const c = close.exec(xml);
    if (!c) break;
    out.push({ open: m[0], body: xml.slice(re.lastIndex, c.index) });
    re.lastIndex = close.lastIndex;
  }
  return out;
}

function numbers(text: string): number[] {
  return text
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
}

function pairs(vals: number[]): XY[] {
  const out: XY[] = [];
  for (let i = 0; i + 1 < vals.length; i += 2) out.push([vals[i], vals[i + 1]]);
  return out;
}

export function parseLandXmlSections(xml: string): LandXmlAlignment[] {
  if (!/<(?:\w+:)?LandXML\b/i.test(xml)) throw new HydraulicError('El archivo no parece LandXML (falta la etiqueta <LandXML>).');
  const result: LandXmlAlignment[] = [];
  for (const al of blocks(xml, 'Alignment')) {
    const sections: LandXmlCrossSection[] = [];
    for (const cs of blocks(al.body, 'CrossSect')) {
      const sta = Number(attr(cs.open, 'sta'));
      const surfaces: LandXmlSurfaceSection[] = [];
      for (const surf of blocks(cs.body, 'CrossSectSurf')) {
        const pl = blocks(surf.body, 'PntList2D')[0];
        const pts = pl ? pairs(numbers(pl.body)) : [];
        if (pts.length) surfaces.push({ surface: decode(attr(surf.open, 'name') ?? 'Superficie'), points: pts });
      }
      for (const surf of blocks(cs.body, 'DesignCrossSectSurf')) {
        const pts = blocks(surf.body, 'CrossSectPnt')
          .map((p) => numbers(p.body))
          .filter((v) => v.length >= 2)
          .map((v) => [v[0], v[1]] as XY);
        if (pts.length) surfaces.push({ surface: decode(attr(surf.open, 'name') ?? 'Superficie de diseño'), points: pts });
      }
      if (surfaces.length && Number.isFinite(sta)) sections.push({ sta, name: decode(attr(cs.open, 'name') ?? ''), surfaces });
    }
    if (sections.length) result.push({ name: decode(attr(al.open, 'name') ?? 'Alineamiento'), sections });
  }
  if (!result.length) {
    throw new HydraulicError(
      'El LandXML no contiene secciones transversales (<CrossSects>). En Civil 3D, al exportar a LandXML active la exportación de secciones transversales del alineamiento.',
    );
  }
  return result;
}

/** Estación en formato 0+020.00 */
export function formatStation(sta: number): string {
  const km = Math.floor(sta / 1000);
  const m = sta - km * 1000;
  return `${km}+${m.toFixed(2).padStart(6, '0')}`;
}

// ---------------------------------------------------------------------------
// DXF
// ---------------------------------------------------------------------------

export interface DxfPolyline {
  layer: string;
  /** Bloque que la contiene (vacío si está en el espacio modelo) */
  block: string;
  closed: boolean;
  points: XY[];
}

export function parseDxfPolylines(dxf: string): DxfPolyline[] {
  if (dxf.startsWith('AutoCAD Binary DXF')) throw new HydraulicError('DXF binario no admitido: guárdelo como DXF ASCII.');
  const lines = dxf.split(/\r?\n/);
  const pairsList: [number, string][] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairsList.push([Number(lines[i].trim()), lines[i + 1].trim()]);
  if (!pairsList.some(([c, v]) => c === 0 && v === 'SECTION')) throw new HydraulicError('El archivo no parece un DXF (falta SECTION).');

  const out: DxfPolyline[] = [];
  let block = '';
  let i = 0;
  while (i < pairsList.length) {
    const [code, value] = pairsList[i];
    if (code !== 0) {
      i++;
      continue;
    }
    if (value === 'BLOCK') {
      block = '';
      for (let j = i + 1; j < pairsList.length && pairsList[j][0] !== 0; j++) if (pairsList[j][0] === 2) block = pairsList[j][1];
      i++;
    } else if (value === 'ENDBLK') {
      block = '';
      i++;
    } else if (value === 'LWPOLYLINE') {
      const pl: DxfPolyline = { layer: '0', block, closed: false, points: [] };
      let j = i + 1;
      for (; j < pairsList.length && pairsList[j][0] !== 0; j++) {
        const [c, v] = pairsList[j];
        if (c === 8) pl.layer = v;
        else if (c === 70) pl.closed = (Number(v) & 1) === 1;
        else if (c === 10) pl.points.push([Number(v), NaN]);
        else if (c === 20 && pl.points.length) pl.points[pl.points.length - 1][1] = Number(v);
      }
      if (pl.points.length >= 2) out.push(pl);
      i = j;
    } else if (value === 'POLYLINE') {
      const pl: DxfPolyline = { layer: '0', block, closed: false, points: [] };
      let j = i + 1;
      for (; j < pairsList.length && pairsList[j][0] !== 0; j++) {
        const [c, v] = pairsList[j];
        if (c === 8) pl.layer = v;
        else if (c === 70) pl.closed = (Number(v) & 1) === 1;
      }
      while (j < pairsList.length && pairsList[j][1] === 'VERTEX' && pairsList[j][0] === 0) {
        let x = NaN;
        let y = NaN;
        let k = j + 1;
        for (; k < pairsList.length && pairsList[k][0] !== 0; k++) {
          if (pairsList[k][0] === 10) x = Number(pairsList[k][1]);
          if (pairsList[k][0] === 20) y = Number(pairsList[k][1]);
        }
        pl.points.push([x, y]);
        j = k;
      }
      if (pl.points.length >= 2) out.push(pl);
      i = j;
    } else {
      i++;
    }
  }
  const valid = out.filter((p) => p.points.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y)));
  if (!valid.length) {
    throw new HydraulicError(
      'No se encontraron polilíneas en el DXF. En Civil 3D, convierta la vista de sección a objetos de AutoCAD (Exportar a AutoCAD o Descomponer) antes de guardar el DXF.',
    );
  }
  return valid;
}

export interface DxfToSectionOptions {
  /** Exageración vertical de la vista de sección (cota = Δy / VE); 1 si está dibujada a escala real */
  verticalExaggeration: number;
  /** Escala horizontal (offset = Δx / escala); normalmente 1 */
  horizontalScale?: number;
  /** Cota real del punto más bajo. Si no se da, se conserva la Y del dibujo. */
  bottomElevation?: number;
}

/** Una línea leída de un dibujo CAD (polilínea del DXF o texto del comando LIST). */
export interface CadShape {
  points: XY[];
  closed: boolean;
  /** Puntos de una tabla (Excel/CSV) con offsets reales: se conservan, no se miden desde el primer punto. */
  tabular?: boolean;
}

export interface SectionFromShape {
  /** (offset, cota) de izquierda a derecha */
  points: XY[];
  /** Polilínea cerrada: cota media del borde superior (posible superficie de agua) */
  waterLevel?: number;
  /** Diferencia de cotas a lo largo del borde superior (0 si es horizontal) */
  waterLevelSpread?: number;
  fromClosed: boolean;
}

/**
 * Separa un contorno cerrado (p. ej. el área mojada dibujada como polilínea cerrada) en su
 * borde inferior (fondo y taludes) y su borde superior (superficie de agua), cortando en los
 * vértices extremos izquierdo y derecho.
 */
export function splitClosedSection(ring: XY[]): { ground: XY[]; top: XY[] } {
  let pts = ring.slice();
  if (pts.length > 2) {
    const [a, b] = [pts[0], pts[pts.length - 1]];
    if (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9) pts = pts.slice(0, -1);
  }
  if (pts.length < 3) throw new HydraulicError('El contorno cerrado necesita al menos 3 vértices.');
  // Extremos: menor y mayor x; en empate (pared vertical), el vértice más alto.
  let iL = 0;
  let iR = 0;
  pts.forEach(([x, y], i) => {
    const [lx, ly] = pts[iL];
    const [rx, ry] = pts[iR];
    if (x < lx - 1e-9 || (Math.abs(x - lx) <= 1e-9 && y > ly)) iL = i;
    if (x > rx + 1e-9 || (Math.abs(x - rx) <= 1e-9 && y > ry)) iR = i;
  });
  const n = pts.length;
  const walk = (dir: 1 | -1): XY[] => {
    const out: XY[] = [pts[iL]];
    let i = iL;
    while (i !== iR) {
      i = (i + dir + n) % n;
      out.push(pts[i]);
    }
    return out;
  };
  const a = walk(1);
  const b = walk(-1);
  const meanY = (c: XY[]) => {
    const inner = c.length > 2 ? c.slice(1, -1) : c;
    return inner.reduce((s, p) => s + p[1], 0) / inner.length;
  };
  return meanY(a) <= meanY(b) ? { ground: a, top: b } : { ground: b, top: a };
}

/**
 * Convierte una línea del dibujo a (offset, cota). El offset se mide desde el punto de la
 * izquierda. Si la línea es cerrada, se usa su borde inferior como sección y el superior
 * como nivel de agua.
 */
export function shapeToSection(shape: CadShape, o: DxfToSectionOptions): SectionFromShape {
  if (!(o.verticalExaggeration > 0)) throw new HydraulicError('La exageración vertical debe ser mayor que cero.');
  const hs = o.horizontalScale && o.horizontalScale > 0 ? o.horizontalScale : 1;
  let pts = shape.points.slice();
  const first = pts[0];
  const last = pts[pts.length - 1];
  const closed = shape.closed || (pts.length > 3 && Math.abs(first[0] - last[0]) < 1e-9 && Math.abs(first[1] - last[1]) < 1e-9);
  let top: XY[] | undefined;
  if (closed) {
    const parts = splitClosedSection(pts);
    pts = parts.ground;
    top = parts.top;
  } else if (pts[0][0] > pts[pts.length - 1][0]) {
    pts = pts.reverse();
  }
  const x0 = shape.tabular ? 0 : pts[0][0];
  const ymin = Math.min(...pts.map((p) => p[1]));
  const base = o.bottomElevation ?? ymin;
  const z = (y: number) => base + (y - ymin) / o.verticalExaggeration;
  const out: SectionFromShape = { points: pts.map(([x, y]) => [(x - x0) / hs, z(y)]), fromClosed: closed };
  if (top) {
    const ys = top.map((p) => z(p[1]));
    out.waterLevel = ys.reduce((s, v) => s + v, 0) / ys.length;
    out.waterLevelSpread = Math.max(...ys) - Math.min(...ys);
  }
  return out;
}

/** Compatibilidad: polilínea del DXF a puntos (offset, cota). */
export function dxfToSection(pl: DxfPolyline, o: DxfToSectionOptions): XY[] {
  return shapeToSection(pl, o).points;
}

// ---------------------------------------------------------------------------
// Texto / CSV
// ---------------------------------------------------------------------------

/**
 * Dos columnas numéricas (offset, cota). Acepta separador tabulador, punto y coma, espacio
 * o coma (si no hay otro separador), y coma decimal. Ignora encabezados y líneas no numéricas.
 */
export function parseXYText(text: string): XY[] {
  const out: XY[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const t = raw.trim();
    if (!t) continue;
    let parts = t.split(/[\t;]+/);
    if (parts.length < 2) parts = t.split(/\s+/);
    if (parts.length < 2) parts = t.split(',');
    const nums = parts.map((p) => Number(p.trim().replace(',', '.')));
    if (nums.length >= 2 && Number.isFinite(nums[0]) && Number.isFinite(nums[1])) out.push([nums[0], nums[1]]);
  }
  if (out.length < 2) throw new HydraulicError('No se encontraron al menos dos filas con offset y cota.');
  return out;
}

/**
 * Texto copiado de AutoCAD/Civil 3D: la salida del comando LIST (líneas con "X=… Y=…",
 * en inglés o en español) o dos columnas de números. Detecta si la polilínea es cerrada.
 */
export function parseCadText(text: string): CadShape {
  const re = /X\s*=\s*(-?\d+(?:[.,]\d+)?(?:[eE][-+]?\d+)?)\s*,?\s*Y\s*=\s*(-?\d+(?:[.,]\d+)?(?:[eE][-+]?\d+)?)/g;
  const pts: XY[] = [];
  for (const line of text.split(/\r?\n/)) {
    // Los arcos de la polilínea listan su centro ("center"/"centro"): no es un vértice.
    if (/cent(er|ro)/i.test(line)) continue;
    let m: RegExpExecArray | null;
    re.lastIndex = 0;
    while ((m = re.exec(line))) pts.push([Number(m[1].replace(',', '.')), Number(m[2].replace(',', '.'))]);
  }
  if (pts.length >= 2) {
    // LIST de una polilínea: el primer "X= Y=" puede repetirse como último vértice si se cerró a mano.
    const closed = /\b(closed|cerrad[ao])\b/i.test(text) && !/\b(open|abiert[ao])\b/i.test(text);
    return { points: pts, closed };
  }
  return { points: parseXYText(text), closed: false, tabular: true };
}

/** Deja solo los puntos entre dos offsets (con interpolación en los bordes) y ordena de izquierda a derecha. */
export function clipOffsets(points: XY[], from?: number, to?: number): XY[] {
  let pts = points.slice();
  if (pts.length >= 2 && pts[0][0] > pts[pts.length - 1][0]) pts = pts.reverse();
  const lo = from ?? -Infinity;
  const hi = to ?? Infinity;
  if (lo >= hi) throw new HydraulicError('El offset inicial debe ser menor que el final.');
  const out: XY[] = [];
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i];
    if (i > 0) {
      const [px, py] = pts[i - 1];
      for (const b of [lo, hi]) {
        if (Number.isFinite(b) && ((px < b && x > b) || (px > b && x < b))) out.push([b, py + ((y - py) * (b - px)) / (x - px)]);
      }
    }
    if (x >= lo && x <= hi) out.push([x, y]);
  }
  out.sort((a, b) => a[0] - b[0]);
  if (out.length < 3) throw new HydraulicError('Quedan menos de 3 puntos entre los offsets indicados.');
  return out;
}
