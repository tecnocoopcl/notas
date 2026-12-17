import { textoDeEnlace } from './wikilinks.js';

const MAX_NOTAS = 6;
/** Notas que se leen del Pod para buscar contexto: con un vault grande no se lee todo. */
export const MAX_LEER = 150;
const MAX_CONTEXTO = 18_000;
const MAX_POR_NOTA = 4_500;

export function normalizar(texto) {
  return texto.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

export function terminos(texto) {
  return [...new Set(normalizar(texto).match(/[\p{L}\p{N}]{3,}/gu) ?? [])];
}

/** Ordena localmente: ningún contenido sale del navegador en esta etapa. */
export function ordenarContexto(notas, consulta, actual = null) {
  const palabras = terminos(consulta);
  return notas
    .map((nota) => {
      const ruta = normalizar(nota.ruta);
      const texto = normalizar(nota.texto);
      const coincidencias = palabras.reduce((n, palabra) => n + (ruta.includes(palabra) ? 5 : 0) + apariciones(texto, palabra), 0);
      const puntaje = coincidencias + (nota.ruta === actual ? 100 : 0);
      return { ...nota, puntaje };
    })
    .filter((nota) => nota.puntaje > 0)
    .sort((a, b) => b.puntaje - a.puntaje || a.ruta.localeCompare(b.ruta, 'es'))
    .slice(0, MAX_NOTAS);
}

function apariciones(texto, palabra) {
  let total = 0;
  let desde = 0;
  while ((desde = texto.indexOf(palabra, desde)) !== -1 && total < 5) {
    total++;
    desde += palabra.length;
  }
  return total;
}

/**
 * Qué notas leer para buscar contexto, sin leerlas: primero la abierta, luego
 * las que la abierta enlaza o que la enlazan, luego las que nombran algún
 * término de la consulta en su ruta, y el resto en orden, hasta `max`.
 */
export function priorizarRutas(rutas, consulta, actual = null, vecinas = [], max = MAX_LEER) {
  const palabras = terminos(consulta);
  const enRuta = (ruta) => palabras.some((p) => normalizar(ruta).includes(p));
  const vistas = new Set();
  const orden = [];
  const poner = (ruta) => {
    if (ruta && !vistas.has(ruta) && rutas.includes(ruta)) {
      vistas.add(ruta);
      orden.push(ruta);
    }
  };
  poner(actual);
  vecinas.forEach(poner);
  rutas.filter(enRuta).forEach(poner);
  rutas.forEach(poner);
  return orden.slice(0, max);
}

/** Lo que se muestra mientras la IA de la cooperativa despierta (estados de medio). */
export function describirEstado(estado) {
  switch (estado?.estado) {
    case 'despertando':
      return `Encendiendo el PC de la cooperativa…${estado.espera_estimada_s ? ` unos ${estado.espera_estimada_s} s` : ''}`;
    case 'arrancando':
      return 'Cargando el modelo…';
    case 'respondiendo':
      return 'La IA está escribiendo…';
    default:
      return 'Esperando a la IA de la cooperativa…';
  }
}

/**
 * Une el historial guardado en el Pod (quizá escrito desde otro equipo) con el
 * turno nuevo, sin repetir y en orden de fecha. Quedan los últimos 20.
 */
export function fusionarHistorial(guardados, nuevos) {
  const porClave = new Map();
  for (const turno of [...guardados, ...nuevos]) {
    if (turno && typeof turno.fecha === 'string') porClave.set(`${turno.fecha}\u0000${turno.consulta}`, turno);
  }
  return [...porClave.values()].sort((a, b) => a.fecha.localeCompare(b.fecha)).slice(-20);
}

export function construirPedido(consulta, notas) {
  let usados = 0;
  const contexto = [];
  for (const nota of notas) {
    const disponible = MAX_CONTEXTO - usados;
    if (disponible <= 0) break;
    const texto = nota.texto.slice(0, Math.min(disponible, MAX_POR_NOTA));
    contexto.push(`--- NOTA: ${nota.ruta} ---\n${texto}`);
    usados += texto.length;
  }
  return `Eres un asistente editorial para un archivo de ficción en Markdown. Responde SOLO con JSON válido, sin bloque de código ni texto adicional.

Reglas:
- Distingue hechos explícitos de inferencias y preguntas.
- No inventes citas: cada cita_exacta debe aparecer literalmente en una nota incluida.
- No afirmes relaciones inferidas como hechos.
- Propón como máximo 5 cambios y solo del tipo agregar_enlace.
- origen y destino deben ser rutas exactas incluidas en el contexto.
- No reescribas ni declares haber modificado ninguna nota.

Esquema:
{"version":1,"respuesta":"síntesis breve","observaciones":[{"clasificacion":"hecho|inferencia|pregunta","texto":"...","evidencias":[{"ruta":"...","cita_exacta":"..."}]}],"propuestas":[{"id":"prop_1","tipo":"agregar_enlace","origen":"...","destino":"...","wikienlace":"[[Nombre]]","relacion":"explicita|inferida","justificacion":"...","confianza":"alta|media|baja"}],"preguntas":["..."]}

CONSULTA:
${consulta}

CONTEXTO SELECCIONADO POR LA PERSONA:
${contexto.join('\n\n')}`;
}

export function interpretarRespuesta(texto, notasPermitidas) {
  const limpio = texto.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const inicio = limpio.indexOf('{');
  const fin = limpio.lastIndexOf('}');
  if (inicio < 0 || fin <= inicio) throw new Error('La IA no devolvió una respuesta estructurada.');
  let valor;
  try {
    valor = JSON.parse(limpio.slice(inicio, fin + 1));
  } catch {
    throw new Error('La respuesta de la IA llegó incompleta o con otro formato.');
  }
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) throw new Error('La IA no devolvió una respuesta estructurada.');
  const porRuta = new Map(notasPermitidas.map((nota) => [nota.ruta, nota.texto]));
  const permitidas = new Set(porRuta.keys());
  const propuestas = (Array.isArray(valor.propuestas) ? valor.propuestas : []).filter(
    (p) => p?.tipo === 'agregar_enlace' && permitidas.has(p.origen) && permitidas.has(p.destino) && p.origen !== p.destino
  );
  const clasificaciones = new Set(['hecho', 'inferencia', 'pregunta']);
  const observaciones = (Array.isArray(valor.observaciones) ? valor.observaciones : []).map((observacion) => {
    const evidencias = (Array.isArray(observacion?.evidencias) ? observacion.evidencias : []).filter(
      (e) => typeof e?.ruta === 'string' && typeof e?.cita_exacta === 'string' && porRuta.get(e.ruta)?.includes(e.cita_exacta)
    );
    const clasificacion = clasificaciones.has(observacion?.clasificacion) ? observacion.clasificacion : 'inferencia';
    return {
      ...observacion,
      clasificacion: clasificacion === 'hecho' && evidencias.length === 0 ? 'inferencia' : clasificacion,
      evidencias,
    };
  });
  return {
    version: 1,
    respuesta: typeof valor.respuesta === 'string' ? valor.respuesta : '',
    observaciones,
    propuestas,
    preguntas: Array.isArray(valor.preguntas) ? valor.preguntas : [],
  };
}

export function textoWikilink(propuesta, rutas = []) {
  return `[[${textoDeEnlace(propuesta.destino, rutas)}]]`;
}

export function agregarWikilink(texto, wikilink) {
  if (texto.includes(wikilink)) return { texto, cambio: false };
  return { texto: `${texto.trimEnd()}\n\n${wikilink}\n`, cambio: true };
}
