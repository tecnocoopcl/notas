import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { agregarWikilink, construirPedido, interpretarRespuesta, ordenarContexto, textoWikilink } from '../src/notas/asistente.js';

const notas = [
  { ruta: 'Personajes/Constanza.md', texto: 'Constanza conserva una cinta sin etiqueta.' },
  { ruta: 'Lugares/Capilla.md', texto: 'La campana suena tres veces con la marea.' },
  { ruta: 'Recetas/Pan.md', texto: 'Harina, agua y sal.' },
];

describe('asistente contextual', () => {
  it('ordena localmente por consulta y privilegia la nota abierta', () => {
    const halladas = ordenarContexto(notas, 'campana y cinta', 'Personajes/Constanza.md');
    assert.deepEqual(halladas.map((n) => n.ruta), ['Personajes/Constanza.md', 'Lugares/Capilla.md']);
  });

  it('construye un pedido que identifica cada fuente', () => {
    const pedido = construirPedido('¿Qué relación hay?', notas.slice(0, 2));
    assert.match(pedido, /NOTA: Personajes\/Constanza\.md/);
    assert.match(pedido, /No inventes citas/);
  });

  it('acepta solo propuestas entre las notas enviadas y descarta citas inventadas', () => {
    const respuesta = interpretarRespuesta(JSON.stringify({
      respuesta: 'Hay una relación posible.',
      observaciones: [{ clasificacion: 'hecho', texto: 'x', evidencias: [
        { ruta: 'Personajes/Constanza.md', cita_exacta: 'conserva una cinta sin etiqueta' },
        { ruta: 'Personajes/Constanza.md', cita_exacta: 'una cita inventada' },
      ] }],
      propuestas: [
        { id: 'p1', tipo: 'agregar_enlace', origen: 'Personajes/Constanza.md', destino: 'Lugares/Capilla.md' },
        { id: 'p2', tipo: 'agregar_enlace', origen: 'Personajes/Constanza.md', destino: 'Fuera.md' },
      ],
    }), notas.slice(0, 2));
    assert.equal(respuesta.propuestas.length, 1);
    assert.equal(respuesta.observaciones[0].evidencias.length, 1);
  });

  it('agrega un wikienlace una sola vez', () => {
    assert.equal(textoWikilink({ destino: 'Lugares/Capilla.md', wikienlace: '[[Otra cosa]]' }, notas.map((n) => n.ruta)), '[[Capilla]]');
    const primero = agregarWikilink('# Constanza\n', '[[Capilla]]');
    assert.equal(primero.texto, '# Constanza\n\n[[Capilla]]\n');
    assert.equal(agregarWikilink(primero.texto, '[[Capilla]]').cambio, false);
  });
});
