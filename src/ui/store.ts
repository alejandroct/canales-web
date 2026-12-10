/**
 * Almacenamiento local de lo que el usuario va llenando (localStorage del navegador).
 * Todo se guarda en una sola entrada JSON; las claves empiezan con el id del módulo
 * ("remanso.method", "normal.data.Q", ...) para poder restablecer un módulo a la vez.
 */

const STORAGE_KEY = 'canales-web:v1';
/** Clave con el nombre anterior de la aplicación: sus datos se traen una vez. */
const LEGACY_KEY = 'hcanales-web:v1';

let data: Record<string, unknown> = {};
let available = false;

try {
  let raw = window.localStorage.getItem(STORAGE_KEY);
  if (raw === null) {
    raw = window.localStorage.getItem(LEGACY_KEY);
    if (raw !== null) {
      window.localStorage.setItem(STORAGE_KEY, raw);
      window.localStorage.removeItem(LEGACY_KEY);
    }
  }
  data = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  available = true;
} catch {
  // Navegación privada estricta, cuota llena o JSON corrupto: se trabaja sin guardar.
  data = {};
  available = typeof window !== 'undefined' && !!window.localStorage;
}

let timer: number | undefined;

function flush(): void {
  clearTimeout(timer);
  timer = undefined;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    available = false;
  }
}

window.addEventListener('pagehide', () => {
  if (timer !== undefined) flush();
});

/** ¿Se puede guardar en este navegador? */
export function storageAvailable(): boolean {
  return available;
}

export function getStored<T>(key: string, fallback: T, isValid?: (v: unknown) => boolean): T {
  if (!(key in data)) return fallback;
  const v = data[key];
  if (isValid && !isValid(v)) return fallback;
  if (!isValid && typeof v !== typeof fallback) return fallback;
  return v as T;
}

/** Valor guardado como texto (campos numéricos), o undefined si no hay. */
export function getStoredText(key: string): string | undefined {
  const v = data[key];
  return typeof v === 'string' ? v : undefined;
}

/** Una opción guardada, solo si sigue siendo una de las válidas. */
export function getChoice<T extends string>(key: string, options: readonly T[], fallback: T): T {
  return getStored<T>(key, fallback, (v) => options.includes(v as T));
}

export function setStored(key: string, value: unknown): void {
  data[key] = value;
  clearTimeout(timer);
  timer = window.setTimeout(flush, 250);
}

/** Borra todas las claves que empiezan con `prefix` (p. ej. "remanso."). */
export function clearPrefix(prefix: string): void {
  for (const k of Object.keys(data)) if (k.startsWith(prefix)) delete data[k];
  flush();
}

export function clearAll(): void {
  data = {};
  flush();
}
