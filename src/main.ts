import './styles.css';
import { h } from './ui/dom';
import { buildModules } from './ui/modules';

const modules = buildModules();
const nav = h('nav', { class: 'nav', 'aria-label': 'Módulos de cálculo' });
const main = h('main', { class: 'main' });

for (const m of modules) {
  nav.appendChild(h('a', { href: `#${m.id}`, 'data-id': m.id }, m.title));
  m.el.hidden = true;
  main.appendChild(m.el);
}

function show(): void {
  const id = location.hash.slice(1) || modules[0].id;
  const current = modules.find((m) => m.id === id) ?? modules[0];
  for (const m of modules) m.el.hidden = m !== current;
  for (const a of Array.from(nav.querySelectorAll('a'))) {
    if (a.dataset.id === current.id) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  document.title = `${current.title} — HCanales Web`;
}

window.addEventListener('hashchange', show);

document.getElementById('app')!.append(
  h(
    'header',
    { class: 'top' },
    h('h1', {}, 'HCanales ', h('span', {}, 'Web')),
    h('p', {}, 'Hidráulica de canales · unidades SI · g = 9.81 m/s²'),
  ),
  h('div', { class: 'layout' }, nav, main),
  h('footer', { class: 'foot' }, 'Herramienta de cálculo de referencia. Verifique los resultados antes de usarlos en diseño.'),
);
show();
