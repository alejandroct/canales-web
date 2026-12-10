/**
 * Módulo "Sección por coordenadas": la sección se arma en una tabla (pegable desde Excel),
 * en coordenadas absolutas o diferenciales (Δx, Δy), en metros o centímetros, y se dibuja
 * en vivo sobre un plano cartesiano. El cálculo es de sección compuesta (canal dividido).
 */
import {
  buildPolySection,
  CoordMode,
  CoordRow,
  CoordUnit,
  HydraulicError,
  PolyPoint,
  PolyResult,
  PolySection,
  polyRating,
  polyWetPolygons,
  rowsToPoints,
  solvePolyLevel,
  solvePolyNormal,
} from '../engine';
import { dataTable, errorBox, FieldSet, fmt, h, kvTable, Module, noteBox, s, select } from './dom';
import { niceTicks } from './drawings';
import { importPanel } from './importPanel';
import { getChoice, getStored, setStored } from './store';

interface RowState {
  a: string;
  b: string;
  n: string;
  divide: boolean;
}

const EXAMPLE: RowState[] = [
  ['-30', '5', ''],
  ['-24', '2', '0.05'],
  ['-4', '2', '0.05', true],
  ['-2', '0', '0.03'],
  ['2', '0', '0.03'],
  ['4', '2', '0.03', true],
  ['19', '2', '0.05'],
  ['25', '5', '0.05'],
].map(([a, b, n, d]) => ({ a: String(a), b: String(b), n: String(n), divide: d === true }));

const num = (t: string): number => {
  const v = t.trim().replace(',', '.');
  return v === '' ? NaN : Number(v);
};

const COLS = ['a', 'b', 'n', 'divide'] as const;

/** Valida filas leídas del almacenamiento local. */
function isRows(v: unknown): boolean {
  return (
    Array.isArray(v) &&
    v.length > 0 &&
    v.every((r) => r && typeof r === 'object' && typeof r.a === 'string' && typeof r.b === 'string' && typeof r.n === 'string' && typeof r.divide === 'boolean')
  );
}
type Exag = 'auto' | '1' | '2' | '5' | '10';

export function coordsModule(): Module {
  // Estado guardado en el navegador (si no hay, se carga el ejemplo)
  let rows: RowState[] = getStored<RowState[]>('coordenadas.rows', EXAMPLE.map((r) => ({ ...r })), isRows).map((r) => ({ ...r }));
  let unit = getChoice<CoordUnit>('coordenadas.unit', ['m', 'cm'], 'm');
  let mode = getChoice<CoordMode>('coordenadas.mode', ['absolutas', 'diferenciales'], 'absolutas');
  let calc = getChoice<'Q' | 'W'>('coordenadas.calc', ['Q', 'W'], 'Q');
  let exag = getChoice<Exag>('coordenadas.exag', ['auto', '1', '2', '5', '10'], 'auto');
  const save = () => {
    setStored('coordenadas.rows', rows);
    setStored('coordenadas.unit', unit);
    setStored('coordenadas.mode', mode);
    setStored('coordenadas.calc', calc);
    setStored('coordenadas.exag', exag);
  };
  let selected = -1;

  // -------------------------------------------------------------------------
  // Tabla editable
  // -------------------------------------------------------------------------
  const tbody = h('tbody');
  const headA = h('th', { scope: 'col' });
  const headB = h('th', { scope: 'col' });
  const table = h(
    'table',
    { class: 'coords' },
    h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'N°'), headA, headB, h('th', { scope: 'col', title: 'Rugosidad del tramo que llega a este punto' }, 'n tramo'), h('th', { scope: 'col', title: 'Línea vertical de división de subsecciones' }, 'Div.'), h('th', {}, ''))),
    tbody,
  );

  const updateHeads = () => {
    const d = mode === 'diferenciales';
    headA.textContent = `${d ? 'Δx' : 'x'} (${unit})`;
    headB.textContent = `${d ? 'Δy' : 'y'} (${unit})`;
  };

  const renderTable = () => {
    updateHeads();
    tbody.replaceChildren(
      ...rows.map((r, i) => {
        const cell = (key: 'a' | 'b' | 'n', ph: string) =>
          h('td', {}, h('input', {
            type: 'text',
            inputmode: 'decimal',
            value: r[key],
            placeholder: ph,
            'data-row': i,
            'data-col': COLS.indexOf(key),
            'aria-label': `${key === 'a' ? headA.textContent : key === 'b' ? headB.textContent : 'n'} punto ${i + 1}`,
            oninput: (ev: Event) => {
              r[key] = (ev.target as HTMLInputElement).value;
              schedule();
            },
            onfocus: () => {
              selected = i;
              schedule(0);
            },
            onkeydown: (ev: Event) => onKey(ev as KeyboardEvent, i, COLS.indexOf(key)),
            onpaste: (ev: Event) => onPaste(ev as ClipboardEvent, i, COLS.indexOf(key)),
          }));
        const first = i === 0;
        return h(
          'tr',
          { class: i === selected ? 'sel' : undefined },
          h('td', { class: 'idx' }, String(i + 1)),
          cell('a', first && mode === 'diferenciales' ? 'x inicial' : ''),
          cell('b', first && mode === 'diferenciales' ? 'y inicial' : ''),
          first ? h('td', { class: 'muted' }, '—') : cell('n', i === 1 ? '0.030' : 'igual'),
          h('td', { class: 'chk' }, first || i === rows.length - 1 ? '' : h('input', {
            type: 'checkbox',
            checked: r.divide,
            'aria-label': `División en el punto ${i + 1}`,
            onchange: (ev: Event) => {
              r.divide = (ev.target as HTMLInputElement).checked;
              schedule(0);
            },
          })),
          h('td', {}, h('button', { type: 'button', class: 'icon', title: 'Eliminar fila', 'aria-label': `Eliminar punto ${i + 1}`, onclick: () => {
            rows.splice(i, 1);
            renderTable();
            schedule(0);
          } }, '×')),
        );
      }),
    );
  };

  const focusCell = (row: number, col: number) => {
    if (row === 0 && col === 2) col = 0; // la primera fila no tiene n
    const inp = tbody.querySelector<HTMLInputElement>(`input[data-row="${row}"][data-col="${col}"]`);
    inp?.focus();
    inp?.select();
  };

  const onKey = (ev: KeyboardEvent, i: number, col: number) => {
    if (ev.key === 'Enter' || (ev.key === 'ArrowDown' && !ev.shiftKey)) {
      ev.preventDefault();
      if (i === rows.length - 1) {
        rows.push({ a: '', b: '', n: '', divide: false });
        renderTable();
      }
      focusCell(i + 1, col);
    } else if (ev.key === 'ArrowUp' && i > 0) {
      ev.preventDefault();
      focusCell(i - 1, col);
    }
  };

  /** Pegado desde Excel: columnas separadas por tabulador, filas por salto de línea. */
  const onPaste = (ev: ClipboardEvent, i: number, col: number) => {
    const text = ev.clipboardData?.getData('text/plain') ?? '';
    if (!/[\t\n]/.test(text.trim())) return; // un solo valor: pegado normal
    ev.preventDefault();
    const lines = text.replace(/\r/g, '').split('\n').filter((l, k, arr) => l.trim() !== '' || k < arr.length - 1);
    lines.forEach((line, k) => {
      const cells = line.includes('\t') ? line.split('\t') : line.trim().split(/[\s;]+/);
      const r = i + k;
      while (rows.length <= r) rows.push({ a: '', b: '', n: '', divide: false });
      cells.forEach((c, j) => {
        const key = COLS[col + j];
        if (!key) return;
        const v = c.trim();
        if (key === 'divide') rows[r].divide = /^(1|x|s[ií]|si|true|v|verdadero)$/i.test(v);
        else rows[r][key] = v;
      });
    });
    renderTable();
    schedule(0);
  };

  /** Convierte los valores de la tabla al cambiar de unidad o de modo, conservando la geometría. */
  const convert = (toUnit: CoordUnit, toMode: CoordMode) => {
    const parsed = rows.map((r) => ({ a: num(r.a), b: num(r.b) }));
    if (parsed.some((p) => Number.isNaN(p.a) || Number.isNaN(p.b))) {
      unit = toUnit;
      mode = toMode;
      return; // con celdas vacías no se convierte: solo se cambian los encabezados
    }
    const pts = rowsToPoints(parsed.map((p) => ({ a: p.a, b: p.b })), unit, mode);
    const k = toUnit === 'cm' ? 100 : 1;
    const round = (v: number) => String(Number((v * k).toFixed(toUnit === 'cm' ? 2 : 4)));
    rows.forEach((r, i) => {
      if (toMode === 'absolutas' || i === 0) {
        r.a = round(pts[i].x);
        r.b = round(pts[i].z);
      } else {
        r.a = round(pts[i].x - pts[i - 1].x);
        r.b = round(pts[i].z - pts[i - 1].z);
      }
    });
    unit = toUnit;
    mode = toMode;
  };

  const unitSel = select<CoordUnit>('Unidad de la tabla', [['m', 'metros (m)'], ['cm', 'centímetros (cm)']], unit, (v) => {
    convert(v, mode);
    renderTable();
    schedule(0);
  });
  const modeSel = select<CoordMode>(
    'Tipo de coordenadas',
    [
      ['absolutas', 'Absolutas (x, y)'],
      ['diferenciales', 'Diferenciales (Δx, Δy) desde el punto anterior'],
    ],
    mode,
    (v) => {
      convert(unit, v);
      renderTable();
      schedule(0);
    },
  );

  const copyBtn = h('button', { type: 'button', class: 'btn', onclick: async () => {
    try {
      const pts = currentPoints();
      const dec = navigator.language.toLowerCase().startsWith('es') ? ',' : '.';
      const f = (v: number) => String(Number(v.toFixed(4))).replace('.', dec);
      const tsv = ['x (m)\tcota (m)\tn\tdivisión', ...pts.map((p, i) => `${f(p.x)}\t${f(p.z)}\t${i && p.n !== undefined && !Number.isNaN(p.n) ? f(p.n) : ''}\t${p.divide ? 1 : ''}`)].join('\n');
      await navigator.clipboard.writeText(tsv);
      copyBtn.textContent = 'Copiado ✓';
      setTimeout(() => (copyBtn.textContent = 'Copiar para Excel'), 1500);
    } catch {
      copyBtn.textContent = 'No se pudo copiar';
    }
  } }, 'Copiar para Excel');

  // Importación desde Civil 3D (LandXML, DXF) o texto
  const importNote = h('div', {});
  let panel: HTMLElement | undefined;
  const togglePanel = () => {
    if (panel) {
      panel.remove();
      panel = undefined;
      return;
    }
    panel = importPanel(
      ({ points: pts, n, label, waterLevel }) => {
        const hasData = rows.some((r) => r.a.trim() !== '' || r.b.trim() !== '');
        if (hasData && !confirm(`Se reemplazarán los ${rows.length} puntos actuales por ${pts.length} puntos importados. ¿Continuar?`)) return;
        const r4 = (v: number) => String(Number(v.toFixed(4)));
        rows = pts.map(([x, z], i) => ({ a: r4(x), b: r4(z), n: i === 0 ? '' : String(n), divide: false }));
        unit = 'm';
        mode = 'absolutas';
        (unitSel.el.querySelector('select') as HTMLSelectElement).value = 'm';
        (modeSel.el.querySelector('select') as HTMLSelectElement).value = 'absolutas';
        if (waterLevel !== undefined) {
          // Contorno cerrado: calcular el caudal con el nivel de agua dibujado
          calc = 'W';
          (calcSel.el.querySelector('select') as HTMLSelectElement).value = 'W';
          setHydFields();
          hyd.setValue('W', String(Number(waterLevel.toFixed(4))));
        }
        importNote.replaceChildren(
          noteBox(
            `Importado: ${label}.${waterLevel !== undefined ? ` Nivel de agua del dibujo: ${fmt(waterLevel, 3)} m (cálculo de caudal para esa cota).` : ''} Marque las divisiones (Div.) y ajuste la rugosidad de cada tramo si hace falta.`,
          ),
        );
        renderTable();
        schedule(0);
        togglePanel();
      },
      () => togglePanel(),
    );
    tableBox.after(panel);
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const toolbar = h(
    'div',
    { class: 'toolbar' },
    h('button', { type: 'button', class: 'btn primary', onclick: () => togglePanel() }, 'Importar Excel o Civil 3D…'),
    h('button', { type: 'button', class: 'btn', onclick: () => {
      rows.push({ a: '', b: '', n: '', divide: false });
      renderTable();
      focusCell(rows.length - 1, 0);
    } }, '+ Punto'),
    h('button', { type: 'button', class: 'btn', onclick: () => {
      rows = EXAMPLE.map((r) => ({ ...r }));
      unit = 'm';
      mode = 'absolutas';
      (unitSel.el.querySelector('select') as HTMLSelectElement).value = 'm';
      (modeSel.el.querySelector('select') as HTMLSelectElement).value = 'absolutas';
      renderTable();
      schedule(0);
    } }, 'Ejemplo'),
    h('button', { type: 'button', class: 'btn', onclick: () => {
      rows = [{ a: '', b: '', n: '', divide: false }];
      renderTable();
      schedule(0);
      focusCell(0, 0);
    } }, 'Limpiar'),
    copyBtn,
  );

  // Rugosidad para todos los tramos de una vez
  const nAllId = `nall-${Math.random().toString(36).slice(2, 8)}`;
  const nAll = h('input', { id: nAllId, type: 'text', inputmode: 'decimal', placeholder: 'p. ej. 0.014', value: rows[1]?.n ?? '' }) as HTMLInputElement;
  const applyN = () => {
    const v = num(nAll.value);
    if (!(v > 0)) {
      nAll.setCustomValidity('Ingrese un n mayor que cero');
      nAll.reportValidity();
      return;
    }
    nAll.setCustomValidity('');
    rows.forEach((r, i) => {
      if (i > 0) r.n = String(v);
    });
    renderTable();
    schedule(0);
  };
  nAll.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      applyN();
    }
  });
  const nAllRow = h(
    'div',
    { class: 'field' },
    h('label', { for: nAllId }, 'Rugosidad n para todos los tramos'),
    h('div', { class: 'inline' }, nAll, h('button', { type: 'button', class: 'btn', onclick: applyN }, 'Aplicar a todos')),
    h('small', { class: 'hint' }, 'O escriba una n distinta en cada fila de la columna "n tramo" (rugosidad del tramo que llega a ese punto).'),
  );

  const tableBox = h(
    'fieldset',
    { class: 'fields' },
    h('legend', {}, 'Puntos de la sección'),
    unitSel.el,
    modeSel.el,
    nAllRow,
    h('small', { class: 'hint' }, 'Pegue desde Excel (Ctrl+V) en cualquier celda: columnas x, y, n, división. Enter baja a la fila siguiente y crea una nueva al final. En modo diferencial la primera fila es el punto de partida.'),
    h('div', { class: 'coords-wrap' }, table),
    toolbar,
    importNote,
  );

  // -------------------------------------------------------------------------
  // Datos hidráulicos
  // -------------------------------------------------------------------------
  const hyd = new FieldSet([], 'Cálculo hidráulico', 'coordenadas.hyd');
  const setHydFields = () =>
    hyd.setFields([
      { key: 'S', label: 'Pendiente S', unit: 'm/m', value: 0.001 },
      calc === 'Q' ? { key: 'Q', label: 'Caudal Q', unit: 'm³/s', value: 60 } : { key: 'W', label: 'Cota de agua', unit: 'm', value: 3 },
    ]);
  const calcSel = select<'Q' | 'W'>(
    'Calcular',
    [
      ['Q', 'Tirante normal para un caudal'],
      ['W', 'Caudal para una cota de agua'],
    ],
    calc,
    (v) => {
      calc = v;
      setHydFields();
      schedule(0);
    },
  );
  hyd.el.insertBefore(calcSel.el, hyd.el.children[1]);
  setHydFields();
  hyd.onChange(() => schedule());

  const exagSel = select<Exag>(
    'Escala vertical del dibujo',
    [
      ['auto', 'Automática (ajustar)'],
      ['1', '1:1 (sin exagerar)'],
      ['2', 'Exagerada ×2'],
      ['5', 'Exagerada ×5'],
      ['10', 'Exagerada ×10'],
    ],
    exag,
    (v) => {
      exag = v;
      schedule(0);
    },
  );

  // -------------------------------------------------------------------------
  // Salida
  // -------------------------------------------------------------------------
  const drawBox = h('figure', { class: 'coords-fig' });
  const out = h('div', { class: 'results', 'aria-live': 'polite' });

  /** Puntos válidos (filas con x e y), en metros y absolutos. */
  function currentPoints(): PolyPoint[] {
    const valid: CoordRow[] = [];
    for (const [i, r] of rows.entries()) {
      const a = num(r.a);
      const b = num(r.b);
      if (r.a.trim() === '' && r.b.trim() === '') continue;
      if (Number.isNaN(a) || Number.isNaN(b)) throw new HydraulicError(`Punto ${i + 1}: falta x o y, o no es un número.`);
      const n = num(r.n);
      valid.push({ a, b, n: Number.isNaN(n) ? undefined : n, divide: r.divide });
    }
    return rowsToPoints(valid, unit, mode);
  }

  const refresh = () => {
    save();
    out.replaceChildren();
    tbody.querySelectorAll('tr').forEach((tr, i) => tr.classList.toggle('sel', i === selected));
    let pts: PolyPoint[] = [];
    let ps: PolySection | undefined;
    let res: PolyResult | undefined;
    let err: string | undefined;
    try {
      pts = currentPoints();
      ps = buildPolySection(pts);
      res = calc === 'Q' ? solvePolyNormal(ps, hyd.get('Q'), hyd.get('S')) : solvePolyLevel(ps, hyd.get('W'), hyd.get('S'));
    } catch (e) {
      err = e instanceof Error ? e.message : String(e);
    }
    drawBox.replaceChildren(drawCoords(pts, ps, res, unit, exag, selected, (i) => focusCell(i, 0)));
    if (err) {
      out.append(pts.length < 3 ? noteBox(`Lleva ${pts.length} punto(s). Siga agregando puntos de izquierda a derecha: se necesitan al menos 3 y que las márgenes queden más altas que el fondo.`) : errorBox(err));
      return;
    }
    out.append(...results(ps!, res!, hyd.get('S')));
  };

  let t: number | undefined;
  function schedule(ms = 100) {
    clearTimeout(t);
    t = window.setTimeout(refresh, ms);
  }

  renderTable();
  refresh();

  const el = h(
    'section',
    { class: 'module' },
    h('header', {}, h('h2', {}, 'Sección por coordenadas'), h('p', { class: 'desc' }, 'Dibuje la sección punto a punto como en un plano cartesiano, con rugosidad por tramo y líneas de división en subsecciones. El caudal se calcula sumando la conducción de cada subsección (las divisiones no cuentan como perímetro mojado).')),
    h(
      'div',
      { class: 'grid coords-grid' },
      h('form', { class: 'inputs', onsubmit: (ev: Event) => ev.preventDefault() }, tableBox, hyd.el, h('fieldset', { class: 'fields' }, h('legend', {}, 'Dibujo'), exagSel.el)),
      h('div', { class: 'results-col' }, drawBox, out),
    ),
  );
  return { id: 'coordenadas', title: 'Sección por coordenadas', short: 'Coordenadas', el };
}

// ---------------------------------------------------------------------------

/** Rugosidad usada: única si todos los tramos mojados tienen la misma n; si no, la equivalente. */
function roughnessRow(ps: PolySection, r: PolyResult): [string, string, string] {
  const wetN = ps.segments.filter((sg) => Math.min(sg.z1, sg.z2) < r.W).map((sg) => sg.n);
  const lo = Math.min(...wetN);
  const hi = Math.max(...wetN);
  if (hi - lo < 1e-12) return ['Rugosidad n (todos los tramos mojados)', fmt(lo), ''];
  const wet = r.subsections.filter((p) => p.P > 0);
  const P = wet.reduce((a, p) => a + p.P, 0);
  const nEq = Math.pow(wet.reduce((a, p) => a + p.P * Math.pow(p.n, 1.5), 0) / P, 2 / 3);
  return [`Rugosidad n equivalente (Horton–Einstein; tramos de ${fmt(lo)} a ${fmt(hi)})`, fmt(nEq), ''];
}

function results(ps: PolySection, r: PolyResult, S: number): HTMLElement[] {
  const crit = r.criticalLevels;
  const els: HTMLElement[] = [
    kvTable(
      [
        ['Caudal Q', fmt(r.Q), 'm³/s'],
        roughnessRow(ps, r),
        ['Pendiente S', fmt(S), 'm/m'],
        ['Cota de la superficie de agua', fmt(r.W), 'm'],
        ['Tirante máximo y (desde el punto más bajo)', fmt(r.y), 'm'],
        ['Área hidráulica A', fmt(r.A), 'm²'],
        ['Perímetro mojado P', fmt(r.P), 'm'],
        ['Espejo de agua T', fmt(r.T), 'm'],
        ['Velocidad media V', fmt(r.V), 'm/s'],
        ['Coeficiente de Coriolis α', fmt(r.alpha), ''],
        ['Coeficiente de Boussinesq β', fmt(r.beta), ''],
        ['Energía específica E = y + αV²/2g', fmt(r.E), 'm'],
        ['Froude compuesto (Blalock–Sturm)', fmt(r.F), ''],
        ['Tipo de flujo', r.F < 1 ? 'Subcrítico' : 'Supercrítico', ''],
        [crit.length > 1 ? 'Cotas críticas (mínimos de E)' : 'Cota crítica', crit.length ? crit.map((v) => fmt(v)).join(' y ') : 'No hay mínimo antes de desbordar', 'm'],
        ['Cota de fondo / margen más baja', `${fmt(ps.zmin)} / ${fmt(ps.zmax)}`, 'm'],
      ],
      'Resultados',
    ),
    dataTable(
      ['Subsección', 'x desde – hasta (m)', 'A (m²)', 'P (m)', 'R (m)', 'n equiv.', 'Q (m³/s)', 'V (m/s)'],
      r.subsections.map((p) => [`S${p.index}`, `${fmt(p.xFrom, 2)} – ${fmt(p.xTo, 2)}`, fmt(p.A), fmt(p.P), fmt(p.R), p.A > 0 ? fmt(p.n) : '—', fmt(p.Q), p.A > 0 ? fmt(p.V) : '—']),
      'Reparto por subsección',
    ),
  ];
  if (r.subsections.some((p) => p.A > 0 && p.n > 0 && new Set(ps.segments.filter((s) => s.sub === p.index - 1).map((s) => s.n)).size > 1)) {
    els.push(noteBox('Las subsecciones con tramos de distinta rugosidad usan n equivalente de Horton–Einstein: n = [Σ Pᵢ nᵢ^1.5 / P]^(2/3).'));
  }
  els.push(
    dataTable(
      ['Cota (m)', 'Tirante (m)', 'A (m²)', 'Q (m³/s)', 'V (m/s)'],
      polyRating(ps, S, 10).map((t) => [fmt(t.W), fmt(t.y), fmt(t.A), fmt(t.Q), fmt(t.V)]),
      'Tabla de descarga (hasta la margen más baja)',
    ),
  );
  return els;
}

// ---------------------------------------------------------------------------
// Dibujo en plano cartesiano
// ---------------------------------------------------------------------------

function drawCoords(
  pts: PolyPoint[],
  ps: PolySection | undefined,
  res: PolyResult | undefined,
  unit: CoordUnit,
  exag: string,
  selected: number,
  onPick: (i: number) => void,
): HTMLElement {
  const caption = h('figcaption', {}, 'Sección en plano cartesiano — se actualiza mientras edita la tabla');
  if (pts.length < 1) return h('div', {}, caption, h('p', { class: 'muted' }, 'Ingrese al menos dos puntos para dibujar.'));
  const W = 640;
  const H = 380;
  const pad = { l: 62, r: 18, t: 26, b: 44 };
  const k = unit === 'cm' ? 100 : 1; // metros → unidad mostrada
  const xs = pts.map((p) => p.x);
  const zs = pts.map((p) => p.z);
  if (res) zs.push(res.W);
  let x0 = Math.min(...xs);
  let x1 = Math.max(...xs);
  let z0 = Math.min(...zs);
  let z1 = Math.max(...zs);
  if (x1 - x0 < 1e-9) { x0 -= 0.5; x1 += 0.5; }
  if (z1 - z0 < 1e-9) { z0 -= 0.5; z1 += 0.5; }
  const px = (x1 - x0) * 0.04;
  const pz = (z1 - z0) * 0.1;
  x0 -= px; x1 += px; z0 -= pz; z1 += pz;
  const aw = W - pad.l - pad.r;
  const ah = H - pad.t - pad.b;
  let sx = aw / (x1 - x0);
  let sy = ah / (z1 - z0);
  if (exag !== 'auto') {
    const e = Number(exag);
    sx = Math.min(aw / (x1 - x0), ah / ((z1 - z0) * e));
    sy = sx * e;
  }
  const ex = sy / sx;
  const ox = pad.l + (aw - (x1 - x0) * sx) / 2;
  const oy = pad.t + (ah - (z1 - z0) * sy) / 2;
  const X = (x: number) => ox + (x - x0) * sx;
  const Y = (z: number) => oy + (z1 - z) * sy;

  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'coords-svg', role: 'img', 'aria-label': `Sección de ${pts.length} puntos` });
  // Grilla en la unidad elegida
  for (const t of niceTicks(x0 * k, x1 * k, 8)) {
    svg.appendChild(s('line', { x1: X(t / k), x2: X(t / k), y1: oy, y2: oy + (z1 - z0) * sy, class: 'grid' }));
    svg.appendChild(s('text', { x: X(t / k), y: H - pad.b + 16, class: 'axis', 'text-anchor': 'middle' }, fmtTick(t)));
  }
  for (const t of niceTicks(z0 * k, z1 * k, 6)) {
    svg.appendChild(s('line', { x1: ox, x2: ox + (x1 - x0) * sx, y1: Y(t / k), y2: Y(t / k), class: 'grid' }));
    svg.appendChild(s('text', { x: ox - 8, y: Y(t / k) + 4, class: 'axis', 'text-anchor': 'end' }, fmtTick(t)));
  }
  svg.appendChild(s('text', { x: pad.l + aw / 2, y: H - 8, class: 'axis', 'text-anchor': 'middle' }, `x (${unit})`));
  svg.appendChild(s('text', { x: 14, y: pad.t + ah / 2, class: 'axis', 'text-anchor': 'middle', transform: `rotate(-90 14 ${pad.t + ah / 2})` }, `y (${unit})`));
  if (Math.abs(ex - 1) > 0.05) svg.appendChild(s('text', { x: W - pad.r, y: 14, class: 'axis', 'text-anchor': 'end' }, `Escala vertical ×${ex.toFixed(1)}`));

  // Agua
  if (ps && res) {
    for (const poly of polyWetPolygons(ps, res.W)) {
      svg.appendChild(s('polygon', { points: poly.map(([x, z]) => `${X(x).toFixed(1)},${Y(z).toFixed(1)}`).join(' '), class: 'water' }));
    }
    const wl = polyWetPolygons(ps, res.W);
    const wx0 = Math.min(...wl.flat().map((p) => p[0]));
    const wx1 = Math.max(...wl.flat().map((p) => p[0]));
    svg.appendChild(s('line', { x1: X(wx0), x2: X(wx1), y1: Y(res.W), y2: Y(res.W), class: 'ws' }));
    svg.appendChild(s('text', { x: X(wx1) - 6, y: Y(res.W) - 6, class: 'lbl halo', 'text-anchor': 'end' }, `NA ${fmt(res.W, 3)} m`));
  }
  // Divisiones y nombres de subsecciones
  if (ps) {
    for (const d of ps.divisions) svg.appendChild(s('line', { x1: X(d), x2: X(d), y1: oy, y2: oy + (z1 - z0) * sy, class: 'div' }));
    if (ps.count > 1) {
      const bounds = [Math.min(...xs), ...ps.divisions, Math.max(...xs)];
      for (let i = 0; i < ps.count; i++) {
        const q = res?.subsections[i]?.Q;
        svg.appendChild(s('text', { x: (X(bounds[i]) + X(bounds[i + 1])) / 2, y: oy + 14, class: 'lbl halo', 'text-anchor': 'middle' }, `S${i + 1}${q !== undefined && q > 0 ? ` · ${fmt(q, 2)} m³/s` : ''}`));
      }
    }
  }
  // Terreno
  svg.appendChild(s('polyline', { points: pts.map((p) => `${X(p.x).toFixed(1)},${Y(p.z).toFixed(1)}`).join(' '), class: 'ground' }));
  // Puntos numerados
  const tip = h('div', { class: 'tooltip', hidden: true });
  pts.forEach((p, i) => {
    const g = s('g', { class: `pt${i === selected ? ' sel' : ''}`, tabindex: 0 });
    g.appendChild(s('circle', { cx: X(p.x), cy: Y(p.z), r: 12, class: 'hit' }));
    g.appendChild(s('circle', { cx: X(p.x), cy: Y(p.z), r: i === selected ? 6 : 4.5, class: 'dot' }));
    g.appendChild(s('text', { x: X(p.x), y: Y(p.z) - 10, class: 'num', 'text-anchor': 'middle' }, String(i + 1)));
    g.addEventListener('pointerenter', () => {
      tip.replaceChildren(h('strong', {}, `Punto ${i + 1}`), h('div', {}, `x = ${fmt(p.x * k, unit === 'cm' ? 1 : 3)} ${unit}`), h('div', {}, `y = ${fmt(p.z * k, unit === 'cm' ? 1 : 3)} ${unit}`));
      const r = (svg as unknown as SVGSVGElement).getBoundingClientRect();
      tip.style.left = `${Math.min((X(p.x) / W) * r.width + 12, r.width - 140)}px`;
      tip.style.top = `${(Y(p.z) / H) * r.height + 12}px`;
      tip.hidden = false;
    });
    g.addEventListener('pointerleave', () => (tip.hidden = true));
    g.addEventListener('click', () => onPick(i));
    svg.appendChild(g);
  });
  return h('div', {}, caption, h('div', { class: 'chart-wrap' }, svg, tip));
}

function fmtTick(v: number): string {
  return String(Number(v.toFixed(3)));
}
