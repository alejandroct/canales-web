import './styles.css';
import { h } from './ui/dom';
import { buildModules } from './ui/modules';
import { openReportDialog } from './ui/report';
import { clearAll, clearPrefix, getStored, setStored, storageAvailable } from './ui/store';

const modules = buildModules();
const nav = h('nav', { class: 'nav', 'aria-label': 'Módulos de cálculo' });
const main = h('main', { class: 'main' });

for (const m of modules) {
  nav.appendChild(h('a', { href: `#${m.id}`, 'data-id': m.id }, m.title));
  m.el.hidden = true;
  // Botón para volver a los valores iniciales del módulo
  m.el.querySelector('header')?.appendChild(
    h(
      'div',
      { class: 'head-actions' },
      h(
        'button',
        { type: 'button', class: 'btn primary', title: 'Memoria de cálculo con los datos y resultados actuales, para imprimir o guardar como PDF', onclick: () => openReportDialog(m) },
        'Informe PDF',
      ),
      h(
      'button',
      {
        type: 'button',
        class: 'btn',
        title: 'Borra los datos guardados de este módulo y vuelve a los valores de ejemplo',
        onclick: () => {
          if (!confirm(`¿Restablecer los valores de "${m.title}"? Se borrarán los datos guardados de este módulo.`)) return;
          clearPrefix(`${m.id}.`);
          location.reload();
        },
      },
      'Restablecer valores',
      ),
    ),
  );
  main.appendChild(m.el);
}

function show(): void {
  const id = location.hash.slice(1) || getStored('ui.module', modules[0].id);
  const current = modules.find((m) => m.id === id) ?? modules[0];
  for (const m of modules) m.el.hidden = m !== current;
  for (const a of Array.from(nav.querySelectorAll('a'))) {
    if (a.dataset.id === current.id) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  document.title = `${current.title} — HCanales Web`;
  setStored('ui.module', current.id);
}

window.addEventListener('hashchange', show);

const storageNote = storageAvailable()
  ? h(
      'span',
      {},
      'Sus datos se guardan automáticamente en este navegador. ',
      h(
        'button',
        {
          type: 'button',
          class: 'linklike',
          onclick: () => {
            if (!confirm('¿Borrar todos los datos guardados de todos los módulos?')) return;
            clearAll();
            location.reload();
          },
        },
        'Borrar todos los datos guardados',
      ),
    )
  : h('span', {}, 'Este navegador no permite guardar datos (por ejemplo, en navegación privada): lo que ingrese se perderá al cerrar la página.');

document.getElementById('app')!.append(
  h(
    'header',
    { class: 'top' },
    h('h1', {}, 'HCanales ', h('span', {}, 'Web')),
    h('p', {}, 'Hidráulica de canales · unidades SI · g = 9.81 m/s²'),
  ),
  h('div', { class: 'layout' }, nav, main),
  h('footer', { class: 'foot' }, 'Herramienta de cálculo de referencia. Verifique los resultados antes de usarlos en diseño. ', storageNote),
);
show();
