// Reading and writing a value at a path, without touching the original.

export type Data = Record<string, any>;

export const getPath = (target: unknown, path: string): any =>
  path.split('.').reduce<any>((at, key) => at?.[key], target);

export function setPath<T>(target: T, path: string, value: unknown): T {
  const [key, ...rest] = path.split('.');
  const copy: any = Array.isArray(target) ? [...target] : { ...target };
  copy[key] = rest.length ? setPath(copy[key] ?? {}, rest.join('.'), value) : value;
  return copy;
}

/** The same 24 hex characters Payload gives a row. */
export const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');

/** A copy whose every row is new to the CMS. Rich text keeps its ids. */
export function freshIds<T>(value: T): T {
  if (Array.isArray(value)) return value.map(freshIds) as T;
  if (!value || typeof value !== 'object' || 'root' in value) return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, k === 'id' && typeof v === 'string' ? newId() : freshIds(v)]),
  ) as T;
}
