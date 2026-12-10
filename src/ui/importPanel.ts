/** Panel para importar una sección desde Civil 3D (LandXML, DXF) o un archivo de texto/CSV. */
import {
  clipOffsets,
  DxfPolyline,
  dxfToSection,
  formatStation,
  LandXmlAlignment,
  parseDxfPolylines,
  parseLandXmlSections,
  parseXYText,
  XY,
} from '../engine';
import { errorBox, fmt, h, noteBox } from './dom';

type Source =
  | { kind: 'landxml'; name: string; alignments: LandXmlAlignment[] }
  | { kind: 'dxf'; name: string; polylines: DxfPolyline[] }
  | { kind: 'texto'; name: string; points: XY[] };

let uid = 0;
const id = (p: string) => `${p}-imp-${++uid}`;

function field(label: string, control: HTMLElement, hint?: string): HTMLElement {
  const cid = id('c');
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

/**
 * @param onLoad recibe los puntos (offset, cota) en metros, la rugosidad por defecto y una descripción.
 */
export function importPanel(onLoad: (pts: XY[], n: number, label: string) => void, onClose: () => void): HTMLElement {
  let source: Source | undefined;
  const fileInput = h('input', { type: 'file', accept: '.xml,.landxml,.dxf,.csv,.txt', onchange: () => readFile() }) as HTMLInputElement;
  const specific = h('div', { class: 'imp-specific' });
  const preview = h('div', { class: 'imp-preview', 'aria-live': 'polite' });

  const fromIn = numInput('', 'sin límite', () => update());
  const toIn = numInput('', 'sin límite', () => update());
  const nIn = numInput('0.035', '', () => update());
  const loadBtn = h('button', { type: 'button', class: 'btn primary', disabled: true, onclick: () => load() }, 'Cargar en la tabla') as HTMLButtonElement;

  let current: (() => { pts: XY[]; label: string }) | undefined;

  async function readFile() {
    const f = fileInput.files?.[0];
    specific.replaceChildren();
    preview.replaceChildren();
    source = undefined;
    current = undefined;
    loadBtn.disabled = true;
    if (!f) return;
    try {
      const text = await f.text();
      const ext = f.name.toLowerCase().split('.').pop() ?? '';
      if (ext === 'xml' || ext === 'landxml' || /^\s*(<\?xml|<LandXML)/i.test(text)) {
        source = { kind: 'landxml', name: f.name, alignments: parseLandXmlSections(text) };
      } else if (ext === 'dxf' || /^\s*0\s*\r?\nSECTION/.test(text)) {
        source = { kind: 'dxf', name: f.name, polylines: parseDxfPolylines(text) };
      } else {
        source = { kind: 'texto', name: f.name, points: parseXYText(text) };
      }
      buildSpecific();
    } catch (e) {
      preview.replaceChildren(errorBox(e instanceof Error ? e.message : String(e)));
    }
  }

  function buildSpecific() {
    if (!source) return;
    if (source.kind === 'landxml') {
      const als = source.alignments;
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
      specific.append(field('Alineamiento', alSel), field('Estación (línea de muestreo)', staSel), field('Superficie', surfSel, 'Terreno natural, superficie de corredor u otra superficie muestreada.'));
      current = () => {
        const al = als[Number(alSel.value)];
        const sec = al.sections[Number(staSel.value)];
        const surf = sec.surfaces[Number(surfSel.value)];
        return { pts: surf.points, label: `${al.name} · ${formatStation(sec.sta)} · ${surf.surface}` };
      };
    } else if (source.kind === 'dxf') {
      const pls = source.polylines;
      const plSel = selectEl(
        pls.map((p, i) => {
          const xs = p.points.map((q) => q[0]);
          return [String(i), `${i + 1}. Capa ${p.layer}${p.block ? ` · bloque ${p.block}` : ''} · ${p.points.length} vértices${p.closed ? ' · cerrada' : ''} · ancho ${fmt(Math.max(...xs) - Math.min(...xs), 2)}`];
        }),
        () => update(),
      );
      // Por defecto, la polilínea abierta con más vértices (suele ser el terreno)
      let best = 0;
      pls.forEach((p, i) => {
        const b = pls[best];
        if (!p.closed && (b.closed || p.points.length > b.points.length)) best = i;
      });
      plSel.value = String(best);
      const veIn = numInput('1', '', () => update());
      const zIn = numInput('', 'el fondo queda en 0', () => update());
      specific.append(
        field('Polilínea de la sección', plSel, 'Elija la línea de terreno o de diseño. Si no aparece, convierta la vista de sección a objetos de AutoCAD antes de guardar el DXF.'),
        field('Exageración vertical de la vista de sección', veIn, 'La de su estilo de vista de sección en Civil 3D (p. ej. 10). Use 1 si la dibujó sin exagerar.'),
        field('Cota real del punto más bajo (m)', zIn, 'Opcional. El DXF no guarda las cotas reales de la vista: si la conoce, ingrésela.'),
      );
      current = () => {
        const pl = pls[Number(plSel.value)];
        const pts = dxfToSection(pl, { verticalExaggeration: num(veIn.value) ?? NaN, bottomElevation: num(zIn.value) });
        return { pts, label: `${source!.name} · capa ${pl.layer}` };
      };
    } else {
      const pts = source.points;
      current = () => ({ pts, label: source!.name });
    }
    update();
  }

  function update() {
    preview.replaceChildren();
    loadBtn.disabled = true;
    if (!current) return;
    try {
      const { pts: raw, label } = current();
      const pts = clipOffsets(raw, num(fromIn.value), num(toIn.value));
      const n = num(nIn.value);
      if (!(n !== undefined && n > 0)) throw new Error('Ingrese una rugosidad n por defecto mayor que cero.');
      const ys = pts.map((p) => p[1]);
      preview.append(
        noteBox(
          `${label}: ${pts.length} puntos · offset ${fmt(pts[0][0], 2)} a ${fmt(pts[pts.length - 1][0], 2)} m · cota ${fmt(Math.min(...ys), 3)} a ${fmt(Math.max(...ys), 3)} m`,
        ),
      );
      loadBtn.disabled = false;
    } catch (e) {
      preview.append(errorBox(e instanceof Error ? e.message : String(e)));
    }
  }

  function load() {
    if (!current) return;
    const { pts: raw, label } = current();
    const pts = clipOffsets(raw, num(fromIn.value), num(toIn.value));
    onLoad(pts, num(nIn.value)!, label);
  }

  return h(
    'fieldset',
    { class: 'fields import-panel' },
    h('legend', {}, 'Importar sección de Civil 3D'),
    h(
      'small',
      { class: 'hint' },
      'LandXML (.xml): en Civil 3D, Salida → Exportar a LandXML, incluyendo las secciones transversales del alineamiento. ',
      'DXF (.dxf): la vista de sección convertida a objetos de AutoCAD. ',
      'Texto o CSV: dos columnas, offset y cota.',
    ),
    field('Archivo', fileInput),
    specific,
    h(
      'div',
      { class: 'imp-row' },
      field('Offset desde (m)', fromIn),
      field('Offset hasta (m)', toIn),
      field('n por defecto', nIn, 'Para todos los tramos; luego puede cambiarlos.'),
    ),
    preview,
    h('div', { class: 'toolbar' }, loadBtn, h('button', { type: 'button', class: 'btn', onclick: onClose }, 'Cerrar')),
  );
}
