/**
 * Memoria de cálculo imprimible (PDF desde el diálogo de impresión del navegador).
 * Genérica y sin marca: toma los datos de entrada y los resultados que muestra el módulo.
 */
import { getStoredText, setStored } from './store';
import { h, Module } from './dom';

export interface ReportMeta {
  titulo: string;
  proyecto: string;
  ubicacion: string;
  elemento: string;
  autor: string;
  autorCip: string;
  revisor: string;
  revisorCip: string;
  fecha: string;
  revision: string;
  observaciones: string;
}

const META_FIELDS: { key: keyof ReportMeta; label: string; placeholder?: string; area?: boolean }[] = [
  { key: 'titulo', label: 'Título del informe', placeholder: 'Memoria de cálculo hidráulico' },
  { key: 'proyecto', label: 'Proyecto', placeholder: 'Nombre del proyecto u obra' },
  { key: 'ubicacion', label: 'Ubicación / progresiva', placeholder: 'p. ej. Km 7+250' },
  { key: 'elemento', label: 'Estructura o elemento', placeholder: 'p. ej. Canal principal, sección típica' },
  { key: 'autor', label: 'Elaborado por (ingeniero)', placeholder: 'p. ej. Juan Pérez Rojas — se antepone "Ing."' },
  { key: 'autorCip', label: 'CIP de quien elabora', placeholder: 'p. ej. 123456' },
  { key: 'revisor', label: 'Revisado por (ingeniero)', placeholder: 'Opcional' },
  { key: 'revisorCip', label: 'CIP de quien revisa', placeholder: 'Opcional' },
  { key: 'fecha', label: 'Fecha' },
  { key: 'revision', label: 'Revisión', placeholder: 'p. ej. A' },
  { key: 'observaciones', label: 'Observaciones / conclusiones', area: true, placeholder: 'Texto libre que se incluye al final del informe.' },
];

/** Objeto del cálculo, redactado para el informe. */
const OBJECTS: Record<string, string> = {
  normal: 'Determinar el tirante normal y las características hidráulicas del flujo uniforme en el canal para el caudal de diseño.',
  critico: 'Determinar el tirante crítico, la energía específica mínima y la pendiente crítica del canal para el caudal de diseño.',
  resalto: 'Determinar los tirantes conjugados, la pérdida de energía y la longitud del resalto hidráulico.',
  remanso: 'Determinar el perfil de flujo gradualmente variado (curva de remanso) a lo largo del canal.',
  rugosidad: 'Determinar la rugosidad equivalente de la sección y las características del flujo uniforme cuando el perímetro mojado tiene distintas rugosidades.',
  compuesta: 'Determinar las características hidráulicas de una sección compuesta (cauce principal y planicies) por el método de sección dividida.',
  coordenadas: 'Determinar las características hidráulicas de una sección de geometría irregular, definida por coordenadas (x, y), por el método de sección dividida.',
  diseno: 'Determinar el parámetro de diseño indicado para que la sección conduzca el caudal en flujo uniforme.',
  eficiencia: 'Dimensionar la sección del canal según el criterio de eficiencia elegido (máxima eficiencia hidráulica, mínima infiltración o relación intermedia).',
  vertederos: 'Determinar la relación entre carga y caudal de la estructura de control (vertedero u orificio) indicada.',
};

/** Breve descripción del método de cada módulo (sección "Metodología"). */
const METHODS: Record<string, string[]> = {
  normal: [
    'El tirante normal se obtiene de la ecuación de Manning, Q = (1/n)·A·R^(2/3)·S^(1/2), resolviendo numéricamente el tirante y para el caudal dado.',
    'El tipo de flujo se clasifica con el número de Froude, F = V/√(g·A/T).',
  ],
  critico: [
    'El tirante crítico satisface la condición de energía específica mínima, Q²·T/(g·A³) = 1, resuelta numéricamente para cada forma de sección.',
    'La pendiente crítica es la que, con la ecuación de Manning, produce flujo uniforme con el tirante crítico.',
  ],
  resalto: [
    'Los tirantes conjugados se obtienen igualando la fuerza específica (momenta) antes y después del resalto, M = Q²/(g·A) + A·ȳ.',
    'La pérdida de energía es ΔE = E1 − E2; la longitud del resalto se estima con fórmulas empíricas según la forma de la sección y su rango de validez.',
  ],
  remanso: [
    'El perfil de flujo gradualmente variado se integra a partir de dE/dx = S0 − Sf, con Sf calculada por Manning, mediante el método elegido (paso directo, tramos fijos, integración gráfica o Bakhmeteff–Ven Te Chow).',
    'El tipo de perfil se clasifica comparando el tirante con los tirantes normal y crítico y la pendiente del fondo.',
  ],
  rugosidad: [
    'La rugosidad equivalente de una sección con perímetro de distinta rugosidad se calcula con el criterio elegido (Horton–Einstein, n = [Σ(Pi·ni^1.5)/P]^(2/3), o Pavlovskii, n = [Σ(Pi·ni²)/P]^(1/2)).',
  ],
  compuesta: [
    'La sección compuesta se analiza por el método de sección dividida: el caudal es la suma de las conducciones de cada subsección con su propia rugosidad, y las líneas de división no se cuentan como perímetro mojado.',
    'Se calculan los coeficientes de Coriolis (α) y Boussinesq (β) de la distribución de velocidades y el número de Froude compuesto de Blalock y Sturm.',
  ],
  coordenadas: [
    'La sección se define por puntos (x, y). El caudal se obtiene por el método de sección dividida: cada subsección aporta Qi = (1/ni)·Ai·Ri^(2/3)·S^(1/2), con la rugosidad equivalente de Horton–Einstein de sus tramos, y las líneas de división no se cuentan como perímetro mojado.',
    'Se calculan los coeficientes α y β, el número de Froude compuesto de Blalock y Sturm y las cotas críticas como mínimos de la energía específica.',
  ],
  diseno: ['El parámetro incógnita se despeja numéricamente de la ecuación de Manning, Q = (1/n)·A·R^(2/3)·S^(1/2), con los demás datos conocidos.'],
  eficiencia: [
    'La sección de máxima eficiencia hidráulica es la que conduce el caudal con el mínimo perímetro mojado; la de mínima infiltración minimiza las pérdidas por el perímetro, según la relación b/y elegida.',
  ],
  vertederos: ['El caudal o la carga se calculan con la fórmula de descarga del vertedero u orificio elegido, con sus coeficientes y rangos de aplicación.'],
};

const today = () => new Date().toLocaleDateString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric' });

export function loadMeta(): ReportMeta {
  const m = {} as ReportMeta;
  for (const f of META_FIELDS) m[f.key] = (getStoredText(`informe.${f.key}`) ?? '');
  if (!m.fecha) m.fecha = today();
  return m;
}

/** "Juan Pérez" → "Ing. Juan Pérez" (respeta un título ya escrito: Ing., Arq., Dr., Mg., Bach.) */
export function withTitle(name: string): string {
  const n = name.trim();
  if (!n) return '';
  return /^(ing|arq|dr|dra|mg|msc|m\.sc|bach|lic|tco|téc)\.?\s/i.test(n) ? n : `Ing. ${n}`;
}

const person = (name: string, cip: string) => {
  const n = withTitle(name);
  const c = cip.trim().replace(/^cip\s*(n[°º.]?)?\s*/i, '');
  return n ? `${n}${c ? ` — CIP N° ${c}` : ''}` : '';
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------------------
// Datos de entrada
// ---------------------------------------------------------------------------

function controlValue(field: Element): string | undefined {
  const sel = field.querySelector('select') as HTMLSelectElement | null;
  if (sel) return clean(sel.selectedOptions[0]?.textContent);
  const ta = field.querySelector('textarea') as HTMLTextAreaElement | null;
  if (ta) return ta.value.trim() || undefined;
  const inp = field.querySelector('input') as HTMLInputElement | null;
  if (!inp || inp.type === 'file') return undefined;
  if (inp.type === 'checkbox') return inp.checked ? 'Sí' : 'No';
  return inp.value.trim() || undefined;
}

function coordsTable(t: HTMLTableElement): string {
  const heads = Array.from(t.querySelectorAll('thead th')).map((th) => clean(th.textContent));
  const keep = heads.map((x) => x !== '');
  const rows = Array.from(t.querySelectorAll('tbody tr'))
    .map((tr) =>
      Array.from(tr.children)
        .map((td) => {
          const cb = td.querySelector('input[type=checkbox]') as HTMLInputElement | null;
          if (cb) return cb.checked ? '✓' : '';
          const inp = td.querySelector('input') as HTMLInputElement | null;
          if (inp) return inp.value.trim();
          return td.querySelector('button') ? '' : clean(td.textContent).replace(/^—$/, '');
        })
        .filter((_, i) => keep[i]),
    )
    .filter((r) => r.slice(1, 3).some((c) => c !== ''));
  const hs = heads.filter((_, i) => keep[i]);
  return `<table class="data"><thead><tr>${hs.map((x) => `<th>${esc(x)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c, i) => `<td class="${i === 0 ? 'c' : 'num'}">${esc(c)}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;
}

function inputsHtml(moduleEl: HTMLElement, tables: { n: number }): string {
  const left = moduleEl.querySelector('.grid')?.children[0];
  if (!left) return '';
  const parts: string[] = [];
  const sets = Array.from(left.querySelectorAll('fieldset')).filter((fs) => !fs.closest('.import-panel') && !fs.parentElement?.closest('fieldset'));
  for (const fs of sets) {
    const legend = clean(fs.querySelector(':scope > legend')?.textContent);
    if (/^dibujo$/i.test(legend)) continue;
    const rows: [string, string][] = [];
    const blocks: string[] = [];
    const coords = fs.querySelector('table.coords') as HTMLTableElement | null;
    for (const field of Array.from(fs.querySelectorAll('.field'))) {
      if (field.closest('[hidden]') || field.closest('.import-panel') || field.querySelector('.inline')) continue;
      const label = clean(field.querySelector('label')?.textContent);
      const value = controlValue(field);
      if (!label || value === undefined) continue;
      if (/escala vertical/i.test(label)) continue;
      if (field.querySelector('textarea')) blocks.push(`<p class="sub">${esc(label)}</p><pre>${esc(value)}</pre>`);
      else rows.push([label, value]);
    }
    if (!rows.length && !blocks.length && !coords) continue;
    parts.push(`<h3>${esc(legend || 'Datos')}</h3>`);
    if (rows.length) {
      const cap = coords ? 'Configuración de la tabla de puntos' : legend || 'Datos';
      parts.push(
        `<table class="kv"><caption>Tabla ${tables.n++}. ${esc(cap)}</caption><tbody>${rows
          .map(([l, v]) => `<tr><th>${esc(l)}</th><td class="num">${esc(v)}</td></tr>`)
          .join('')}</tbody></table>`,
      );
    }
    parts.push(...blocks);
    if (coords) parts.push(`<div class="tbl"><p class="caption">Tabla ${tables.n++}. Puntos de la sección</p>${coordsTable(coords)}</div>`);
  }
  return parts.join('\n');
}

// ---------------------------------------------------------------------------
// Resultados
// ---------------------------------------------------------------------------

function resultsHtml(moduleEl: HTMLElement, tables: { n: number }): string {
  const right = moduleEl.querySelector('.grid')?.children[1];
  if (!right) return '<p>No hay resultados.</p>';
  const c = right.cloneNode(true) as HTMLElement;
  c.querySelectorAll('button, .tooltip, .cross, input, select, [hidden]').forEach((e) => e.remove());
  c.querySelectorAll('.sel').forEach((e) => e.classList.remove('sel'));
  c.querySelectorAll('[aria-live]').forEach((e) => e.removeAttribute('aria-live'));
  c.querySelectorAll('svg').forEach((svg) => {
    // Tamaño fijo por viewBox para que se adapte al ancho de la página
    svg.removeAttribute('width');
    svg.removeAttribute('height');
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  });
  let fig = 1;
  c.querySelectorAll('figcaption').forEach((fc) => {
    fc.textContent = `Figura ${fig++}. ${clean(fc.textContent).replace(/\s+—\s+se actualiza.*$/i, '')}`;
  });
  // Figuras sin <figure>: el dibujo de la sección por coordenadas usa un título en un div
  c.querySelectorAll('figure').forEach((f) => f.classList.add('rfig'));
  c.querySelectorAll('table').forEach((t) => {
    const cap = t.querySelector('caption');
    const text = clean(cap?.textContent);
    const label = `Tabla ${tables.n++}. ${text || (t.classList.contains('kv') ? 'Resultados' : 'Resultados detallados')}`;
    if (cap) cap.textContent = label;
    else t.insertBefore(Object.assign(document.createElement('caption'), { textContent: label }), t.firstChild);
  });
  // Encabezados de bloque (h3/h4 de la app) se mantienen; .table-wrap sin límite de alto (CSS)
  return c.innerHTML;
}

// ---------------------------------------------------------------------------
// Documento
// ---------------------------------------------------------------------------

/** Reglas de la hoja de estilos de la app, sin el modo oscuro (el informe siempre es claro). */
function appCss(): string {
  const out: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const r of Array.from(rules)) {
      if (r instanceof CSSMediaRule && /prefers-color-scheme:\s*dark|max-width/i.test(r.conditionText)) continue;
      out.push(r.cssText);
    }
  }
  return out.join('\n');
}

const REPORT_CSS = `
@page { size: A4; margin: 20mm 18mm 20mm 20mm;
  @bottom-left { content: var(--rpt-foot); font: 8pt Arial, sans-serif; color: #555; }
  @bottom-right { content: "Página " counter(page) " de " counter(pages); font: 8pt Arial, sans-serif; color: #555; }
}
:root { color-scheme: light; }
html, body { background: #fff !important; color: #1a1a1a; }
body { margin: 0; font: 10pt/1.45 "Segoe UI", Arial, Helvetica, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.doc { max-width: 175mm; margin: 0 auto; padding: 8mm 0 12mm; }
@media screen { body { background: #e9ebee !important; } .doc { background: #fff; padding: 16mm 18mm; margin: 12px auto; box-shadow: 0 1px 4px rgba(0,0,0,.15); max-width: 210mm; box-sizing: border-box; } }
.cover { border-top: 3px solid #1a1a1a; border-bottom: 1px solid #1a1a1a; padding: 10pt 0 8pt; margin-bottom: 14pt; }
.cover .kind { font-size: 8.5pt; letter-spacing: .12em; text-transform: uppercase; color: #555; margin: 0 0 4pt; }
.cover h1 { font-size: 17pt; margin: 0 0 2pt; font-weight: 700; }
.cover .subtitle { font-size: 11.5pt; margin: 0; color: #333; }
table.meta { width: 100%; border: 1px solid #999; border-radius: 0; margin: 0 0 14pt; }
table.meta th, table.meta td { border: 1px solid #bbb; padding: 3pt 6pt; font-size: 9pt; }
table.meta th { background: #f0f0f0; font-weight: 600; width: 22%; color: #1a1a1a; }
h2 { font-size: 12pt; margin: 16pt 0 6pt; padding-bottom: 2pt; border-bottom: 1px solid #1a1a1a; break-after: avoid; }
h3 { font-size: 10.5pt; margin: 10pt 0 4pt; break-after: avoid; }
p { margin: 0 0 6pt; text-align: justify; }
p.sub { font-weight: 600; margin-top: 6pt; }
pre { font: 8.5pt Consolas, monospace; background: #f6f6f6; border: 1px solid #ddd; padding: 4pt 6pt; white-space: pre-wrap; }
table { border-radius: 0 !important; border: 1px solid #999 !important; background: #fff !important; width: 100%; max-width: none !important; margin: 0 0 10pt; break-inside: auto; }
table th, table td { font-size: 8.8pt !important; padding: 2.5pt 6pt !important; border-bottom: 1px solid #ccc !important; color: #1a1a1a !important; }
table.kv th { width: 62%; font-weight: 400; }
table.kv td.num, table.data td.num { text-align: right; font-variant-numeric: tabular-nums; font-weight: 400; }
table.kv td.unit { width: 12%; color: #444 !important; }
table.data thead th { background: #f0f0f0 !important; position: static !important; text-align: center; }
table.data td.c { text-align: center; }
tr { break-inside: avoid; }
caption, p.caption { caption-side: top; text-align: left; font-weight: 600; font-size: 9pt; padding: 0 0 3pt; margin: 0; color: #1a1a1a; }
thead { display: table-header-group; }
.table-wrap { max-height: none !important; overflow: visible !important; max-width: none !important; }
.results, .results-col { display: block !important; }
.results > *, .results-col > * { margin-bottom: 10pt; }
figure, .rfig { margin: 6pt 0 12pt; padding: 0 !important; border: 0 !important; background: none !important; box-shadow: none !important; break-inside: avoid; }
figcaption { font-size: 9pt !important; color: #1a1a1a !important; font-weight: 600; margin: 4pt 0 0; text-align: center; }
svg { max-width: 100%; max-height: 120mm; break-inside: avoid; }
.chart-wrap { break-inside: avoid; }
.note { background: #f6f6f6 !important; color: #1a1a1a !important; border-left: 3px solid #888; border-radius: 0 !important; font-size: 9pt; padding: 4pt 8pt !important; }
.error { background: #fff !important; color: #8a1c1c !important; border: 1px solid #8a1c1c; border-radius: 0 !important; padding: 4pt 8pt !important; }
.legend { font-size: 8.5pt; }
.signs { display: grid; grid-template-columns: 1fr 1fr; gap: 18mm; margin-top: 22mm; break-inside: avoid; }
.signs div { border-top: 1px solid #1a1a1a; padding-top: 3pt; font-size: 9.5pt; text-align: center; }
.signs strong { display: block; font-weight: 600; }
.signs span { display: block; color: #555; font-size: 8pt; }
.disclaimer { margin-top: 10pt; font-size: 8pt; color: #555; }
`;

function signBlock(role: string, name: string, cip: string): string {
  const n = withTitle(name);
  const c = cip.trim().replace(/^cip\s*(n[°º.]?)?\s*/i, '');
  return `<div><strong>${n ? esc(n) : '&nbsp;'}</strong>${c ? `<span>CIP N° ${esc(c)}</span>` : ''}<span>${role}</span></div>`;
}

export function buildReportHtml(mod: Module, meta: ReportMeta): string {
  const tables = { n: 1 };
  const title = meta.titulo.trim() || 'Memoria de cálculo hidráulico';
  const desc = clean(mod.el.querySelector('header .desc')?.textContent);
  const inputs = inputsHtml(mod.el, tables);
  const results = resultsHtml(mod.el, tables);
  const methods = METHODS[mod.id] ?? [];
  const metaRows: [string, string][] = [
    ['Proyecto', meta.proyecto],
    ['Ubicación / progresiva', meta.ubicacion],
    ['Estructura o elemento', meta.elemento],
    ['Tipo de cálculo', mod.title],
    ['Elaborado por', person(meta.autor, meta.autorCip)],
    ['Revisado por', person(meta.revisor, meta.revisorCip)],
    ['Fecha', meta.fecha],
    ['Revisión', meta.revision],
  ].filter(([, v]) => v.trim() !== '') as [string, string][];
  const foot = [meta.proyecto.trim(), meta.ubicacion.trim(), mod.title].filter(Boolean).join(' · ');
  let sec = 1;
  const obs = meta.observaciones.trim();
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8">
<title>${esc(`${title} - ${mod.title}${meta.ubicacion ? ` - ${meta.ubicacion}` : ''}`)}</title>
<style>${appCss()}</style>
<style>:root{--rpt-foot:"${foot.replace(/["\\]/g, '')}";}${REPORT_CSS}</style>
</head><body><div class="doc">
<header class="cover">
  <p class="kind">Memoria de cálculo</p>
  <h1>${esc(title)}</h1>
  <p class="subtitle">${esc(mod.title)}${meta.elemento ? ` — ${esc(meta.elemento)}` : ''}</p>
</header>
<table class="meta"><tbody>${metaRows.map(([l, v]) => `<tr><th>${esc(l)}</th><td>${esc(v)}</td></tr>`).join('')}</tbody></table>

<h2>${sec++}. Objeto</h2>
<p>${esc(OBJECTS[mod.id] ?? desc)}</p>

<h2>${sec++}. Metodología</h2>
${methods.map((p) => `<p>${esc(p)}</p>`).join('\n')}
<p>Unidades del Sistema Internacional; aceleración de la gravedad g = 9.81 m/s².</p>

<h2>${sec++}. Datos de entrada</h2>
${inputs || '<p>Sin datos.</p>'}

<h2>${sec++}. Resultados</h2>
${results}

${obs ? `<h2>${sec++}. Observaciones</h2>${obs.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('')}` : ''}

<p class="disclaimer">Los resultados corresponden a los datos de entrada indicados y a las hipótesis del método. Deben ser verificados por el profesional responsable antes de su uso en diseño.</p>

<div class="signs">
  ${signBlock('Elaborado por', meta.autor, meta.autorCip)}
  ${signBlock('Revisado por', meta.revisor, meta.revisorCip)}
</div>
</div></body></html>`;
}

// ---------------------------------------------------------------------------
// Diálogo: datos del proyecto + vista previa + imprimir
// ---------------------------------------------------------------------------

export function openReportDialog(mod: Module): void {
  const meta = loadMeta();
  const frame = h('iframe', { class: 'report-frame', title: 'Vista previa del informe' }) as HTMLIFrameElement;
  let t: number | undefined;
  const render = () => {
    frame.srcdoc = buildReportHtml(mod, meta);
  };
  const fields = META_FIELDS.map((f) => {
    const id = `rp-${f.key}`;
    const ctl = (f.area ? h('textarea', { id, rows: 4 }) : h('input', { id, type: 'text' })) as HTMLInputElement | HTMLTextAreaElement;
    ctl.value = meta[f.key];
    if (f.placeholder) ctl.placeholder = f.placeholder;
    ctl.addEventListener('input', () => {
      meta[f.key] = ctl.value;
      setStored(`informe.${f.key}`, ctl.value);
      clearTimeout(t);
      t = window.setTimeout(render, 300);
    });
    return h('div', { class: 'field' }, h('label', { for: id }, f.label), ctl);
  });
  const close = () => {
    dlg.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') close();
  };
  const print = () => {
    const w = frame.contentWindow;
    if (!w) return;
    // El nombre sugerido del PDF es el título del documento
    const prev = document.title;
    document.title = frame.contentDocument?.title || prev;
    w.focus();
    w.print();
    setTimeout(() => (document.title = prev), 1000);
  };
  const dlg = h(
    'div',
    { class: 'report-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Informe en PDF' },
    h(
      'aside',
      { class: 'report-side' },
      h('h2', {}, 'Informe en PDF'),
      h('p', { class: 'hint' }, `Memoria de cálculo de "${mod.title}" con los datos y resultados actuales. Complete los datos del proyecto (se recuerdan para los próximos informes).`),
      ...fields,
      h(
        'div',
        { class: 'toolbar' },
        h('button', { type: 'button', class: 'btn primary', onclick: print }, 'Imprimir / Guardar como PDF'),
        h('button', { type: 'button', class: 'btn', onclick: close }, 'Cerrar'),
      ),
      h('p', { class: 'hint' }, 'En el diálogo de impresión elija "Guardar como PDF", tamaño A4. Para que salgan los números de página, desactive "Encabezados y pies de página" del navegador.'),
    ),
    h('div', { class: 'report-preview' }, frame),
  );
  document.addEventListener('keydown', onKey);
  document.body.appendChild(dlg);
  render();
}
