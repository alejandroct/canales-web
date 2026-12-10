/**
 * Panel para importar una sección desde Civil 3D / AutoCAD:
 * archivo LandXML, DXF o texto/CSV, o texto pegado (salida del comando LIST o dos columnas).
 */
import {
  CadShape,
  clipOffsets,
  DxfPolyline,
  formatStation,
  LandXmlAlignment,
  parseCadText,
  parseDxfPolylines,
  parseLandXmlSections,
  guessColumns,
  readXlsx,
  Sheet,
  sheetPoints,
  shapeToSection,
  XY,
} from '../engine';
import { errorBox, fmt, h, noteBox } from './dom';

type Source =
  | { kind: 'landxml'; name: string; alignments: LandXmlAlignment[] }
  | { kind: 'dxf'; name: string; polylines: DxfPolyline[] }
  | { kind: 'shape'; name: string; shape: CadShape }
  | { kind: 'xlsx'; name: string; sheets: Sheet[] };

export interface ImportResult {
  points: XY[];
  n: number;
  label: string;
  /** Cota de agua tomada del borde superior de una polilínea cerrada */
  waterLevel?: number;
}

interface Candidate {
  pts: XY[];
  label: string;
  waterLevel?: number;
  waterSpread?: number;
}

let uid = 0;
const newId = () => `imp-${++uid}`;

function field(label: string, control: HTMLElement, hint?: string): HTMLElement {
  const cid = newId();
  control.id = cid;
  return h('div', { class: 'field' }, h('label', { for: cid }, label), control, hint ? h('small', { class: 'hint' }, hint) : null);
}

function selectEl(options: [string, string][], onChange: () => void): HTMLSelectElement {
  return h('select', { onchange: onChange }, ...options.map(([v, l]) => h('option', { value: v }, l))) as HTMLSelectElement;
}

function numInput(value: string, placeholder = '', onInput?: () => void): HTMLInputElement {
  return h('input', { type: 'text', inputmode: 'decimal', value, placeholder, oninput: onInput }) as HTMLInputElement;
}

const num = (s: string) => {
  const t = s.trim().replace(',', '.');
  return t === '' ? undefined : Number(t);
};

export function importPanel(onLoad: (r: ImportResult) => void, onClose: () => void): HTMLElement {
  let current: (() => Candidate) | undefined;

  const fileInput = h('input', { type: 'file', accept: '.xlsx,.xlsm,.xls,.xml,.landxml,.dxf,.csv,.txt', onchange: () => readFile() }) as HTMLInputElement;
  const pasteArea = h('textarea', {
    rows: 5,
    spellcheck: false,
    class: 'points',
    placeholder: 'Pegue aquí la salida del comando LIST de AutoCAD/Civil 3D (líneas con X= … Y= …) o dos columnas: offset y cota.',
  }) as HTMLTextAreaElement;
  let pasteTimer: number | undefined;
  pasteArea.addEventListener('input', () => {
    clearTimeout(pasteTimer);
    pasteTimer = window.setTimeout(readPasted, 250);
  });

  const specific = h('div', { class: 'imp-specific' });
  const preview = h('div', { class: 'imp-preview', 'aria-live': 'polite' });
  const fromIn = numInput('', 'sin límite', () => update());
  const toIn = numInput('', 'sin límite', () => update());
  const nIn = numInput('0.035', '', () => update());
  const useWater = h('input', { type: 'checkbox', checked: true, onchange: () => update() }) as HTMLInputElement;
  const waterBox = h('label', { class: 'check', hidden: true }, useWater, h('span', {}, ''));
  const loadBtn = h('button', { type: 'button', class: 'btn primary', disabled: true, onclick: () => load() }, 'Cargar en la tabla') as HTMLButtonElement;

  function reset() {
    specific.replaceChildren();
    preview.replaceChildren();
    current = undefined;
    loadBtn.disabled = true;
    waterBox.hidden = true;
  }

  function setSource(src: Source) {
    reset();
    if (src.kind === 'landxml') buildLandXml(src.alignments);
    else if (src.kind === 'dxf') buildDxf(src);
    else if (src.kind === 'xlsx') buildXlsx(src);
    else buildShape(() => src.shape, src.name);
    update();
  }

  async function readFile() {
    const f = fileInput.files?.[0];
    reset();
    if (!f) return;
    pasteArea.value = '';
    try {
      const ext = f.name.toLowerCase().split('.').pop() ?? '';
      if (ext === 'xlsx' || ext === 'xlsm' || ext === 'xls') {
        setSource({ kind: 'xlsx', name: f.name, sheets: await readXlsx(await f.arrayBuffer()) });
        return;
      }
      const text = await f.text();
      if (ext === 'xml' || ext === 'landxml' || /^\s*(<\?xml|<LandXML)/i.test(text)) {
        setSource({ kind: 'landxml', name: f.name, alignments: parseLandXmlSections(text) });
      } else if (ext === 'dxf' || /^\s*0\s*\r?\nSECTION/.test(text)) {
        setSource({ kind: 'dxf', name: f.name, polylines: parseDxfPolylines(text) });
      } else {
        setSource({ kind: 'shape', name: f.name, shape: parseCadText(text) });
      }
    } catch (e) {
      preview.replaceChildren(errorBox(e instanceof Error ? e.message : String(e)));
    }
  }

  function readPasted() {
    reset();
    if (!pasteArea.value.trim()) return;
    fileInput.value = '';
    try {
      const shape = parseCadText(pasteArea.value);
      setSource({ kind: 'shape', name: `Texto pegado${shape.closed ? ' (polilínea cerrada)' : ''}`, shape });
    } catch (e) {
      preview.replaceChildren(errorBox(e instanceof Error ? e.message : String(e)));
    }
  }

  function buildLandXml(als: LandXmlAlignment[]) {
    const alSel = selectEl(als.map((a, i) => [String(i), `${a.name} (${a.sections.length} secciones)`]), () => {
      fillStations();
      update();
    });
    const staSel = selectEl([], () => {
      fillSurfaces();
      update();
    });
    const surfSel = selectEl([], () => update());
    const fillStations = () => {
      const al = als[Number(alSel.value)];
      staSel.replaceChildren(...al.sections.map((s, i) => h('option', { value: String(i) }, `${formatStation(s.sta)}${s.name ? ` · ${s.name}` : ''}`)));
      fillSurfaces();
    };
    const fillSurfaces = () => {
      const sec = als[Number(alSel.value)].sections[Number(staSel.value) || 0];
      surfSel.replaceChildren(...sec.surfaces.map((s, i) => h('option', { value: String(i) }, `${s.surface} (${s.points.length} puntos)`)));
    };
    fillStations();
    specific.append(
      field('Alineamiento', alSel),
      field('Estación (línea de muestreo)', staSel),
      field('Superficie', surfSel, 'Terreno natural, superficie de corredor u otra superficie muestreada.'),
    );
    current = () => {
      const al = als[Number(alSel.value)];
      const sec = al.sections[Number(staSel.value)];
      const surf = sec.surfaces[Number(surfSel.value)];
      return { pts: surf.points, label: `${al.name} · ${formatStation(sec.sta)} · ${surf.surface}` };
    };
  }

  /** Controles comunes para líneas de dibujo: exageración vertical y cota del fondo. */
  function buildShape(getShape: () => CadShape, name: string, extra?: HTMLElement) {
    const veIn = numInput('1', '', () => update());
    const zIn = numInput('', 'se conserva la Y del dibujo', () => update());
    specific.append(
      ...(extra ? [extra] : []),
      field('Exageración vertical', veIn, '1 si la sección está dibujada a escala real; en una vista de sección de Civil 3D, la de su estilo (p. ej. 10).'),
      field('Cota real del punto más bajo (m)', zIn, 'Opcional: si la deja vacía se usa la coordenada Y del dibujo como cota.'),
    );
    current = () => {
      const r = shapeToSection(getShape(), { verticalExaggeration: num(veIn.value) ?? NaN, bottomElevation: num(zIn.value) });
      return { pts: r.points, label: name, waterLevel: r.waterLevel, waterSpread: r.waterLevelSpread };
    };
  }

  function buildXlsx(src: { name: string; sheets: Sheet[] }) {
    const usable = src.sheets.filter((sh) => {
      try {
        guessColumns(sh.rows);
        return true;
      } catch {
        return false;
      }
    });
    if (!usable.length) throw new Error('Ninguna hoja del libro tiene dos columnas con números (X e Y).');
    const sheetSel = selectEl(usable.map((sh, i) => [String(i), sh.name]), () => {
      fillColumns();
      update();
    });
    const xSel = selectEl([], () => update());
    const ySel = selectEl([], () => update());
    const fillColumns = () => {
      const g = guessColumns(usable[Number(sheetSel.value)].rows);
      for (const sel of [xSel, ySel]) sel.replaceChildren(...g.columns.map((c) => h('option', { value: String(c.index) }, `${c.label} (${c.count} números)`)));
      xSel.value = String(g.x);
      ySel.value = String(g.y);
    };
    fillColumns();
    const name = src.name.replace(/\.[^.]+$/, '');
    buildShape(
      () => ({ points: sheetPoints(usable[Number(sheetSel.value)].rows, Number(xSel.value), Number(ySel.value)), closed: false, tabular: true }),
      name,
      h(
        'div',
        {},
        ...(usable.length > 1 ? [field('Hoja', sheetSel)] : []),
        h('div', { class: 'imp-row imp-row-2' }, field('Columna X (offset)', xSel), field('Columna Y (cota)', ySel)),
      ),
    );
    current = ((base) => () => ({ ...base(), label: `${name} · ${usable[Number(sheetSel.value)].name}` }))(current!);
  }

  function buildDxf(src: { name: string; polylines: DxfPolyline[] }) {
    const pls = src.polylines;
    const plSel = selectEl(
      pls.map((p, i) => {
        const xs = p.points.map((q) => q[0]);
        return [String(i), `${i + 1}. Capa ${p.layer}${p.block ? ` · bloque ${p.block}` : ''} · ${p.points.length} vértices${p.closed ? ' · cerrada' : ''} · ancho ${fmt(Math.max(...xs) - Math.min(...xs), 2)}`];
      }),
      () => update(),
    );
    // Por defecto, la polilínea con más vértices (suele ser el terreno o el contorno del canal)
    let best = 0;
    pls.forEach((p, i) => {
      if (p.points.length > pls[best].points.length) best = i;
    });
    plSel.value = String(best);
    buildShape(
      () => pls[Number(plSel.value)],
      `${src.name}`,
      field('Polilínea de la sección', plSel, 'Línea de terreno (abierta) o contorno del canal (cerrada: se toma el borde inferior como fondo).'),
    );
  }

  function candidate(): ImportResult & { spread?: number } {
    const c = current!();
    const points = clipOffsets(c.pts, num(fromIn.value), num(toIn.value));
    const n = num(nIn.value);
    if (!(n !== undefined && n > 0)) throw new Error('Ingrese una rugosidad n por defecto mayor que cero.');
    return { points, n, label: c.label, waterLevel: c.waterLevel, spread: c.waterSpread };
  }

  function update() {
    preview.replaceChildren();
    loadBtn.disabled = true;
    waterBox.hidden = true;
    if (!current) return;
    try {
      const c = candidate();
      const ys = c.points.map((p) => p[1]);
      const lines = [
        `${c.label}: ${c.points.length} puntos · ancho ${fmt(c.points[c.points.length - 1][0] - c.points[0][0], 2)} m · cota ${fmt(Math.min(...ys), 3)} a ${fmt(Math.max(...ys), 3)} m (altura ${fmt(Math.max(...ys) - Math.min(...ys), 3)} m)`,
      ];
      if (c.waterLevel !== undefined) {
        waterBox.hidden = false;
        (waterBox.lastChild as HTMLElement).textContent = ` Usar el borde superior como nivel de agua (cota ${fmt(c.waterLevel, 3)} m) y calcular el caudal`;
        lines.push('Polilínea cerrada: se usa el borde inferior como fondo y taludes.');
        if ((c.spread ?? 0) > 0.001) lines.push(`Atención: el borde superior no es horizontal (varía ${fmt(c.spread, 3)} m); se usa su cota media.`);
      }
      preview.append(noteBox(lines.join(' ')));
      loadBtn.disabled = false;
    } catch (e) {
      preview.append(errorBox(e instanceof Error ? e.message : String(e)));
    }
  }

  function load() {
    if (!current) return;
    const c = candidate();
    onLoad({ points: c.points, n: c.n, label: c.label, waterLevel: c.waterLevel !== undefined && useWater.checked ? c.waterLevel : undefined });
  }

  return h(
    'fieldset',
    { class: 'fields import-panel' },
    h('legend', {}, 'Importar sección (Excel, Civil 3D)'),
    h(
      'small',
      { class: 'hint' },
      'Lo más rápido: en Civil 3D seleccione la polilínea, escriba LIST, copie el texto de la ventana de comandos (F2) y péguelo abajo. ',
      'También acepta archivos de Excel (.xlsx), LandXML (secciones de líneas de muestreo), DXF y texto/CSV.',
    ),
    field('Texto copiado de AutoCAD / Civil 3D', pasteArea),
    field('O un archivo', fileInput),
    specific,
    h('div', { class: 'imp-row' }, field('Offset desde (m)', fromIn), field('Offset hasta (m)', toIn), field('n por defecto', nIn, 'Para todos los tramos; luego puede cambiarlos.')),
    preview,
    waterBox,
    h('div', { class: 'toolbar' }, loadBtn, h('button', { type: 'button', class: 'btn', onclick: onClose }, 'Cerrar')),
  );
}
