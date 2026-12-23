import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ConflictoPod } from '../pod/vault';
import { etagFuerte, hayConflicto } from '../notas/sincronia';
import { avisar } from '../pod/solid';
import { borrarBorrador, guardarBorrador, leerBorrador } from '../notas/borradores';
import { Editor } from './Editor';
import { Grafo } from './Grafo';
import { Link, hrefNota } from '../ruta';
import { nombreDe } from '../notas/wikilinks';

// Una nota abierta: la lee del pod y la muestra en edición o lectura (vista
// previa en vivo, que también se puede editar).
//
// Guardado en dos tiempos:
//   1. Cada cambio queda al instante en este equipo (borradores.js).
//   2. Se sincroniza con el pod SINCRONIZAR_TRAS ms después del último
//      cambio, con escritura condicional (If-Match). También al salir de la
//      nota, al ocultar la pestaña y con Ctrl/Cmd+S (guardarYa).
// Si la sincronización falla por red, se reintenta sola; el borrador local
// sigue a salvo mientras tanto. Un 412 no se muestra como conflicto sin antes
// releer la nota: solo lo es si su texto cambió desde otro lado. Al abrir una nota con un borrador sin
// sincronizar, se recupera.
//
// El padre la monta con key={ruta}. `control` expone guardarYa(),
// sincronizada(), recargar() y descartar() para cambios externos sin carreras.

const SINCRONIZAR_TRAS = 10_000;
const GUARDAR_LOCAL_TRAS = 300;
const REINTENTAR_TRAS = 30_000;

const ETIQUETAS = {
  sincronizada: 'Sincronizada',
  local: 'Guardada en este equipo',
  sincronizando: 'Sincronizando…',
  conflicto: 'Conflicto',
  error: 'Sin conexión con el pod · reintentando',
};

export function NotaAbierta({ vault, ruta, indice, modo, onSeguirEnlace, onCrear, control }) {
  const [carga, setCarga] = useState({ estado: 'cargando' });
  // sincronizada | local | sincronizando | conflicto | error
  const [estado, setEstado] = useState('sincronizada');
  const [conflictoDeBorrador, setConflictoDeBorrador] = useState(false);
  const texto = useRef('');
  const etag = useRef(null); // versión del pod sobre la que se está escribiendo
  const original = useRef(null); // …y su texto
  const enviando = useRef(null); // texto de un guardado en vuelo, si lo hay
  const sucia = useRef(false); // hay cambios que el pod todavía no tiene
  const tSincronizar = useRef(null);
  const tLocal = useRef(null);
  const enCurso = useRef(Promise.resolve());
  const descartada = useRef(false);
  const estadoRef = useRef(estado);
  estadoRef.current = estado;
  const { actualizar } = indice;
  const base = vault.base;

  const guardarLocalYa = useCallback(() => {
    clearTimeout(tLocal.current);
    tLocal.current = null;
    if (sucia.current && !descartada.current)
      guardarBorrador(base, ruta, {
        texto: texto.current,
        etag: etag.current,
        original: original.current,
        enviando: enviando.current,
      });
  }, [base, ruta]);

  // Texto que cambió fuera mientras la nota está abierta (ver Editor).
  const [externo, setExterno] = useState(null);

  // Lo que hay en el pod (o en la copia de espacio) cambió. Si aquí no hay
  // nada sin sincronizar se muestra sin más; si lo hay, no se toca: el
  // guardado compara textos y avisa el conflicto si de verdad lo es.
  const aplicarExterno = useCallback(
    (nota) => {
      if (descartada.current) return;
      if (!nota) {
        if (!sucia.current) setCarga({ estado: 'no-existe' });
        return;
      }
      if (sucia.current || enviando.current != null || estadoRef.current === 'conflicto') return;
      etag.current = nota.etag;
      original.current = nota.texto;
      if (nota.texto === texto.current) return;
      texto.current = nota.texto;
      actualizar(ruta, nota.texto);
      setExterno((e) => ({ texto: nota.texto, version: (e?.version ?? 0) + 1 }));
    },
    [ruta, actualizar]
  );

  useEffect(() => {
    let cancelado = false;

    function abrir(nota) {
      const borrador = leerBorrador(base, ruta);
      etag.current = nota.etag;
      texto.current = nota.texto;
      original.current = nota.texto;
      if (borrador && borrador.texto !== nota.texto) {
        // Quedaron cambios sin sincronizar de la vez anterior.
        texto.current = borrador.texto;
        sucia.current = true;
        // Si se cerró con un guardado en vuelo y ese guardado llegó, el pod
        // tiene lo enviado: no es un cambio de otro lado. Los borradores
        // viejos no guardan el texto original: ahí se cae al ETag, ya en
        // forma fuerte (antes podía quedar guardado con W/).
        const desde =
          borrador.enviando === nota.texto
            ? nota.texto
            : (borrador.original ??
              (!borrador.etag || etagFuerte(borrador.etag) === nota.etag ? nota.texto : null));
        if (hayConflicto({ enPod: nota.texto, base: desde, mio: borrador.texto })) {
          // …y el pod cambió desde otro lado mientras tanto.
          setConflictoDeBorrador(true);
          setEstado('conflicto');
        } else {
          setEstado('local');
          tSincronizar.current = setTimeout(() => guardarRef.current(), 1000);
        }
      } else if (borrador) {
        borrarBorrador(base, ruta);
      }
      // Puede haber cambiado desde que se indexó.
      actualizar(ruta, texto.current);
      setCarga({ estado: 'lista' });
    }

    (async () => {
      // Dentro de espacio la nota se muestra al tiro desde la copia local y
      // después se confirma con el pod: si cambió, se actualiza sola.
      const local = await vault.leerNotaLocal(ruta);
      if (cancelado) return;
      if (local) abrir(local);
      try {
        const enPod = await vault.leerNota(ruta);
        if (cancelado) return;
        if (!local) return enPod ? abrir(enPod) : setCarga({ estado: 'no-existe' });
        aplicarExterno(enPod);
      } catch (err) {
        // Con la copia local a la vista, sin red se sigue trabajando.
        if (!cancelado && !local) setCarga({ estado: 'error', error: err.message });
      }
    })();
    return () => {
      cancelado = true;
    };
    // aplicarExterno cambia con ruta y actualizar, que ya están aquí.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault, base, ruta, actualizar]);

  // Avisos de espacio: esta nota cambió en el pod.
  useEffect(
    () =>
      vault.alCambiar(async (rutas) => {
        if (!rutas.includes(ruta)) return;
        try {
          aplicarExterno((await vault.leerNotaLocal(ruta)) ?? (await vault.leerNota(ruta)));
        } catch {
          /* sin red: llegará en el próximo aviso */
        }
      }),
    [vault, ruta, aplicarExterno]
  );

  const guardar = useCallback(
    ({ forzar = false } = {}) => {
      clearTimeout(tSincronizar.current);
      tSincronizar.current = null;
      // Escribe con If-Match. Si el pod la rechaza, se relee: si el texto no
      // cambió desde otro lado (solo el ETag, o ya tiene lo mismo), se sigue
      // con el ETag nuevo en vez de avisar un conflicto que no existe.
      async function escribir(contenido, forzar) {
        try {
          return await vault.guardarNota(ruta, contenido, { etag: etag.current, forzar });
        } catch (err) {
          if (!(err instanceof ConflictoPod)) throw err;
          const actual = await vault.leerNota(ruta);
          if (!actual || hayConflicto({ enPod: actual.texto, base: original.current, mio: contenido })) throw err;
          if (actual.texto === contenido) return actual.etag;
          return vault.guardarNota(ruta, contenido, { etag: actual.etag });
        }
      }

      // Los guardados van en fila: el ETag de uno es la condición del siguiente.
      enCurso.current = enCurso.current.then(async () => {
        if (descartada.current || !sucia.current) return;
        if (estadoRef.current === 'conflicto' && !forzar) return;
        const contenido = texto.current;
        enviando.current = contenido;
        guardarLocalYa();
        const veniaConError = estadoRef.current === 'error';
        setEstado('sincronizando');
        try {
          etag.current = await escribir(contenido, forzar);
          original.current = contenido;
          actualizar(ruta, contenido);
          setConflictoDeBorrador(false);
          if (texto.current === contenido) {
            sucia.current = false;
            borrarBorrador(base, ruta);
            setEstado('sincronizada');
          } else {
            // Se siguió escribiendo mientras se sincronizaba.
            enviando.current = null;
            guardarLocalYa();
            setEstado('local');
            if (!tSincronizar.current) tSincronizar.current = setTimeout(() => guardarRef.current(), SINCRONIZAR_TRAS);
          }
        } catch (err) {
          if (err instanceof ConflictoPod) {
            setEstado('conflicto');
          } else {
            setEstado('error');
            if (!veniaConError) avisar(`No se pudo sincronizar «${nombreDe(ruta)}»: ${err.message}. Queda guardada en este equipo.`, 'error');
            tSincronizar.current = setTimeout(() => guardarRef.current(), REINTENTAR_TRAS);
          }
        } finally {
          enviando.current = null;
        }
      });
      return enCurso.current;
    },
    [vault, base, ruta, actualizar, guardarLocalYa]
  );
  const guardarRef = useRef(guardar);
  guardarRef.current = guardar;

  function onChange(nuevo) {
    texto.current = nuevo;
    sucia.current = true;
    clearTimeout(tLocal.current);
    tLocal.current = setTimeout(guardarLocalYa, GUARDAR_LOCAL_TRAS);
    if (estadoRef.current === 'conflicto') return;
    if (estadoRef.current !== 'sincronizando') setEstado('local');
    clearTimeout(tSincronizar.current);
    tSincronizar.current = setTimeout(() => guardarRef.current(), SINCRONIZAR_TRAS);
  }

  const guardarYa = useCallback(() => guardar(), [guardar]);

  const comprobarExterno = useCallback(async () => {
    if (descartada.current || enviando.current != null) return;

    const nota = await vault.leerNota(ruta);
    if (!nota) return;

    // El pod ya contiene exactamente lo que vemos aquí.
    if (nota.texto === texto.current) {
      etag.current = nota.etag;
      original.current = nota.texto;

      if (sucia.current) {
        sucia.current = false;
        borrarBorrador(base, ruta);
        setEstado('sincronizada');
      }
      return;
    }

    // Hay escritura local pendiente. Solo hay conflicto si también cambió
    // la versión del pod sobre la que comenzamos a escribir.
    if (sucia.current) {
      etag.current = nota.etag;

      if (nota.texto !== original.current) {
        setConflictoDeBorrador(false);
        setEstado('conflicto');
      }
      return;
    }

    // No hay cambios locales: podemos adoptar la versión más reciente.
    texto.current = nota.texto;
    etag.current = nota.etag;
    original.current = nota.texto;
    actualizar(ruta, nota.texto);
    setEstado('sincronizada');

    // Remonta el editor para mostrar el texto nuevo.
    setCarga({ estado: 'lista', version: Date.now() });
  }, [vault, ruta, base, actualizar]);

  useImperativeHandle(
    control,
    () => ({
      guardarYa,
      comprobarExterno,
      sincronizada: () => !sucia.current,
      recargar,
      descartar() {
        descartada.current = true;
        clearTimeout(tSincronizar.current);
        clearTimeout(tLocal.current);
        sucia.current = false;
        borrarBorrador(base, ruta);
      },
    }),
    [guardarYa, comprobarExterno, base, ruta]
  );

  // Al salir de la nota (otra nota, otra vista) se sincroniza lo pendiente.
  useEffect(
    () => () => {
      guardarLocalYaRef.current();
      guardarRef.current();
    },
    []
  );
  const guardarLocalYaRef = useRef(guardarLocalYa);
  guardarLocalYaRef.current = guardarLocalYa;

  // Al ocultar o cerrar la pestaña: el borrador local se escribe ya (eso no
  // puede fallar a medias) y se intenta sincronizar. No hace falta preguntar
  // "¿salir sin guardar?": lo no sincronizado se recupera al volver.
  useEffect(() => {
    function alOcultar() {
      if (document.visibilityState !== 'hidden') return;
      guardarLocalYaRef.current();
      guardarRef.current();
    }
    function antesDeSalir() {
      guardarLocalYaRef.current();
      guardarRef.current();
    }
    document.addEventListener('visibilitychange', alOcultar);
    window.addEventListener('pagehide', antesDeSalir);
    return () => {
      document.removeEventListener('visibilitychange', alOcultar);
      window.removeEventListener('pagehide', antesDeSalir);
      clearTimeout(tSincronizar.current);
      clearTimeout(tLocal.current);
    };
  }, []);

  async function recargar() {
    const nota = await vault.leerNota(ruta);
    clearTimeout(tSincronizar.current);
    clearTimeout(tLocal.current);
    sucia.current = false;
    borrarBorrador(base, ruta);
    setConflictoDeBorrador(false);
    if (!nota) return setCarga({ estado: 'no-existe' });
    texto.current = nota.texto;
    etag.current = nota.etag;
    original.current = nota.texto;
    actualizar(ruta, nota.texto);
    setEstado('sincronizada');
    // Vuelve a montar el editor con el texto del pod (sin un externo viejo).
    setExterno(null);
    setCarga({ estado: 'lista', version: Date.now() });
  }

  if (carga.estado === 'cargando') return <p className="centro-aviso">Abriendo…</p>;
  if (carga.estado === 'error') return <p className="centro-aviso error">No se pudo abrir la nota: {carga.error}</p>;
  if (carga.estado === 'no-existe') {
    return (
      <div className="centro-aviso">
        <p>«{nombreDe(ruta)}» no existe.</p>
        <button type="button" className="boton primario" onClick={() => onCrear(ruta)}>
          Crear la nota
        </button>
      </div>
    );
  }

  const entrantes = indice.entrantes(ruta);

  return (
    <div className="nota">
      <div className="nota-cuerpo">
        <div className="nota-barra" hidden={estado === 'conflicto'}>
          <span className={`estado-guardado ${estado}`} role="status" title={estado === 'local' ? 'Se sincroniza con el pod unos segundos después de dejar de escribir (Ctrl/Cmd+S para hacerlo ya).' : undefined}>
            {ETIQUETAS[estado]}
          </span>
        </div>
        {estado === 'conflicto' && (
          <div className="conflicto" role="alert">
            <p>
              {conflictoDeBorrador
                ? 'Había cambios tuyos sin sincronizar en este equipo, pero la nota también cambió en el pod desde otro lado.'
                : 'Esta nota cambió en el pod desde que la abriste. Las versiones no se combinarán automáticamente.'}
            </p>
            <div className="acciones">
              <button type="button" className="boton" onClick={recargar}>
                Descartar mis cambios y recargar
              </button>
              <button type="button" className="boton peligro" onClick={() => guardar({ forzar: true })}>
                Reemplazar todo el documento del POD
              </button>
            </div>
          </div>
        )}
        <Editor
          key={carga.version ?? 0}
          texto={texto.current}
          externo={externo}
          ruta={ruta}
          rutas={indice.rutas}
          resolver={indice.resolver}
          vivo={modo === 'leer'}
          onChange={onChange}
          onSeguirEnlace={onSeguirEnlace}
        />
      </div>
      <aside className="nota-panel" aria-label="Enlaces de la nota">
        <section>
          <h2>Enlaces entrantes</h2>
          {entrantes.length ? (
            <ul className="entrantes">
              {entrantes.map((r) => (
                <li key={r}>
                  <Link href={hrefNota(r)}>{nombreDe(r)}</Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="tenue">Ninguna nota enlaza a esta.</p>
          )}
        </section>
        <section className="grafo-local">
          <h2>Grafo local</h2>
          <Grafo
            rutas={indice.rutas}
            aristas={indice.aristas}
            actual={ruta}
            local
            onAbrir={({ ruta: r, fantasma }) => onSeguirEnlace(r ? r : fantasma)}
          />
        </section>
      </aside>
    </div>
  );
}
