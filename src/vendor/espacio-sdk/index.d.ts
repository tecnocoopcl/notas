export declare const SDK_VERSION: string

export declare class EspacioError extends Error {
  status?: number
}

export interface EspacioSession {
  webId: string
  issuer: string
  storageUrl: string | null
}

export interface ConfirmOptions {
  title?: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
}

export interface NotifyOptions {
  message: string
  tone?: 'info' | 'error'
}

export interface Espacio {
  version: string
  session: EspacioSession | null
  capabilities: Record<string, unknown>
  /** `fetch` autenticado; compatible con la firma que espera @inrupt/solid-client. */
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
  paths: {
    readonly storage: string | null
    /** Ruta dentro del contenedor propio de esta app en el pod del socio. */
    app(...segments: string[]): string
  }
  ui: {
    confirm(options: ConfirmOptions): Promise<boolean>
    notify(options: NotifyOptions): Promise<void>
  }
  /**
   * Avisa al socio (sin `para`) o a otros socios. Requiere `notify: true` en las
   * capacidades del manifiesto; un shell anterior a la SDK 0.2.0 rechaza la llamada.
   */
  notificar(options: { para?: string | string[]; titulo: string; texto?: string; url?: string }): Promise<void>
  /**
   * Cuenta algo hecho en la app; `n` por defecto 1 (entero entre 1 y 1000). El
   * `tipo` debe estar declarado en `capabilities.activity`. Los datos quedan en
   * este equipo y alimentan lo que Inicio muestra del día.
   */
  actividad(options: { tipo: string; n?: number }): Promise<void>
  /**
   * IA cooperativa mediada por el shell (ADR-044). Desde SDK 0.6.0.
   *
   * Solo para apps del catálogo de la cooperativa que declaren `ia: true`, con
   * un socio que haya entrado: el pedido va firmado con su cuenta y la IA
   * registra quién pidió y cuántos tokens (no el texto). Por pedido: hasta 40
   * mensajes y 60 000 caracteres, el último del socio; hasta 2 pedidos a la
   * vez y 12 por minuto. Errores: `EspacioDenied` (sin capacidad, sin sesión o
   * sin acuerdo), `EspacioInvalid`, `EspacioRateLimited`, `EspacioTimeout`,
   * `IaError` y `NetworkError`.
   */
  ia: {
    conversar(id: string, mensajes: Array<{ role: 'user' | 'assistant'; content: string }>): Promise<void>
    detener(id: string): Promise<void>
    onEvento(callback: (evento: IaEvento) => void): () => void
  }
  /** Copia local del pod que guarda el shell (ADR-040). Desde SDK 0.5.0. */
  espejo: {
    leer(url: string): Promise<{ texto: string; etag: string | null } | null>
    leerTodo(url: string): Promise<{ url: string; texto: string; etag: string | null }[] | null>
    vigilar(urls: string[]): Promise<void>
  }
  /**
   * `theme-changed` llega al conectar y cada vez que el socio cambia el tema; la
   * SDK ya lo aplicó al documento (ver `applyTheme`). Quien se suscribe tarde
   * recibe el último al suscribirse.
   */
  on(event: 'session-changed', callback: (value: unknown) => void): () => void
  on(event: 'theme-changed', callback: (value: EspacioTheme) => void): () => void
  /** Cambió algo en el pod que la app puede leer. Desde SDK 0.5.0. */
  on(event: 'pod-changed', callback: (value: { urls: string[] }) => void): () => void
}

export type IaEvento =
  | { id: string; tipo: 'texto'; texto: string }
  | { id: string; tipo: 'estado'; estado: { estado: string; espera_estimada_s?: number; reintentar_en_s?: number } }

/** El tema del socio en espacio (ADR-034). */
export interface EspacioTheme {
  tema: 'claro' | 'oscuro'
  contraste: boolean
  /** Valor de cada variable de THEME_VARIABLES (`--esp-bg`, `--esp-text`, …). */
  variables: Record<string, string>
}

/** Aplica un tema a <html>: variables `--esp-*`, `color-scheme` y `data-esp-tema`. */
export declare function applyTheme(value: unknown, root?: HTMLElement): void

export declare function isEmbedded(): boolean
export declare function connect(options?: { timeout?: number }): Promise<Espacio | null>
