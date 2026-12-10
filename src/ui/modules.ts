/** Los módulos de cálculo de la aplicación. */
import {
  COMPOSITE_METHOD_LABELS,
  CompositeMethod,
  DESIGN_UNKNOWN_LABELS,
  DesignUnknown,
  directStep,
  EFFICIENCY_LABELS,
  EfficiencyCriterion,
  FlowState,
  GVF_METHOD_LABELS,
  GvfMethod,
  graphicalIntegration,
  directIntegration,
  isBounded,
  makeSection,
  Section,
  SECTION_LABELS,
  solveCompositeRoughness,
  solveCompound,
  solveCritical,
  solveDesign,
  solveEfficientSection,
  solveJump,
  solveNormal,
  standardStep,
  unknownsFor,
  weirFlow,
  weirHead,
  WeirKind,
  WeirParams,
  WEIRS,
} from '../engine';
import { dataTable, FieldSet, fmt, h, kvTable, Module, moduleLayout, noteBox, Row, select } from './dom';
import { drawProfile, drawSection } from './drawings';
import { SectionInput } from './sectionInput';
import { coordsModule } from './coordsModule';
import { getChoice } from './store';

function stateRows(st: FlowState, label = 'Tirante y'): Row[] {
  return [
    [label, fmt(st.y), 'm'],
    ['Área hidráulica A', fmt(st.A), 'm²'],
    ['Perímetro mojado P', fmt(st.P), 'm'],
    ['Radio hidráulico R', fmt(st.R), 'm'],
    ['Espejo de agua T', fmt(st.T), 'm'],
    ['Tirante hidráulico A/T', fmt(st.D), 'm'],
    ['Velocidad V', fmt(st.V), 'm/s'],
    ['Número de Froude F', fmt(st.F), ''],
    ['Energía específica E', fmt(st.E), 'm-kg/kg'],
    ['Fuerza específica M', fmt(st.M), 'm³'],
    ['Tipo de flujo', st.regime, ''],
  ];
}

function sectionPicture(section: Section, y: number, refs: { y: number; label: string; cls: string }[] = []): SVGElement {
  const top = Math.max(y, ...refs.map((r) => r.y));
  return drawSection({
    edges: (e) => section.edges(e),
    height: isBounded(section) ? section.maxDepth : top * 1.3,
    closed: section.closed,
    water: y,
    refs,
    explicit: section.drawing,
  });
}

const fig = (svg: SVGElement, caption: string) => h('figure', { class: 'section-fig' }, svg, h('figcaption', {}, caption));

// ---------------------------------------------------------------------------

function normalModule(): Module {
  const sec = new SectionInput('trapezoidal', undefined, 'normal.sec');
  const data = new FieldSet(
    [
      { key: 'Q', label: 'Caudal Q', unit: 'm³/s', value: 1.5 },
      { key: 'n', label: 'Rugosidad n (Manning)', value: 0.014 },
      { key: 'S', label: 'Pendiente S', unit: 'm/m', value: 0.001 },
    ],
    'Datos',
    'normal.data',
  );
  const m = moduleLayout(
    'Cálculo del tirante normal',
    'Resuelve la ecuación de Manning Q = (1/n)·A·R^(2/3)·S^(1/2) para el tirante.',
    [sec.el, data.el],
    (out) => {
      const section = makeSection(sec.spec());
      const r = solveNormal(section, data.get('Q'), data.get('n'), data.get('S'));
      const rows = stateRows(r.normal, 'Tirante normal yn');
      rows.push(['Tirante crítico yc', fmt(r.yc), 'm'], ['Pendiente crítica Sc', fmt(r.Sc), 'm/m']);
      if (r.fill !== undefined) rows.push(['Relación de llenado y/D', fmt(r.fill), '']);
      out.append(
        kvTable(rows, 'Resultados'),
        fig(sectionPicture(section, r.normal.y, [{ y: r.yc, label: 'yc', cls: 'ref-yc' }]), `${SECTION_LABELS[section.spec.kind]}: tirante normal; línea discontinua = tirante crítico`),
      );
    },
  );
  m.refresh();
  return { id: 'normal', title: 'Tirante normal', short: 'Normal', el: m.el };
}

function criticalModule(): Module {
  const sec = new SectionInput('trapezoidal', undefined, 'critico.sec');
  const data = new FieldSet(
    [
      { key: 'Q', label: 'Caudal Q', unit: 'm³/s', value: 1.5 },
      { key: 'n', label: 'Rugosidad n (opcional, para Sc)', value: 0.014, hint: 'Déjelo vacío si no necesita la pendiente crítica.' },
    ],
    'Datos',
    'critico.data',
  );
  const m = moduleLayout(
    'Cálculo del tirante crítico',
    'Resuelve la condición de flujo crítico Q²/g = A³/T (energía específica mínima).',
    [sec.el, data.el],
    (out) => {
      const section = makeSection(sec.spec());
      const n = data.get('n');
      const r = solveCritical(section, data.get('Q'), Number.isFinite(n) && n > 0 ? n : undefined);
      const rows = stateRows(r.critical, 'Tirante crítico yc').filter(([l]) => !l.startsWith('Tipo') && !l.startsWith('Energía'));
      rows.push(['Energía específica mínima', fmt(r.Emin), 'm-kg/kg']);
      if (r.Sc !== undefined) rows.push(['Pendiente crítica Sc', fmt(r.Sc), 'm/m']);
      out.append(kvTable(rows, 'Resultados'), fig(sectionPicture(section, r.critical.y), `${SECTION_LABELS[section.spec.kind]} con el tirante crítico`));
    },
  );
  m.refresh();
  return { id: 'critico', title: 'Tirante crítico', short: 'Crítico', el: m.el };
}

function jumpModule(): Module {
  const sec = new SectionInput('rectangular', undefined, 'resalto.sec');
  let which = getChoice<'y1' | 'y2'>('resalto.which', ['y1', 'y2'], 'y1');
  const data = new FieldSet(
    [
      { key: 'Q', label: 'Caudal Q', unit: 'm³/s', value: 4 },
      { key: 'y', label: 'Tirante conocido', unit: 'm', value: 0.3 },
    ],
    'Datos',
    'resalto.data',
  );
  const sel = select<'y1' | 'y2'>(
    'El tirante conocido es',
    [
      ['y1', 'y1 (antes del resalto, supercrítico)'],
      ['y2', 'y2 (después del resalto, subcrítico)'],
    ],
    which,
    (v) => (which = v),
    'resalto.which',
  );
  data.el.insertBefore(sel.el, data.el.children[1]);
  const m = moduleLayout(
    'Resalto hidráulico',
    'Calcula el tirante conjugado igualando la fuerza específica M = A·ȳ + Q²/(gA) antes y después del resalto.',
    [sec.el, data.el],
    (out) => {
      const section = makeSection(sec.spec());
      const r = solveJump(section, data.get('Q'), data.get('y'), which);
      const rowsOf = (st: FlowState) => [st.y, st.A, st.P, st.R, st.T, st.V, st.F, st.E, st.M].map((v) => fmt(v));
      const r1 = rowsOf(r.y1);
      const r2 = rowsOf(r.y2);
      const names = ['Tirante y (m)', 'Área A (m²)', 'Perímetro P (m)', 'Radio hidráulico R (m)', 'Espejo T (m)', 'Velocidad V (m/s)', 'Froude F', 'Energía E (m)', 'Fuerza específica M (m³)'];
      out.append(
        dataTable(['Magnitud', 'Antes (1)', 'Después (2)'], names.map((n, i) => [n, r1[i], r2[i]]), 'Conjugados del resalto'),
        kvTable(
          [
            ['Tirante crítico yc', fmt(r.yc), 'm'],
            ['Altura del resalto y2 − y1', fmt(r.height), 'm'],
            ['Pérdida de energía ΔE', fmt(r.dE), 'm'],
            ['Eficiencia E2/E1', fmt(r.efficiency * 100, 2), '%'],
            ['Pérdida relativa ΔE/E1', fmt(r.relativeLoss * 100, 2), '%'],
            ['Tipo de resalto', r.type, ''],
          ],
          'Características',
        ),
        dataTable(
          ['Autor', 'Fórmula', 'L (m)', 'Establecida para'],
          r.lengths.map((l) => [l.author, l.formula, fmt(l.L, 3), l.applies ? `✓ ${l.scope}` : `${l.scope} (solo referencial)`]),
          'Longitud del resalto',
        ),
        fig(sectionPicture(section, r.y2.y, [{ y: r.y1.y, label: 'y1', cls: 'ref-y1' }]), 'Sección con el conjugado mayor y2; línea discontinua = y1'),
      );
    },
  );
  m.refresh();
  return { id: 'resalto', title: 'Resalto hidráulico', short: 'Resalto', el: m.el };
}

function gvfModule(): Module {
  const sec = new SectionInput('trapezoidal', undefined, 'remanso.sec');
  let method = getChoice<GvfMethod>('remanso.method', Object.keys(GVF_METHOD_LABELS) as GvfMethod[], 'directo');
  const data = new FieldSet(
    [
      { key: 'Q', label: 'Caudal Q', unit: 'm³/s', value: 6 },
      { key: 'n', label: 'Rugosidad n', value: 0.025 },
      { key: 'S0', label: 'Pendiente de fondo S0', unit: 'm/m', value: 0.0008, hint: 'Use 0 para canal horizontal y un valor negativo para pendiente adversa.' },
      { key: 'y0', label: 'Tirante en la sección de control', unit: 'm', value: 2.5 },
    ],
    'Datos',
    'remanso.data',
  );
  const stepDefs = {
    tramos: [
      { key: 'y1', label: 'Tirante final', unit: 'm', value: 1.72, hint: 'Debe quedar en la misma zona que el inicial (sin cruzar yn ni yc).' },
      { key: 'N', label: 'Número de tramos', value: 20, step: 1 },
    ],
    fijos: [
      { key: 'dx', label: 'Longitud de cada tramo Δx', unit: 'm', value: 100 },
      { key: 'L', label: 'Longitud total a calcular', unit: 'm', value: 3000 },
    ],
  };
  const steps = new FieldSet(method === 'tramos-fijos' ? stepDefs.fijos : stepDefs.tramos, 'Tramos', 'remanso.steps');
  const sel = select<GvfMethod>('Método', (Object.keys(GVF_METHOD_LABELS) as GvfMethod[]).map((k) => [k, GVF_METHOD_LABELS[k]]), method, (v) => {
    method = v;
    steps.setFields(v === 'tramos-fijos' ? stepDefs.fijos : stepDefs.tramos);
  }, 'remanso.method');
  steps.el.insertBefore(sel.el, steps.el.children[1]);
  const m = moduleLayout(
    'Curva de remanso (flujo gradualmente variado)',
    'Integra dy/dx = (S0 − Sf)/(1 − Q²T/gA³) desde la sección de control. Flujo subcrítico: se calcula hacia aguas arriba; supercrítico: hacia aguas abajo.',
    [sec.el, data.el, steps.el],
    (out) => {
      const section = makeSection(sec.spec());
      const base = { section, Q: data.get('Q'), n: data.get('n'), S0: data.get('S0'), yStart: data.get('y0') };
      const r =
        method === 'tramos-fijos'
          ? standardStep({ ...base, dx: steps.get('dx'), length: steps.get('L') })
          : ({ directo: directStep, 'integracion-grafica': graphicalIntegration, bakhmeteff: directIntegration } as const)[method]({
              ...base,
              yEnd: steps.get('y1'),
              steps: steps.get('N'),
            });
      out.append(
        kvTable(
          [
            ['Tipo de perfil', `${r.profile.name} — ${r.profile.slopeName}`, ''],
            ['Tirante normal yn', r.profile.yn !== undefined ? fmt(r.profile.yn) : 'No existe', r.profile.yn !== undefined ? 'm' : ''],
            ['Tirante crítico yc', fmt(r.profile.yc), 'm'],
            ['Longitud calculada', fmt(r.length, 2), 'm'],
            ['Sentido del cálculo', r.direction, ''],
          ],
          GVF_METHOD_LABELS[r.method],
        ),
        ...r.notes.map((n) => noteBox(n)),
        drawProfile(r),
        dataTable(
          ['x (m)', 'y (m)', 'A (m²)', 'V (m/s)', 'E (m)', 'Sf', 'F', 'Cota fondo', 'Cota agua'],
          r.points.map((p) => [fmt(p.x, 2), fmt(p.y), fmt(p.A), fmt(p.V), fmt(p.E), fmt(p.Sf), fmt(p.F, 3), fmt(p.z), fmt(p.ws)]),
          'Tabla del perfil',
        ),
      );
    },
  );
  m.refresh();
  return { id: 'remanso', title: 'Curva de remanso', short: 'Remanso', el: m.el };
}

function roughnessModule(): Module {
  let method = getChoice<CompositeMethod>('rugosidad.method', Object.keys(COMPOSITE_METHOD_LABELS) as CompositeMethod[], 'horton-einstein');
  const data = new FieldSet(
    [
      { key: 'Q', label: 'Caudal Q', unit: 'm³/s', value: 3 },
      { key: 'S', label: 'Pendiente S', unit: 'm/m', value: 0.001 },
      { key: 'b', label: 'Ancho de solera b', unit: 'm', value: 1.5 },
      { key: 'z1', label: 'Talud izquierdo z1', value: 1 },
      { key: 'z2', label: 'Talud derecho z2', value: 1.5 },
      { key: 'nb', label: 'n de la solera', value: 0.025 },
      { key: 'n1', label: 'n del talud izquierdo', value: 0.014 },
      { key: 'n2', label: 'n del talud derecho', value: 0.018 },
    ],
    'Canal trapezoidal con rugosidad variable',
    'rugosidad.data',
  );
  const sel = select<CompositeMethod>('Rugosidad equivalente', (Object.keys(COMPOSITE_METHOD_LABELS) as CompositeMethod[]).map((k) => [k, COMPOSITE_METHOD_LABELS[k]]), method, (v) => (method = v), 'rugosidad.method');
  data.el.insertBefore(sel.el, data.el.children[1]);
  const m = moduleLayout(
    'Tirante normal con rugosidad compuesta',
    'Solera y taludes con distinto n. La rugosidad equivalente se recalcula con el perímetro mojado de cada tirante.',
    [data.el],
    (out) => {
      const r = solveCompositeRoughness({
        Q: data.get('Q'),
        S: data.get('S'),
        b: data.get('b'),
        z1: data.get('z1'),
        z2: data.get('z2'),
        nb: data.get('nb'),
        n1: data.get('n1'),
        n2: data.get('n2'),
        method,
      });
      const b = data.get('b');
      const z1 = data.get('z1');
      const z2 = data.get('z2');
      out.append(
        kvTable(
          [
            ['Tirante normal yn', fmt(r.y), 'm'],
            ['Rugosidad equivalente ne', fmt(r.nEq), ''],
            ['Área hidráulica A', fmt(r.A), 'm²'],
            ['Perímetro mojado P', fmt(r.P), 'm'],
            ['Radio hidráulico R', fmt(r.R), 'm'],
            ['Espejo de agua T', fmt(r.T), 'm'],
            ['Velocidad V', fmt(r.V), 'm/s'],
            ['Número de Froude F', fmt(r.F), ''],
            ['Energía específica E', fmt(r.E), 'm-kg/kg'],
            ['Tipo de flujo', r.regime, ''],
          ],
          'Resultados',
        ),
        dataTable(['Tramo del perímetro', 'Pᵢ (m)', 'nᵢ'], r.parts.map((p) => [p.name, fmt(p.P), fmt(p.n)]), 'Perímetro por rugosidad'),
        fig(drawSection({ edges: (e) => [-b / 2 - z1 * e, b / 2 + z2 * e], height: r.y * 1.3, closed: false, water: r.y }), 'Sección con el tirante normal'),
      );
    },
  );
  m.refresh();
  return { id: 'rugosidad', title: 'Rugosidad compuesta', short: 'Rug. compuesta', el: m.el };
}

function compoundModule(): Module {
  const main = new FieldSet(
    [
      { key: 'Q', label: 'Caudal Q', unit: 'm³/s', value: 60 },
      { key: 'S', label: 'Pendiente S', unit: 'm/m', value: 0.001 },
      { key: 'b', label: 'Ancho de solera del cauce b', unit: 'm', value: 4 },
      { key: 'z', label: 'Talud del cauce z', value: 1 },
      { key: 'h', label: 'Profundidad del cauce hasta las bermas h', unit: 'm', value: 2 },
      { key: 'n', label: 'n del cauce principal', value: 0.03 },
    ],
    'Cauce principal',
    'compuesta.main',
  );
  const left = new FieldSet(
    [
      { key: 'w', label: 'Ancho de berma', unit: 'm', value: 20 },
      { key: 'z', label: 'Talud exterior', value: 2 },
      { key: 'n', label: 'Rugosidad n', value: 0.05 },
    ],
    'Berma izquierda',
    'compuesta.left',
  );
  const right = new FieldSet(
    [
      { key: 'w', label: 'Ancho de berma', unit: 'm', value: 15 },
      { key: 'z', label: 'Talud exterior', value: 2 },
      { key: 'n', label: 'Rugosidad n', value: 0.05 },
    ],
    'Berma derecha',
    'compuesta.right',
  );
  const m = moduleLayout(
    'Sección compuesta (cauce + llanuras de inundación)',
    'Divide la sección con líneas verticales en las bermas y suma los caudales de Manning de cada subsección (las divisiones no cuentan como perímetro).',
    [main.el, left.el, right.el],
    (out) => {
      const inp = {
        Q: main.get('Q'),
        S: main.get('S'),
        b: main.get('b'),
        z: main.get('z'),
        h: main.get('h'),
        n: main.get('n'),
        left: { width: left.get('w'), z: left.get('z'), n: left.get('n') },
        right: { width: right.get('w'), z: right.get('z'), n: right.get('n') },
      };
      const r = solveCompound(inp);
      const { b, z, h: hh } = inp;
      const edges = (e: number): [number, number] => {
        if (e <= hh) return [-b / 2 - z * e, b / 2 + z * e];
        const d = e - hh;
        const lw = inp.left.width > 0 ? inp.left.width + inp.left.z * d : z * d;
        const rw = inp.right.width > 0 ? inp.right.width + inp.right.z * d : z * d;
        return [-b / 2 - z * hh - lw, b / 2 + z * hh + rw];
      };
      out.append(
        kvTable(
          [
            ['Tirante en el cauce y', fmt(r.y), 'm'],
            ['Tirante sobre las bermas', fmt(Math.max(0, r.y - hh)), 'm'],
            ['Área total A', fmt(r.A), 'm²'],
            ['Espejo de agua T', fmt(r.T), 'm'],
            ['Velocidad media V', fmt(r.V), 'm/s'],
            ['Coeficiente de Coriolis α', fmt(r.alpha), ''],
            ['Coeficiente de Boussinesq β', fmt(r.beta), ''],
            ['Energía específica E = y + αV²/2g', fmt(r.E), 'm-kg/kg'],
            ['Número de Froude compuesto (Blalock–Sturm)', fmt(r.F), ''],
            ['Tipo de flujo', r.F < 1 ? 'Subcrítico' : 'Supercrítico', ''],
            [
              r.criticalDepths.length > 1 ? 'Tirantes críticos (mínimos de E)' : 'Tirante crítico',
              r.criticalDepths.length ? r.criticalDepths.map((v) => fmt(v)).join(' y ') : 'No encontrado',
              'm',
            ],
          ],
          'Resultados',
        ),
        dataTable(
          ['Subsección', 'A (m²)', 'P (m)', 'R (m)', 'n', 'Q (m³/s)', 'V (m/s)'],
          r.subsections.map((p) => [p.name, fmt(p.A), fmt(p.P), fmt(p.R), fmt(p.n), fmt(p.Q), fmt(p.V)]),
          'Reparto del caudal',
        ),
        fig(drawSection({ edges, height: Math.max(r.y, hh) * 1.3, closed: false, water: r.y, breaks: [hh], refs: [] }), 'Sección compuesta con el tirante normal'),
      );
    },
  );
  m.refresh();
  return { id: 'compuesta', title: 'Sección compuesta', short: 'Sec. compuesta', el: m.el };
}

function designModule(): Module {
  let unknown = getChoice<DesignUnknown>('diseno.unknown', Object.keys(DESIGN_UNKNOWN_LABELS) as DesignUnknown[], 'b');
  const data = new FieldSet([], 'Datos', 'diseno.data');
  const sec = new SectionInput('trapezoidal', () => {
    if (!unknownsFor(sec.getKind()).includes(unknown)) unknown = 'S';
    rebuild();
  }, 'diseno.sec');
  const allData = [
    { key: 'y', label: 'Tirante y', unit: 'm', value: 0.8 },
    { key: 'Q', label: 'Caudal Q', unit: 'm³/s', value: 2 },
    { key: 'n', label: 'Rugosidad n', value: 0.014 },
    { key: 'S', label: 'Pendiente S', unit: 'm/m', value: 0.0005 },
  ];
  const selWrap = h('div', {});
  function rebuild() {
    if (!unknownsFor(sec.getKind()).includes(unknown)) unknown = 'S';
    const opts = unknownsFor(sec.getKind()).map((k) => [k, DESIGN_UNKNOWN_LABELS[k]] as [DesignUnknown, string]);
    selWrap.replaceChildren(select<DesignUnknown>('Incógnita', opts, unknown, (v) => {
      unknown = v;
      rebuild();
    }, 'diseno.unknown').el);
    data.setFields(allData.filter((d) => d.key !== unknown));
    sec.setExcluded(unknown === 'z' ? ['z', 'z2'] : ['b', 'D', 'k'].includes(unknown) ? [unknown] : []);
  }
  rebuild();
  const m = moduleLayout(
    'Cálculo de otros parámetros',
    'Despeja de la ecuación de Manning el caudal, la pendiente, la rugosidad o una dimensión de la sección, conocido el tirante.',
    [h('fieldset', { class: 'fields' }, h('legend', {}, 'Qué calcular'), selWrap), sec.el, data.el],
    (out) => {
      const g = (k: string) => (k === unknown ? 1 : data.get(k));
      const r = solveDesign({ spec: sec.spec(1), unknown, y: data.get('y'), Q: g('Q'), n: g('n'), S: g('S') });
      const unit = { Q: 'm³/s', S: 'm/m', n: '', b: 'm', z: '', D: 'm', k: 'm' }[unknown];
      const section = makeSection(r.spec);
      out.append(
        kvTable([[DESIGN_UNKNOWN_LABELS[unknown], fmt(r.value), unit]], 'Incógnita'),
        kvTable([...stateRows(r.state), ['Tirante crítico yc', fmt(r.yc), 'm']], 'Características del flujo'),
        fig(sectionPicture(section, r.state.y, [{ y: r.yc, label: 'yc', cls: 'ref-yc' }]), 'Sección resultante'),
      );
    },
  );
  m.refresh();
  return { id: 'diseno', title: 'Otros parámetros', short: 'Parámetros', el: m.el };
}

function efficiencyModule(): Module {
  let crit = getChoice<EfficiencyCriterion>('eficiencia.crit', Object.keys(EFFICIENCY_LABELS) as EfficiencyCriterion[], 'meh');
  const data = new FieldSet(
    [
      { key: 'Q', label: 'Caudal Q', unit: 'm³/s', value: 3 },
      { key: 'n', label: 'Rugosidad n', value: 0.014 },
      { key: 'S', label: 'Pendiente S', unit: 'm/m', value: 0.001 },
      { key: 'z', label: 'Talud z (0 = rectangular)', value: 1 },
    ],
    'Datos',
    'eficiencia.data',
  );
  const sel = select<EfficiencyCriterion>('Criterio', (Object.keys(EFFICIENCY_LABELS) as EfficiencyCriterion[]).map((k) => [k, EFFICIENCY_LABELS[k]]), crit, (v) => (crit = v), 'eficiencia.crit');
  data.el.insertBefore(sel.el, data.el.children[1]);
  const m = moduleLayout(
    'Máxima eficiencia hidráulica y mínima infiltración',
    'Dimensiona un canal trapezoidal o rectangular con la relación b/y del criterio elegido.',
    [data.el],
    (out) => {
      const Q = data.get('Q');
      const n = data.get('n');
      const S = data.get('S');
      const z = data.get('z');
      const r = solveEfficientSection(Q, n, S, z, crit);
      const all = (Object.keys(EFFICIENCY_LABELS) as EfficiencyCriterion[]).map((c) => solveEfficientSection(Q, n, S, z, c));
      const names: Record<EfficiencyCriterion, string> = { meh: 'Máx. eficiencia', mi: 'Mín. infiltración', intermedio: 'Intermedia' };
      out.append(
        kvTable([['Relación b/y', fmt(r.ratio), ''], ['Ancho de solera b', fmt(r.b), 'm'], ...stateRows(r.state), ['Tirante crítico yc', fmt(r.yc), 'm']], 'Resultados'),
        dataTable(
          ['Criterio', 'b/y', 'y (m)', 'b (m)', 'A (m²)', 'V (m/s)', 'F'],
          all.map((a) => [names[a.criterion], fmt(a.ratio), fmt(a.y), fmt(a.b), fmt(a.state.A), fmt(a.state.V), fmt(a.state.F, 3)]),
          'Comparación de criterios',
        ),
        fig(sectionPicture(makeSection(z === 0 ? { kind: 'rectangular', b: r.b } : { kind: 'trapezoidal', b: r.b, z }), r.y), 'Sección dimensionada'),
      );
    },
  );
  m.refresh();
  return { id: 'eficiencia', title: 'Máxima eficiencia', short: 'Eficiencia', el: m.el };
}

function weirModule(): Module {
  let kind = getChoice<WeirKind>('vertederos.kind', Object.keys(WEIRS) as WeirKind[], 'rect-francis');
  let mode = getChoice<'Q' | 'H'>('vertederos.mode', ['Q', 'H'], 'Q');
  const params = new FieldSet([], 'Geometría y coeficientes');
  const known = new FieldSet([], 'Dato');
  const rebuild = () => {
    const def = WEIRS[kind];
    // Cada estructura y cada modo guardan sus propios valores (los coeficientes difieren entre fórmulas).
    params.setFields(
      def.params.map((p) => ({ key: p.key, label: p.label, value: p.default, step: p.integer ? 1 : undefined })),
      `vertederos.params.${kind}`,
    );
    known.setFields(
      mode === 'Q' ? [{ key: 'v', label: def.headLabel, value: 0.3 }] : [{ key: 'v', label: 'Caudal Q', unit: 'm³/s', value: 0.3 }],
      `vertederos.known.${kind}.${mode}`,
    );
  };
  const kindSel = select<WeirKind>('Estructura', (Object.keys(WEIRS) as WeirKind[]).map((k) => [k, WEIRS[k].label]), kind, (v) => {
    kind = v;
    rebuild();
  }, 'vertederos.kind');
  const modeSel = select<'Q' | 'H'>(
    'Calcular',
    [
      ['Q', 'Caudal a partir de la carga'],
      ['H', 'Carga a partir del caudal'],
    ],
    mode,
    (v) => {
      mode = v;
      rebuild();
    },
    'vertederos.mode',
  );
  rebuild();
  const m = moduleLayout(
    'Vertederos y orificios',
    'Caudal o carga en vertederos de pared delgada, cresta ancha y orificios.',
    [h('fieldset', { class: 'fields' }, h('legend', {}, 'Tipo'), kindSel.el, modeSel.el), params.el, known.el],
    (out) => {
      const def = WEIRS[kind];
      const p: WeirParams = {};
      for (const prm of def.params) p[prm.key] = params.get(prm.key);
      const r = mode === 'Q' ? weirFlow(kind, known.get('v'), p) : weirHead(kind, known.get('v'), p);
      out.append(
        kvTable(
          [
            ['Fórmula', def.formula, ''],
            ['Carga', fmt(r.H), 'm'],
            ['Caudal Q', fmt(r.Q), 'm³/s'],
            ['Caudal Q', fmt(r.Q * 1000, 2), 'l/s'],
          ],
          def.label,
        ),
      );
    },
  );
  m.refresh();
  return { id: 'vertederos', title: 'Vertederos y orificios', short: 'Vertederos', el: m.el };
}

export function buildModules(): Module[] {
  return [normalModule(), criticalModule(), jumpModule(), gvfModule(), roughnessModule(), compoundModule(), coordsModule(), designModule(), efficiencyModule(), weirModule()];
}
