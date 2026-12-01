import { useEffect, useRef, useState } from 'react';
import { Modal } from './Modal';
import { construirPedido, interpretarRespuesta, ordenarContexto } from '../notas/asistente';
import { guardarHistorialAsistente, leerHistorialAsistente } from '../pod/solid';

const espacio = () => window.__espacio ?? null;

export function Asistente({ vault, rutas, actual, raizApp, onAprobar, onClose }) {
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
  const pedidoRef = useRef(null);
  const crudoRef = useRef('');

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
        const nombre = evento.estado?.estado ?? 'preparando';
        setEstado(nombre === 'durmiendo' ? 'Despertando la IA cooperativa…' : 'La IA está preparando la respuesta…');
      }
    });
    return () => {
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
      const notas = [];
      for (let i = 0; i < rutas.length; i += 6) {
        const lote = await Promise.all(rutas.slice(i, i + 6).map(async (ruta) => ({ ruta, ...(await vault.leerNota(ruta)) })));
        notas.push(...lote.filter((nota) => typeof nota.texto === 'string'));
      }
      const ordenadas = ordenarContexto(notas, pregunta, actual);
      setContexto(ordenadas);
      setSeleccionadas(new Set(ordenadas.map((nota) => nota.ruta)));
      if (!ordenadas.length) setError('No encontré notas relacionadas. Prueba con nombres o conceptos más específicos.');
    } catch (err) {
      setError(`No se pudo buscar en tus notas: ${err.message}`);
    } finally {
      setBuscando(false);
    }
  }

  async function enviar() {
    const api = espacio()?.ia;
    if (!api) {
      setError('El asistente está disponible dentro de Espacio 0.6 o posterior.');
      return;
    }
    const notas = contexto.filter((nota) => seleccionadas.has(nota.ruta));
    if (!notas.length) return setError('Elige al menos una nota para dar contexto.');
    const id = crypto.randomUUID();
    pedidoRef.current = id;
    crudoRef.current = '';
    setCrudo('');
    setRespuesta(null);
    setError('');
    setEstado('Enviando el contexto seleccionado…');
    setEnviando(true);
    try {
      const mensajes = [
        ...turnos.slice(-2).flatMap((turno) => [
          { role: 'user', content: turno.consulta },
          { role: 'assistant', content: turno.crudo.slice(0, 6_000) },
        ]),
        { role: 'user', content: construirPedido(consulta.trim(), notas) },
      ];
      await api.conversar(id, mensajes);
      const interpretada = interpretarRespuesta(crudoRef.current, notas);
      setRespuesta(interpretada);
      const siguientes = [...turnos, { fecha: new Date().toISOString(), consulta: consulta.trim(), contexto: notas.map((n) => n.ruta), crudo: crudoRef.current, respuesta: interpretada }].slice(-20);
      setTurnos(siguientes);
      guardarHistorialAsistente(raizApp, siguientes).catch((err) => setError(err.message));
      setEstado('');
    } catch (err) {
      setError(err.message);
      setEstado('');
    } finally {
      setEnviando(false);
      pedidoRef.current = null;
    }
  }

  async function detener() {
    if (pedidoRef.current) await espacio()?.ia?.detener(pedidoRef.current);
    setEstado('Respuesta detenida.');
    setEnviando(false);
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
        <div><h2 id="asistente-titulo">Conversar sobre tus notas</h2><p>El contexto se busca en este dispositivo. Solo se envían las notas que apruebes.</p></div>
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

      {contexto.length > 0 && (
        <section className="asistente-contexto">
          <h3>Contexto que se enviará</h3>
          <p className="tenue pequeno">Revisa la selección. Se enviará el contenido de las notas marcadas a ia.tecnocooperativa.cl, recortado si supera el límite de contexto.</p>
          <ul>{contexto.map((nota) => <li key={nota.ruta}><label><input type="checkbox" checked={seleccionadas.has(nota.ruta)} onChange={() => setSeleccionadas((s) => { const n = new Set(s); if (n.has(nota.ruta)) n.delete(nota.ruta); else n.add(nota.ruta); return n; })} /><span>{nota.ruta}</span></label></li>)}</ul>
          <div className="acciones">
            {enviando ? <button type="button" className="boton" onClick={detener}>Detener</button> : <button type="button" className="boton primario" onClick={enviar}>Enviar {seleccionadas.size} {seleccionadas.size === 1 ? 'nota' : 'notas'}</button>}
          </div>
        </section>
      )}

      {(estado || crudo) && <section className="asistente-respuesta" aria-live="polite"><h3>Respuesta</h3>{estado && <p className="tenue">{estado}</p>}{crudo && !respuesta && <pre>{crudo}</pre>}</section>}
      {respuesta && <Resultado respuesta={respuesta} aprobadas={aprobadas} onAprobar={aprobar} />}
      {error && <p className="error asistente-error" role="alert">{error}</p>}
    </Modal>
  );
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
