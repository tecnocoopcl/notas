import {
  login,
  logout,
  handleIncomingRedirect,
  getDefaultSession,
  fetch as solidFetch,
} from '@inrupt/solid-client-authn-browser';
import { getPodUrlAll, getSolidDataset, getThing, getUrlAll } from '@inrupt/solid-client';
import { fusionarHistorial } from '../notas/asistente.js';

// Dos formas de tener sesión, como música y por-hacer:
//
// - **Suelta** (notas.tecnocooperativa.cl): sesión Solid propia con
//   solid-client-authn-browser.
// - **Dentro de espacio**: el escritorio ya tiene la sesión del socio y presta
//   un fetch acotado a lo que declara el manifiesto: <pod>/Documentos/ (las
//   notas) y <pod>/Aplicaciones/notas/ (lo de la app). main.jsx deja la
//   conexión en window.__espacio. No hay login propio: el redirect al
//   proveedor ni siquiera podría cargarse en el iframe.

export const PROVEEDOR_POR_DEFECTO = 'https://pods.tecnocooperativa.cl';

const SOLID_OIDC_ISSUER = 'http://www.w3.org/ns/solid/terms#oidcIssuer';
const VOLVER_KEY = 'notas-volver-a';

// Convención de carpetas de espacio (ADR-016/017): las notas son documentos
// del socio y se ven en Archivos; lo que es de la app, aparte.
const CARPETA_VAULT = 'Documentos/';
const CARPETA_APP = 'Aplicaciones/notas/';

const espacio = () => window.__espacio ?? null;

export function enEspacio() {
  return Boolean(espacio());
}

export const podFetch = (...args) => (espacio() ? espacio().fetch(...args) : solidFetch(...args));

export function sesionActual() {
  if (espacio()) {
    const webId = espacio().session?.webId ?? null;
    return { conectada: Boolean(webId), webId, embebida: true };
  }
  const { info } = getDefaultSession();
  return { conectada: info.isLoggedIn, webId: info.isLoggedIn ? info.webId : null, embebida: false };
}

// Avisos breves: dentro de espacio los muestra el shell; suelta, el componente
// Avisos de la app (escucha este evento).
export function avisar(message, tone = 'info') {
  if (espacio()) return espacio().ui.notify({ message, tone }).catch(() => {});
  window.dispatchEvent(new CustomEvent('notas:aviso', { detail: { message, tone } }));
}

// Lo que se hace en Notas, para «Lo que has hecho hoy» en el Inicio de espacio:
// la app etiqueta el evento (`nota-nueva`, declarado en su manifiesto) y el
// shell solo lo suma. Suelta, o con un shell anterior a la SDK 0.3.0, no hace nada.
export function anotarActividad(tipo, n = 1) {
  espacio()?.actividad?.({ tipo, n }).catch(() => {});
}

// Copia local del pod que guarda espacio (ADR-040 de espacio, SDK 0.5.0).
// Suelta en la web, o con un shell anterior, no hay copia: todo devuelve null
// (o no hace nada) y la app lee del pod como siempre.
export async function leerDelEspejo(url) {
  try {
    return (await espacio()?.espejo?.leer(url)) ?? null;
  } catch {
    return null;
  }
}

export async function leerTodoDelEspejo(url) {
  try {
    return (await espacio()?.espejo?.leerTodo(url)) ?? null;
  } catch {
    return null;
  }
}

// Lo que la app tiene abierto: espacio lo vigila en el pod y avisa al cambiar.
export function vigilarEnPod(urls) {
  espacio()?.espejo?.vigilar(urls).catch(() => {});
}

// `pod-changed`: URLs del pod que cambiaron (por espacio, Claude u otro equipo).
export function alCambiarPod(fn) {
  return espacio()?.on('pod-changed', ({ urls }) => fn(urls)) ?? (() => {});
}

// window.confirm no funciona en el iframe de espacio (no tiene allow-modals):
// devuelve null sin avisar, que es peor que un error.
export async function confirmar(message, { title, confirmLabel = 'Borrar', danger = true } = {}) {
  if (espacio()) return Boolean(await espacio().ui.confirm({ title, message, confirmLabel, danger }));
  return window.confirm(message);
}

/** El historial del asistente queda en el Pod; la IA no guarda el texto de los pedidos. */
async function leerHistorial(raizApp) {
  const res = await podFetch(`${raizApp}asistente.json`, { headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' }, cache: 'no-store' });
  if (res.status === 404) return { turnos: [], etag: null };
  if (!res.ok) throw new Error(`No se pudo leer la conversación guardada (${res.status}).`);
  const valor = await res.json().catch(() => null);
  return { turnos: Array.isArray(valor?.turnos) ? valor.turnos.slice(-20) : [], etag: res.headers.get('ETag') };
}

export async function leerHistorialAsistente(raizApp) {
  try {
    return (await leerHistorial(raizApp)).turnos;
  } catch {
    return [];
  }
}

/**
 * Agrega un turno sin pisar lo que otro equipo haya guardado: escribe con el
 * ETag leído y, si el archivo cambió entre medio (412), relee y vuelve a unir.
 * Devuelve el historial que quedó en el Pod.
 */
export async function agregarTurnoAsistente(raizApp, turno) {
  for (let intento = 0; intento < 3; intento++) {
    const { turnos, etag } = await leerHistorial(raizApp);
    const siguientes = fusionarHistorial(turnos, [turno]);
    const res = await podFetch(`${raizApp}asistente.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...(etag ? { 'If-Match': etag } : { 'If-None-Match': '*' }) },
      body: JSON.stringify({ version: 1, turnos: siguientes }, null, 2),
    });
    if (res.ok) return siguientes;
    if (res.status !== 412) throw new Error(`No se pudo guardar la conversación (${res.status}).`);
  }
  throw new Error('La conversación cambió en otro equipo mientras se guardaba. Vuelve a abrir el asistente.');
}

// Se llama una vez antes de montar la app: completa el login si volvemos del
// proveedor, o restaura la sesión anterior.
export async function iniciarSesion() {
  if (espacio()) return sesionActual();
  try {
    await handleIncomingRedirect({
      restorePreviousSession: true,
      onSessionRestore: (url) => volverA(new URL(url).pathname),
    });
  } catch (err) {
    console.warn(`No se pudo restaurar la sesión Solid: ${err.message}`);
  }
  const pendiente = sessionStorage.getItem(VOLVER_KEY);
  if (pendiente) {
    sessionStorage.removeItem(VOLVER_KEY);
    volverA(pendiente);
  }
  return sesionActual();
}

function volverA(pathname) {
  if (pathname && pathname !== window.location.pathname) window.history.replaceState(null, '', pathname);
}

// Acepta un WebID (https://…/profile/card#me) o directamente la URL del
// proveedor. Con un WebID, el proveedor sale de solid:oidcIssuer del perfil.
export async function resolverProveedor(entrada) {
  const valor = entrada.trim();
  const url = new URL(valor.includes('://') ? valor : `https://${valor}`);
  if (!url.hash) return url.origin;

  const perfil = await getSolidDataset(url.href);
  const yo = getThing(perfil, url.href);
  const [proveedor] = yo ? getUrlAll(yo, SOLID_OIDC_ISSUER) : [];
  if (!proveedor) throw new Error('Ese WebID no declara un proveedor de identidad (solid:oidcIssuer).');
  return proveedor;
}

export async function conectar(oidcIssuer) {
  // Siempre se vuelve a la raíz (es index.html en GitHub Pages) y desde ahí a
  // la página en que estaba, para no depender de 404.html en el callback.
  sessionStorage.setItem(VOLVER_KEY, window.location.pathname);
  await login({
    oidcIssuer,
    redirectUrl: `${window.location.origin}/`,
    clientName: 'Notas',
  });
}

export async function desconectar() {
  await logout();
}

// Devuelve { vault, app }: la carpeta de las notas y la de la app.
export async function resolverRaices(webId) {
  // Dentro de espacio el contenedor principal del manifiesto es Documentos/,
  // y la raíz del pod la da el escritorio desde el pim:storage real del socio.
  if (espacio()) {
    const vault = espacio().paths.app();
    // storageUrl puede venir vacío; el contenedor siempre cuelga de la raíz.
    const raiz = espacio().paths.storage ? conBarra(espacio().paths.storage) : vault.slice(0, -CARPETA_VAULT.length);
    return { vault, app: raiz + CARPETA_APP };
  }
  // El perfil se lee aquí y se le pasa ya leído: getPodUrlAll de
  // solid-client 1.23 lo pide con el fetch de cross-fetch, que en el
  // navegador es window.fetch sin su `this`, y revienta con "Can only call
  // Window.fetch on instances of Window" (Safari) o "Illegal invocation".
  const webIdProfile = await getSolidDataset(webId, { fetch: solidFetch });
  const [pod] = await getPodUrlAll(webId, { fetch: solidFetch, webIdProfile });
  if (!pod) {
    throw new Error(`El perfil ${webId} no declara pim:storage; no se sabe dónde está tu pod.`);
  }
  const raiz = conBarra(pod);
  return { vault: raiz + CARPETA_VAULT, app: raiz + CARPETA_APP };
}

const conBarra = (url) => (url.endsWith('/') ? url : `${url}/`);
