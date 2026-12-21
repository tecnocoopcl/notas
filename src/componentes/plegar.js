import { foldEffect, foldable, foldedRanges, syntaxTree, unfoldEffect } from '@codemirror/language';
import { Decoration, ViewPlugin, WidgetType } from '@codemirror/view';

// Plegar secciones por encabezado: un triángulo en el margen, a la izquierda de
// cada encabezado que tiene algo debajo, esconde o muestra lo que va hasta el
// siguiente encabezado de igual o mayor nivel. El plegado lo resuelve
// CodeMirror (lang-markdown sabe plegar secciones); aquí solo se dibuja el
// control, porque el gutter está oculto. Lo plegado no se guarda en la nota.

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
    el.textContent = '▾';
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

export const plegarEncabezados = ViewPlugin.fromClass(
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
