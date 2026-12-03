export declare const SDK_VERSION: string
export declare const SHELL_ORIGINS: readonly string[]
export declare const READY: 'espacio:ready'
export declare const OPEN: 'espacio:open'
export declare const FRAME: {
  readonly HELLO: 'hello'
  readonly REQUEST: 'req'
  readonly RESPONSE: 'res'
  readonly ERROR: 'err'
  readonly EVENT: 'ev'
}
export declare const METHOD: {
  readonly FETCH: 'fetch'
  readonly UI_CONFIRM: 'ui.confirm'
  readonly UI_NOTIFY: 'ui.notify'
  readonly NOTIFICAR: 'notificar'
  readonly ACTIVIDAD: 'actividad'
  readonly ESPEJO: 'espejo'
  readonly IA_CONVERSAR: 'ia.conversar'
  readonly IA_DETENER: 'ia.detener'
}
export declare const EVENT: {
  readonly SESSION_CHANGED: 'session-changed'
  readonly THEME_CHANGED: 'theme-changed'
  readonly POD_CHANGED: 'pod-changed'
  readonly IA: 'ia'
}
export declare const THEME_VARIABLES: readonly string[]
export declare const MAX_RESPONSE_BYTES: number
export declare const TIMEOUT_MS: number
