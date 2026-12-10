/** Esquema de la sección transversal con el agua, y gráfico del perfil de flujo gradualmente variado. */
import { GvfResult } from '../engine';
import { fmt, h, s } from './dom';

export type EdgesFn = (eta: number) => [number, number];

export interface SectionDrawing {
  edges: EdgesFn;
  /** Altura total dibujada */
  height: number;
  closed: boolean;
  /** Cotas en las que el contorno tiene quiebres horizontales (bermas) */
  breaks?: number[];
  water: number;
  /** Líneas de referencia horizontales (yc, conjugado, etc.) */
  refs?: { y: number; label: string; cls: string }[];
  /** Contorno y zonas mojadas explícitas (sección irregular) */
  explicit?: { outline: [number, number][]; wet(y: number): [number, number][][] };
}

function sampleEtas(H: number, breaks: number[] = []): number[] {
  const N = 80;
  const set = new Set<number>();
  for (let i = 0; i <= N; i++) set.add((H * i) / N);
  for (const b of breaks) {
    if (b > 0 && b < H) {
      set.add(b);
      set.add(Math.min(H, b + H * 1e-6));
    }
  }
  return [...set].sort((a, b) => a - b);
}

export function drawSection(d: SectionDrawing): SVGElement {
  const W = 420;
  const Hpx = 280;
  const pad = { l: 96, r: 40, t: 28, b: 24 };
  const etas = sampleEtas(d.height, d.breaks);
  let xmin = Infinity;
  let xmax = -Infinity;
  for (const e of etas) {
    const [a, b] = d.edges(e);
    xmin = Math.min(xmin, a);
    xmax = Math.max(xmax, b);
  }
  if (d.explicit) {
    xmin = Math.min(...d.explicit.outline.map((p) => p[0]));
    xmax = Math.max(...d.explicit.outline.map((p) => p[0]));
  }
  const spanX = xmax - xmin || 1;
  const fitX = (W - pad.l - pad.r) / spanX;
  const fitY = (Hpx - pad.t - pad.b) / d.height;
  // Secciones muy anchas: escala vertical exagerada (hasta ×10) para que se lean.
  const sx = Math.min(fitX, fitY);
  const sy = fitX < fitY ? Math.min(fitY, fitX * 10) : sx;
  const exaggeration = sy / sx;
  const cx = pad.l + (W - pad.l - pad.r) / 2 - ((xmin + xmax) / 2) * sx;
  const X = (x: number) => cx + x * sx;
  const baseY = pad.t + (Hpx - pad.t - pad.b) / 2 + (d.height * sy) / 2;
  const Y = (y: number) => baseY - y * sy;

  const left = etas.map((e) => [d.edges(e)[0], e] as const).reverse();
  const right = etas.map((e) => [d.edges(e)[1], e] as const);
  const P = (pts: readonly (readonly [number, number])[]) => pts.map(([x, y]) => `${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join(' ');
  const outline = d.explicit ? P(d.explicit.outline) : P([...left, ...right]);

  const wy = Math.min(d.water, d.height);
  const wEtas = sampleEtas(wy, d.breaks?.filter((b) => b < wy));
  const wl = wEtas.map((e) => [d.edges(e)[0], e] as const).reverse();
  const wr = wEtas.map((e) => [d.edges(e)[1], e] as const);
  const water = [...wl, ...wr].map(([x, y]) => `${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join(' ');
  const [tl, tr] = d.edges(wy);

  const svg = s('svg', { viewBox: `0 0 ${W} ${Hpx}`, class: 'section-svg', role: 'img', 'aria-label': `Esquema de la sección con tirante ${fmt(d.water)} m` });
  if (d.explicit) for (const poly of d.explicit.wet(wy)) svg.appendChild(s('polygon', { points: P(poly), class: 'water' }));
  else svg.appendChild(s('polygon', { points: water, class: 'water' }));
  svg.appendChild(s(d.closed ? 'polygon' : 'polyline', { points: outline, class: 'outline' }));
  // Superficie libre
  svg.appendChild(s('line', { x1: X(tl), x2: X(tr), y1: Y(wy), y2: Y(wy), class: 'ws' }));
  svg.appendChild(s('path', { d: `M${X((tl + tr) / 2) - 6},${Y(wy) - 9} h12 l-6,8 z`, class: 'ws-mark' }));

  for (const r of d.refs ?? []) {
    if (!(r.y > 0) || r.y > d.height) continue;
    const [a, b] = d.edges(r.y);
    svg.appendChild(s('line', { x1: X(a), x2: X(b), y1: Y(r.y), y2: Y(r.y), class: `ref ${r.cls}` }));
    svg.appendChild(s('text', { x: X(b) + 4, y: Y(r.y) + 4, class: 'lbl' }, r.label));
  }
  // Cota del tirante
  const dimX = pad.l - 22;
  svg.appendChild(s('line', { x1: dimX, x2: dimX, y1: Y(0), y2: Y(wy), class: 'dim' }));
  svg.appendChild(s('line', { x1: dimX - 4, x2: dimX + 4, y1: Y(0), y2: Y(0), class: 'dim' }));
  svg.appendChild(s('line', { x1: dimX - 4, x2: dimX + 4, y1: Y(wy), y2: Y(wy), class: 'dim' }));
  svg.appendChild(s('text', { x: dimX - 6, y: (Y(0) + Y(wy)) / 2 + 4, class: 'lbl', 'text-anchor': 'end' }, `y = ${fmt(d.water, 3)}`));
  if (exaggeration > 1.05) {
    svg.appendChild(s('text', { x: W - 8, y: Hpx - 6, class: 'axis', 'text-anchor': 'end' }, `Escala vertical exagerada ×${exaggeration.toFixed(1)}`));
  }
  // Espejo de agua
  if (tr - tl > 0) {
    svg.appendChild(s('text', { x: X((tl + tr) / 2), y: Y(wy) - 14, class: 'lbl', 'text-anchor': 'middle' }, `T = ${fmt(tr - tl, 3)}`));
  }
  return svg;
}

// ---------------------------------------------------------------------------
// Perfil longitudinal (curva de remanso)
// ---------------------------------------------------------------------------

export function drawProfile(r: GvfResult): HTMLElement {
  const W = 600;
  const Hpx = 320;
  const pad = { l: 60, r: 56, t: 16, b: 44 };
  const pts = r.points;
  const xs = pts.map((p) => p.x);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const yn = r.profile.yn;
  const yc = r.profile.yc;
  const allY = pts.flatMap((p) => [p.z, p.ws, p.z + yc, ...(yn !== undefined ? [p.z + yn] : [])]);
  let ymin = Math.min(...allY);
  let ymax = Math.max(...allY);
  const padY = (ymax - ymin) * 0.08 || 0.1;
  ymin -= padY;
  ymax += padY;
  const X = (x: number) => pad.l + ((x - x0) / (x1 - x0 || 1)) * (W - pad.l - pad.r);
  const Y = (y: number) => pad.t + (1 - (y - ymin) / (ymax - ymin)) * (Hpx - pad.t - pad.b);
  const line = (f: (i: number) => number) => pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(f(i)).toFixed(1)}`).join('');

  const svg = s('svg', { viewBox: `0 0 ${W} ${Hpx}`, class: 'profile-svg', role: 'img', 'aria-label': `Perfil ${r.profile.name}: superficie de agua, fondo, tirante normal y crítico` });

  // Ejes y grilla
  const ticks = niceTicks(ymin, ymax, 5);
  for (const t of ticks) {
    svg.appendChild(s('line', { x1: pad.l, x2: W - pad.r, y1: Y(t), y2: Y(t), class: 'grid' }));
    svg.appendChild(s('text', { x: pad.l - 8, y: Y(t) + 4, class: 'axis', 'text-anchor': 'end' }, fmt(t, 2)));
  }
  for (const t of niceTicks(x0, x1, 6)) {
    svg.appendChild(s('text', { x: X(t), y: Hpx - pad.b + 18, class: 'axis', 'text-anchor': 'middle' }, fmt(t, 1)));
  }
  svg.appendChild(s('text', { x: (pad.l + W - pad.r) / 2, y: Hpx - 6, class: 'axis', 'text-anchor': 'middle' }, 'Distancia x (m) — positivo hacia aguas abajo'));
  svg.appendChild(s('text', { x: 14, y: (pad.t + Hpx - pad.b) / 2, class: 'axis', 'text-anchor': 'middle', transform: `rotate(-90 14 ${(pad.t + Hpx - pad.b) / 2})` }, 'Cota (m)'));

  // Relleno de agua y líneas
  const area = line((i) => pts[i].ws) + pts.slice().reverse().map((p) => `L${X(p.x).toFixed(1)},${Y(p.z).toFixed(1)}`).join('') + 'Z';
  svg.appendChild(s('path', { d: area, class: 'water-fill' }));
  svg.appendChild(s('path', { d: line((i) => pts[i].z), class: 'bed' }));
  if (yn !== undefined) svg.appendChild(s('path', { d: line((i) => pts[i].z + yn), class: 'yn' }));
  svg.appendChild(s('path', { d: line((i) => pts[i].z + yc), class: 'yc' }));
  svg.appendChild(s('path', { d: line((i) => pts[i].ws), class: 'wsl' }));

  // Etiquetas directas al final de cada línea (separadas para evitar choques)
  const last = pts.reduce((a, b) => (X(b.x) > X(a.x) ? b : a));
  const labels: { y: number; t: string }[] = [
    { y: Y(last.ws), t: 'Agua' },
    { y: Y(last.z), t: 'Fondo' },
    { y: Y(last.z + yc), t: 'yc' },
  ];
  if (yn !== undefined) labels.push({ y: Y(last.z + yn), t: 'yn' });
  labels.sort((a, b) => a.y - b.y);
  for (let i = 1; i < labels.length; i++) labels[i].y = Math.max(labels[i].y, labels[i - 1].y + 13);
  for (const l of labels) svg.appendChild(s('text', { x: W - pad.r + 6, y: l.y + 4, class: 'lbl' }, l.t));

  // Capa de hover: línea vertical + tooltip con el punto más cercano
  const cross = s('line', { y1: pad.t, y2: Hpx - pad.b, class: 'cross', visibility: 'hidden' });
  const dot = s('circle', { r: 4, class: 'dot', visibility: 'hidden' });
  svg.appendChild(cross);
  svg.appendChild(dot);
  const hit = s('rect', { x: pad.l, y: pad.t, width: W - pad.l - pad.r, height: Hpx - pad.t - pad.b, fill: 'transparent' });
  svg.appendChild(hit);

  const tip = h('div', { class: 'tooltip', hidden: true });
  const wrap = h('div', { class: 'chart-wrap' }, svg, tip);
  const move = (ev: PointerEvent) => {
    const rect = (svg as unknown as SVGSVGElement).getBoundingClientRect();
    const px = ((ev.clientX - rect.left) / rect.width) * W;
    let best = pts[0];
    for (const p of pts) if (Math.abs(X(p.x) - px) < Math.abs(X(best.x) - px)) best = p;
    cross.setAttribute('x1', String(X(best.x)));
    cross.setAttribute('x2', String(X(best.x)));
    cross.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', String(X(best.x)));
    dot.setAttribute('cy', String(Y(best.ws)));
    dot.setAttribute('visibility', 'visible');
    tip.replaceChildren(
      h('strong', {}, `x = ${fmt(best.x, 2)} m`),
      h('div', {}, `y = ${fmt(best.y)} m`),
      h('div', {}, `V = ${fmt(best.V)} m/s · F = ${fmt(best.F, 3)}`),
      h('div', {}, `E = ${fmt(best.E)} m`),
    );
    tip.hidden = false;
    const left = (X(best.x) / W) * rect.width;
    tip.style.left = `${Math.min(left + 12, rect.width - 170)}px`;
    tip.style.top = `${(Y(best.ws) / Hpx) * rect.height + 12}px`;
  };
  hit.addEventListener('pointermove', move as EventListener);
  hit.addEventListener('pointerleave', () => {
    tip.hidden = true;
    cross.setAttribute('visibility', 'hidden');
    dot.setAttribute('visibility', 'hidden');
  });

  const legend = h(
    'div',
    { class: 'legend' },
    h('span', {}, h('i', { class: 'sw wsl' }), 'Superficie de agua'),
    h('span', {}, h('i', { class: 'sw bed' }), 'Fondo del canal'),
    yn !== undefined ? h('span', {}, h('i', { class: 'sw yn' }), `Tirante normal yn = ${fmt(yn)} m`) : null,
    h('span', {}, h('i', { class: 'sw yc' }), `Tirante crítico yc = ${fmt(yc)} m`),
  );
  return h('figure', { class: 'profile' }, h('figcaption', {}, `Perfil ${r.profile.name} — cotas a lo largo del canal`), legend, wrap);
}

export function niceTicks(a: number, b: number, n: number): number[] {
  const span = b - a;
  if (!(span > 0)) return [a];
  const raw = span / n;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((st) => st >= raw) ?? raw;
  const out: number[] = [];
  for (let t = Math.ceil(a / step) * step; t <= b + 1e-12; t += step) out.push(Math.abs(t) < step * 1e-9 ? 0 : t);
  return out;
}
