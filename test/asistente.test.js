import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { agregarWikilink, construirPedido, describirEstado, fusionarHistorial, interpretarRespuesta, ordenarContexto, priorizarRutas, textoWikilink } from '../src/notas/asistente.js';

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

describe('asistente: lectura acotada, estados e historial', () => {
  it('lee primero la abierta, sus vecinas y las que nombran la pregunta, con tope', () => {
    const rutas = ['A.md', 'B.md', 'Campana.md', 'D.md', 'E.md'];
    assert.deepEqual(priorizarRutas(rutas, 'la campana', 'D.md', ['E.md', 'Fuera.md'], 4), ['D.md', 'E.md', 'Campana.md', 'A.md']);
  });

  it('describe los estados de medio', () => {
    assert.match(describirEstado({ estado: 'despertando', espera_estimada_s: 40 }), /Encendiendo.*40 s/);
    assert.match(describirEstado({ estado: 'arrancando' }), /modelo/);
  });

  it('une el historial de otro equipo sin repetir y deja 20', () => {
    const t = (i) => ({ fecha: `2026-12-02T10:${String(i).padStart(2, '0')}:00Z`, consulta: `q${i}` });
    const guardados = Array.from({ length: 20 }, (_, i) => t(i));
    const unido = fusionarHistorial(guardados, [t(19), t(30)]);
    assert.equal(unido.length, 20);
    assert.equal(unido.at(-1).consulta, 'q30');
    assert.equal(unido.filter((x) => x.consulta === 'q19').length, 1);
  });

  it('un JSON cortado da un error legible', () => {
    assert.throws(() => interpretarRespuesta('{"respuesta": "a", }', notas), /incompleta/);
    assert.throws(() => interpretarRespuesta('sin json', notas), /estructurada/);
  });
});
