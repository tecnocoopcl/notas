import { useEffect, useRef, useState } from 'react';
import { Modal } from './Modal';
import { construirPedido, describirEstado, interpretarRespuesta, ordenarContexto, priorizarRutas } from '../notas/asistente';
import { agregarTurnoAsistente, leerHistorialAsistente } from '../pod/solid';

const SIN_ESPACIO = 'El asistente funciona dentro de Espacio 3.0.0-beta.16 o posterior, con tu cuenta de la cooperativa.';

const espacio = () => window.__espacio ?? null;

export function Asistente({ vault, rutas, aristas = [], actual, raizApp, onAprobar, onClose }) {
  const [consulta, setConsulta] = useState('');
  const [contexto, setContexto] = useState([]);
  const [seleccionadas, setSeleccionadas] = useState(() => new Set());
  const [turnos, setTurnos] = useState([]);
  const [respuesta, setRespuesta] = useState(null);
  const [crudo, setCrudo] = useState('');
  const [estado, setEstado] = useState('');
  const [error, setError] = useState('');
  const [buscando, setBuscando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [aprobadas, setAprobadas] = useState(() => new Set());
  const [leidas, setLeidas] = useState(null);
  const pedidoRef = useRef(null);
  const crudoRef = useRef('');
  // Detener no termina el pedido al tiro: conversar se resuelve después, con
  // lo que alcanzó a llegar, y eso no se interpreta ni se guarda.
  const detenidoRef = useRef(false);
  const abiertoRef = useRef(true);

  useEffect(() => {
    leerHistorialAsistente(raizApp).then(setTurnos);
  }, [raizApp]);

  useEffect(() => {
    const api = espacio()?.ia;
    if (!api) return undefined;
    const quitar = api.onEvento((evento) => {
      if (evento.id !== pedidoRef.current) return;
      if (evento.tipo === 'texto') {
        crudoRef.current += evento.texto;
        setCrudo(crudoRef.current);
      } else if (evento.tipo === 'estado') {
        setEstado(describirEstado(evento.estado));
      }
    });
    return () => {
      abiertoRef.current = false;
      quitar();
      if (pedidoRef.current) void api.detener(pedidoRef.current);
    };
  }, []);

  async function buscarContexto() {
    const pregunta = consulta.trim();
    if (!pregunta) return;
    setBuscando(true);
    setError('');
    try {
      const vecinas = aristas.flatMap((a) => (a.origen === actual && a.destino ? [a.destino] : a.destino === actual ? [a.origen] : []));
      const porLeer = priorizarRutas(rutas, pregunta, actual, vecinas);
      const notas = [];
      setLeidas({ n: 0, total: porLeer.length, de: rutas.length });
      for (let i = 0; i < porLeer.length && abiertoRef.current; i += 6) {
        const lote = await Promise.all(porLeer.slice(i, i + 6).map(async (ruta) => ({ ruta, ...(await vault.leerNota(ruta)) })));
        notas.push(...lote.filter((nota) => typeof nota.texto === 'string'));
        setLeidas((l) => l && { ...l, n: Math.min(l.total, i + 6) });
      }
      const ordenadas = ordenarContexto(notas, pregunta, actual);
      setContexto(ordenadas);
      setSeleccionadas(new Set(ordenadas.map((nota) => nota.ruta)));
      if (!ordenadas.length) setError('No encontré notas relacionadas. Prueba con nombres o conceptos más específicos.');
    } catch (err) {
      setError(`No se pudo buscar en tus notas: ${err.message}`);
    } finally {
      setBuscando(false);
      setLeidas(null);
    }
  }

  async function enviar() {
    const api = espacio()?.ia;
    if (!api) {
      setError(SIN_ESPACIO);
      return;
    }
    const notas = contexto.filter((nota) => seleccionadas.has(nota.ruta));
    if (!notas.length) return setError('Elige al menos una nota para dar contexto.');
    const id = crypto.randomUUID();
    pedidoRef.current = id;
    detenidoRef.current = false;
    crudoRef.current = '';
    setCrudo('');
    setRespuesta(null);
    setError('');
    setEstado('Enviando el contexto seleccionado…');
    setEnviando(true);
    try {
      // Solo las notas marcadas ahora: las respuestas anteriores citan notas
      // que el socio aprobó en otro momento y no se vuelven a mandar.
      await api.conversar(id, [{ role: 'user', content: construirPedido(consulta.trim(), notas) }]);
      if (detenidoRef.current) {
        setEstado('Respuesta detenida.');
        return;
      }
      setEstado('');
      let interpretada;
      try {
        interpretada = interpretarRespuesta(crudoRef.current, notas);
      } catch (err) {
        // Se deja a la vista el texto tal como llegó.
        setError(`${err.message} Abajo está el texto tal como llegó; prueba de nuevo.`);
        return;
      }
      setRespuesta(interpretada);
      const turno = { fecha: new Date().toISOString(), consulta: consulta.trim(), contexto: notas.map((n) => n.ruta), crudo: crudoRef.current, respuesta: interpretada };
      setTurnos((t) => [...t, turno].slice(-20));
      agregarTurnoAsistente(raizApp, turno).then((guardados) => abiertoRef.current && setTurnos(guardados), (err) => setError(err.message));
    } catch (err) {
      setError(mensajeDeError(err));
      setEstado('');
    } finally {
      setEnviando(false);
      pedidoRef.current = null;
    }
  }

  async function detener() {
    if (!pedidoRef.current) return;
    detenidoRef.current = true;
    setEstado('Deteniendo…');
    await espacio()?.ia?.detener(pedidoRef.current);
  }

  async function aprobar(propuesta) {
    try {
      const cambio = await onAprobar(propuesta);
      if (cambio) setAprobadas((s) => new Set(s).add(propuesta.id));
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <Modal wrapperClassName="modal asistente-modal" backdropClassName="modal-fondo" contentClassName="modal-contenido asistente" titleId="asistente-titulo" onClose={onClose}>
      <header className="asistente-cabecera">
        <div><h2 id="asistente-titulo">Conversar sobre tus notas</h2><p>El contexto se busca en este dispositivo. Solo se envían a la IA de la cooperativa las notas que marques, con tu cuenta de socio.</p></div>
        <button type="button" className="icono-boton" aria-label="Cerrar asistente" onClick={onClose}>×</button>
      </header>

      {turnos.length > 0 && <p className="tenue pequeno">Conversación guardada en tu POD · {turnos.length} {turnos.length === 1 ? 'turno' : 'turnos'}</p>}
      <label className="asistente-consulta">
        <span>¿Qué quieres explorar?</span>
        <textarea value={consulta} onChange={(e) => setConsulta(e.target.value)} placeholder="Por ejemplo: ¿qué notas podrían relacionarse con la cinta de Constanza?" rows="3" />
      </label>
      <div className="acciones asistente-acciones">
        <button type="button" className="boton" onClick={buscarContexto} disabled={buscando || enviando || !consulta.trim()}>{buscando ? 'Buscando…' : 'Buscar contexto'}</button>
      </div>
      {leidas && <p className="tenue pequeno">Leyendo {leidas.n} de {leidas.total} notas{leidas.total < leidas.de ? ` (las ${leidas.total} más cercanas a la nota abierta y a tu pregunta, de ${leidas.de})` : ''}…</p>}

      {contexto.length > 0 && (
        <section className="asistente-contexto">
          <h3>Contexto que se enviará</h3>
          <p className="tenue pequeno">Revisa la selección. Se enviará el contenido de las notas marcadas a la IA de la cooperativa, recortado si supera el límite de contexto. La IA registra que pediste y cuánto, no el texto; la respuesta puede equivocarse.</p>
          <ul>{contexto.map((nota) => <li key={nota.ruta}><label><input type="checkbox" checked={seleccionadas.has(nota.ruta)} onChange={() => setSeleccionadas((s) => { const n = new Set(s); if (n.has(nota.ruta)) n.delete(nota.ruta); else n.add(nota.ruta); return n; })} /><span>{nota.ruta}</span></label></li>)}</ul>
          <div className="acciones">
            {enviando ? <button type="button" className="boton" onClick={detener} disabled={detenidoRef.current}>Detener</button> : <button type="button" className="boton primario" onClick={enviar}>Enviar {seleccionadas.size} {seleccionadas.size === 1 ? 'nota' : 'notas'}</button>}
          </div>
        </section>
      )}

      {(estado || crudo) && <section className="asistente-respuesta" aria-live="polite"><h3>Respuesta</h3>{estado && <p className="tenue">{estado}</p>}{crudo && !respuesta && <pre>{crudo}</pre>}</section>}
      {respuesta && <Resultado respuesta={respuesta} aprobadas={aprobadas} onAprobar={aprobar} />}
      {error && <p className="error asistente-error" role="alert">{error}</p>}
    </Modal>
  );
}

/** Los errores de la IA con nombre, en palabras del socio. */
function mensajeDeError(err) {
  switch (err?.name) {
    case 'EspacioRateLimited':
      return 'Hay demasiados pedidos a la IA seguidos. Espera un momento y prueba de nuevo.';
    case 'EspacioTimeout':
      return 'La IA tardó demasiado en responder. Prueba de nuevo en un rato.';
    case 'EspacioUnknownMethod':
      return SIN_ESPACIO;
    default:
      return err?.message ?? 'No se pudo hablar con la IA.';
  }
}

function Resultado({ respuesta, aprobadas, onAprobar }) {
  return <section className="asistente-resultado">
    <h3>Lectura propuesta</h3>
    {respuesta.respuesta && <p>{respuesta.respuesta}</p>}
    {respuesta.observaciones.length > 0 && <ul>{respuesta.observaciones.map((o, i) => <li key={i}><strong>{o.clasificacion ?? 'observación'}:</strong> {o.texto}</li>)}</ul>}
    {respuesta.propuestas.length > 0 && <><h3>Enlaces propuestos</h3><div className="asistente-propuestas">{respuesta.propuestas.map((p) => <article key={p.id}><p><strong>{p.origen}</strong> → <strong>{p.destino}</strong></p><p>{p.justificacion}</p><p className="tenue pequeno">Relación {p.relacion ?? 'inferida'} · confianza {p.confianza ?? 'sin indicar'}</p><button type="button" className="boton" disabled={aprobadas.has(p.id)} onClick={() => onAprobar(p)}>{aprobadas.has(p.id) ? 'Enlace agregado' : 'Revisar y agregar'}</button></article>)}</div></>}
    {respuesta.preguntas.length > 0 && <><h3>Preguntas abiertas</h3><ul>{respuesta.preguntas.map((p, i) => <li key={i}>{typeof p === 'string' ? p : p.texto}</li>)}</ul></>}
  </section>;
}
