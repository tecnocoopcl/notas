import { foldEffect, foldable, foldedRanges, syntaxTree, unfoldEffect } from '@codemirror/language';
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view';

// Plegar secciones por encabezado: un triángulo en el margen, a la izquierda de
// cada encabezado que tiene algo debajo, esconde o muestra lo que va hasta el
// siguiente encabezado de igual o mayor nivel. El plegado lo resuelve
// CodeMirror (lang-markdown sabe plegar secciones); aquí solo se dibuja el
// control, porque el gutter está oculto. Lo plegado no se guarda en la nota.

const CHEVRON =
  '<svg viewBox="4 6 16 12" fill="none" stroke="currentColor" stroke-width="2.25" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

const ENCABEZADO = /^(ATXHeading|SetextHeading)\d$/;

function plegadoEn(state, linea) {
  let hay = null;
  foldedRanges(state).between(linea.to, linea.to + 1, (from, to) => {
    if (from === linea.to) hay = { from, to };
  });
  return hay;
}

class Triangulo extends WidgetType {
  constructor(plegada) {
    super();
    this.plegada = plegada;
  }
  eq(otro) {
    return otro.plegada === this.plegada;
  }
  toDOM(view) {
    const el = document.createElement('span');
    el.className = this.plegada ? 'cm-plegar plegada' : 'cm-plegar';
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', this.plegada ? 'Mostrar sección' : 'Plegar sección');
    el.setAttribute('aria-expanded', String(!this.plegada));
    el.innerHTML = CHEVRON;
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const linea = view.state.doc.lineAt(view.posAtDOM(el));
      const plegado = plegadoEn(view.state, linea);
      if (plegado) {
        view.dispatch({ effects: unfoldEffect.of(plegado) });
        return;
      }
      const rango = foldable(view.state, linea.from, linea.to);
      if (rango) view.dispatch({ effects: foldEffect.of(rango) });
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

function construir(view) {
  const { state } = view;
  const marcas = [];
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter(nodo) {
        if (!ENCABEZADO.test(nodo.name)) return;
        const linea = state.doc.lineAt(nodo.from);
        const plegada = plegadoEn(state, linea) != null;
        if (!plegada && !foldable(state, linea.from, linea.to)) return false;
        marcas.push(Decoration.widget({ widget: new Triangulo(plegada), side: -1 }).range(linea.from));
        return false;
      },
    });
  }
  return Decoration.set(marcas, true);
}

const triangulos = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = construir(view);
    }
    update(u) {
      if (
        u.docChanged ||
        u.viewportChanged ||
        syntaxTree(u.startState) !== syntaxTree(u.state) ||
        foldedRanges(u.startState) !== foldedRanges(u.state)
      )
        this.decorations = construir(u.view);
    }
  },
  { decorations: (v) => v.decorations }
);

// El chevron se mide en em, así crece con el encabezado, y se centra en la
// primera línea del título. Plegada, queda a la vista y en color de acento.
// El tema le gana al estilo base de CodeMirror (que dibuja una caja gris para
// lo plegado): aquí son solo puntos suspensivos atenuados tras el título.
const tamaño = 'clamp(12px, 0.7em, 18px)';
const tema = EditorView.theme({
  '.cm-plegar': {
    position: 'absolute',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: tamaño,
    height: '1lh',
    marginLeft: `calc(-1 * ${tamaño} - 6px)`,
    color: 'var(--esp-text-muted)',
    cursor: 'pointer',
    userSelect: 'none',
    opacity: 0,
    transition: 'opacity 0.12s, color 0.12s',
  },
  '.cm-plegar svg': { width: '100%', height: tamaño, transition: 'transform 0.12s' },
  '.cm-line:hover .cm-plegar, .cm-plegar.plegada': { opacity: 1 },
  '.cm-plegar:hover': { color: 'var(--esp-text)' },
  '.cm-plegar.plegada': { color: 'var(--esp-accent)' },
  '.cm-plegar.plegada svg': { transform: 'rotate(-90deg)' },
  '@media (hover: none)': { '.cm-plegar': { opacity: 0.6 } },
  '.cm-foldPlaceholder': {
    background: 'none',
    border: 'none',
    margin: '0 0 0 0.35em',
    padding: 0,
    color: 'var(--esp-text-muted)',
    fontWeight: 700,
    letterSpacing: '0.08em',
    cursor: 'pointer',
  },
  '.cm-foldPlaceholder:hover': { color: 'var(--esp-text)' },
});

export const plegarEncabezados = [triangulos, tema];
