import { useCallback, useEffect, useMemo, useState } from 'react';
import { extraerEnlaces, nombreDe, resolverEnlace } from './wikilinks';

// Índice de todas las notas del vault y sus enlaces: con él se resuelven los
// [[enlaces]], se arman los enlaces entrantes y el grafo.
//
// Se construye al abrir la app leyendo cada nota (de a CONCURRENCIA a la vez)
// y después se mantiene en memoria con lo que la app guarda, crea o borra.
// Límite conocido: con muchas notas la primera carga tarda; la siguiente
// versión podría cachearlo en Aplicaciones/notas/.

const CONCURRENCIA = 6;
const LOTE_MS = 250;

async function enParalelo(items, n, fn) {
  let i = 0;
  const trabajadores = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const item = items[i++];
      await fn(item);
    }
  });
  await Promise.all(trabajadores);
}

export function useIndice(vault) {
  // ruta → destinos de sus enlaces (sin resolver)
  const [enlaces, setEnlaces] = useState(() => new Map());
  const [estado, setEstado] = useState({ cargando: true, leidas: 0, total: 0, error: null });
  // Cambiarla vuelve a leer todo el vault (botón "Recargar").
  const [version, setVersion] = useState(0);
  const recargar = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelado = false;
    (async () => {
      try {
        // Dentro de espacio, con la copia local del pod, el índice sale de ahí
        // al instante; espacio la tiene al día y avisa lo que cambia
        // (`refrescar`). Sin copia (suelta, o la primera vez) se lee del pod.
        const locales = await vault.leerTodoLocal();
        if (cancelado) return;
        if (locales?.size) {
          setEnlaces(new Map([...locales].map(([r, texto]) => [r, extraerEnlaces(texto, r)])));
          setEstado({ cargando: false, leidas: locales.size, total: locales.size, error: null });
          return;
        }
        const rutas = await vault.listarTodo();
        if (cancelado) return;
        // Al recargar se conservan los enlaces ya conocidos mientras se releen.
        setEnlaces((previo) => new Map(rutas.map((r) => [r, previo.get(r) ?? []])));
        setEstado({ cargando: true, leidas: 0, total: rutas.length, error: null });
        // Lo leído se aplica en lotes: un setEnlaces por nota rehacía el
        // grafo de aristas y toda la app una vez por nota.
        let leidas = 0;
        let lote = new Map();
        const aplicar = () => {
          if (cancelado || !lote.size) return;
          const listo = lote;
          lote = new Map();
          setEnlaces((m) => {
            const nuevo = new Map(m);
            for (const [r, destinos] of listo) if (nuevo.has(r)) nuevo.set(r, destinos);
            return nuevo;
          });
          setEstado((e) => ({ ...e, leidas }));
        };
        const temporizador = setInterval(aplicar, LOTE_MS);
        try {
          await enParalelo(rutas, CONCURRENCIA, async (r) => {
            try {
              const nota = await vault.leerNota(r);
              if (cancelado || !nota) return;
              lote.set(r, extraerEnlaces(nota.texto, r));
            } catch (err) {
              console.warn(`No se pudo indexar ${r}: ${err.message}`);
            }
            leidas++;
          });
        } finally {
          clearInterval(temporizador);
        }
        aplicar();
        if (!cancelado) setEstado((e) => ({ ...e, leidas, cargando: false }));
      } catch (err) {
        if (!cancelado) setEstado({ cargando: false, leidas: 0, total: 0, error: err.message });
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [vault, version]);

  // Mientras no cambie el conjunto de notas, `rutas` es el mismo arreglo: así
  // no se rehacen las búsquedas del resolvedor ni las decoraciones del editor
  // cada vez que se guarda una nota (eso solo cambia sus enlaces).
  const claveRutas = useMemo(() => [...enlaces.keys()].sort((a, b) => a.localeCompare(b, 'es')).join('\n'), [enlaces]);
  const rutas = useMemo(() => (claveRutas ? claveRutas.split('\n') : []), [claveRutas]);

  // Aristas resueltas: { origen, destino } con destino = ruta existente, o
  // { origen, fantasma } si apunta a una nota que todavía no existe.
  const aristas = useMemo(() => {
    const lista = [];
    for (const [origen, destinos] of enlaces) {
      for (const d of destinos) {
        const destino = resolverEnlace(d, origen, rutas);
        if (destino === origen) continue;
        lista.push(destino ? { origen, destino } : { origen, fantasma: nombreDe(d) });
      }
    }
    return lista;
  }, [enlaces, rutas]);

  // Notas que cambiaron en el pod (aviso de espacio): se releen, de la copia
  // local si la hay, y se aplican juntas. Las que ya no existen se quitan.
  const refrescar = useCallback(
    async (cambiadas) => {
      const leidas = await Promise.all(
        cambiadas
          .filter((r) => r.toLowerCase().endsWith('.md'))
          .map(async (r) => {
            try {
              return [r, (await vault.leerNotaLocal(r)) ?? (await vault.leerNota(r))];
            } catch {
              return [r, undefined]; // sin red: se deja como estaba
            }
          })
      );
      setEnlaces((m) => {
        const nuevo = new Map(m);
        for (const [r, nota] of leidas) {
          if (nota === undefined) continue;
          if (nota) nuevo.set(r, extraerEnlaces(nota.texto, r));
          else nuevo.delete(r);
        }
        return nuevo;
      });
    },
    [vault]
  );

  const actualizar = useCallback((ruta, texto) => {
    setEnlaces((m) => new Map(m).set(ruta, extraerEnlaces(texto, ruta)));
  }, []);

  // Quita una nota, o todas las de una carpeta si la ruta termina en "/".
  const quitar = useCallback((ruta) => {
    setEnlaces((m) => {
      const nuevo = new Map(m);
      for (const r of m.keys()) if (r === ruta || (ruta.endsWith('/') && r.startsWith(ruta))) nuevo.delete(r);
      return nuevo;
    });
  }, []);

  const renombrar = useCallback((desde, hacia) => {
    setEnlaces((m) => {
      const nuevo = new Map(m);
      const destinos = nuevo.get(desde) ?? [];
      nuevo.delete(desde);
      return nuevo.set(hacia, destinos);
    });
  }, []);

  const resolver = useCallback((destino, origen) => resolverEnlace(destino, origen, rutas), [rutas]);

  const entrantes = useCallback(
    (ruta) => [...new Set(aristas.filter((a) => a.destino === ruta).map((a) => a.origen))].sort(),
    [aristas]
  );

  return { rutas, aristas, estado, actualizar, quitar, renombrar, resolver, entrantes, recargar, refrescar };
}
